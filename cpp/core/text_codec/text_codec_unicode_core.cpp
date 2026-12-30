// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// 基于 Layer 0 ofsl_libunicode（仅包含受控公开头 libunicode.h，严禁引入 cutils.h）实现 StringOps Unicode 核心能力。

#include "text_codec_core.h"

#include "../../c_api/ofsn_text_codec.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"
#include "../ofstd/ofstd_storage.h"
#include "libunicode.h"

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>

namespace ofsl::text_codec {

// 由生成器在 memory_c_api.cpp 中生成的码点数组 Canonical JSON 编解码器（复用 ofstd::ValueStorage<uint32_t> 承载）。
ofsn_status_t generatedCanonicalDecodeStringFromCodePointsCodePoints(
    const std::uint8_t* input, std::uint64_t inputLength,
    ofsl::ofstd::ValueStorage<std::uint32_t>* output) noexcept;

ofsn_status_t generatedCanonicalEncodeStringToCodePointsResult(
    const ofsl::ofstd::ValueStorage<std::uint32_t>& input,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

// 严格区分：std::malloc/std::realloc/std::free 仅用于内部缓冲区与 libunicode 回调闭环，绝不跨出 C API（遵循 P6）。
struct NormalizeAllocState final {
  void* ptr = nullptr;

  NormalizeAllocState() = default;
  NormalizeAllocState(const NormalizeAllocState&) = delete;
  NormalizeAllocState& operator=(const NormalizeAllocState&) = delete;

  ~NormalizeAllocState() noexcept {
    if (ptr != nullptr) {
      std::free(ptr);
      ptr = nullptr;
    }
  }
};

void* libunicodeRealloc(void* opaque, void* ptr, std::size_t size) noexcept {
  auto* state = static_cast<NormalizeAllocState*>(opaque);
  if (size == 0) {
    std::free(ptr);
    if (state != nullptr && state->ptr == ptr) {
      state->ptr = nullptr;
    }
    return nullptr;
  }
  void* next = std::realloc(ptr, size);
  if (next != nullptr && state != nullptr) {
    state->ptr = next;
  }
  return next;
}

template <typename T>
struct ScopedBuffer final {
  T* data = nullptr;
  std::size_t size = 0;
  std::size_t capacity = 0;

  ScopedBuffer() = default;
  ScopedBuffer(const ScopedBuffer&) = delete;
  ScopedBuffer& operator=(const ScopedBuffer&) = delete;

  ~ScopedBuffer() noexcept {
    if (data != nullptr) {
      std::free(data);
      data = nullptr;
    }
  }

  bool ensureExtra(std::size_t extra) noexcept {
    if (extra > (std::numeric_limits<std::size_t>::max)() - size) {
      return false;
    }
    const std::size_t needed = size + extra;
    if (needed <= capacity) {
      return true;
    }
    std::size_t nextCap = capacity == 0 ? 64 : capacity;
    while (nextCap < needed) {
      if (nextCap > (std::numeric_limits<std::size_t>::max)() / 2) {
        nextCap = needed;
        break;
      }
      nextCap *= 2;
    }
    if (nextCap > (std::numeric_limits<std::size_t>::max)() / sizeof(T)) {
      return false;
    }
    void* resized = std::realloc(data, nextCap * sizeof(T));
    if (resized == nullptr) {
      return false;
    }
    data = static_cast<T*>(resized);
    capacity = nextCap;
    return true;
  }

  bool push(T value) noexcept {
    if (!ensureExtra(1)) {
      return false;
    }
    data[size++] = value;
    return true;
  }
};

inline bool isValidUnicodeScalar(std::uint32_t codePoint) noexcept {
  return codePoint <= 0x10FFFFU && (codePoint < 0xD800U || codePoint > 0xDFFFU);
}

// 严格 UTF-8 码点解码（拒绝过长编码、截断序列、孤立代理项 0xD800..0xDFFF 与 > 0x10FFFF）。
bool decodeStrictUtf8At(
    const std::uint8_t* bytes, std::size_t len, std::size_t offset,
    std::uint32_t* outCodePoint, std::size_t* outWidth) noexcept {
  if (offset >= len) return false;
  const std::uint8_t b0 = bytes[offset];
  if (b0 <= 0x7FU) {
    *outCodePoint = b0;
    *outWidth = 1;
    return true;
  }
  if (b0 >= 0xC2U && b0 <= 0xDFU) {
    if (offset + 1 >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1];
    if ((b1 & 0xC0U) != 0x80U) return false;
    *outCodePoint = (static_cast<std::uint32_t>(b0 & 0x1FU) << 6) | static_cast<std::uint32_t>(b1 & 0x3FU);
    *outWidth = 2;
    return true;
  }
  if (b0 >= 0xE0U && b0 <= 0xEFU) {
    if (offset + 2 >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1];
    const std::uint8_t b2 = bytes[offset + 2];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return false;
    if (b0 == 0xE0U && b1 < 0xA0U) return false;
    if (b0 == 0xEDU && b1 > 0x9FU) return false;
    *outCodePoint = (static_cast<std::uint32_t>(b0 & 0x0FU) << 12)
        | (static_cast<std::uint32_t>(b1 & 0x3FU) << 6)
        | static_cast<std::uint32_t>(b2 & 0x3FU);
    *outWidth = 3;
    return true;
  }
  if (b0 >= 0xF0U && b0 <= 0xF4U) {
    if (offset + 3 >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1];
    const std::uint8_t b2 = bytes[offset + 2];
    const std::uint8_t b3 = bytes[offset + 3];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) return false;
    if (b0 == 0xF0U && b1 < 0x90U) return false;
    if (b0 == 0xF4U && b1 > 0x8FU) return false;
    *outCodePoint = (static_cast<std::uint32_t>(b0 & 0x07U) << 18)
        | (static_cast<std::uint32_t>(b1 & 0x3FU) << 12)
        | (static_cast<std::uint32_t>(b2 & 0x3FU) << 6)
        | static_cast<std::uint32_t>(b3 & 0x3FU);
    *outWidth = 4;
    return true;
  }
  return false;
}

bool validateStrictUtf8(const std::uint8_t* bytes, std::size_t len) noexcept {
  std::size_t offset = 0;
  while (offset < len) {
    std::uint32_t cp = 0;
    std::size_t width = 0;
    if (!decodeStrictUtf8At(bytes, len, offset, &cp, &width)) return false;
    offset += width;
  }
  return true;
}

bool appendUtf8CodePoint(ScopedBuffer<std::uint8_t>& out, std::uint32_t cp) noexcept {
  if (!isValidUnicodeScalar(cp)) return false;
  if (cp <= 0x7FU) {
    return out.push(static_cast<std::uint8_t>(cp));
  }
  if (cp <= 0x7FFU) {
    if (!out.ensureExtra(2)) return false;
    out.data[out.size++] = static_cast<std::uint8_t>(0xC0U | (cp >> 6));
    out.data[out.size++] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
    return true;
  }
  if (cp <= 0xFFFFU) {
    if (!out.ensureExtra(3)) return false;
    out.data[out.size++] = static_cast<std::uint8_t>(0xE0U | (cp >> 12));
    out.data[out.size++] = static_cast<std::uint8_t>(0x80U | ((cp >> 6) & 0x3FU));
    out.data[out.size++] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
    return true;
  }
  if (!out.ensureExtra(4)) return false;
  out.data[out.size++] = static_cast<std::uint8_t>(0xF0U | (cp >> 18));
  out.data[out.size++] = static_cast<std::uint8_t>(0x80U | ((cp >> 12) & 0x3FU));
  out.data[out.size++] = static_cast<std::uint8_t>(0x80U | ((cp >> 6) & 0x3FU));
  out.data[out.size++] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
  return true;
}

ofsn_status_t writeOutputBytes(
    const std::uint8_t* data, std::uint64_t required,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  *requiredLength = required;
  if (output == nullptr && capacity == 0) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (required != 0 && data != nullptr) {
    std::memcpy(output, data, static_cast<std::size_t>(required));
  }
  return OFSN_OK;
}

bool invalidStringInput(const char* text, std::uint64_t length) noexcept {
  return text == nullptr && length != 0;
}

bool lengthExceedsSizeT(std::uint64_t length) noexcept {
  return length > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)());
}

// 大小写折叠游标：流式按码点输出 lre_case_conv(..., 2) 的折叠结果，避免大字符串中间全量分配。
struct CaseFoldStream final {
  const std::uint8_t* bytes = nullptr;
  std::size_t length = 0;
  std::size_t offset = 0;
  std::uint32_t pending[LRE_CC_RES_LEN_MAX]{};
  int pendingIndex = 0;
  int pendingCount = 0;

  bool next(std::uint32_t* outCodePoint, bool* outHasMore) noexcept {
    if (pendingIndex < pendingCount) {
      *outCodePoint = pending[pendingIndex++];
      *outHasMore = true;
      return true;
    }
    if (offset >= length) {
      *outHasMore = false;
      return true;
    }
    std::uint32_t cp = 0;
    std::size_t width = 0;
    if (!decodeStrictUtf8At(bytes, length, offset, &cp, &width)) {
      return false;
    }
    offset += width;
    // libunicode 约定：conv_type == 2 表示 Unicode CASE_FOLD。
    const int count = lre_case_conv(pending, cp, 2);
    if (count <= 0 || count > LRE_CC_RES_LEN_MAX) {
      return false;
    }
    pendingCount = count;
    pendingIndex = 1;
    *outCodePoint = pending[0];
    *outHasMore = true;
    return true;
  }
};

}  // namespace

std::int32_t stringNormalize(
    const char* text, std::uint64_t textLength, std::int32_t form,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidStringInput(text, textLength) || requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (lengthExceedsSizeT(textLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;

  UnicodeNormalizationEnum normType;
  switch (form) {
    case OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFC: normType = UNICODE_NFC; break;
    case OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFD: normType = UNICODE_NFD; break;
    case OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFKC: normType = UNICODE_NFKC; break;
    case OFSN_TEXT_CODEC_UNICODE_NORMALIZATION_FORM_NFKD: normType = UNICODE_NFKD; break;
    default: return OFSN_ERR_INVALID_ARG;
  }

  const auto* bytes = reinterpret_cast<const std::uint8_t*>(text);
  const auto byteLen = static_cast<std::size_t>(textLength);
  ScopedBuffer<std::uint32_t> sourceCodePoints;
  std::size_t offset = 0;
  while (offset < byteLen) {
    std::uint32_t cp = 0;
    std::size_t width = 0;
    if (!decodeStrictUtf8At(bytes, byteLen, offset, &cp, &width)) return OFSN_ERR_INVALID_ARG;
    if (!sourceCodePoints.push(cp)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    offset += width;
  }

  if (sourceCodePoints.size == 0) {
    return writeOutputBytes(nullptr, 0, output, capacity, requiredLength);
  }
  if (sourceCodePoints.size > static_cast<std::size_t>((std::numeric_limits<int>::max)())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  NormalizeAllocState allocState;
  std::uint32_t* normalized = nullptr;
  const int normalizedLen = unicode_normalize(
      &normalized,
      sourceCodePoints.data,
      static_cast<int>(sourceCodePoints.size),
      normType,
      &allocState,
      &libunicodeRealloc);
  if (normalizedLen < 0) return OFSN_ERR_RESOURCE_EXHAUSTED;

  ScopedBuffer<std::uint8_t> utf8Out;
  for (int index = 0; index < normalizedLen; ++index) {
    if (!appendUtf8CodePoint(utf8Out, normalized[index])) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  return writeOutputBytes(utf8Out.data, static_cast<std::uint64_t>(utf8Out.size),
                          output, capacity, requiredLength);
}

std::int32_t stringConvertCase(
    const char* text, std::uint64_t textLength, std::int32_t mode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidStringInput(text, textLength) || requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (lengthExceedsSizeT(textLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;

  // libunicode 约定：0 = UPPER，1 = LOWER，2 = CASE_FOLD。
  int convType = 0;
  switch (mode) {
    case OFSN_TEXT_CODEC_CASE_CONVERSION_MODE_LOWER: convType = 1; break;
    case OFSN_TEXT_CODEC_CASE_CONVERSION_MODE_UPPER: convType = 0; break;
    case OFSN_TEXT_CODEC_CASE_CONVERSION_MODE_CASE_FOLD: convType = 2; break;
    default: return OFSN_ERR_INVALID_ARG;
  }

  const auto* bytes = reinterpret_cast<const std::uint8_t*>(text);
  const auto byteLen = static_cast<std::size_t>(textLength);
  ScopedBuffer<std::uint8_t> utf8Out;
  std::size_t offset = 0;
  while (offset < byteLen) {
    std::uint32_t cp = 0;
    std::size_t width = 0;
    if (!decodeStrictUtf8At(bytes, byteLen, offset, &cp, &width)) return OFSN_ERR_INVALID_ARG;
    offset += width;

    std::uint32_t converted[LRE_CC_RES_LEN_MAX]{};
    const int count = lre_case_conv(converted, cp, convType);
    if (count <= 0 || count > LRE_CC_RES_LEN_MAX) return OFSN_ERR_INTERNAL;
    for (int i = 0; i < count; ++i) {
      if (!appendUtf8CodePoint(utf8Out, converted[i])) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  return writeOutputBytes(utf8Out.data, static_cast<std::uint64_t>(utf8Out.size),
                          output, capacity, requiredLength);
}

std::int32_t stringTrim(
    const char* text, std::uint64_t textLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidStringInput(text, textLength) || requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (lengthExceedsSizeT(textLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const auto* bytes = reinterpret_cast<const std::uint8_t*>(text);
  const auto byteLen = static_cast<std::size_t>(textLength);
  bool seenNonSpace = false;
  std::size_t trimStart = 0;
  std::size_t trimEnd = 0;
  std::size_t offset = 0;
  while (offset < byteLen) {
    std::uint32_t cp = 0;
    std::size_t width = 0;
    if (!decodeStrictUtf8At(bytes, byteLen, offset, &cp, &width)) return OFSN_ERR_INVALID_ARG;
    if (lre_is_space(cp) == 0) {
      if (!seenNonSpace) {
        seenNonSpace = true;
        trimStart = offset;
      }
      trimEnd = offset + width;
    }
    offset += width;
  }

  if (!seenNonSpace) {
    return writeOutputBytes(nullptr, 0, output, capacity, requiredLength);
  }
  return writeOutputBytes(bytes + trimStart, static_cast<std::uint64_t>(trimEnd - trimStart),
                          output, capacity, requiredLength);
}

std::int32_t stringCompareIgnoreCase(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength, std::int32_t* value) noexcept {
  if (invalidStringInput(left, leftLength) || invalidStringInput(right, rightLength) || value == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (lengthExceedsSizeT(leftLength) || lengthExceedsSizeT(rightLength)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  const auto* leftBytes = reinterpret_cast<const std::uint8_t*>(left);
  const auto* rightBytes = reinterpret_cast<const std::uint8_t*>(right);
  const auto leftLen = static_cast<std::size_t>(leftLength);
  const auto rightLen = static_cast<std::size_t>(rightLength);

  // 先完整校验两侧严格 UTF-8 合法性，防止前缀差异掩盖尾部非法编码。
  if (!validateStrictUtf8(leftBytes, leftLen) || !validateStrictUtf8(rightBytes, rightLen)) {
    return OFSN_ERR_INVALID_ARG;
  }

  CaseFoldStream leftStream{leftBytes, leftLen};
  CaseFoldStream rightStream{rightBytes, rightLen};
  while (true) {
    std::uint32_t leftCp = 0;
    std::uint32_t rightCp = 0;
    bool leftHasMore = false;
    bool rightHasMore = false;
    if (!leftStream.next(&leftCp, &leftHasMore) || !rightStream.next(&rightCp, &rightHasMore)) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (!leftHasMore && !rightHasMore) {
      *value = 0;
      return OFSN_OK;
    }
    if (!leftHasMore) {
      *value = -1;
      return OFSN_OK;
    }
    if (!rightHasMore) {
      *value = 1;
      return OFSN_OK;
    }
    if (leftCp < rightCp) {
      *value = -1;
      return OFSN_OK;
    }
    if (leftCp > rightCp) {
      *value = 1;
      return OFSN_OK;
    }
  }
}

std::int32_t stringEqualsIgnoreCase(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength, std::int32_t* value) noexcept {
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  std::int32_t cmp = 0;
  const std::int32_t status = stringCompareIgnoreCase(left, leftLength, right, rightLength, &cmp);
  if (status != OFSN_OK) return status;
  *value = (cmp == 0) ? 1 : 0;
  return OFSN_OK;
}

std::int32_t utf8HasCodePointProperty(
    std::uint32_t codePoint, std::int32_t property, std::int32_t* value) noexcept {
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  if (!isValidUnicodeScalar(codePoint)) return OFSN_ERR_INVALID_ARG;

  bool matched = false;
  switch (property) {
    case OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_WHITE_SPACE:
      matched = (lre_is_space(codePoint) != 0);
      break;
    case OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_ID_START:
      matched = lre_is_id_start(codePoint);
      break;
    case OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_ID_CONTINUE:
      matched = lre_is_id_continue(codePoint);
      break;
    case OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_CASED:
      matched = lre_is_cased(codePoint);
      break;
    case OFSN_TEXT_CODEC_CODE_POINT_PROPERTY_CASE_IGNORABLE:
      matched = lre_is_case_ignorable(codePoint);
      break;
    default:
      return OFSN_ERR_INVALID_ARG;
  }
  *value = matched ? 1 : 0;
  return OFSN_OK;
}

std::int32_t stringToCodePoints(
    const char* text, std::uint64_t textLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidStringInput(text, textLength) || requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (lengthExceedsSizeT(textLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const auto* bytes = reinterpret_cast<const std::uint8_t*>(text);
  const auto byteLen = static_cast<std::size_t>(textLength);
  ScopedBuffer<std::uint32_t> decodedCodePoints;
  std::size_t offset = 0;
  while (offset < byteLen) {
    std::uint32_t cp = 0;
    std::size_t width = 0;
    if (!decodeStrictUtf8At(bytes, byteLen, offset, &cp, &width)) return OFSN_ERR_INVALID_ARG;
    if (!decodedCodePoints.push(cp)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    offset += width;
  }

  ofsn_status_t encodeStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<std::uint32_t> codePoints;
    if (decodedCodePoints.size != 0) {
      codePoints.assign(decodedCodePoints.data, decodedCodePoints.data + decodedCodePoints.size);
    }
    encodeStatus = generatedCanonicalEncodeStringToCodePointsResult(
        codePoints, output, capacity, requiredLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : encodeStatus;
}

std::int32_t stringFromCodePoints(
    const std::uint8_t* codePoints, std::uint64_t codePointsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if ((codePoints == nullptr && codePointsLength != 0) || requiredLength == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (lengthExceedsSizeT(codePointsLength)) return OFSN_ERR_RESOURCE_EXHAUSTED;

  ScopedBuffer<std::uint8_t> utf8Out;
  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<std::uint32_t> decoded;
    innerStatus = generatedCanonicalDecodeStringFromCodePointsCodePoints(
        codePoints, codePointsLength, &decoded);
    if (innerStatus != OFSN_OK) return;
    for (std::size_t i = 0; i < decoded.size(); ++i) {
      const std::uint32_t cp = decoded[i];
      if (!isValidUnicodeScalar(cp)) {
        innerStatus = OFSN_ERR_INVALID_ARG;
        return;
      }
      if (!appendUtf8CodePoint(utf8Out, cp)) {
        innerStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
    }
  });
  if (exceptionStatus != OFSN_OK) return exceptionStatus;
  if (innerStatus != OFSN_OK) return innerStatus;
  return writeOutputBytes(utf8Out.data, static_cast<std::uint64_t>(utf8Out.size),
                          output, capacity, requiredLength);
}

}  // namespace ofsl::text_codec

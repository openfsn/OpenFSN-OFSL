// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// 基于 Layer 0 ofsl_lexbor_encoding（仅包含受控公开头 lexbor/encoding/*.h）实现 WHATWG TextCodec 与流式解码器核心能力。

#include "text_codec_core.h"

#include "../../c_api/ofsn_text_codec.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"
#include "../ofstd/ofstd_storage.h"

#include <lexbor/encoding/decode.h>
#include <lexbor/encoding/encode.h>
#include <lexbor/encoding/encoding.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <utility>

namespace ofsl::text_codec {

// 由生成器在 memory_c_api.part-000.cpp 中生成的支持标签列表 Canonical JSON 编码器（复用 OFSTD 存储类型承载）。
ofsn_status_t generatedCanonicalEncodeTextCodecListLabelsResult(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& input,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

constexpr std::uint64_t kMaxChunkBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::size_t kDecodeScratchCodepoints = 2048U;
constexpr std::size_t kInitialEncodeBytes = 256U;
constexpr std::size_t kMaxEncodeBufferBytes = 16ULL * 1024ULL * 1024ULL + 64ULL;
const lxb_codepoint_t kReplacementCodePoint = LXB_ENCODING_REPLACEMENT_CODEPOINT;

// 严格区分：std::malloc/std::realloc/std::free 仅用于内部缓冲区闭环，绝不跨出 C API（遵循 P6）。
template <typename T>
struct ScopedBuffer final {
  T* data = nullptr;
  std::size_t size = 0U;
  std::size_t capacity = 0U;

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
    std::size_t nextCap = capacity == 0U ? 64U : capacity;
    while (nextCap < needed) {
      if (nextCap > (std::numeric_limits<std::size_t>::max)() / 2U) {
        nextCap = needed;
        break;
      }
      nextCap *= 2U;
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

  bool reserveExact(std::size_t target) noexcept {
    if (target <= capacity) {
      return true;
    }
    if (target > (std::numeric_limits<std::size_t>::max)() / sizeof(T)) {
      return false;
    }
    void* resized = std::realloc(data, target * sizeof(T));
    if (resized == nullptr) {
      return false;
    }
    data = static_cast<T*>(resized);
    capacity = target;
    return true;
  }

  bool push(T value) noexcept {
    if (!ensureExtra(1U)) {
      return false;
    }
    data[size++] = value;
    return true;
  }
};

inline bool isValidUnicodeScalar(std::uint32_t codePoint) noexcept {
  return codePoint <= 0x10FFFFU && (codePoint < 0xD800U || codePoint > 0xDFFFU);
}

// 严格 UTF-8 码点解码（拒绝过长编码、截断序列、孤立代理项与超范围码点）。
bool decodeStrictUtf8At(
    const std::uint8_t* bytes, std::size_t len, std::size_t offset,
    std::uint32_t* outCodePoint, std::size_t* outWidth) noexcept {
  if (offset >= len) return false;
  const std::uint8_t b0 = bytes[offset];
  if (b0 <= 0x7FU) {
    *outCodePoint = b0;
    *outWidth = 1U;
    return true;
  }
  if (b0 >= 0xC2U && b0 <= 0xDFU) {
    if (offset + 1U >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1U];
    if ((b1 & 0xC0U) != 0x80U) return false;
    *outCodePoint = (static_cast<std::uint32_t>(b0 & 0x1FU) << 6U)
        | static_cast<std::uint32_t>(b1 & 0x3FU);
    *outWidth = 2U;
    return true;
  }
  if (b0 >= 0xE0U && b0 <= 0xEFU) {
    if (offset + 2U >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1U];
    const std::uint8_t b2 = bytes[offset + 2U];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return false;
    if (b0 == 0xE0U && b1 < 0xA0U) return false;
    if (b0 == 0xEDU && b1 > 0x9FU) return false;
    *outCodePoint = (static_cast<std::uint32_t>(b0 & 0x0FU) << 12U)
        | (static_cast<std::uint32_t>(b1 & 0x3FU) << 6U)
        | static_cast<std::uint32_t>(b2 & 0x3FU);
    *outWidth = 3U;
    return true;
  }
  if (b0 >= 0xF0U && b0 <= 0xF4U) {
    if (offset + 3U >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1U];
    const std::uint8_t b2 = bytes[offset + 2U];
    const std::uint8_t b3 = bytes[offset + 3U];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) {
      return false;
    }
    if (b0 == 0xF0U && b1 < 0x90U) return false;
    if (b0 == 0xF4U && b1 > 0x8FU) return false;
    *outCodePoint = (static_cast<std::uint32_t>(b0 & 0x07U) << 18U)
        | (static_cast<std::uint32_t>(b1 & 0x3FU) << 12U)
        | (static_cast<std::uint32_t>(b2 & 0x3FU) << 6U)
        | static_cast<std::uint32_t>(b3 & 0x3FU);
    *outWidth = 4U;
    return true;
  }
  return false;
}

bool validateStrictUtf8(const std::uint8_t* bytes, std::size_t len) noexcept {
  std::size_t offset = 0U;
  while (offset < len) {
    std::uint32_t cp = 0U;
    std::size_t width = 0U;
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
    if (!out.ensureExtra(2U)) return false;
    out.data[out.size++] = static_cast<std::uint8_t>(0xC0U | (cp >> 6U));
    out.data[out.size++] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
    return true;
  }
  if (cp <= 0xFFFFU) {
    if (!out.ensureExtra(3U)) return false;
    out.data[out.size++] = static_cast<std::uint8_t>(0xE0U | (cp >> 12U));
    out.data[out.size++] = static_cast<std::uint8_t>(0x80U | ((cp >> 6U) & 0x3FU));
    out.data[out.size++] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
    return true;
  }
  if (!out.ensureExtra(4U)) return false;
  out.data[out.size++] = static_cast<std::uint8_t>(0xF0U | (cp >> 18U));
  out.data[out.size++] = static_cast<std::uint8_t>(0x80U | ((cp >> 12U) & 0x3FU));
  out.data[out.size++] = static_cast<std::uint8_t>(0x80U | ((cp >> 6U) & 0x3FU));
  out.data[out.size++] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
  return true;
}

ofsn_status_t writeOutputBytes(
    const std::uint8_t* data, std::uint64_t required,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  *requiredLength = required;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (required != 0U && data != nullptr) {
    std::memcpy(output, data, static_cast<std::size_t>(required));
  }
  return OFSN_OK;
}

bool isSupportedEncoding(const lxb_encoding_data_t* encData) noexcept {
  if (encData == nullptr || encData->name == nullptr) return false;
  const lxb_encoding_t enc = encData->encoding;
  return enc > LXB_ENCODING_UNDEFINED
      && enc < LXB_ENCODING_LAST_ENTRY
      && enc != LXB_ENCODING_REPLACEMENT;
}

// 按 WHATWG 规则去除首尾 ASCII 空白后查 lexbor 标签表，并拒绝未知或 replacement 编码。
ofsn_status_t resolveEncodingData(
    const char* label, std::uint64_t labelLength,
    const lxb_encoding_data_t** outData) noexcept {
  if (outData == nullptr) return OFSN_ERR_NULL_PTR;
  *outData = nullptr;
  if (label == nullptr && labelLength != 0U) return OFSN_ERR_NULL_PTR;
  if (labelLength == 0U || labelLength > kMaxChunkBytes) return OFSN_ERR_INVALID_ARG;
  const auto len = static_cast<std::size_t>(labelLength);
  if (!validateStrictUtf8(reinterpret_cast<const std::uint8_t*>(label), len)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const lxb_encoding_data_t* encData = lxb_encoding_data_by_pre_name(
      reinterpret_cast<const lxb_char_t*>(label), len);
  if (!isSupportedEncoding(encData)) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outData = encData;
  return OFSN_OK;
}

void initDecodeContext(
    lxb_encoding_decode_t* decode,
    const lxb_encoding_data_t* encData,
    bool fatal) noexcept {
  lxb_codepoint_t dummy[1]{};
  lxb_encoding_decode_init(decode, encData, dummy, 1U);
  if (!fatal) {
    lxb_encoding_decode_replace_set(decode, &kReplacementCodePoint, 1U);
  }
  decode->buffer_out = nullptr;
  decode->buffer_length = 0U;
  decode->buffer_used = 0U;
}

ofsn_status_t decodeBytesIntoUtf8(
    lxb_encoding_decode_t* decode,
    const std::uint8_t* input,
    std::size_t inputLen,
    ScopedBuffer<std::uint8_t>& utf8Out) noexcept {
  if (inputLen == 0U) {
    return OFSN_OK;
  }
  lxb_codepoint_t scratch[kDecodeScratchCodepoints]{};
  const auto* ptr = reinterpret_cast<const lxb_char_t*>(input);
  const lxb_char_t* const end = ptr + inputLen;
  while (true) {
    lxb_encoding_decode_buf_set(decode, scratch, kDecodeScratchCodepoints);
    const lxb_status_t st = decode->encoding_data->decode(decode, &ptr, end);
    const std::size_t produced = lxb_encoding_decode_buf_used(decode);
    for (std::size_t i = 0U; i < produced; ++i) {
      if (!appendUtf8CodePoint(utf8Out, static_cast<std::uint32_t>(scratch[i]))) {
        decode->buffer_out = nullptr;
        decode->buffer_length = 0U;
        decode->buffer_used = 0U;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
    if (st == LXB_STATUS_SMALL_BUFFER) {
      continue;
    }
    decode->buffer_out = nullptr;
    decode->buffer_length = 0U;
    decode->buffer_used = 0U;
    if (st == LXB_STATUS_ERROR) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (st == LXB_STATUS_OK || st == LXB_STATUS_CONTINUE) {
      return OFSN_OK;
    }
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t finishDecodeIntoUtf8(
    lxb_encoding_decode_t* decode,
    ScopedBuffer<std::uint8_t>& utf8Out) noexcept {
  lxb_codepoint_t scratch[16]{};
  lxb_encoding_decode_buf_set(decode, scratch, 16U);
  const lxb_status_t st = lxb_encoding_decode_finish(decode);
  const std::size_t produced = lxb_encoding_decode_buf_used(decode);
  for (std::size_t i = 0U; i < produced; ++i) {
    if (!appendUtf8CodePoint(utf8Out, static_cast<std::uint32_t>(scratch[i]))) {
      decode->buffer_out = nullptr;
      decode->buffer_length = 0U;
      decode->buffer_used = 0U;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  decode->buffer_out = nullptr;
  decode->buffer_length = 0U;
  decode->buffer_used = 0U;
  if (st == LXB_STATUS_ERROR) {
    return OFSN_ERR_INVALID_ARG;
  }
  return st == LXB_STATUS_OK ? OFSN_OK : OFSN_ERR_INTERNAL;
}

std::uint8_t expectedBomLengthFor(const lxb_encoding_data_t* encData, bool ignoreBom) noexcept {
  if (ignoreBom || encData == nullptr) return 0U;
  switch (encData->encoding) {
    case LXB_ENCODING_UTF_8:
      return 3U;
    case LXB_ENCODING_UTF_16LE:
    case LXB_ENCODING_UTF_16BE:
      return 2U;
    default:
      return 0U;
  }
}

void expectedBomBytesFor(const lxb_encoding_data_t* encData, std::uint8_t out[3]) noexcept {
  if (encData->encoding == LXB_ENCODING_UTF_8) {
    out[0] = 0xEFU;
    out[1] = 0xBBU;
    out[2] = 0xBFU;
  } else if (encData->encoding == LXB_ENCODING_UTF_16LE) {
    out[0] = 0xFFU;
    out[1] = 0xFEU;
    out[2] = 0x00U;
  } else if (encData->encoding == LXB_ENCODING_UTF_16BE) {
    out[0] = 0xFEU;
    out[1] = 0xFFU;
    out[2] = 0x00U;
  }
}

// 流式解码快照：POD-like 布局（decode 无堆指针），支持 C ABI 两阶段探测与原子提交。
struct DecoderState final {
  const lxb_encoding_data_t* encData = nullptr;
  lxb_encoding_decode_t decode{};
  bool fatal = false;
  bool ignoreBom = false;
  bool bomDone = true;
  std::uint8_t bomNeededLen = 0U;
  std::uint8_t bomPendingLen = 0U;
  std::uint8_t bomPending[3]{};

  void resetForStream(const lxb_encoding_data_t* data, bool isFatal, bool isIgnoreBom) noexcept {
    encData = data;
    fatal = isFatal;
    ignoreBom = isIgnoreBom;
    bomNeededLen = expectedBomLengthFor(data, isIgnoreBom);
    bomDone = (bomNeededLen == 0U);
    bomPendingLen = 0U;
    bomPending[0] = 0U;
    bomPending[1] = 0U;
    bomPending[2] = 0U;
    initDecodeContext(&decode, data, isFatal);
  }

  ofsn_status_t processChunk(
      const std::uint8_t* chunk,
      std::size_t chunkLen,
      ScopedBuffer<std::uint8_t>& utf8Out) noexcept {
    std::size_t pos = 0U;
    if (!bomDone) {
      std::uint8_t targetBom[3]{};
      expectedBomBytesFor(encData, targetBom);
      while (!bomDone && pos < chunkLen) {
        const std::uint8_t b = chunk[pos];
        if (b == targetBom[bomPendingLen]) {
          bomPending[bomPendingLen++] = b;
          ++pos;
          if (bomPendingLen == bomNeededLen) {
            bomPendingLen = 0U;
            bomDone = true;
          }
        } else {
          bomDone = true;
          if (bomPendingLen > 0U) {
            const std::uint8_t pendingCount = bomPendingLen;
            bomPendingLen = 0U;
            const ofsn_status_t pendingStatus =
                decodeBytesIntoUtf8(&decode, bomPending, pendingCount, utf8Out);
            if (pendingStatus != OFSN_OK) {
              return pendingStatus;
            }
          }
          break;
        }
      }
    }
    if (pos < chunkLen) {
      return decodeBytesIntoUtf8(&decode, chunk + pos, chunkLen - pos, utf8Out);
    }
    return OFSN_OK;
  }

  ofsn_status_t flushStream(ScopedBuffer<std::uint8_t>& utf8Out) noexcept {
    if (!bomDone) {
      bomDone = true;
      if (bomPendingLen > 0U) {
        const std::uint8_t pendingCount = bomPendingLen;
        bomPendingLen = 0U;
        const ofsn_status_t pendingStatus =
            decodeBytesIntoUtf8(&decode, bomPending, pendingCount, utf8Out);
        if (pendingStatus != OFSN_OK) {
          return pendingStatus;
        }
      }
    }
    const ofsn_status_t finishStatus = finishDecodeIntoUtf8(&decode, utf8Out);
    if (finishStatus != OFSN_OK) {
      return finishStatus;
    }
    // 冲刷完成后复位内部解码上下文，防止重复 flush 重复输出替代字符或错误。
    initDecodeContext(&decode, encData, fatal);
    return OFSN_OK;
  }
};

struct TextDecoderInstance final {
  std::mutex mutex;
  DecoderState state;
  std::uint64_t maxBufferedBytes = 4ULL * 1024ULL * 1024ULL;
  std::uint64_t cancelId = 0ULL;
  ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery = nullptr;
  bool bounded = false;
  bool aborted = false;
};

// 线程安全流式解码器句柄表：单调递增奇数句柄，绝不复用已销毁句柄，彻底消除 UAF 与 double-destroy。
class TextDecoderRegistry final {
public:
  struct Slot final {
    std::uintptr_t id = 0U;
    std::shared_ptr<TextDecoderInstance> instance;
  };

  TextDecoderRegistry() = default;
  TextDecoderRegistry(const TextDecoderRegistry&) = delete;
  TextDecoderRegistry& operator=(const TextDecoderRegistry&) = delete;

  ofsn_status_t insert(
      std::shared_ptr<TextDecoderInstance> instance,
      ofsn_memory_text_decoder_stream_t** outHandle) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (nextId_ > (std::numeric_limits<std::uintptr_t>::max)() - 2U) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (count_ == capacity_) {
      const std::size_t newCap = capacity_ == 0U ? 32U : capacity_ * 2U;
      std::unique_ptr<Slot[]> grown(new (std::nothrow) Slot[newCap]);
      if (!grown) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      for (std::size_t i = 0U; i < count_; ++i) {
        grown[i] = std::move(slots_[i]);
      }
      slots_ = std::move(grown);
      capacity_ = newCap;
    }
    const std::uintptr_t id = nextId_;
    nextId_ += 2U;
    slots_[count_++] = Slot{id, std::move(instance)};
    *outHandle = reinterpret_cast<ofsn_memory_text_decoder_stream_t*>(id);
    return OFSN_OK;
  }

  std::shared_ptr<TextDecoderInstance> lookup(ofsn_memory_text_decoder_stream_t* handle) {
    const auto id = reinterpret_cast<std::uintptr_t>(handle);
    if (id == 0U) {
      return {};
    }
    std::lock_guard<std::mutex> lock(mutex_);
    const std::size_t index = findIndexLocked(id);
    if (index >= count_) {
      return {};
    }
    return slots_[index].instance;
  }

  bool remove(ofsn_memory_text_decoder_stream_t* handle) {
    const auto id = reinterpret_cast<std::uintptr_t>(handle);
    if (id == 0U) {
      return false;
    }
    std::shared_ptr<TextDecoderInstance> removed;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      const std::size_t index = findIndexLocked(id);
      if (index >= count_) {
        return false;
      }
      removed = std::move(slots_[index].instance);
      for (std::size_t i = index + 1U; i < count_; ++i) {
        slots_[i - 1U] = std::move(slots_[i]);
      }
      slots_[count_ - 1U] = Slot{};
      --count_;
    }
    return true;
  }

  void clearAll() noexcept {
    std::unique_ptr<Slot[]> drained;
    std::size_t drainedCount = 0U;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      drained = std::move(slots_);
      drainedCount = count_;
      count_ = 0U;
      capacity_ = 0U;
    }
    for (std::size_t i = 0U; i < drainedCount; ++i) {
      drained[i].instance.reset();
    }
  }

private:
  std::size_t findIndexLocked(std::uintptr_t id) const noexcept {
    std::size_t left = 0U;
    std::size_t right = count_;
    while (left < right) {
      const std::size_t mid = left + (right - left) / 2U;
      if (slots_[mid].id == id) {
        return mid;
      }
      if (slots_[mid].id < id) {
        left = mid + 1U;
      } else {
        right = mid;
      }
    }
    return count_;
  }

  std::mutex mutex_;
  std::unique_ptr<Slot[]> slots_;
  std::size_t count_ = 0U;
  std::size_t capacity_ = 0U;
  std::uintptr_t nextId_ = 1U;
};

TextDecoderRegistry& decoderRegistry() noexcept {
  static TextDecoderRegistry registry;
  return registry;
}

ofsn_status_t encodeIso2022JpCodePoints(
    const lxb_encoding_data_t* encData,
    const lxb_codepoint_t* cps,
    std::size_t cpCount,
    bool fatal,
    ScopedBuffer<std::uint8_t>& outBytes) noexcept {
  lxb_encoding_encode_t encode{};
  lxb_encoding_encode_init(&encode, encData, nullptr, 0U);
  for (std::size_t i = 0U; i < cpCount; ++i) {
    if (outBytes.capacity - outBytes.size < 32U) {
      const std::size_t target = (std::min)(
          kMaxEncodeBufferBytes,
          (std::max)(outBytes.capacity * 2U, outBytes.size + 64U));
      if (target < outBytes.size + 32U || !outBytes.reserveExact(target)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
    const lxb_codepoint_t* single = &cps[i];
    const lxb_codepoint_t* const singleEnd = single + 1U;
    lxb_encoding_encode_buf_set(
        &encode,
        reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
        outBytes.capacity - outBytes.size);
    const lxb_status_t st = encData->encode(&encode, &single, singleEnd);
    outBytes.size += lxb_encoding_encode_buf_used(&encode);
    if (st == LXB_STATUS_ERROR) {
      if (fatal) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (outBytes.capacity - outBytes.size < 32U) {
        const std::size_t target = (std::min)(
            kMaxEncodeBufferBytes,
            (std::max)(outBytes.capacity * 2U, outBytes.size + 64U));
        if (target < outBytes.size + 32U || !outBytes.reserveExact(target)) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
      lxb_encoding_encode_buf_set(
          &encode,
          reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
          outBytes.capacity - outBytes.size);
      if (lxb_encoding_encode_finish(&encode) != LXB_STATUS_OK) {
        return OFSN_ERR_INTERNAL;
      }
      outBytes.size += lxb_encoding_encode_buf_used(&encode);
      encode.state = LXB_ENCODING_ENCODE_2022_JP_ASCII;
      if (!outBytes.push('?')) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    } else if (st != LXB_STATUS_OK) {
      return OFSN_ERR_INTERNAL;
    }
  }
  if (outBytes.capacity - outBytes.size < 32U) {
    const std::size_t target = (std::min)(
        kMaxEncodeBufferBytes,
        (std::max)(outBytes.capacity * 2U, outBytes.size + 64U));
    if (target < outBytes.size + 32U || !outBytes.reserveExact(target)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  lxb_encoding_encode_buf_set(
      &encode,
      reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
      outBytes.capacity - outBytes.size);
  if (lxb_encoding_encode_finish(&encode) != LXB_STATUS_OK) {
    return OFSN_ERR_INTERNAL;
  }
  outBytes.size += lxb_encoding_encode_buf_used(&encode);
  return OFSN_OK;
}

}  // namespace

std::int32_t textCodecDecode(
    const char* label, std::uint64_t labelLength,
    const std::uint8_t* input, std::uint64_t inputLength,
    std::int32_t fatal, std::int32_t ignoreBom,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if ((label == nullptr && labelLength != 0U)
      || (input == nullptr && inputLength != 0U)
      || (output == nullptr && capacity != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (inputLength > kMaxChunkBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  const lxb_encoding_data_t* encData = nullptr;
  const ofsn_status_t labelStatus = resolveEncodingData(label, labelLength, &encData);
  if (labelStatus != OFSN_OK) {
    return labelStatus;
  }

  const auto* ptr = reinterpret_cast<const lxb_char_t*>(input);
  auto len = static_cast<std::size_t>(inputLength);
  if (ignoreBom == 0) {
    if (encData->encoding == LXB_ENCODING_UTF_8) {
      lxb_encoding_utf_8_skip_bom(&ptr, &len);
    } else if (encData->encoding == LXB_ENCODING_UTF_16LE) {
      lxb_encoding_utf_16le_skip_bom(&ptr, &len);
    } else if (encData->encoding == LXB_ENCODING_UTF_16BE) {
      lxb_encoding_utf_16be_skip_bom(&ptr, &len);
    }
  }

  lxb_encoding_decode_t decode{};
  initDecodeContext(&decode, encData, fatal != 0);
  ScopedBuffer<std::uint8_t> utf8Out;
  const ofsn_status_t decodeStatus =
      decodeBytesIntoUtf8(&decode, reinterpret_cast<const std::uint8_t*>(ptr), len, utf8Out);
  if (decodeStatus != OFSN_OK) {
    return decodeStatus;
  }
  const ofsn_status_t finishStatus = finishDecodeIntoUtf8(&decode, utf8Out);
  if (finishStatus != OFSN_OK) {
    return finishStatus;
  }
  return writeOutputBytes(
      utf8Out.data,
      static_cast<std::uint64_t>(utf8Out.size),
      output,
      capacity,
      requiredLength);
}

std::int32_t textCodecEncode(
    const char* label, std::uint64_t labelLength,
    const char* text, std::uint64_t textLength,
    std::int32_t fatal,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if ((label == nullptr && labelLength != 0U)
      || (text == nullptr && textLength != 0U)
      || (output == nullptr && capacity != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (textLength > kMaxChunkBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  const lxb_encoding_data_t* encData = nullptr;
  const ofsn_status_t labelStatus = resolveEncodingData(label, labelLength, &encData);
  if (labelStatus != OFSN_OK) {
    return labelStatus;
  }

  const auto* utf8Bytes = reinterpret_cast<const std::uint8_t*>(text);
  const auto byteLen = static_cast<std::size_t>(textLength);
  ScopedBuffer<lxb_codepoint_t> codePoints;
  std::size_t offset = 0U;
  while (offset < byteLen) {
    std::uint32_t cp = 0U;
    std::size_t width = 0U;
    if (!decodeStrictUtf8At(utf8Bytes, byteLen, offset, &cp, &width)) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (!codePoints.push(static_cast<lxb_codepoint_t>(cp))) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    offset += width;
  }

  ScopedBuffer<std::uint8_t> outBytes;
  const std::size_t initialCap = (std::min)(
      kMaxEncodeBufferBytes,
      (std::max)(kInitialEncodeBytes, byteLen + 32U));
  if (!outBytes.reserveExact(initialCap)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  if (encData->encoding == LXB_ENCODING_ISO_2022_JP) {
    const ofsn_status_t isoStatus = encodeIso2022JpCodePoints(
        encData, codePoints.data, codePoints.size, fatal != 0, outBytes);
    if (isoStatus != OFSN_OK) {
      return isoStatus;
    }
    return writeOutputBytes(
        outBytes.data,
        static_cast<std::uint64_t>(outBytes.size),
        output,
        capacity,
        requiredLength);
  }

  lxb_encoding_encode_t encode{};
  lxb_encoding_encode_init(
      &encode,
      encData,
      reinterpret_cast<lxb_char_t*>(outBytes.data),
      outBytes.capacity);
  if (fatal == 0) {
    lxb_encoding_encode_replace_set(
        &encode,
        reinterpret_cast<const lxb_char_t*>("?"),
        1U);
  }

  const lxb_codepoint_t* cpPtr = codePoints.data;
  const lxb_codepoint_t* const cpEnd = codePoints.data + codePoints.size;
  while (cpPtr < cpEnd) {
    lxb_encoding_encode_buf_set(
        &encode,
        reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
        outBytes.capacity - outBytes.size);
    const lxb_status_t st = encData->encode(&encode, &cpPtr, cpEnd);
    outBytes.size += lxb_encoding_encode_buf_used(&encode);
    if (st == LXB_STATUS_SMALL_BUFFER) {
      if (outBytes.capacity >= kMaxEncodeBufferBytes) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const std::size_t grown = (std::min)(
          kMaxEncodeBufferBytes,
          (std::max)(outBytes.capacity * 2U, outBytes.size + 64U));
      if (grown <= outBytes.capacity || !outBytes.reserveExact(grown)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      continue;
    }
    if (st == LXB_STATUS_ERROR) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (st == LXB_STATUS_OK) {
      // lexbor 单字节编码器在 LXB_STATUS_OK 时不会回写 *cps = cpEnd，成功即表示全部码点已消费完毕。
      break;
    }
    return OFSN_ERR_INTERNAL;
  }

  return writeOutputBytes(
      outBytes.data,
      static_cast<std::uint64_t>(outBytes.size),
      output,
      capacity,
      requiredLength);
}

std::int32_t textCodecResolveLabel(
    const char* label, std::uint64_t labelLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if ((label == nullptr && labelLength != 0U) || (output == nullptr && capacity != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  const lxb_encoding_data_t* encData = nullptr;
  const ofsn_status_t labelStatus = resolveEncodingData(label, labelLength, &encData);
  if (labelStatus != OFSN_OK) {
    return labelStatus;
  }
  const auto* canonicalName = reinterpret_cast<const char*>(encData->name);
  const std::size_t nameLen = std::strlen(canonicalName);
  return writeOutputBytes(
      reinterpret_cast<const std::uint8_t*>(canonicalName),
      static_cast<std::uint64_t>(nameLen),
      output,
      capacity,
      requiredLength);
}

std::int32_t textCodecListLabels(
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;

  const char* labels[LXB_ENCODING_LAST_ENTRY]{};
  std::size_t count = 0U;
  for (std::size_t idx = LXB_ENCODING_BIG5; idx < LXB_ENCODING_LAST_ENTRY; ++idx) {
    const lxb_encoding_data_t* encData = lxb_encoding_data(static_cast<lxb_encoding_t>(idx));
    if (!isSupportedEncoding(encData)) continue;
    labels[count++] = reinterpret_cast<const char*>(encData->name);
  }
  std::sort(labels, labels + count, [](const char* left, const char* right) noexcept {
    return std::strcmp(left, right) < 0;
  });

  ofsn_status_t encodeStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> list;
    list.reserve(count);
    for (std::size_t i = 0U; i < count; ++i) {
      list.emplace_back(labels[i]);
    }
    encodeStatus = generatedCanonicalEncodeTextCodecListLabelsResult(
        list, output, capacity, requiredLength);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : encodeStatus;
}

std::int32_t textDecoderCreate(
    const char* label, std::uint64_t labelLength,
    std::int32_t fatal, std::int32_t ignoreBom,
    ofsn_memory_text_decoder_stream** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if (label == nullptr && labelLength != 0U) return OFSN_ERR_NULL_PTR;

  const lxb_encoding_data_t* encData = nullptr;
  const ofsn_status_t labelStatus = resolveEncodingData(label, labelLength, &encData);
  if (labelStatus != OFSN_OK) {
    return labelStatus;
  }

  ofsn_status_t insertStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    auto* raw = new (std::nothrow) TextDecoderInstance();
    if (raw == nullptr) {
      insertStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    std::shared_ptr<TextDecoderInstance> instance(raw);
    instance->state.resetForStream(encData, fatal != 0, ignoreBom != 0);
    insertStatus = decoderRegistry().insert(std::move(instance), outHandle);
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : insertStatus;
}

std::int32_t textDecoderDestroy(ofsn_memory_text_decoder_stream* decoder) noexcept {
  if (decoder == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  bool removed = false;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    removed = decoderRegistry().remove(decoder);
  });
  if (exceptionStatus != OFSN_OK) return exceptionStatus;
  return removed ? OFSN_OK : OFSN_ERR_NOT_INITIALIZED;
}

std::int32_t textDecoderDecodeChunk(
    ofsn_memory_text_decoder_stream* decoder,
    const std::uint8_t* chunk, std::uint64_t chunkLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (decoder == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if ((chunk == nullptr && chunkLength != 0U) || (output == nullptr && capacity != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
  constexpr std::uint64_t kDecoderChunkHardMax = 16ULL * 1024ULL * 1024ULL;
#else
  constexpr std::uint64_t kDecoderChunkHardMax = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#endif
  if (chunkLength > kDecoderChunkHardMax) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsn_status_t opStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::shared_ptr<TextDecoderInstance> instance = decoderRegistry().lookup(decoder);
    if (!instance) {
      opStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    std::lock_guard<std::mutex> lock(instance->mutex);
    if (instance->aborted || ofsl::runtime::isCancelIdTriggered(instance->cancelId, instance->externalCancelQuery)) {
      instance->aborted = true;
      opStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (instance->bounded && chunkLength > instance->maxBufferedBytes) {
      opStatus = OFSN_ERR_BUSY;
      return;
    }
    if (!instance->bounded && chunkLength > kMaxChunkBytes) {
      opStatus = OFSN_ERR_INVALID_ARG;
      return;
    }
    DecoderState snapshot = instance->state;
    ScopedBuffer<std::uint8_t> utf8Out;
    opStatus = snapshot.processChunk(chunk, static_cast<std::size_t>(chunkLength), utf8Out);
    if (opStatus != OFSN_OK) {
      return;
    }
    const auto required = static_cast<std::uint64_t>(utf8Out.size);
    *requiredLength = required;
    if (output == nullptr && capacity == 0U) {
      opStatus = OFSN_OK;
      return;
    }
    if (output == nullptr) {
      opStatus = OFSN_ERR_NULL_PTR;
      return;
    }
    if (capacity < required) {
      opStatus = OFSN_ERR_BUFFER_TOO_SMALL;
      return;
    }
    if (required != 0U && utf8Out.data != nullptr) {
      std::memcpy(output, utf8Out.data, static_cast<std::size_t>(required));
    }
    instance->state = snapshot;
    opStatus = OFSN_OK;
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : opStatus;
}

std::int32_t textDecoderFlush(
    ofsn_memory_text_decoder_stream* decoder,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (decoder == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;

  ofsn_status_t opStatus = OFSN_OK;
  const ofsn_status_t exceptionStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::shared_ptr<TextDecoderInstance> instance = decoderRegistry().lookup(decoder);
    if (!instance) {
      opStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    std::lock_guard<std::mutex> lock(instance->mutex);
    if (instance->aborted || ofsl::runtime::isCancelIdTriggered(instance->cancelId, instance->externalCancelQuery)) {
      instance->aborted = true;
      opStatus = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    DecoderState snapshot = instance->state;
    ScopedBuffer<std::uint8_t> utf8Out;
    opStatus = snapshot.flushStream(utf8Out);
    if (opStatus != OFSN_OK) {
      return;
    }
    const auto required = static_cast<std::uint64_t>(utf8Out.size);
    *requiredLength = required;
    if (output == nullptr && capacity == 0U) {
      opStatus = OFSN_OK;
      return;
    }
    if (output == nullptr) {
      opStatus = OFSN_ERR_NULL_PTR;
      return;
    }
    if (capacity < required) {
      opStatus = OFSN_ERR_BUFFER_TOO_SMALL;
      return;
    }
    if (required != 0U && utf8Out.data != nullptr) {
      std::memcpy(output, utf8Out.data, static_cast<std::size_t>(required));
    }
    instance->state = snapshot;
    opStatus = OFSN_OK;
  });
  return exceptionStatus != OFSN_OK ? exceptionStatus : opStatus;
}

std::int32_t decoderStreamCreateBounded(
    const char* const label,
    const std::uint64_t label_len,
    const std::int32_t fatal,
    const std::int32_t ignore_bom,
    const std::uint64_t max_buffered_bytes,
    const std::uint8_t* const cancel_id,
    const std::uint64_t cancel_id_len,
    ofsn_memory_text_decoder_stream** const out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  if ((label == nullptr && label_len != 0ULL) || (cancel_id == nullptr && cancel_id_len != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  constexpr std::uint64_t kDefaultBuf = 4ULL * 1024ULL * 1024ULL;
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
  constexpr std::uint64_t kHardBuf = 16ULL * 1024ULL * 1024ULL;
#else
  constexpr std::uint64_t kHardBuf = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#endif
  const std::uint64_t effBuf = (max_buffered_bytes == 0ULL) ? kDefaultBuf : max_buffered_bytes;
  if (effBuf > kHardBuf) return OFSN_ERR_INVALID_ARG;

  std::uint64_t parsedCancel = 0ULL;
  if (cancel_id_len > 0ULL) {
    if (cancel_id_len > 32ULL) return OFSN_ERR_INVALID_ARG;
    std::size_t s = 0U;
    std::size_t e = static_cast<std::size_t>(cancel_id_len);
    while (s < e && (cancel_id[s] == ' ' || cancel_id[s] == '\t' || cancel_id[s] == '\r' || cancel_id[s] == '\n')) ++s;
    while (e > s && (cancel_id[e - 1U] == ' ' || cancel_id[e - 1U] == '\t' || cancel_id[e - 1U] == '\r' || cancel_id[e - 1U] == '\n')) --e;
    if (!(e - s == 4U && std::memcmp(cancel_id + s, "null", 4U) == 0)) {
      if (e - s >= 2U && cancel_id[s] == '"' && cancel_id[e - 1U] == '"') { ++s; --e; }
      if (s >= e || (e - s) > 20U || ((e - s) > 1U && cancel_id[s] == '0')) return OFSN_ERR_INVALID_ARG;
      for (std::size_t i = s; i < e; ++i) {
        if (cancel_id[i] < '0' || cancel_id[i] > '9') return OFSN_ERR_INVALID_ARG;
        const auto d = static_cast<std::uint64_t>(cancel_id[i] - '0');
        if (parsedCancel > (UINT64_MAX - d) / 10ULL) return OFSN_ERR_INVALID_ARG;
        parsedCancel = parsedCancel * 10ULL + d;
      }
    }
  }
  const auto extQuery = (parsedCancel != 0ULL && parsedCancel != ofsl::runtime::kCancelIdTriggeredSentinel)
      ? ofsl::runtime::resolveExternalCancelIdQueryFn()
      : nullptr;
  if (ofsl::runtime::isCancelIdTriggered(parsedCancel, extQuery)) return OFSN_ERR_NOT_INITIALIZED;

  const lxb_encoding_data_t* encData = nullptr;
  const ofsn_status_t labelStatus = resolveEncodingData(label, label_len, &encData);
  if (labelStatus != OFSN_OK) return labelStatus;

  ofsn_status_t insertStatus = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&] {
    auto* raw = new (std::nothrow) TextDecoderInstance();
    if (raw == nullptr) { insertStatus = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    std::shared_ptr<TextDecoderInstance> instance(raw);
    instance->state.resetForStream(encData, fatal != 0, ignore_bom != 0);
    instance->maxBufferedBytes = effBuf;
    instance->cancelId = parsedCancel;
    instance->externalCancelQuery = extQuery;
    instance->bounded = true;
    insertStatus = decoderRegistry().insert(std::move(instance), out_handle);
  });
  return exSt != OFSN_OK ? exSt : insertStatus;
}

void textDecoderCleanupAll() noexcept {
  decoderRegistry().clearAll();
  invokeTextEncoderCleanupAll();
}

}  // namespace ofsl::text_codec

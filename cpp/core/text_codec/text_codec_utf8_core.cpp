// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// UTF-8 与基础二进制编码（Hex/Base64）Core 实现与 anchor 适配。
#include "text_codec_core.h"

#include "../ofstd/ofstd_storage.h"
#include "../ofstd/ofstd_utf8.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <exception>
#include <limits>
#include <new>
#include <stdexcept>
#include <utility>
#include <vector>

namespace ofsl::text_codec {
namespace {

using CoreBytes = std::vector<std::uint8_t>;

bool invalidInput(const std::uint8_t* input, std::uint64_t length) noexcept {
  return input == nullptr && length != 0;
}

CoreBytes readCarrier(const std::uint8_t* input, std::uint64_t length) {
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  CoreBytes bytes;
  if (length != 0) bytes.assign(input, input + static_cast<std::size_t>(length));
  return bytes;
}

std::int32_t writeCarrier(
    const CoreBytes& bytes, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* requiredLength) {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  ofstd::ByteStorage staged(bytes.begin(), bytes.end());
  const auto required = static_cast<std::uint64_t>(staged.size());
  if (output == nullptr && capacity == 0) {
    *requiredLength = required;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < required) {
    *requiredLength = required;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (required != 0) std::memcpy(output, staged.data(), staged.size());
  *requiredLength = required;
  return OFSN_OK;
}

TextCodecCore& generatedCore() noexcept {
  static TextCodecCore core;
  return core;
}

template <typename Callback>
std::int32_t invokeTextCodecCore(Callback&& callback) noexcept {
  try {
    return callback(generatedCore());
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

constexpr std::uint32_t kRejectNul = 1;
constexpr std::int32_t kHexLowercase = 1;
constexpr std::int32_t kHexUppercase = 2;
constexpr std::int32_t kBase64Standard = 3;
constexpr std::int32_t kBase64Url = 4;

std::size_t checkedSize(std::uint64_t value) {
  if (value > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) throw std::bad_alloc();
  return static_cast<std::size_t>(value);
}

std::uint64_t checkedAdd(std::uint64_t left, std::uint64_t right) {
  if (right > UINT64_MAX - left) throw std::bad_alloc();
  return left + right;
}

std::uint64_t checkedMultiply(std::uint64_t left, std::uint64_t right) {
  if (left != 0 && right > UINT64_MAX / left) throw std::bad_alloc();
  return left * right;
}

std::int32_t compareBytes(const std::vector<std::uint8_t>& left, const std::vector<std::uint8_t>& right) {
  if (std::lexicographical_compare(left.begin(), left.end(), right.begin(), right.end())) return -1;
  if (std::lexicographical_compare(right.begin(), right.end(), left.begin(), left.end())) return 1;
  return 0;
}

std::uint8_t hexValue(std::uint8_t input, bool uppercase) {
  if (input >= '0' && input <= '9') return static_cast<std::uint8_t>(input - '0');
  const auto lower = uppercase ? static_cast<std::uint8_t>('A') : static_cast<std::uint8_t>('a');
  if (input >= lower && input <= lower + 5) return static_cast<std::uint8_t>(input - lower + 10);
  throw std::invalid_argument("noncanonical hex");
}

const char* alphabetFor(bool url) {
  return url ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
             : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
}

std::uint8_t base64Value(std::uint8_t input, bool url) {
  const char* alphabet = alphabetFor(url);
  for (std::uint8_t index = 0; index < 64; ++index) {
    if (static_cast<std::uint8_t>(alphabet[index]) == input) return index;
  }
  throw std::invalid_argument("invalid base64 alphabet");
}

std::vector<std::uint8_t> encodeBase64(const std::vector<std::uint8_t>& input, bool url) {
  const char* alphabet = alphabetFor(url);
  const std::uint64_t paddedSize = checkedMultiply(checkedAdd(input.size(), 2) / 3, 4);
  std::vector<std::uint8_t> output;
  output.reserve(checkedSize(paddedSize));
  for (std::size_t offset = 0; offset < input.size(); offset += 3) {
    const auto remaining = input.size() - offset;
    const std::uint32_t value = static_cast<std::uint32_t>(input[offset]) << 16
        | (remaining > 1 ? static_cast<std::uint32_t>(input[offset + 1]) << 8 : 0)
        | (remaining > 2 ? input[offset + 2] : 0);
    output.push_back(static_cast<std::uint8_t>(alphabet[(value >> 18) & 63]));
    output.push_back(static_cast<std::uint8_t>(alphabet[(value >> 12) & 63]));
    if (remaining > 1) output.push_back(static_cast<std::uint8_t>(alphabet[(value >> 6) & 63]));
    else if (!url) output.push_back('=');
    if (remaining > 2) output.push_back(static_cast<std::uint8_t>(alphabet[value & 63]));
    else if (!url) output.push_back('=');
  }
  return output;
}

std::vector<std::uint8_t> decodeBase64Standard(const std::vector<std::uint8_t>& input) {
  if (input.size() % 4 != 0) throw std::invalid_argument("invalid padded base64 length");
  std::vector<std::uint8_t> output;
  output.reserve(input.size() / 4 * 3);
  for (std::size_t offset = 0; offset < input.size(); offset += 4) {
    const bool final = offset + 4 == input.size();
    const bool pad2 = input[offset + 2] == '=';
    const bool pad1 = input[offset + 3] == '=';
    if ((!final && (pad1 || pad2)) || (pad2 && !pad1)) throw std::invalid_argument("invalid base64 padding");
    const auto a = base64Value(input[offset], false);
    const auto b = base64Value(input[offset + 1], false);
    const auto c = pad2 ? 0 : base64Value(input[offset + 2], false);
    const auto d = pad1 ? 0 : base64Value(input[offset + 3], false);
    if ((pad2 && (b & 0x0fU) != 0) || (pad1 && !pad2 && (c & 0x03U) != 0)) {
      throw std::invalid_argument("noncanonical base64 pad bits");
    }
    output.push_back(static_cast<std::uint8_t>((a << 2) | (b >> 4)));
    if (!pad2) output.push_back(static_cast<std::uint8_t>((b << 4) | (c >> 2)));
    if (!pad1) output.push_back(static_cast<std::uint8_t>((c << 6) | d));
  }
  return output;
}

std::vector<std::uint8_t> decodeBase64Url(const std::vector<std::uint8_t>& input) {
  if (input.size() % 4 == 1) throw std::invalid_argument("invalid unpadded base64url length");
  std::vector<std::uint8_t> output;
  output.reserve((input.size() / 4) * 3 + 2);
  std::size_t offset = 0;
  while (offset + 4 <= input.size()) {
    const auto a = base64Value(input[offset], true);
    const auto b = base64Value(input[offset + 1], true);
    const auto c = base64Value(input[offset + 2], true);
    const auto d = base64Value(input[offset + 3], true);
    output.push_back(static_cast<std::uint8_t>((a << 2) | (b >> 4)));
    output.push_back(static_cast<std::uint8_t>((b << 4) | (c >> 2)));
    output.push_back(static_cast<std::uint8_t>((c << 6) | d));
    offset += 4;
  }
  const auto remaining = input.size() - offset;
  if (remaining == 2) {
    const auto a = base64Value(input[offset], true);
    const auto b = base64Value(input[offset + 1], true);
    if ((b & 0x0fU) != 0) throw std::invalid_argument("noncanonical base64url bits");
    output.push_back(static_cast<std::uint8_t>((a << 2) | (b >> 4)));
  } else if (remaining == 3) {
    const auto a = base64Value(input[offset], true);
    const auto b = base64Value(input[offset + 1], true);
    const auto c = base64Value(input[offset + 2], true);
    if ((c & 0x03U) != 0) throw std::invalid_argument("noncanonical base64url bits");
    output.push_back(static_cast<std::uint8_t>((a << 2) | (b >> 4)));
    output.push_back(static_cast<std::uint8_t>((b << 4) | (c >> 2)));
  }
  return output;
}

}  // namespace


void TextCodecCore::utf8Validate(const std::vector<std::uint8_t>& input, std::uint32_t flags) const {
  if ((flags & ~kRejectNul) != 0) throw std::invalid_argument("unknown UTF-8 flags");
  ofstd::validateUtf8(input, (flags & kRejectNul) != 0);
}

bool TextCodecCore::utf8IsAscii(const std::vector<std::uint8_t>& input) const {
  return std::all_of(input.begin(), input.end(), [](std::uint8_t value) { return value < 0x80U; });
}

std::uint64_t TextCodecCore::utf8GetCodePointCount(const std::vector<std::uint8_t>& input) const {
  std::uint64_t count = 0;
  std::size_t offset = 0;
  while (offset < input.size()) {
    offset += ofstd::decodeUtf8CodePoint(input, offset).width;
    ++count;
  }
  return count;
}

Utf8DecodedResult TextCodecCore::utf8DecodeNext(const std::vector<std::uint8_t>& input,
                                              std::uint64_t offset) const {
  const auto decoded = ofstd::decodeUtf8CodePoint(input, checkedSize(offset));
  return {(static_cast<std::uint64_t>(decoded.width) << 32) | decoded.value};
}

std::vector<std::uint8_t> TextCodecCore::utf8EncodeCodePoint(std::uint32_t codePoint) const {
  if (codePoint > 0x10ffffU || (codePoint >= 0xd800U && codePoint <= 0xdfffU)) {
    throw std::invalid_argument("invalid Unicode scalar");
  }
  if (codePoint <= 0x7fU) return {static_cast<std::uint8_t>(codePoint)};
  if (codePoint <= 0x7ffU) return {
      static_cast<std::uint8_t>(0xc0U | (codePoint >> 6)),
      static_cast<std::uint8_t>(0x80U | (codePoint & 0x3fU))};
  if (codePoint <= 0xffffU) return {
      static_cast<std::uint8_t>(0xe0U | (codePoint >> 12)),
      static_cast<std::uint8_t>(0x80U | ((codePoint >> 6) & 0x3fU)),
      static_cast<std::uint8_t>(0x80U | (codePoint & 0x3fU))};
  return {
      static_cast<std::uint8_t>(0xf0U | (codePoint >> 18)),
      static_cast<std::uint8_t>(0x80U | ((codePoint >> 12) & 0x3fU)),
      static_cast<std::uint8_t>(0x80U | ((codePoint >> 6) & 0x3fU)),
      static_cast<std::uint8_t>(0x80U | (codePoint & 0x3fU))};
}

std::int32_t TextCodecCore::utf8Compare(const std::vector<std::uint8_t>& left,
                                     const std::vector<std::uint8_t>& right) const {
  ofstd::validateUtf8(left, false);
  ofstd::validateUtf8(right, false);
  return compareBytes(left, right);
}

std::vector<std::uint8_t> TextCodecCore::encodingEncode(
    std::int32_t encoding,
    const std::vector<std::uint8_t>& input) const {
  if (encoding == kHexLowercase || encoding == kHexUppercase) {
    const char* alphabet = encoding == kHexLowercase ? "0123456789abcdef" : "0123456789ABCDEF";
    if (input.size() > std::numeric_limits<std::size_t>::max() / 2) throw std::bad_alloc();
    std::vector<std::uint8_t> output;
    output.reserve(input.size() * 2);
    for (const auto value : input) {
      output.push_back(static_cast<std::uint8_t>(alphabet[value >> 4]));
      output.push_back(static_cast<std::uint8_t>(alphabet[value & 0x0fU]));
    }
    return output;
  }
  if (encoding == kBase64Standard) return encodeBase64(input, false);
  if (encoding == kBase64Url) return encodeBase64(input, true);
  throw std::invalid_argument("unknown encoding");
}

std::vector<std::uint8_t> TextCodecCore::encodingDecode(
    std::int32_t encoding,
    const std::vector<std::uint8_t>& input) const {
  if (encoding == kHexLowercase || encoding == kHexUppercase) {
    if (input.size() % 2 != 0) throw std::invalid_argument("odd hex length");
    std::vector<std::uint8_t> output;
    output.reserve(input.size() / 2);
    for (std::size_t offset = 0; offset < input.size(); offset += 2) {
      output.push_back(static_cast<std::uint8_t>((hexValue(input[offset], encoding == kHexUppercase) << 4)
          | hexValue(input[offset + 1], encoding == kHexUppercase)));
    }
    return output;
  }
  if (encoding == kBase64Standard) return decodeBase64Standard(input);
  if (encoding == kBase64Url) return decodeBase64Url(input);
  throw std::invalid_argument("unknown encoding");
}


std::int32_t utf8Validate(
    const std::uint8_t* input, std::uint64_t inputLength, std::uint32_t flags) noexcept {
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  return invokeTextCodecCore([&](TextCodecCore& core) {
    core.utf8Validate(readCarrier(input, inputLength), flags);
    return OFSN_OK;
  });
}

std::int32_t utf8IsAscii(
    const std::uint8_t* input, std::uint64_t inputLength, std::int32_t* value) noexcept {
  if (invalidInput(input, inputLength) || value == nullptr) return OFSN_ERR_NULL_PTR;
  return invokeTextCodecCore([&](TextCodecCore& core) {
    const auto candidate = core.utf8IsAscii(readCarrier(input, inputLength));
    *value = candidate ? 1 : 0;
    return OFSN_OK;
  });
}

std::int32_t utf8GetCodePointCount(
    const std::uint8_t* input, std::uint64_t inputLength, std::uint64_t* value) noexcept {
  if (invalidInput(input, inputLength) || value == nullptr) return OFSN_ERR_NULL_PTR;
  return invokeTextCodecCore([&](TextCodecCore& core) {
    const auto candidate = core.utf8GetCodePointCount(readCarrier(input, inputLength));
    *value = candidate;
    return OFSN_OK;
  });
}

std::int32_t utf8DecodeNext(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint64_t offset, std::uint64_t* packed) noexcept {
  if (invalidInput(input, inputLength) || packed == nullptr) return OFSN_ERR_NULL_PTR;
  return invokeTextCodecCore([&](TextCodecCore& core) {
    const auto candidate = core.utf8DecodeNext(readCarrier(input, inputLength), offset);
    *packed = candidate.packed;
    return OFSN_OK;
  });
}

std::int32_t utf8EncodeCodePoint(
    std::uint32_t codePoint,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeTextCodecCore([&](TextCodecCore& core) {
    return writeCarrier(core.utf8EncodeCodePoint(codePoint), output, capacity, requiredLength);
  });
}

std::int32_t utf8Compare(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* value) noexcept {
  if (invalidInput(left, leftLength) || invalidInput(right, rightLength) || value == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  return invokeTextCodecCore([&](TextCodecCore& core) {
    const auto candidate = core.utf8Compare(readCarrier(left, leftLength), readCarrier(right, rightLength));
    *value = candidate;
    return OFSN_OK;
  });
}

std::int32_t encodingEncode(
    std::int32_t encoding, const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  return invokeTextCodecCore([&](TextCodecCore& core) {
    return writeCarrier(
        core.encodingEncode(encoding, readCarrier(input, inputLength)), output, capacity, requiredLength);
  });
}

std::int32_t encodingDecode(
    std::int32_t encoding, const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (invalidInput(input, inputLength)) return OFSN_ERR_NULL_PTR;
  return invokeTextCodecCore([&](TextCodecCore& core) {
    return writeCarrier(
        core.encodingDecode(encoding, readCarrier(input, inputLength)), output, capacity, requiredLength);
  });
}


// 清理本实例持有的全部 TextDecoderStream 与 TextEncoderStream 资源。
std::int32_t ownerCleanup() noexcept {
  textDecoderCleanupAll();
  invokeTextEncoderCleanupAll();
  return OFSN_OK;
}

}  // namespace ofsl::text_codec

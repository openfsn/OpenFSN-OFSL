// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// text_codec 增量核心实现：RFC 4648 Base32/Base32hex 与 RFC 3986 Percent-Encoding。

#include "text_codec_core.h"

#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>

namespace ofsl::text_codec {
namespace {

constexpr char kBase32StdAlphabet[33] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
constexpr char kBase32HexAlphabet[33] = "0123456789ABCDEFGHIJKLMNOPQRSTUV";
constexpr char kHexUpper[17] = "0123456789ABCDEF";

int decodeBase32Char(unsigned char ch, bool useHex) noexcept {
  if (ch >= 'a' && ch <= 'z') {
    ch = static_cast<unsigned char>(ch - ('a' - 'A'));
  }
  if (!useHex) {
    if (ch >= 'A' && ch <= 'Z') return static_cast<int>(ch - 'A');
    if (ch >= '2' && ch <= '7') return 26 + static_cast<int>(ch - '2');
    return -1;
  }
  if (ch >= '0' && ch <= '9') return static_cast<int>(ch - '0');
  if (ch >= 'A' && ch <= 'V') return 10 + static_cast<int>(ch - 'A');
  return -1;
}

int hexNibble(unsigned char ch) noexcept {
  if (ch >= '0' && ch <= '9') return static_cast<int>(ch - '0');
  if (ch >= 'A' && ch <= 'F') return 10 + static_cast<int>(ch - 'A');
  if (ch >= 'a' && ch <= 'f') return 10 + static_cast<int>(ch - 'a');
  return -1;
}

bool isRfc3986Unreserved(unsigned char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z')
      || (ch >= 'a' && ch <= 'z')
      || (ch >= '0' && ch <= '9')
      || ch == '-' || ch == '.' || ch == '_' || ch == '~';
}

bool isRfc3986Reserved(unsigned char ch) noexcept {
  switch (ch) {
    case ':': case '/': case '?': case '#': case '[': case ']': case '@':
    case '!': case '$': case '&': case '\'': case '(': case ')':
    case '*': case '+': case ',': case ';': case '=':
      return true;
    default:
      return false;
  }
}

bool shouldPassThroughPercent(unsigned char ch, bool componentMode) noexcept {
  if (isRfc3986Unreserved(ch)) return true;
  if (!componentMode && isRfc3986Reserved(ch)) return true;
  return false;
}

}  // namespace

std::int32_t base32Encode(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t useHexAlphabet,
    std::int32_t pad,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0U) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (inputLength == 0U) {
    *requiredLength = 0U;
    return OFSN_OK;
  }

  const std::uint64_t fullGroups = inputLength / 5ULL;
  const std::uint64_t rem = inputLength % 5ULL;
  std::uint64_t outBytes = 0U;
  if (!ofsl::runtime::l0::checked_mul_u64(fullGroups, 8ULL, &outBytes)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  std::uint64_t tailChars = 0U;
  if (rem != 0ULL) {
    if (pad != 0) {
      tailChars = 8ULL;
    } else {
      static constexpr std::uint64_t kUnpaddedTail[5] = {0ULL, 2ULL, 4ULL, 5ULL, 7ULL};
      tailChars = kUnpaddedTail[rem];
    }
  }
  if (!ofsl::runtime::l0::checked_add_u64(outBytes, tailChars, &outBytes)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  *requiredLength = outBytes;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < outBytes) return OFSN_ERR_BUFFER_TOO_SMALL;

  const char* alphabet = (useHexAlphabet != 0) ? kBase32HexAlphabet : kBase32StdAlphabet;
  std::size_t inPos = 0U;
  std::size_t outPos = 0U;
  const std::size_t fullBytes = static_cast<std::size_t>(fullGroups * 5ULL);
  while (inPos < fullBytes) {
    const std::uint64_t b0 = input[inPos];
    const std::uint64_t b1 = input[inPos + 1U];
    const std::uint64_t b2 = input[inPos + 2U];
    const std::uint64_t b3 = input[inPos + 3U];
    const std::uint64_t b4 = input[inPos + 4U];
    output[outPos++] = static_cast<std::uint8_t>(alphabet[(b0 >> 3U) & 0x1FU]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[((b0 & 0x07U) << 2U) | (b1 >> 6U)]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[(b1 >> 1U) & 0x1FU]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[((b1 & 0x01U) << 4U) | (b2 >> 4U)]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[((b2 & 0x0FU) << 1U) | (b3 >> 7U)]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[(b3 >> 2U) & 0x1FU]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[((b3 & 0x03U) << 3U) | (b4 >> 5U)]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[b4 & 0x1FU]);
    inPos += 5U;
  }

  if (rem != 0ULL) {
    const std::uint64_t b0 = input[inPos];
    const std::uint64_t b1 = rem > 1ULL ? input[inPos + 1U] : 0ULL;
    const std::uint64_t b2 = rem > 2ULL ? input[inPos + 2U] : 0ULL;
    const std::uint64_t b3 = rem > 3ULL ? input[inPos + 3U] : 0ULL;
    output[outPos++] = static_cast<std::uint8_t>(alphabet[(b0 >> 3U) & 0x1FU]);
    output[outPos++] = static_cast<std::uint8_t>(alphabet[((b0 & 0x07U) << 2U) | (b1 >> 6U)]);
    if (rem >= 2ULL) {
      output[outPos++] = static_cast<std::uint8_t>(alphabet[(b1 >> 1U) & 0x1FU]);
      output[outPos++] = static_cast<std::uint8_t>(alphabet[((b1 & 0x01U) << 4U) | (b2 >> 4U)]);
    }
    if (rem >= 3ULL) {
      output[outPos++] = static_cast<std::uint8_t>(alphabet[((b2 & 0x0FU) << 1U) | (b3 >> 7U)]);
    }
    if (rem >= 4ULL) {
      output[outPos++] = static_cast<std::uint8_t>(alphabet[(b3 >> 2U) & 0x1FU]);
      output[outPos++] = static_cast<std::uint8_t>(alphabet[(b3 & 0x03U) << 3U]);
    }
    if (pad != 0) {
      const std::size_t targetEnd = static_cast<std::size_t>(outBytes);
      while (outPos < targetEnd) {
        output[outPos++] = static_cast<std::uint8_t>('=');
      }
    }
  }
  return OFSN_OK;
}

std::int32_t base32Decode(
    const char* encoded,
    std::uint64_t encodedLength,
    std::int32_t useHexAlphabet,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (encoded == nullptr && encodedLength != 0U) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (encodedLength == 0U) {
    *requiredLength = 0U;
    return OFSN_OK;
  }

  const bool useHex = (useHexAlphabet != 0);
  const std::size_t totalLen = static_cast<std::size_t>(encodedLength);
  std::size_t padCount = 0U;
  while (padCount < totalLen && encoded[totalLen - 1U - padCount] == '=') {
    ++padCount;
  }
  if (padCount > 0U) {
    // 若使用 '=' 填充，总长必须是 8 的倍数且填充数仅限 1/3/4/6。
    if ((totalLen % 8U) != 0U
        || !(padCount == 1U || padCount == 3U || padCount == 4U || padCount == 6U)) {
      return OFSN_ERR_INVALID_ARG;
    }
  }
  const std::size_t dataLen = totalLen - padCount;
  const std::size_t rem = dataLen % 8U;
  if (rem == 1U || rem == 3U || rem == 6U) {
    return OFSN_ERR_INVALID_ARG;
  }

  // 全量严格预检字符与尾部 padding 零比特，确保 two-phase probe 即 fail-closed。
  for (std::size_t i = 0U; i < dataLen; ++i) {
    if (decodeBase32Char(static_cast<unsigned char>(encoded[i]), useHex) < 0) {
      return OFSN_ERR_INVALID_ARG;
    }
  }
  if (rem != 0U) {
    const int lastVal = decodeBase32Char(static_cast<unsigned char>(encoded[dataLen - 1U]), useHex);
    if (rem == 2U && (lastVal & 0x03) != 0) return OFSN_ERR_INVALID_ARG;
    if (rem == 4U && (lastVal & 0x0F) != 0) return OFSN_ERR_INVALID_ARG;
    if (rem == 5U && (lastVal & 0x01) != 0) return OFSN_ERR_INVALID_ARG;
    if (rem == 7U && (lastVal & 0x07) != 0) return OFSN_ERR_INVALID_ARG;
  }

  static constexpr std::size_t kTailBytes[8] = {0U, 0U, 1U, 0U, 2U, 3U, 0U, 4U};
  const std::uint64_t outBytes = static_cast<std::uint64_t>((dataLen / 8U) * 5U + kTailBytes[rem]);
  *requiredLength = outBytes;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < outBytes) return OFSN_ERR_BUFFER_TOO_SMALL;

  std::size_t inPos = 0U;
  std::size_t outPos = 0U;
  while (inPos + 8U <= dataLen) {
    std::uint64_t acc = 0U;
    for (std::size_t k = 0U; k < 8U; ++k) {
      const int v = decodeBase32Char(static_cast<unsigned char>(encoded[inPos + k]), useHex);
      acc = (acc << 5U) | static_cast<std::uint64_t>(v);
    }
    output[outPos++] = static_cast<std::uint8_t>((acc >> 32U) & 0xFFU);
    output[outPos++] = static_cast<std::uint8_t>((acc >> 24U) & 0xFFU);
    output[outPos++] = static_cast<std::uint8_t>((acc >> 16U) & 0xFFU);
    output[outPos++] = static_cast<std::uint8_t>((acc >> 8U) & 0xFFU);
    output[outPos++] = static_cast<std::uint8_t>(acc & 0xFFU);
    inPos += 8U;
  }

  if (rem != 0U) {
    std::uint64_t acc = 0U;
    std::uint32_t bits = 0U;
    for (std::size_t k = 0U; k < rem; ++k) {
      const int v = decodeBase32Char(static_cast<unsigned char>(encoded[inPos + k]), useHex);
      acc = (acc << 5U) | static_cast<std::uint64_t>(v);
      bits += 5U;
      if (bits >= 8U) {
        bits -= 8U;
        output[outPos++] = static_cast<std::uint8_t>((acc >> bits) & 0xFFU);
      }
    }
  }
  return OFSN_OK;
}

std::int32_t percentEncode(
    const char* input,
    std::uint64_t inputLength,
    std::int32_t componentMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0U) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;

  const bool comp = (componentMode != 0);
  const std::size_t n = static_cast<std::size_t>(inputLength);
  std::uint64_t outBytes = 0U;
  for (std::size_t i = 0U; i < n; ++i) {
    const unsigned char ch = static_cast<unsigned char>(input[i]);
    const std::uint64_t step = shouldPassThroughPercent(ch, comp) ? 1ULL : 3ULL;
    if (!ofsl::runtime::l0::checked_add_u64(outBytes, step, &outBytes)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }

  *requiredLength = outBytes;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < outBytes) return OFSN_ERR_BUFFER_TOO_SMALL;

  std::size_t outPos = 0U;
  for (std::size_t i = 0U; i < n; ++i) {
    const unsigned char ch = static_cast<unsigned char>(input[i]);
    if (shouldPassThroughPercent(ch, comp)) {
      output[outPos++] = ch;
    } else {
      output[outPos++] = static_cast<std::uint8_t>('%');
      output[outPos++] = static_cast<std::uint8_t>(kHexUpper[(ch >> 4U) & 0x0FU]);
      output[outPos++] = static_cast<std::uint8_t>(kHexUpper[ch & 0x0FU]);
    }
  }
  return OFSN_OK;
}

std::int32_t percentDecode(
    const char* encoded,
    std::uint64_t encodedLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (encoded == nullptr && encodedLength != 0U) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;

  const std::size_t n = static_cast<std::size_t>(encodedLength);
  std::size_t decodedLen = 0U;
  for (std::size_t i = 0U; i < n; ++i) {
    if (encoded[i] == '%') {
      if (i + 2U >= n) return OFSN_ERR_INVALID_ARG;
      const int hi = hexNibble(static_cast<unsigned char>(encoded[i + 1U]));
      const int lo = hexNibble(static_cast<unsigned char>(encoded[i + 2U]));
      if (hi < 0 || lo < 0) return OFSN_ERR_INVALID_ARG;
      i += 2U;
    }
    ++decodedLen;
  }

  // 先在临时缓冲解码并验证 UTF-8 合法性，保证 probe 阶段与真实解码语义完全一致。
  std::uint8_t* tempBuf = nullptr;
  if (decodedLen != 0U) {
    tempBuf = new (std::nothrow) std::uint8_t[decodedLen];
    if (tempBuf == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::size_t outPos = 0U;
    for (std::size_t i = 0U; i < n; ++i) {
      if (encoded[i] == '%') {
        const int hi = hexNibble(static_cast<unsigned char>(encoded[i + 1U]));
        const int lo = hexNibble(static_cast<unsigned char>(encoded[i + 2U]));
        tempBuf[outPos++] = static_cast<std::uint8_t>((hi << 4) | lo);
        i += 2U;
      } else {
        tempBuf[outPos++] = static_cast<std::uint8_t>(encoded[i]);
      }
    }
    if (!ofsl::runtime::is_valid_utf8(tempBuf, static_cast<std::uint64_t>(decodedLen))) {
      delete[] tempBuf;
      return OFSN_ERR_INVALID_ARG;
    }
  }

  *requiredLength = static_cast<std::uint64_t>(decodedLen);
  if (output == nullptr && capacity == 0U) {
    delete[] tempBuf;
    return OFSN_OK;
  }
  if (capacity < static_cast<std::uint64_t>(decodedLen)) {
    delete[] tempBuf;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (decodedLen != 0U) {
    std::memcpy(output, tempBuf, decodedLen);
  }
  delete[] tempBuf;
  return OFSN_OK;
}

}  // namespace ofsl::text_codec

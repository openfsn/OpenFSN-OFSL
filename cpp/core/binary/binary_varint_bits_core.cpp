// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// binary 单元增量核心实现：LEB128 无符号/ZigZag 有符号 Varint 与 MSB-first 位级读写。

#include "binary_core.h"

#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>

namespace ofsl::binary {
namespace {

std::int32_t writeTwoPhaseBytes(
    const std::uint8_t* data,
    std::size_t length,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  *requiredLength = static_cast<std::uint64_t>(length);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < static_cast<std::uint64_t>(length)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (length != 0U) std::memcpy(output, data, length);
  return OFSN_OK;
}

bool validateBitRange(
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount) noexcept {
  if (bitCount < 1U || bitCount > 64U) return false;
  std::uint64_t endBit = 0U;
  if (!ofsl::runtime::l0::checked_add_u64(
          static_cast<std::uint64_t>(bitOffset),
          static_cast<std::uint64_t>(bitCount),
          &endBit)) {
    return false;
  }
  const std::uint64_t maxSafeBytes = (std::numeric_limits<std::uint64_t>::max)() / 8ULL;
  if (inputLength > maxSafeBytes) return true;
  return endBit <= inputLength * 8ULL;
}

std::int32_t decodeUnsignedLeb128(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    VarintDecodeResult* result) noexcept {
  if (result == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0U) return OFSN_ERR_NULL_PTR;
  if (static_cast<std::uint64_t>(offset) >= inputLength) return OFSN_ERR_INVALID_ARG;

  std::uint64_t acc = 0U;
  std::uint32_t bytesRead = 0U;
  for (std::uint32_t i = 0U; i < 10U; ++i) {
    const std::uint64_t pos = static_cast<std::uint64_t>(offset) + static_cast<std::uint64_t>(i);
    if (pos >= inputLength) return OFSN_ERR_INVALID_ARG;
    const std::uint8_t byte = input[static_cast<std::size_t>(pos)];
    // 第 10 字节严禁存在续传位或超出第 64 位，彻底防御 64 位溢出与超长编码。
    if (i == 9U && byte > 0x01U) return OFSN_ERR_INVALID_ARG;
    acc |= static_cast<std::uint64_t>(byte & 0x7FU) << (i * 7U);
    bytesRead = i + 1U;
    if ((byte & 0x80U) == 0U) {
      if (offset > (std::numeric_limits<std::uint32_t>::max)() - bytesRead) {
        return OFSN_ERR_INVALID_ARG;
      }
      result->value = acc;
      result->bytesRead = bytesRead;
      result->nextOffset = offset + bytesRead;
      return OFSN_OK;
    }
  }
  return OFSN_ERR_INVALID_ARG;
}

}  // namespace

std::int32_t varintEncodeUnsigned(
    BinaryCore* context,
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  std::uint8_t encoded[10]{};
  std::size_t count = 0U;
  do {
    std::uint8_t byte = static_cast<std::uint8_t>(value & 0x7FU);
    value >>= 7U;
    if (value != 0U) byte |= 0x80U;
    encoded[count++] = byte;
  } while (value != 0U);
  return writeTwoPhaseBytes(encoded, count, output, capacity, requiredLength);
}

std::int32_t varintDecodeUnsigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    VarintDecodeResult* result) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  return decodeUnsignedLeb128(input, inputLength, offset, result);
}

std::int32_t varintEncodeSigned(
    BinaryCore* context,
    std::int64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  const std::uint64_t u = static_cast<std::uint64_t>(value);
  const std::uint64_t signMask = value < 0 ? ~UINT64_C(0) : UINT64_C(0);
  const std::uint64_t zigzag = (u << 1U) ^ signMask;
  return varintEncodeUnsigned(context, zigzag, output, capacity, requiredLength);
}

std::int32_t varintDecodeSigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    VarintSignedDecodeResult* result) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (result == nullptr) return OFSN_ERR_NULL_PTR;
  VarintDecodeResult unsignedRes{};
  const std::int32_t st = decodeUnsignedLeb128(input, inputLength, offset, &unsignedRes);
  if (st != OFSN_OK) return st;
  const std::uint64_t zz = unsignedRes.value;
  const std::uint64_t raw = (zz >> 1U) ^ (UINT64_C(0) - (zz & UINT64_C(1)));
  result->value = static_cast<std::int64_t>(raw);
  result->nextOffset = unsignedRes.nextOffset;
  result->bytesRead = unsignedRes.bytesRead;
  return OFSN_OK;
}

std::int32_t bitsReadUnsigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t* value) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0U) return OFSN_ERR_NULL_PTR;
  if (!validateBitRange(inputLength, bitOffset, bitCount)) return OFSN_ERR_INVALID_ARG;

  std::uint64_t acc = 0U;
  for (std::uint32_t i = 0U; i < bitCount; ++i) {
    const std::uint64_t bitPos = static_cast<std::uint64_t>(bitOffset) + static_cast<std::uint64_t>(i);
    const std::size_t byteIdx = static_cast<std::size_t>(bitPos >> 3U);
    const std::uint32_t shift = 7U - static_cast<std::uint32_t>(bitPos & 7ULL);
    const std::uint64_t bit = static_cast<std::uint64_t>((input[byteIdx] >> shift) & 1U);
    acc = (acc << 1U) | bit;
  }
  *value = acc;
  return OFSN_OK;
}

std::int32_t bitsWriteUnsigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0U) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (!validateBitRange(inputLength, bitOffset, bitCount)) return OFSN_ERR_INVALID_ARG;

  *requiredLength = inputLength;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < inputLength) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (inputLength != 0U && output != input) {
    std::memcpy(output, input, static_cast<std::size_t>(inputLength));
  }
  for (std::uint32_t i = 0U; i < bitCount; ++i) {
    const std::uint64_t bitPos = static_cast<std::uint64_t>(bitOffset) + static_cast<std::uint64_t>(i);
    const std::size_t byteIdx = static_cast<std::size_t>(bitPos >> 3U);
    const std::uint32_t bitShift = 7U - static_cast<std::uint32_t>(bitPos & 7ULL);
    const std::uint32_t valShift = bitCount - 1U - i;
    const std::uint8_t mask = static_cast<std::uint8_t>(1U << bitShift);
    if (((value >> valShift) & UINT64_C(1)) != 0U) {
      output[byteIdx] = static_cast<std::uint8_t>(output[byteIdx] | mask);
    } else {
      output[byteIdx] = static_cast<std::uint8_t>(output[byteIdx] & static_cast<std::uint8_t>(~mask));
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::binary

#ifndef OPENFSN_OFSL_CPP_CORE_BINARY_BINARY_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_BINARY_BINARY_CORE_H_

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/binary-contract-core

#include <cstdint>

namespace ofsl::binary {

// Core 保持无状态，资源所有权统一由生成的 C ABI 生命周期层管理。
class BinaryCore final {};

std::int32_t readNumeric(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t type,
    std::int32_t byteOrder,
    std::uint64_t* payload,
    std::uint64_t* nextOffset) noexcept;

std::int32_t writeNumeric(
    BinaryCore* context,
    std::int32_t type,
    std::uint64_t payload,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t inspectLengthPrefixedBytes(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint64_t* payloadOffset,
    std::uint64_t* payloadLength,
    std::uint64_t* nextOffset) noexcept;

std::int32_t readLengthPrefixedBytes(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t writeLengthPrefixedBytes(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t gzipCompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t gzipDecompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t deflateCompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t deflateDecompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t crc32(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept;

std::int32_t adler32(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept;

// C ABI 仅搬运 carrier；所有字节序和长度语义继续由 BinaryCore 唯一实现。
std::int32_t readNumeric(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t type,
    std::int32_t byteOrder,
    std::uint64_t* payload,
    std::uint64_t* nextOffset) noexcept;
std::int32_t writeNumeric(
    std::int32_t type,
    std::uint64_t payload,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t inspectLengthPrefixedBytes(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint64_t* payloadOffset,
    std::uint64_t* payloadLength,
    std::uint64_t* nextOffset) noexcept;
std::int32_t readLengthPrefixedBytes(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t writeLengthPrefixedBytes(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t gzipCompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t gzipDecompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t deflateCompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t deflateDecompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t crc32(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept;
std::int32_t adler32(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept;

// Varint (LEB128/ZigZag) 与 MSB-first 位级读写核心接口。
struct VarintDecodeResult final {
  std::uint64_t value = 0;
  std::uint32_t nextOffset = 0;
  std::uint32_t bytesRead = 0;
};

struct VarintSignedDecodeResult final {
  std::int64_t value = 0;
  std::uint32_t nextOffset = 0;
  std::uint32_t bytesRead = 0;
};

std::int32_t varintEncodeUnsigned(
    BinaryCore* context,
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t varintDecodeUnsigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    VarintDecodeResult* result) noexcept;
std::int32_t varintEncodeSigned(
    BinaryCore* context,
    std::int64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t varintDecodeSigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    VarintSignedDecodeResult* result) noexcept;
std::int32_t bitsReadUnsigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t* value) noexcept;
std::int32_t bitsWriteUnsigned(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t varintEncodeUnsigned(
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t varintDecodeUnsigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t varintEncodeSigned(
    std::int64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t varintDecodeSigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bitsReadUnsigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t* value) noexcept;
std::int32_t bitsWriteUnsigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

}  // namespace ofsl::binary

#endif

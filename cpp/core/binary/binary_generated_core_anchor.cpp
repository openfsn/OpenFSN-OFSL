#include "binary_core.h"

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/binary-contract-core
// WHY：该适配器只桥接唯一 Core 实现，不承载第二套语义。
namespace ofsl::binary {
namespace {

BinaryCore& generatedCore() noexcept {
  static BinaryCore core;
  return core;
}

}  // namespace

std::int32_t readNumeric(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t type,
    std::int32_t byteOrder,
    std::uint64_t* payload,
    std::uint64_t* nextOffset) noexcept {
  return readNumeric(&generatedCore(), input, inputLength, offset, type, byteOrder, payload, nextOffset);
}

std::int32_t writeNumeric(
    std::int32_t type,
    std::uint64_t payload,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return writeNumeric(&generatedCore(), type, payload, byteOrder, output, capacity, requiredLength);
}

std::int32_t inspectLengthPrefixedBytes(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint64_t* payloadOffset,
    std::uint64_t* payloadLength,
    std::uint64_t* nextOffset) noexcept {
  return inspectLengthPrefixedBytes(
      &generatedCore(), input, inputLength, offset, lengthType, byteOrder,
      payloadOffset, payloadLength, nextOffset);
}

std::int32_t readLengthPrefixedBytes(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return readLengthPrefixedBytes(
      &generatedCore(), input, inputLength, offset, lengthType, byteOrder,
      output, capacity, requiredLength);
}

std::int32_t writeLengthPrefixedBytes(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return writeLengthPrefixedBytes(
      &generatedCore(), input, inputLength, lengthType, byteOrder, output, capacity, requiredLength);
}

std::int32_t gzipCompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return gzipCompress(&generatedCore(), input, inputLength, level, output, capacity, requiredLength);
}

std::int32_t gzipDecompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return gzipDecompress(&generatedCore(), input, inputLength, maxOutputBytes, output, capacity, requiredLength);
}

std::int32_t deflateCompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return deflateCompress(&generatedCore(), input, inputLength, level, output, capacity, requiredLength);
}

std::int32_t deflateDecompress(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return deflateDecompress(&generatedCore(), input, inputLength, maxOutputBytes, output, capacity, requiredLength);
}

std::int32_t crc32(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept {
  return crc32(&generatedCore(), input, inputLength, seed, value);
}

std::int32_t adler32(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept {
  return adler32(&generatedCore(), input, inputLength, seed, value);
}

std::int32_t generatedCanonicalEncodeVarintDecodeResult(
    const VarintDecodeResult&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
std::int32_t generatedCanonicalEncodeVarintSignedDecodeResult(
    const VarintSignedDecodeResult&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

std::int32_t varintEncodeUnsigned(
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return varintEncodeUnsigned(&generatedCore(), value, output, capacity, requiredLength);
}

std::int32_t varintDecodeUnsigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  VarintDecodeResult decoded{};
  const auto status = varintDecodeUnsigned(&generatedCore(), input, inputLength, offset, &decoded);
  if (status != 0) return status;
  return generatedCanonicalEncodeVarintDecodeResult(decoded, output, capacity, requiredLength);
}

std::int32_t varintEncodeSigned(
    std::int64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return varintEncodeSigned(&generatedCore(), value, output, capacity, requiredLength);
}

std::int32_t varintDecodeSigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t offset,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  VarintSignedDecodeResult decoded{};
  const auto status = varintDecodeSigned(&generatedCore(), input, inputLength, offset, &decoded);
  if (status != 0) return status;
  return generatedCanonicalEncodeVarintSignedDecodeResult(decoded, output, capacity, requiredLength);
}

std::int32_t bitsReadUnsigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t* value) noexcept {
  return bitsReadUnsigned(&generatedCore(), input, inputLength, bitOffset, bitCount, value);
}

std::int32_t bitsWriteUnsigned(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t bitOffset,
    std::uint32_t bitCount,
    std::uint64_t value,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bitsWriteUnsigned(
      &generatedCore(), input, inputLength, bitOffset, bitCount, value, output, capacity, requiredLength);
}

}  // namespace ofsl::binary

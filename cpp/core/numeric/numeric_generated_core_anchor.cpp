#include "numeric_core.h"

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/numeric-core
// WHY：该适配器只桥接唯一 Core 实现，不承载第二套语义。
namespace ofsl::numeric {
namespace {

NumericCore& generatedCore() noexcept {
  static NumericCore core;
  return core;
}

}  // namespace

std::int32_t convert(
    std::int32_t sourceType,
    std::uint64_t sourcePayload,
    std::int32_t targetType,
    std::uint64_t* output) noexcept {
  return convert(&generatedCore(), sourceType, sourcePayload, targetType, output);
}

std::int32_t parse(
    const char* text,
    std::uint64_t length,
    std::int32_t type,
    std::uint32_t radix,
    std::uint64_t* output) noexcept {
  return parse(&generatedCore(), text, length, type, radix, output);
}

std::int32_t format(
    std::int32_t type,
    std::uint64_t payload,
    std::uint32_t radix,
    std::int32_t notation,
    std::uint32_t precision,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return format(&generatedCore(), type, payload, radix, notation, precision, output, capacity, requiredLength);
}

std::int32_t unary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept {
  return unary(&generatedCore(), operation, type, input, output);
}

std::int32_t binary(
    std::int32_t operation,
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* outputType,
    std::uint64_t* output) noexcept {
  return binary(&generatedCore(), operation, leftType, left, rightType, right, outputType, output);
}

std::int32_t compare(
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* order) noexcept {
  return compare(&generatedCore(), leftType, left, rightType, right, order);
}

std::int32_t clamp(
    std::int32_t type,
    std::uint64_t value,
    std::uint64_t minimum,
    std::uint64_t maximum,
    std::uint64_t* output) noexcept {
  return clamp(&generatedCore(), type, value, minimum, maximum, output);
}

std::int32_t bigIntParse(
    const char* text,
    std::uint64_t textLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntParse(&generatedCore(), text, textLength, radix, output, capacity, requiredLength);
}

std::int32_t bigIntFormat(
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntFormat(&generatedCore(), value, valueLength, radix, output, capacity, requiredLength);
}

std::int32_t bigIntCompare(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::int32_t* order) noexcept {
  return bigIntCompare(&generatedCore(), left, leftLength, right, rightLength, order);
}

std::int32_t bigIntAdd(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntAdd(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntSubtract(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntSubtract(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntMultiply(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntMultiply(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntDivide(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntDivide(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntModulo(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntModulo(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntPower(
    const char* base,
    std::uint64_t baseLength,
    const char* exponent,
    std::uint64_t exponentLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntPower(&generatedCore(), base, baseLength, exponent, exponentLength, output, capacity, requiredLength);
}

std::int32_t bigIntNegate(
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntNegate(&generatedCore(), value, valueLength, output, capacity, requiredLength);
}

std::int32_t bigIntAbs(
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntAbs(&generatedCore(), value, valueLength, output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseAnd(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntBitwiseAnd(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseOr(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntBitwiseOr(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseXor(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntBitwiseXor(&generatedCore(), left, leftLength, right, rightLength, output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseNot(
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntBitwiseNot(&generatedCore(), value, valueLength, output, capacity, requiredLength);
}

std::int32_t bigIntShiftLeft(
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntShiftLeft(&generatedCore(), value, valueLength, shift, output, capacity, requiredLength);
}

std::int32_t bigIntShiftRight(
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntShiftRight(&generatedCore(), value, valueLength, shift, output, capacity, requiredLength);
}

std::int32_t bigIntAsIntN(
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntAsIntN(&generatedCore(), bits, value, valueLength, output, capacity, requiredLength);
}

std::int32_t bigIntAsUintN(
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return bigIntAsUintN(&generatedCore(), bits, value, valueLength, output, capacity, requiredLength);
}

std::int32_t bigIntBitLength(
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t* bitLength) noexcept {
  return bigIntBitLength(&generatedCore(), value, valueLength, bitLength);
}

std::int32_t decimalNormalize(
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decimalNormalize(
      &generatedCore(), value, valueLength, precision, roundingMode, output, capacity, requiredLength);
}

std::int32_t decimalAdd(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decimalAdd(
      &generatedCore(), left, leftLength, right, rightLength, precision, roundingMode, output, capacity, requiredLength);
}

std::int32_t decimalSubtract(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decimalSubtract(
      &generatedCore(), left, leftLength, right, rightLength, precision, roundingMode, output, capacity, requiredLength);
}

std::int32_t decimalMultiply(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decimalMultiply(
      &generatedCore(), left, leftLength, right, rightLength, precision, roundingMode, output, capacity, requiredLength);
}

std::int32_t decimalDivide(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decimalDivide(
      &generatedCore(), left, leftLength, right, rightLength, precision, roundingMode, output, capacity, requiredLength);
}

std::int32_t decimalModulo(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decimalModulo(
      &generatedCore(), left, leftLength, right, rightLength, precision, roundingMode, output, capacity, requiredLength);
}

std::int32_t decimalCompare(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::int32_t* order) noexcept {
  return decimalCompare(&generatedCore(), left, leftLength, right, rightLength, order);
}

std::int32_t decimalQuantize(
    const char* value,
    std::uint64_t valueLength,
    std::int32_t scale,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decimalQuantize(
      &generatedCore(), value, valueLength, scale, roundingMode, output, capacity, requiredLength);
}

}  // namespace ofsl::numeric

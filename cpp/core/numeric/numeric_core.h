#ifndef OPENFSN_OFSL_CPP_CORE_NUMERIC_NUMERIC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NUMERIC_NUMERIC_CORE_H_

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/numeric-core

#include <cstdint>

namespace ofsl::numeric {

// Core 保持无状态，句柄仅承载统一 owner 生命周期而不复制数值状态。
class NumericCore final {};

std::int32_t validatePayload(
    NumericCore* context, std::int32_t type, std::uint64_t payload) noexcept;

std::int32_t convert(
    NumericCore* context,
    std::int32_t sourceType,
    std::uint64_t sourcePayload,
    std::int32_t targetType,
    std::uint64_t* output) noexcept;

std::int32_t unary(
    NumericCore* context,
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept;

std::int32_t binary(
    NumericCore* context,
    std::int32_t operation,
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* outputType,
    std::uint64_t* output) noexcept;

std::int32_t compare(
    NumericCore* context,
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* order) noexcept;

std::int32_t clamp(
    NumericCore* context,
    std::int32_t type,
    std::uint64_t value,
    std::uint64_t minimum,
    std::uint64_t maximum,
    std::uint64_t* output) noexcept;

std::int32_t parse(
    NumericCore* context,
    const char* text,
    std::uint64_t length,
    std::int32_t type,
    std::uint32_t radix,
    std::uint64_t* output) noexcept;

std::int32_t format(
    NumericCore* context,
    std::int32_t type,
    std::uint64_t payload,
    std::uint32_t radix,
    std::int32_t notation,
    std::uint32_t precision,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

// BigInt 有界 4096-bit 核心接口（按 2..36 进制、JS 二补码语义与硬上限执行）。
std::int32_t bigIntParse(
    NumericCore* context,
    const char* text,
    std::uint64_t textLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntFormat(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntCompare(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::int32_t* order) noexcept;
std::int32_t bigIntAdd(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntSubtract(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntMultiply(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntDivide(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntModulo(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntPower(
    NumericCore* context,
    const char* base,
    std::uint64_t baseLength,
    const char* exponent,
    std::uint64_t exponentLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntNegate(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntAbs(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseAnd(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseOr(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseXor(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseNot(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntShiftLeft(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntShiftRight(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntAsIntN(
    NumericCore* context,
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntAsUintN(
    NumericCore* context,
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitLength(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t* bitLength) noexcept;

// generatedCoreAnchor 仅承接已验证的 C carrier，数值语义仍只在同一 Core 中实现。
std::int32_t convert(
    std::int32_t sourceType,
    std::uint64_t sourcePayload,
    std::int32_t targetType,
    std::uint64_t* output) noexcept;
std::int32_t parse(
    const char* text,
    std::uint64_t length,
    std::int32_t type,
    std::uint32_t radix,
    std::uint64_t* output) noexcept;
std::int32_t format(
    std::int32_t type,
    std::uint64_t payload,
    std::uint32_t radix,
    std::int32_t notation,
    std::uint32_t precision,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t unary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept;
std::int32_t binary(
    std::int32_t operation,
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* outputType,
    std::uint64_t* output) noexcept;
std::int32_t compare(
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* order) noexcept;
std::int32_t clamp(
    std::int32_t type,
    std::uint64_t value,
    std::uint64_t minimum,
    std::uint64_t maximum,
    std::uint64_t* output) noexcept;
std::int32_t bigIntParse(
    const char* text,
    std::uint64_t textLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntFormat(
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntCompare(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::int32_t* order) noexcept;
std::int32_t bigIntAdd(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntSubtract(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntMultiply(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntDivide(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntModulo(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntPower(
    const char* base,
    std::uint64_t baseLength,
    const char* exponent,
    std::uint64_t exponentLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntNegate(
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntAbs(
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseAnd(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseOr(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseXor(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitwiseNot(
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntShiftLeft(
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntShiftRight(
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntAsIntN(
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntAsUintN(
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t bigIntBitLength(
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t* bitLength) noexcept;

// 有界十进制 Decimal 核心接口（prec <= 1024，|exp| <= 999999，支持 8 种金融舍入模式）。
std::int32_t decimalNormalize(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalAdd(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalSubtract(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalMultiply(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalDivide(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalModulo(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalCompare(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::int32_t* order) noexcept;
std::int32_t decimalQuantize(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::int32_t scale,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

std::int32_t decimalNormalize(
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalAdd(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalSubtract(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalMultiply(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalDivide(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalModulo(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint32_t precision,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
std::int32_t decimalCompare(
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::int32_t* order) noexcept;
std::int32_t decimalQuantize(
    const char* value,
    std::uint64_t valueLength,
    std::int32_t scale,
    std::int32_t roundingMode,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

}  // namespace ofsl::numeric

#endif

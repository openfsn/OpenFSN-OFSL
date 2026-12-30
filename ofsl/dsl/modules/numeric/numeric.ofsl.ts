// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/numeric-contract
/**
 * @ofsl.file.module ofsl.numeric
 * @ofsl.file.idlModule numeric
 * @ofsl.file.generated_core_anchor_namespace ofsl::numeric
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner numeric.NumericType
 */
export const enum Type {
  INT8 = 1,
  UINT8 = 2,
  INT16 = 3,
  UINT16 = 4,
  INT32 = 5,
  UINT32 = 6,
  INT64 = 7,
  UINT64 = 8,
  FLOAT32 = 9,
  FLOAT64 = 10,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner numeric.NumericOperation
 */
export const enum Operation {
  ADD = 1,
  SUBTRACT = 2,
  MULTIPLY = 3,
  DIVIDE = 4,
  MODULO = 5,
  NEGATE = 6,
  ABSOLUTE = 7,
  MINIMUM = 8,
  MAXIMUM = 9,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner numeric.NumericNotation
 */
export const enum Notation {
  SHORTEST = 1,
  FIXED = 2,
  SCIENTIFIC = 3,
}

/**
 * 任意精度十进制小数舍入模式枚举（对齐 IEEE 754-2008 与金融核算标准）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner numeric.DecimalRoundingMode
 */
export const enum DecimalRoundingMode {
  HALF_EVEN = 1,
  HALF_UP = 2,
  HALF_DOWN = 3,
  UP = 4,
  DOWN = 5,
  CEILING = 6,
  FLOOR = 7,
  HALF_ODD = 8,
}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Numeric {
/** @ofsl.out payload

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner numeric.NumericConversion
 * @ofsl.public_subject numeric
 * @ofsl.public_verb convert
 * @ofsl.c_symbol ofsn_numeric_convert
 * @ofsl.public_method convert
 * @ofsl.generated_core_anchor ofsl::numeric::convert
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract convert(sourceType: Type, sourcePayload: uint64, targetType: Type, payload: uint64): void;

/** @ofsl.out payload

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner numeric.NumericText
 * @ofsl.public_subject numeric
 * @ofsl.public_verb parse
 * @ofsl.c_symbol ofsn_numeric_parse
 * @ofsl.public_method parse
 * @ofsl.generated_core_anchor ofsl::numeric::parse
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract parse(text: string, targetType: Type, radix: uint32, payload: uint64): void;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.NumericText
   * @ofsl.public_subject numeric
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_numeric_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::numeric::format
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract format(type: Type, payload: uint64, radix: uint32, notation: Notation, precision: uint32): string;

/** @ofsl.out payload

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner numeric.NumericArithmetic
 * @ofsl.public_subject numeric_unary
 * @ofsl.public_verb execute
 * @ofsl.c_symbol ofsn_numeric_unary_execute
 * @ofsl.public_method unary
 * @ofsl.generated_core_anchor ofsl::numeric::unary
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract unary(operation: Operation, type: Type, valuePayload: uint64, payload: uint64): void;

/** @ofsl.out type, payload

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner numeric.NumericArithmetic
 * @ofsl.public_subject numeric_binary
 * @ofsl.public_verb execute
 * @ofsl.c_symbol ofsn_numeric_binary_execute
 * @ofsl.public_method binary
 * @ofsl.generated_core_anchor ofsl::numeric::binary
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract binary(
    operation: Operation,
    leftType: Type,
    leftPayload: uint64,
    rightType: Type,
    rightPayload: uint64,
    type: Type,
    payload: uint64,
  ): void;

/** @ofsl.out order

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner numeric.NumericComparison
 * @ofsl.public_subject numeric
 * @ofsl.public_verb compare
 * @ofsl.c_symbol ofsn_numeric_compare
 * @ofsl.public_method compare
 * @ofsl.generated_core_anchor ofsl::numeric::compare
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract compare(
    leftType: Type,
    leftPayload: uint64,
    rightType: Type,
    rightPayload: uint64,
    order: int32,
  ): void;

/** @ofsl.out payload

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner numeric.NumericArithmetic
 * @ofsl.public_subject numeric
 * @ofsl.public_verb clamp
 * @ofsl.c_symbol ofsn_numeric_clamp
 * @ofsl.public_method clamp
 * @ofsl.generated_core_anchor ofsl::numeric::clamp
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract clamp(
    type: Type,
    valuePayload: uint64,
    minimumPayload: uint64,
    maximumPayload: uint64,
    payload: uint64,
  ): void;

  /**
   * 按指定进制解析有符号大整数（支持 2..36 或 0 自动识别 0x/0o/0b 前缀），严格受 4096-bit 硬上限约束，返回规范十进制字符串。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_bigint_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntParse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntParse(text: string, radix: uint32): string;

  /**
   * 按指定进制（2..36）格式化有符号大整数，返回小写字符串（负值带 '-' 前缀），严格受 4096-bit 硬上限约束。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_bigint_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntFormat
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntFormat(value: string, radix: uint32): string;

  /**
   * 比较两个大整数的大小，返回 -1、0 或 1。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_bigint_compare
   * @ofsl.public_method compare
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntCompare
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntCompare(left: string, right: string): int32;

  /**
   * 计算两个大整数之和，结果超出 4096-bit 硬上限返回错误。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_bigint_add
   * @ofsl.public_method add
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntAdd
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntAdd(left: string, right: string): string;

  /**
   * 计算两个大整数之差，结果超出 4096-bit 硬上限返回错误。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint
   * @ofsl.public_verb subtract
   * @ofsl.c_symbol ofsn_bigint_subtract
   * @ofsl.public_method subtract
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntSubtract
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntSubtract(left: string, right: string): string;

  /**
   * 计算两个大整数之积，结果超出 4096-bit 硬上限返回错误。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_multiply
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_multiply_execute
   * @ofsl.public_method multiply
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntMultiply
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntMultiply(left: string, right: string): string;

  /**
   * 计算两个大整数的向零截断商（对齐 JS BigInt `/` 语义），除数为 0 返回错误。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_divide
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_divide_execute
   * @ofsl.public_method divide
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntDivide
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntDivide(left: string, right: string): string;

  /**
   * 计算两个大整数的余数（符号同被除数，对齐 JS BigInt `%` 语义），除数为 0 返回错误。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_modulo
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_modulo_execute
   * @ofsl.public_method modulo
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntModulo
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntModulo(left: string, right: string): string;

  /**
   * 计算大整数幂（对齐 JS BigInt `**` 语义，负指数或超 4096-bit 上限返回错误）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_power
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_power_execute
   * @ofsl.public_method power
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntPower
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntPower(base: string, exponent: string): string;

  /**
   * 计算大整数一元取反（`-value`）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_negate
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_negate_execute
   * @ofsl.public_method negate
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntNegate
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntNegate(value: string): string;

  /**
   * 计算大整数绝对值。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_abs
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_abs_execute
   * @ofsl.public_method abs
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntAbs
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntAbs(value: string): string;

  /**
   * 按无限宽二补码语义执行大整数按位与（`&`）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_bitwise_and
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_bitwise_and_execute
   * @ofsl.public_method bitwiseAnd
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntBitwiseAnd
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntBitwiseAnd(left: string, right: string): string;

  /**
   * 按无限宽二补码语义执行大整数按位或（`|`）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_bitwise_or
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_bitwise_or_execute
   * @ofsl.public_method bitwiseOr
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntBitwiseOr
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntBitwiseOr(left: string, right: string): string;

  /**
   * 按无限宽二补码语义执行大整数按位异或（`^`）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_bitwise_xor
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_bitwise_xor_execute
   * @ofsl.public_method bitwiseXor
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntBitwiseXor
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntBitwiseXor(left: string, right: string): string;

  /**
   * 按无限宽二补码语义执行大整数按位非（`~x === -(x + 1)`）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_bitwise_not
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_bitwise_not_execute
   * @ofsl.public_method bitwiseNot
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntBitwiseNot
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntBitwiseNot(value: string): string;

  /**
   * 按二补码语义执行大整数左移（支持负位移等同右移，受 4096-bit 硬上限约束）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_shift_left
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_shift_left_execute
   * @ofsl.public_method shiftLeft
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntShiftLeft
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntShiftLeft(value: string, shift: int64): string;

  /**
   * 按二补码算术语义执行大整数右移（支持负位移等同左移，受 4096-bit 硬上限约束）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_shift_right
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_bigint_shift_right_execute
   * @ofsl.public_method shiftRight
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntShiftRight
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntShiftRight(value: string, shift: int64): string;

  /**
   * 对齐 JS `BigInt.asIntN(bits, value)`（`bits` 范围 0..4096），将大整数截断为有符号 N 位整数。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_as_int_n
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_bigint_as_int_n_convert
   * @ofsl.public_method asIntN
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntAsIntN
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntAsIntN(bits: uint32, value: string): string;

  /**
   * 对齐 JS `BigInt.asUintN(bits, value)`（`bits` 范围 0..4096），将大整数截断为无符号 N 位整数。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_as_uint_n
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_bigint_as_uint_n_convert
   * @ofsl.public_method asUintN
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntAsUintN
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntAsUintN(bits: uint32, value: string): string;

  /**
   * 返回大整数绝对值占用的有效二进制位数（0 返回 0，不超过 4096）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.BigInt
   * @ofsl.public_subject bigint_bit_length
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_bigint_bit_length_get
   * @ofsl.public_method bitLength
   * @ofsl.generated_core_anchor ofsl::numeric::bigIntBitLength
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bigIntBitLength(value: string): uint32;

  /**
   * 规范化十进制字符串并按指定有效位精度（<= 1024）与舍入模式规约（指数绝对值 <= 999999）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_decimal_normalize
   * @ofsl.public_method normalize
   * @ofsl.generated_core_anchor ofsl::numeric::decimalNormalize
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalNormalize(
    value: string,
    precision: uint32,
    roundingMode: DecimalRoundingMode,
  ): string;

  /**
   * 计算两个任意精度十进制数之和，按指定精度（<= 1024）与舍入模式输出规范字符串。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_decimal_add
   * @ofsl.public_method add
   * @ofsl.generated_core_anchor ofsl::numeric::decimalAdd
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalAdd(
    left: string,
    right: string,
    precision: uint32,
    roundingMode: DecimalRoundingMode,
  ): string;

  /**
   * 计算两个任意精度十进制数之差，按指定精度（<= 1024）与舍入模式输出规范字符串。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal
   * @ofsl.public_verb subtract
   * @ofsl.c_symbol ofsn_decimal_subtract
   * @ofsl.public_method subtract
   * @ofsl.generated_core_anchor ofsl::numeric::decimalSubtract
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalSubtract(
    left: string,
    right: string,
    precision: uint32,
    roundingMode: DecimalRoundingMode,
  ): string;

  /**
   * 计算两个任意精度十进制数之积，按指定精度（<= 1024）与舍入模式输出规范字符串。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal_multiply
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_decimal_multiply_execute
   * @ofsl.public_method multiply
   * @ofsl.generated_core_anchor ofsl::numeric::decimalMultiply
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalMultiply(
    left: string,
    right: string,
    precision: uint32,
    roundingMode: DecimalRoundingMode,
  ): string;

  /**
   * 计算两个任意精度十进制数之商，除数为零返回错误。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal_divide
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_decimal_divide_execute
   * @ofsl.public_method divide
   * @ofsl.generated_core_anchor ofsl::numeric::decimalDivide
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalDivide(
    left: string,
    right: string,
    precision: uint32,
    roundingMode: DecimalRoundingMode,
  ): string;

  /**
   * 计算两个任意精度十进制数取模余数（符号与被除数一致），除数为零返回错误。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal_modulo
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_decimal_modulo_execute
   * @ofsl.public_method modulo
   * @ofsl.generated_core_anchor ofsl::numeric::decimalModulo
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalModulo(
    left: string,
    right: string,
    precision: uint32,
    roundingMode: DecimalRoundingMode,
  ): string;

  /**
   * 比较两个任意精度十进制数大小，返回 -1、0 或 1。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_decimal_compare
   * @ofsl.public_method compare
   * @ofsl.generated_core_anchor ofsl::numeric::decimalCompare
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalCompare(left: string, right: string): int32;

  /**
   * 按指定小数位标度（scale）与舍入模式对十进制数执行量化定点舍入。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner numeric.Decimal
   * @ofsl.public_subject decimal_quantize
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_decimal_quantize_convert
   * @ofsl.public_method quantize
   * @ofsl.generated_core_anchor ofsl::numeric::decimalQuantize
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decimalQuantize(
    value: string,
    scale: int32,
    roundingMode: DecimalRoundingMode,
  ): string;
}

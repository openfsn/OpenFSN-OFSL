// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/math-contract-core
/**
 * @ofsl.file.module ofsl.math
 * @ofsl.file.idlModule math
 * @ofsl.file.generated_core_anchor_namespace ofsl::math
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner math.MathType
 */
export const enum Type {
  FLOAT32 = 1,
  FLOAT64 = 2,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner math.MathOperation
 */
export const enum Operation {
  FLOOR = 1,
  CEILING = 2,
  TRUNCATE = 3,
  ROUND_TO_NEAREST_EVEN = 4,
  SQUARE_ROOT = 5,
}

/**
 * 确定性单目初等超越数学运算，由 Layer 0 ofsl_musl_libm 支撑并按 ECMA-262 归一特殊值。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner math.MathElementaryUnaryOperation
 */
export const enum ElementaryUnaryOperation {
  SIN = 1,
  COS = 2,
  TAN = 3,
  ASIN = 4,
  ACOS = 5,
  ATAN = 6,
  EXP = 7,
  EXPM1 = 8,
  LOG = 9,
  LOG1P = 10,
  LOG2 = 11,
  LOG10 = 12,
  CBRT = 13,
  SINH = 14,
  COSH = 15,
  TANH = 16,
  ASINH = 17,
  ACOSH = 18,
  ATANH = 19,
}

/**
 * 确定性双目初等超越数学运算，由 Layer 0 ofsl_musl_libm 支撑并按 ECMA-262 归一特殊值。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner math.MathElementaryBinaryOperation
 */
export const enum ElementaryBinaryOperation {
  ATAN2 = 1,
  POW = 2,
  HYPOT = 3,
}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Math {
/** @ofsl.out payload

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner math.Math
 * @ofsl.public_subject math_unary
 * @ofsl.public_verb execute
 * @ofsl.c_symbol ofsn_math_unary_execute
 * @ofsl.public_method unary
 * @ofsl.generated_core_anchor ofsl::math::unary
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract unary(operation: Operation, type: Type, valuePayload: uint64, payload: uint64): void;

  /**
   * 以 IEEE-754 位模式执行三端比特级一致的单目初等数学函数。
   *
   * @ofsl.out payload
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner math.Math
   * @ofsl.public_subject math_elementary_unary
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_math_elementary_unary_execute
   * @ofsl.public_method elementaryUnary
   * @ofsl.generated_core_anchor ofsl::math::elementaryUnary
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract elementaryUnary(operation: ElementaryUnaryOperation, type: Type, valuePayload: uint64, payload: uint64): void;

  /**
   * 以 IEEE-754 位模式执行三端比特级一致的双目初等数学函数。
   *
   * @ofsl.out payload
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner math.Math
   * @ofsl.public_subject math_elementary_binary
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_math_elementary_binary_execute
   * @ofsl.public_method elementaryBinary
   * @ofsl.generated_core_anchor ofsl::math::elementaryBinary
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract elementaryBinary(operation: ElementaryBinaryOperation, type: Type, leftPayload: uint64, rightPayload: uint64, payload: uint64): void;
}

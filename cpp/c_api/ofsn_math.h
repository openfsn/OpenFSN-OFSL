/* 由 OFSL Generator 自动生成的 math 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for math. */
#ifndef OFSN_MATH_H
#define OFSN_MATH_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_math_elementary_binary_operation_t;
#define OFSN_MATH_ELEMENTARY_BINARY_OPERATION_ATAN2 (1)
#define OFSN_MATH_ELEMENTARY_BINARY_OPERATION_POW (2)
#define OFSN_MATH_ELEMENTARY_BINARY_OPERATION_HYPOT (3)


typedef int32_t ofsn_math_elementary_unary_operation_t;
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_SIN (1)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_COS (2)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_TAN (3)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_ASIN (4)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_ACOS (5)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_ATAN (6)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_EXP (7)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_EXPM1 (8)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_LOG (9)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_LOG1P (10)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_LOG2 (11)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_LOG10 (12)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_CBRT (13)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_SINH (14)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_COSH (15)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_TANH (16)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_ASINH (17)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_ACOSH (18)
#define OFSN_MATH_ELEMENTARY_UNARY_OPERATION_ATANH (19)


typedef int32_t ofsn_math_operation_t;
#define OFSN_MATH_OPERATION_FLOOR (1)
#define OFSN_MATH_OPERATION_CEILING (2)
#define OFSN_MATH_OPERATION_TRUNCATE (3)
#define OFSN_MATH_OPERATION_ROUND_TO_NEAREST_EVEN (4)
#define OFSN_MATH_OPERATION_SQUARE_ROOT (5)


typedef int32_t ofsn_math_type_t;
#define OFSN_MATH_TYPE_FLOAT32 (1)
#define OFSN_MATH_TYPE_FLOAT64 (2)





ofsn_status_t ofsn_math_unary_execute(ofsn_math_operation_t operation, ofsn_math_type_t type, uint64_t value_payload, uint64_t* out_payload);

ofsn_status_t ofsn_math_elementary_unary_execute(ofsn_math_elementary_unary_operation_t operation, ofsn_math_type_t type, uint64_t value_payload, uint64_t* out_payload);

ofsn_status_t ofsn_math_elementary_binary_execute(ofsn_math_elementary_binary_operation_t operation, ofsn_math_type_t type, uint64_t left_payload, uint64_t right_payload, uint64_t* out_payload);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_MATH_H */

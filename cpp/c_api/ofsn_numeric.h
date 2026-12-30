/* 由 OFSL Generator 自动生成的 numeric 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for numeric. */
#ifndef OFSN_NUMERIC_H
#define OFSN_NUMERIC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_numeric_decimal_rounding_mode_t;
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN (1)
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_UP (2)
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_DOWN (3)
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_UP (4)
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_DOWN (5)
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_CEILING (6)
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_FLOOR (7)
#define OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_ODD (8)


typedef int32_t ofsn_numeric_notation_t;
#define OFSN_NUMERIC_NOTATION_SHORTEST (1)
#define OFSN_NUMERIC_NOTATION_FIXED (2)
#define OFSN_NUMERIC_NOTATION_SCIENTIFIC (3)


typedef int32_t ofsn_numeric_operation_t;
#define OFSN_NUMERIC_OPERATION_ADD (1)
#define OFSN_NUMERIC_OPERATION_SUBTRACT (2)
#define OFSN_NUMERIC_OPERATION_MULTIPLY (3)
#define OFSN_NUMERIC_OPERATION_DIVIDE (4)
#define OFSN_NUMERIC_OPERATION_MODULO (5)
#define OFSN_NUMERIC_OPERATION_NEGATE (6)
#define OFSN_NUMERIC_OPERATION_ABSOLUTE (7)
#define OFSN_NUMERIC_OPERATION_MINIMUM (8)
#define OFSN_NUMERIC_OPERATION_MAXIMUM (9)


typedef int32_t ofsn_numeric_type_t;
#define OFSN_NUMERIC_TYPE_INT8 (1)
#define OFSN_NUMERIC_TYPE_UINT8 (2)
#define OFSN_NUMERIC_TYPE_INT16 (3)
#define OFSN_NUMERIC_TYPE_UINT16 (4)
#define OFSN_NUMERIC_TYPE_INT32 (5)
#define OFSN_NUMERIC_TYPE_UINT32 (6)
#define OFSN_NUMERIC_TYPE_INT64 (7)
#define OFSN_NUMERIC_TYPE_UINT64 (8)
#define OFSN_NUMERIC_TYPE_FLOAT32 (9)
#define OFSN_NUMERIC_TYPE_FLOAT64 (10)





ofsn_status_t ofsn_numeric_convert(ofsn_numeric_type_t source_type, uint64_t source_payload, ofsn_numeric_type_t target_type, uint64_t* out_payload);

ofsn_status_t ofsn_numeric_parse(const char* text, uint64_t text_len, ofsn_numeric_type_t target_type, uint32_t radix, uint64_t* out_payload);

ofsn_status_t ofsn_numeric_format(ofsn_numeric_type_t type, uint64_t payload, uint32_t radix, ofsn_numeric_notation_t notation, uint32_t precision, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_numeric_unary_execute(ofsn_numeric_operation_t operation, ofsn_numeric_type_t type, uint64_t value_payload, uint64_t* out_payload);

ofsn_status_t ofsn_numeric_binary_execute(ofsn_numeric_operation_t operation, ofsn_numeric_type_t left_type, uint64_t left_payload, ofsn_numeric_type_t right_type, uint64_t right_payload, ofsn_numeric_type_t* out_type, uint64_t* out_payload);

ofsn_status_t ofsn_numeric_compare(ofsn_numeric_type_t left_type, uint64_t left_payload, ofsn_numeric_type_t right_type, uint64_t right_payload, int32_t* out_order);

ofsn_status_t ofsn_numeric_clamp(ofsn_numeric_type_t type, uint64_t value_payload, uint64_t minimum_payload, uint64_t maximum_payload, uint64_t* out_payload);

ofsn_status_t ofsn_bigint_parse(const char* text, uint64_t text_len, uint32_t radix, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_format(const char* value, uint64_t value_len, uint32_t radix, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_compare(const char* left, uint64_t left_len, const char* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_bigint_add(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_subtract(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_multiply_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_divide_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_modulo_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_power_execute(const char* base, uint64_t base_len, const char* exponent, uint64_t exponent_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_negate_execute(const char* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_abs_execute(const char* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_bitwise_and_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_bitwise_or_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_bitwise_xor_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_bitwise_not_execute(const char* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_shift_left_execute(const char* value, uint64_t value_len, int64_t shift, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_shift_right_execute(const char* value, uint64_t value_len, int64_t shift, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_as_int_n_convert(uint32_t bits, const char* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_as_uint_n_convert(uint32_t bits, const char* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bigint_bit_length_get(const char* value, uint64_t value_len, uint32_t* out_value);

ofsn_status_t ofsn_decimal_normalize(const char* value, uint64_t value_len, uint32_t precision, ofsn_numeric_decimal_rounding_mode_t rounding_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_decimal_add(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint32_t precision, ofsn_numeric_decimal_rounding_mode_t rounding_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_decimal_subtract(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint32_t precision, ofsn_numeric_decimal_rounding_mode_t rounding_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_decimal_multiply_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint32_t precision, ofsn_numeric_decimal_rounding_mode_t rounding_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_decimal_divide_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint32_t precision, ofsn_numeric_decimal_rounding_mode_t rounding_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_decimal_modulo_execute(const char* left, uint64_t left_len, const char* right, uint64_t right_len, uint32_t precision, ofsn_numeric_decimal_rounding_mode_t rounding_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_decimal_compare(const char* left, uint64_t left_len, const char* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_decimal_quantize_convert(const char* value, uint64_t value_len, int32_t scale, ofsn_numeric_decimal_rounding_mode_t rounding_mode, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_NUMERIC_H */

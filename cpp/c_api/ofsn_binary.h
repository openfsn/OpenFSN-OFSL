/* 由 OFSL Generator 自动生成的 binary 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for binary. */
#ifndef OFSN_BINARY_H
#define OFSN_BINARY_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_binary_byte_order_t;
#define OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN (1)
#define OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN (2)


typedef int32_t ofsn_binary_type_t;
#define OFSN_BINARY_TYPE_INT8 (1)
#define OFSN_BINARY_TYPE_UINT8 (2)
#define OFSN_BINARY_TYPE_INT16 (3)
#define OFSN_BINARY_TYPE_UINT16 (4)
#define OFSN_BINARY_TYPE_INT32 (5)
#define OFSN_BINARY_TYPE_UINT32 (6)
#define OFSN_BINARY_TYPE_INT64 (7)
#define OFSN_BINARY_TYPE_UINT64 (8)
#define OFSN_BINARY_TYPE_FLOAT32 (9)
#define OFSN_BINARY_TYPE_FLOAT64 (10)





ofsn_status_t ofsn_binary_numeric_read(const uint8_t* input, uint64_t input_len, uint64_t offset, ofsn_binary_type_t type, ofsn_binary_byte_order_t byte_order, uint64_t* out_payload, uint64_t* out_next_offset);

ofsn_status_t ofsn_binary_numeric_write(ofsn_binary_type_t type, uint64_t payload, ofsn_binary_byte_order_t byte_order, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_length_prefixed_bytes_layout_get(const uint8_t* input, uint64_t input_len, uint64_t offset, ofsn_binary_type_t length_type, ofsn_binary_byte_order_t byte_order, uint64_t* out_payload_offset, uint64_t* out_payload_length, uint64_t* out_next_offset);

ofsn_status_t ofsn_binary_length_prefixed_bytes_read(const uint8_t* input, uint64_t input_len, uint64_t offset, ofsn_binary_type_t length_type, ofsn_binary_byte_order_t byte_order, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_length_prefixed_bytes_write(const uint8_t* input, uint64_t input_len, ofsn_binary_type_t length_type, ofsn_binary_byte_order_t byte_order, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_gzip_encode(const uint8_t* input, uint64_t input_len, int32_t level, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_gzip_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_deflate_encode(const uint8_t* input, uint64_t input_len, int32_t level, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_deflate_decode(const uint8_t* input, uint64_t input_len, uint64_t max_output_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_crc32_derive(const uint8_t* input, uint64_t input_len, uint32_t seed, uint32_t* out_value);

ofsn_status_t ofsn_binary_adler32_derive(const uint8_t* input, uint64_t input_len, uint32_t seed, uint32_t* out_value);

ofsn_status_t ofsn_binary_varint_unsigned_encode(uint64_t value, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_varint_unsigned_decode(const uint8_t* input, uint64_t input_len, uint32_t offset, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_varint_signed_encode(int64_t value, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_varint_signed_decode(const uint8_t* input, uint64_t input_len, uint32_t offset, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_binary_bits_read(const uint8_t* input, uint64_t input_len, uint32_t bit_offset, uint32_t bit_count, uint64_t* out_value);

ofsn_status_t ofsn_binary_bits_write(const uint8_t* input, uint64_t input_len, uint32_t bit_offset, uint32_t bit_count, uint64_t value, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_BINARY_H */

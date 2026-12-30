/* 由 OFSL Generator 自动生成的 memory_buffer 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for memory_buffer. */
#ifndef OFSN_MEMORY_BUFFER_H
#define OFSN_MEMORY_BUFFER_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_memory_buffer ofsn_memory_buffer_t;





ofsn_status_t ofsn_memory_bytes_copy(const uint8_t* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_bytes_move(const uint8_t* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_bytes_fill(uint64_t length, uint32_t value, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_bytes_compare(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_memory_bytes_equal(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_memory_bytes_find(const uint8_t* input, uint64_t input_len, const uint8_t* needle, uint64_t needle_len, uint64_t start_offset, int32_t* out_found, uint64_t* out_offset);

ofsn_status_t ofsn_memory_bytes_secure_clear(uint64_t length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_buffer_create(uint64_t max_size, ofsn_memory_buffer_t** out_handle);

ofsn_status_t ofsn_memory_buffer_copy_create(const uint8_t* input, uint64_t input_len, uint64_t max_size, ofsn_memory_buffer_t** out_handle);

ofsn_status_t ofsn_memory_buffer_destroy(ofsn_memory_buffer_t* buffer);

ofsn_status_t ofsn_memory_buffer_size_get(ofsn_memory_buffer_t* buffer, uint64_t* out_value);

ofsn_status_t ofsn_memory_buffer_capacity_get(ofsn_memory_buffer_t* buffer, uint64_t* out_value);

ofsn_status_t ofsn_memory_buffer_max_size_get(ofsn_memory_buffer_t* buffer, uint64_t* out_value);

ofsn_status_t ofsn_memory_buffer_clear(ofsn_memory_buffer_t* buffer);

ofsn_status_t ofsn_memory_buffer_reserve(ofsn_memory_buffer_t* buffer, uint64_t capacity);

ofsn_status_t ofsn_memory_buffer_resize(ofsn_memory_buffer_t* buffer, uint64_t size, uint32_t fill);

ofsn_status_t ofsn_memory_buffer_set(ofsn_memory_buffer_t* buffer, const uint8_t* input, uint64_t input_len);

ofsn_status_t ofsn_memory_buffer_append(ofsn_memory_buffer_t* buffer, const uint8_t* input, uint64_t input_len);

ofsn_status_t ofsn_memory_buffer_insert(ofsn_memory_buffer_t* buffer, uint64_t offset, const uint8_t* input, uint64_t input_len);

ofsn_status_t ofsn_memory_buffer_erase(ofsn_memory_buffer_t* buffer, uint64_t offset, uint64_t length);

ofsn_status_t ofsn_memory_buffer_read(ofsn_memory_buffer_t* buffer, uint64_t offset, uint64_t requested_length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_memory_buffer_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_MEMORY_BUFFER_H */

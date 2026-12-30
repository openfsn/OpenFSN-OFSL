/* 由 OFSL Generator 自动生成的 regexp 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for regexp. */
#ifndef OFSN_REGEXP_H
#define OFSN_REGEXP_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_regexp ofsn_regexp_t;



#define OFSN_REGEXP_ERR_INVALID_PATTERN (-22001)

#define OFSN_REGEXP_ERR_INVALID_FLAGS (-22002)

#define OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED (-22004)

#define OFSN_REGEXP_ERR_DEPTH_LIMIT_EXCEEDED (-22005)

#define OFSN_REGEXP_ERR_HEAP_LIMIT_EXCEEDED (-22006)

#define OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED (-22007)



ofsn_status_t ofsn_regexp_create(const char* pattern, uint64_t pattern_len, const char* flags, uint64_t flags_len, const uint8_t* options, uint64_t options_len, ofsn_regexp_t** out_handle);

ofsn_status_t ofsn_regexp_destroy(ofsn_regexp_t* handle);

ofsn_status_t ofsn_regexp_owner_cleanup(void);

ofsn_status_t ofsn_regexp_match_exists(ofsn_regexp_t* handle, const char* input, uint64_t input_len, const uint8_t* start_utf16_index, uint64_t start_utf16_index_len, int32_t* out_value);

ofsn_status_t ofsn_regexp_match_find(ofsn_regexp_t* handle, const char* input, uint64_t input_len, const uint8_t* start_utf16_index, uint64_t start_utf16_index_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_regexp_match_list(ofsn_regexp_t* handle, const char* input, uint64_t input_len, const uint8_t* start_utf16_index, uint64_t start_utf16_index_len, const uint8_t* max_matches, uint64_t max_matches_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_regexp_index_find(ofsn_regexp_t* handle, const char* input, uint64_t input_len, int32_t* out_value);

ofsn_status_t ofsn_regexp_replace_apply(ofsn_regexp_t* handle, const char* input, uint64_t input_len, const char* replacement, uint64_t replacement_len, int32_t replace_all, const uint8_t* start_utf16_index, uint64_t start_utf16_index_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_regexp_split_apply(ofsn_regexp_t* handle, const char* input, uint64_t input_len, const uint8_t* limit, uint64_t limit_len, const uint8_t* start_utf16_index, uint64_t start_utf16_index_len, const uint8_t* max_items, uint64_t max_items_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_regexp_literal_format(const char* literal, uint64_t literal_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_REGEXP_H */

/* 由 OFSL Generator 自动生成的 json 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for json. */
#ifndef OFSN_JSON_H
#define OFSN_JSON_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif







ofsn_status_t ofsn_collections_json_validate(const uint8_t* input, uint64_t input_len, uint32_t max_depth, uint64_t max_nodes, uint64_t max_bytes, int32_t* out_value);

ofsn_status_t ofsn_collections_json_normalize(const uint8_t* input, uint64_t input_len, uint32_t max_depth, uint64_t max_nodes, uint64_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_json_format(const uint8_t* input, uint64_t input_len, uint8_t indent_spaces, uint32_t max_depth, uint64_t max_nodes, uint64_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_json_pointer_get(const uint8_t* document, uint64_t document_len, const char* pointer, uint64_t pointer_len, uint32_t max_depth, uint64_t max_nodes, uint64_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_json_pointer_exists(const uint8_t* document, uint64_t document_len, const char* pointer, uint64_t pointer_len, uint32_t max_depth, uint64_t max_nodes, uint64_t max_bytes, int32_t* out_value);

ofsn_status_t ofsn_collections_json_patch_apply(const uint8_t* document, uint64_t document_len, const uint8_t* patch, uint64_t patch_len, uint32_t max_depth, uint64_t max_nodes, uint64_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_JSON_H */

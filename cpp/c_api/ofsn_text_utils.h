/* 由 OFSL Generator 自动生成的 text_utils 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for text_utils. */
#ifndef OFSN_TEXT_UTILS_H
#define OFSN_TEXT_UTILS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_TEXT_UTILS_ERR_INVALID_FORMAT (-50001)

#define OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED (-50002)

#define OFSN_TEXT_UTILS_ERR_CANCELLED (-50003)

#define OFSN_TEXT_UTILS_ERR_INVALID_SEMVER (-50004)

#define OFSN_TEXT_UTILS_ERR_INVALID_ARGS (-50005)



ofsn_status_t ofsn_text_template_format(const char* pattern, uint64_t pattern_len, const uint8_t* args, uint64_t args_len, uint32_t max_width, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_text_diff_compare(const char* before_text, uint64_t before_text_len, const char* after_text, uint64_t after_text_len, uint64_t cancel_token_id, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_text_semver_parse(const char* version_text, uint64_t version_text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_text_semver_compare(const char* left, uint64_t left_len, const char* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_text_semver_validate(const char* version_text, uint64_t version_text_len, const char* range_expr, uint64_t range_expr_len, int32_t* out_value);

ofsn_status_t ofsn_text_cli_args_parse(const uint8_t* args, uint64_t args_len, const char* spec_json, uint64_t spec_json_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_TEXT_UTILS_H */

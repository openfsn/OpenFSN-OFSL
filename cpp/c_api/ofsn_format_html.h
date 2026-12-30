/* 由 OFSL Generator 自动生成的 format_html 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for format_html. */
#ifndef OFSN_FORMAT_HTML_H
#define OFSN_FORMAT_HTML_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FORMAT_HTML_ERR_HTML_DEPTH_EXCEEDED (-58001)

#define OFSN_FORMAT_HTML_ERR_HTML_NODE_LIMIT_EXCEEDED (-58002)

#define OFSN_FORMAT_HTML_ERR_HTML_INPUT_LIMIT_EXCEEDED (-58003)

#define OFSN_FORMAT_HTML_ERR_HTML_UNSAFE_CONTENT (-58004)

#define OFSN_FORMAT_HTML_ERR_HTML_INVALID_OPTIONS (-58005)



ofsn_status_t ofsn_format_html_normalize(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_html_text_decode(const char* input, uint64_t input_len, const uint8_t* max_output_bytes, uint64_t max_output_bytes_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_html_validate(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FORMAT_HTML_H */

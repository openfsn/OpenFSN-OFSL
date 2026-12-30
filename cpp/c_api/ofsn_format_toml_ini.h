/* 由 OFSL Generator 自动生成的 format_toml_ini 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for format_toml_ini. */
#ifndef OFSN_FORMAT_TOML_INI_H
#define OFSN_FORMAT_TOML_INI_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR (-59001)

#define OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY (-59002)

#define OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED (-59003)

#define OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED (-59004)

#define OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR (-59005)

#define OFSN_FORMAT_TOML_INI_ERR_INI_DUPLICATE_KEY (-59006)

#define OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN (-59007)



ofsn_status_t ofsn_format_toml_parse(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_toml_format(const char* document_json, uint64_t document_json_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_toml_validate(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_ini_parse(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_ini_format(const char* document_json, uint64_t document_json_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_ini_validate(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FORMAT_TOML_INI_H */

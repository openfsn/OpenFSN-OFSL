/* 由 OFSL Generator 自动生成的 format_csv 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for format_csv. */
#ifndef OFSN_FORMAT_CSV_H
#define OFSN_FORMAT_CSV_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR (-56001)

#define OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED (-56002)

#define OFSN_FORMAT_CSV_ERR_CSV_INVALID_UTF8 (-56003)

#define OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS (-56004)



ofsn_status_t ofsn_format_csv_parse(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_csv_format(const char* rows_json, uint64_t rows_json_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_csv_validate(const char* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_csv_formula_normalize(const char* cell, uint64_t cell_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FORMAT_CSV_H */

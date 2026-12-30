/* 由 OFSL Generator 自动生成的 uri 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for uri. */
#ifndef OFSN_URI_H
#define OFSN_URI_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_URI_ERR_INVALID_PATH (-21001)

#define OFSN_URI_ERR_INVALID_FILE_URI (-21002)

#define OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED (-21003)



ofsn_status_t ofsn_uri_parse(const char* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_uri_format(const uint8_t* reference, uint64_t reference_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_uri_resolve(const char* base, uint64_t base_len, const char* reference, uint64_t reference_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_uri_normalize(const char* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_url_parse(const char* input, uint64_t input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_url_format(const uint8_t* parts, uint64_t parts_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_form_query_parse(const char* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_form_query_format(const uint8_t* entries, uint64_t entries_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_normalize(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_join(const uint8_t* paths, uint64_t paths_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_dirname_query(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_basename_query(const char* path, uint64_t path_len, const uint8_t* suffix, uint64_t suffix_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_extname_query(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_absolute_query(const char* path, uint64_t path_len, int32_t* out_value);

ofsn_status_t ofsn_posix_path_relative_convert(const char* from, uint64_t from_len, const char* to, uint64_t to_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_parse(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_format(const uint8_t* parsed, uint64_t parsed_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_file_uri_convert(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_posix_path_from_file_uri_convert(const char* uri, uint64_t uri_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_normalize(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_join(const uint8_t* paths, uint64_t paths_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_dirname_query(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_basename_query(const char* path, uint64_t path_len, const uint8_t* suffix, uint64_t suffix_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_extname_query(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_absolute_query(const char* path, uint64_t path_len, int32_t* out_value);

ofsn_status_t ofsn_win32_path_relative_convert(const char* from, uint64_t from_len, const char* to, uint64_t to_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_parse(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_format(const uint8_t* parsed, uint64_t parsed_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_file_uri_convert(const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_win32_path_from_file_uri_convert(const char* uri, uint64_t uri_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_URI_H */

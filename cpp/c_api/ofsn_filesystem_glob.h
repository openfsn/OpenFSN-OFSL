/* 由 OFSL Generator 自动生成的 filesystem_glob 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for filesystem_glob. */
#ifndef OFSN_FILESYSTEM_GLOB_H
#define OFSN_FILESYSTEM_GLOB_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FILESYSTEM_GLOB_ERR_INVALID_PATTERN (-53001)

#define OFSN_FILESYSTEM_GLOB_ERR_LIMIT_EXCEEDED (-53002)

#define OFSN_FILESYSTEM_GLOB_ERR_IO_ERROR (-53003)



ofsn_status_t ofsn_filesystem_glob_validate(const char* pattern, uint64_t pattern_len, const char* path_text, uint64_t path_text_len, int32_t case_sensitive, int32_t* out_value);

ofsn_status_t ofsn_filesystem_glob_find(const char* pattern, uint64_t pattern_len, const uint8_t* candidates, uint64_t candidates_len, int32_t case_sensitive, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_filesystem_glob_directory_list(const ofsn_context_t* context, const char* base_dir, uint64_t base_dir_len, const char* pattern, uint64_t pattern_len, uint32_t max_depth, uint32_t max_entries, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FILESYSTEM_GLOB_H */

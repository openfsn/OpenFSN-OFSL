/* 由 OFSL Generator 自动生成的 filesystem_meta 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for filesystem_meta. */
#ifndef OFSN_FILESYSTEM_META_H
#define OFSN_FILESYSTEM_META_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FILESYSTEM_META_ERR_NOT_FOUND (-34001)

#define OFSN_FILESYSTEM_META_ERR_ACCESS_DENIED (-34003)

#define OFSN_FILESYSTEM_META_ERR_IO_FAILED (-34008)

#define OFSN_FILESYSTEM_META_ERR_OPEN_NOT_FOUND (-34033)

#define OFSN_FILESYSTEM_META_ERR_OPEN_PARENT_NOT_DIRECTORY (-34034)

#define OFSN_FILESYSTEM_META_ERR_OPEN_IS_DIRECTORY (-34035)

#define OFSN_FILESYSTEM_META_ERR_OPEN_ACCESS_DENIED (-34036)

#define OFSN_FILESYSTEM_META_ERR_OPEN_OPERATION_NOT_PERMITTED (-34037)

#define OFSN_FILESYSTEM_META_ERR_OPEN_BAD_DESCRIPTOR (-34038)

#define OFSN_FILESYSTEM_META_ERR_OPEN_INVALID_ARGUMENT (-34039)

#define OFSN_FILESYSTEM_META_ERR_OPEN_NO_SPACE (-34040)

#define OFSN_FILESYSTEM_META_ERR_OPEN_READ_ONLY_FILESYSTEM (-34041)

#define OFSN_FILESYSTEM_META_ERR_OPEN_TOO_MANY_OPEN_FILES (-34042)

#define OFSN_FILESYSTEM_META_ERR_OPEN_FILE_TABLE_FULL (-34043)

#define OFSN_FILESYSTEM_META_ERR_OPEN_OUT_OF_MEMORY (-34044)

#define OFSN_FILESYSTEM_META_ERR_OPEN_BUSY (-34045)

#define OFSN_FILESYSTEM_META_ERR_OPEN_IO (-34046)

#define OFSN_FILESYSTEM_META_ERR_OPEN_NAME_TOO_LONG (-34047)

#define OFSN_FILESYSTEM_META_ERR_OPEN_UNSUPPORTED (-34048)

#define OFSN_FILESYSTEM_META_ERR_OPEN_TOO_MANY_LINKS (-34049)

#define OFSN_FILESYSTEM_META_ERR_OPEN_FILE_TOO_LARGE (-34050)

#define OFSN_FILESYSTEM_META_ERR_OPEN_ALREADY_EXISTS (-34051)

#define OFSN_FILESYSTEM_META_ERR_OPEN_INTERRUPTED (-34052)

#define OFSN_FILESYSTEM_META_ERR_OPEN_UNCLASSIFIED (-34053)

#define OFSN_FILESYSTEM_META_ERR_STAT_NOT_FOUND (-34161)

#define OFSN_FILESYSTEM_META_ERR_STAT_PARENT_NOT_DIRECTORY (-34162)

#define OFSN_FILESYSTEM_META_ERR_STAT_ACCESS_DENIED (-34164)

#define OFSN_FILESYSTEM_META_ERR_STAT_OPERATION_NOT_PERMITTED (-34165)

#define OFSN_FILESYSTEM_META_ERR_STAT_BAD_DESCRIPTOR (-34166)

#define OFSN_FILESYSTEM_META_ERR_STAT_INVALID_ARGUMENT (-34167)

#define OFSN_FILESYSTEM_META_ERR_STAT_OUT_OF_MEMORY (-34172)

#define OFSN_FILESYSTEM_META_ERR_STAT_BUSY (-34173)

#define OFSN_FILESYSTEM_META_ERR_STAT_IO (-34174)

#define OFSN_FILESYSTEM_META_ERR_STAT_NAME_TOO_LONG (-34175)

#define OFSN_FILESYSTEM_META_ERR_STAT_UNSUPPORTED (-34176)

#define OFSN_FILESYSTEM_META_ERR_STAT_TOO_MANY_LINKS (-34177)

#define OFSN_FILESYSTEM_META_ERR_STAT_INTERRUPTED (-34180)

#define OFSN_FILESYSTEM_META_ERR_STAT_UNCLASSIFIED (-34181)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_ACCESS_DENIED (-34196)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_OPERATION_NOT_PERMITTED (-34197)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_BAD_DESCRIPTOR (-34198)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_INVALID_ARGUMENT (-34199)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_OUT_OF_MEMORY (-34204)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_BUSY (-34205)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_IO (-34206)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_UNSUPPORTED (-34208)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_INTERRUPTED (-34212)

#define OFSN_FILESYSTEM_META_ERR_FSTAT_UNCLASSIFIED (-34213)



ofsn_status_t ofsn_path_exists(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, int32_t* out_value);

ofsn_status_t ofsn_path_stat(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_directory_list(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_file_sync_exists(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, int32_t* out_value);

ofsn_status_t ofsn_path_link_stat(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_symlink_read(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_path_real_resolve(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_path_permissions_update(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_path_times_update(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_path_extended_stat(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_volume_stat(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_directory_tree_list(const ofsn_context_t* context, const char* root_dir, uint64_t root_dir_len, uint32_t max_depth, uint32_t max_entries, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FILESYSTEM_META_H */

/* 由 OFSL Generator 自动生成的 archive 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for archive. */
#ifndef OFSN_ARCHIVE_H
#define OFSN_ARCHIVE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_archive_stream ofsn_archive_stream_t;


typedef int32_t ofsn_archive_archive_format_t;
#define OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP (1)
#define OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR (2)
#define OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ (3)
#define OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST (4)
#define OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2 (5)
#define OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ (6)



#define OFSN_ARCHIVE_ERR_INVALID_ARCHIVE (-48001)

#define OFSN_ARCHIVE_ERR_UNSAFE_PATH (-48002)

#define OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED (-48003)

#define OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT (-48004)

#define OFSN_ARCHIVE_ERR_CORRUPT_HEADER (-48005)

#define OFSN_ARCHIVE_ERR_IO_ERROR (-48006)



ofsn_status_t ofsn_archive_memory_list(const uint8_t* archive_bytes, uint64_t archive_bytes_len, ofsn_archive_archive_format_t format, const uint8_t* limits, uint64_t limits_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_archive_memory_decode(const uint8_t* archive_bytes, uint64_t archive_bytes_len, ofsn_archive_archive_format_t format, const uint8_t* limits, uint64_t limits_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_archive_memory_create(const uint8_t* entries, uint64_t entries_len, ofsn_archive_archive_format_t format, int32_t level, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_archive_directory_decode(const ofsn_context_t* context, const char* archive_path, uint64_t archive_path_len, const char* destination_dir, uint64_t destination_dir_len, ofsn_archive_archive_format_t format, const uint8_t* limits, uint64_t limits_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_archive_directory_create(const ofsn_context_t* context, const char* source_dir, uint64_t source_dir_len, const char* archive_path, uint64_t archive_path_len, ofsn_archive_archive_format_t format, int32_t level, const uint8_t* limits, uint64_t limits_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_archive_stream_open(ofsn_archive_archive_format_t format, uint64_t max_buffered_bytes, const uint8_t* limits, uint64_t limits_len, ofsn_archive_stream_t** out_handle);

ofsn_status_t ofsn_archive_stream_push(ofsn_archive_stream_t* stream, const uint8_t* chunk, uint64_t chunk_len, uint64_t* out_value);

ofsn_status_t ofsn_archive_stream_read(ofsn_archive_stream_t* stream, uint64_t max_chunk_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_archive_stream_complete(ofsn_archive_stream_t* stream, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_archive_stream_close(ofsn_archive_stream_t* stream);

ofsn_status_t ofsn_archive_owner_cleanup(void);

ofsn_status_t ofsn_archive_stream_cancel_bind(ofsn_archive_stream_t* stream, uint64_t cancel_id);

ofsn_status_t ofsn_archive_stream_cancel(ofsn_archive_stream_t* stream, const uint8_t* cancel_id, uint64_t cancel_id_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_ARCHIVE_H */

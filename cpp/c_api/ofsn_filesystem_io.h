/* 由 OFSL Generator 自动生成的 filesystem_io 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for filesystem_io. */
#ifndef OFSN_FILESYSTEM_IO_H
#define OFSN_FILESYSTEM_IO_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_file ofsn_file_t;
typedef struct ofsn_file_stream ofsn_file_stream_t;



#define OFSN_FILESYSTEM_IO_ERR_NOT_FOUND (-8001)

#define OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS (-8002)

#define OFSN_FILESYSTEM_IO_ERR_ACCESS_DENIED (-8003)

#define OFSN_FILESYSTEM_IO_ERR_PRIVATE_ACCESS_DENIED (-8004)

#define OFSN_FILESYSTEM_IO_ERR_IS_DIRECTORY (-8006)

#define OFSN_FILESYSTEM_IO_ERR_NOT_DIRECTORY (-8007)

#define OFSN_FILESYSTEM_IO_ERR_IO_FAILED (-8008)

#define OFSN_FILESYSTEM_IO_ERR_INVALID_SIZE (-8009)

#define OFSN_FILESYSTEM_IO_ERR_DEPTH_EXCEEDED (-8010)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND (-8033)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_PARENT_NOT_DIRECTORY (-8034)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_IS_DIRECTORY (-8035)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_ACCESS_DENIED (-8036)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_OPERATION_NOT_PERMITTED (-8037)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_BAD_DESCRIPTOR (-8038)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_INVALID_ARGUMENT (-8039)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_NO_SPACE (-8040)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_READ_ONLY_FILESYSTEM (-8041)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_TOO_MANY_OPEN_FILES (-8042)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_FILE_TABLE_FULL (-8043)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_OUT_OF_MEMORY (-8044)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_BUSY (-8045)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_IO (-8046)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_NAME_TOO_LONG (-8047)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_UNSUPPORTED (-8048)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_TOO_MANY_LINKS (-8049)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_FILE_TOO_LARGE (-8050)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS (-8051)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_INTERRUPTED (-8052)

#define OFSN_FILESYSTEM_IO_ERR_OPEN_UNCLASSIFIED (-8053)

#define OFSN_FILESYSTEM_IO_ERR_READ_IS_DIRECTORY (-8067)

#define OFSN_FILESYSTEM_IO_ERR_READ_ACCESS_DENIED (-8068)

#define OFSN_FILESYSTEM_IO_ERR_READ_OPERATION_NOT_PERMITTED (-8069)

#define OFSN_FILESYSTEM_IO_ERR_READ_BAD_DESCRIPTOR (-8070)

#define OFSN_FILESYSTEM_IO_ERR_READ_INVALID_ARGUMENT (-8071)

#define OFSN_FILESYSTEM_IO_ERR_READ_OUT_OF_MEMORY (-8076)

#define OFSN_FILESYSTEM_IO_ERR_READ_BUSY (-8077)

#define OFSN_FILESYSTEM_IO_ERR_READ_IO (-8078)

#define OFSN_FILESYSTEM_IO_ERR_READ_UNSUPPORTED (-8080)

#define OFSN_FILESYSTEM_IO_ERR_READ_FILE_TOO_LARGE (-8082)

#define OFSN_FILESYSTEM_IO_ERR_READ_INTERRUPTED (-8084)

#define OFSN_FILESYSTEM_IO_ERR_READ_UNCLASSIFIED (-8085)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_IS_DIRECTORY (-8099)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_ACCESS_DENIED (-8100)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_OPERATION_NOT_PERMITTED (-8101)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_BAD_DESCRIPTOR (-8102)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_INVALID_ARGUMENT (-8103)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_NO_SPACE (-8104)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_READ_ONLY_FILESYSTEM (-8105)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_OUT_OF_MEMORY (-8108)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_BUSY (-8109)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_IO (-8110)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_UNSUPPORTED (-8112)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_FILE_TOO_LARGE (-8114)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_INTERRUPTED (-8116)

#define OFSN_FILESYSTEM_IO_ERR_WRITE_UNCLASSIFIED (-8117)

#define OFSN_FILESYSTEM_IO_ERR_CLOSE_BAD_DESCRIPTOR (-8134)

#define OFSN_FILESYSTEM_IO_ERR_CLOSE_IO (-8142)

#define OFSN_FILESYSTEM_IO_ERR_CLOSE_INTERRUPTED (-8148)

#define OFSN_FILESYSTEM_IO_ERR_CLOSE_UNCLASSIFIED (-8149)

#define OFSN_FILESYSTEM_IO_ERR_STAT_NOT_FOUND (-8161)

#define OFSN_FILESYSTEM_IO_ERR_STAT_PARENT_NOT_DIRECTORY (-8162)

#define OFSN_FILESYSTEM_IO_ERR_STAT_ACCESS_DENIED (-8164)

#define OFSN_FILESYSTEM_IO_ERR_STAT_OPERATION_NOT_PERMITTED (-8165)

#define OFSN_FILESYSTEM_IO_ERR_STAT_BAD_DESCRIPTOR (-8166)

#define OFSN_FILESYSTEM_IO_ERR_STAT_INVALID_ARGUMENT (-8167)

#define OFSN_FILESYSTEM_IO_ERR_STAT_OUT_OF_MEMORY (-8172)

#define OFSN_FILESYSTEM_IO_ERR_STAT_BUSY (-8173)

#define OFSN_FILESYSTEM_IO_ERR_STAT_IO (-8174)

#define OFSN_FILESYSTEM_IO_ERR_STAT_NAME_TOO_LONG (-8175)

#define OFSN_FILESYSTEM_IO_ERR_STAT_UNSUPPORTED (-8176)

#define OFSN_FILESYSTEM_IO_ERR_STAT_TOO_MANY_LINKS (-8177)

#define OFSN_FILESYSTEM_IO_ERR_STAT_INTERRUPTED (-8180)

#define OFSN_FILESYSTEM_IO_ERR_STAT_UNCLASSIFIED (-8181)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_ACCESS_DENIED (-8196)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_OPERATION_NOT_PERMITTED (-8197)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_BAD_DESCRIPTOR (-8198)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_INVALID_ARGUMENT (-8199)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_OUT_OF_MEMORY (-8204)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_BUSY (-8205)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_IO (-8206)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_UNSUPPORTED (-8208)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_INTERRUPTED (-8212)

#define OFSN_FILESYSTEM_IO_ERR_FSTAT_UNCLASSIFIED (-8213)



ofsn_status_t ofsn_filesystem_io_owner_cleanup(void);

ofsn_status_t ofsn_file_open(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, ofsn_file_t** out_handle);

ofsn_status_t ofsn_file_read(const ofsn_context_t* context, ofsn_file_t* handle, int64_t length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_file_close(ofsn_file_t* handle);

ofsn_status_t ofsn_file_contents_read(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_file_contents_write(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_path_remove(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_path_copy(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_path_move(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_file_sync_read(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_file_sync_write(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, const uint8_t* data, uint64_t data_len, uint64_t* out_value);

ofsn_status_t ofsn_file_sync_open(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_companion_buf, uint64_t out_companion_cap, uint64_t* out_companion_len, ofsn_file_t** out_handle);

ofsn_status_t ofsn_file_handle_read(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_file_t* handle, const uint8_t* companion, uint64_t companion_len, uint64_t offset, uint64_t length, uint64_t buffer_length, const uint8_t* position, uint64_t position_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_file_handle_write(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_file_t* handle, const uint8_t* companion, uint64_t companion_len, const uint8_t* data, uint64_t data_len, uint64_t offset, uint64_t length, uint64_t buffer_length, const uint8_t* position, uint64_t position_len, uint64_t* out_value);

ofsn_status_t ofsn_file_handle_close(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_file_t* handle, const uint8_t* companion, uint64_t companion_len);

ofsn_status_t ofsn_directory_create(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_directory_sync_create(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_path_recursive_remove(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_directory_temp_create(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_symlink_create(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_file_flush(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_directory_flush(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_hard_link_create(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_file_resize(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_tree_copy(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len);

ofsn_status_t ofsn_file_atomic_write(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, const uint8_t* data, uint64_t data_len);

ofsn_status_t ofsn_file_stream_open(const ofsn_context_t* context, const uint8_t* options, uint64_t options_len, ofsn_file_stream_t** out_handle);

ofsn_status_t ofsn_file_stream_read(const ofsn_context_t* context, ofsn_file_stream_t* stream, uint64_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_file_stream_write(const ofsn_context_t* context, ofsn_file_stream_t* stream, const uint8_t* data, uint64_t data_len, uint64_t* out_value);

ofsn_status_t ofsn_file_stream_close(ofsn_file_stream_t* stream);


typedef struct ofsn_file_async_read_operation_t ofsn_file_async_read_operation_t;
typedef enum ofsn_filesystem_io_operation_state_t {
  OFSN_FILESYSTEM_IO_OPERATION_PENDING = 0,
  OFSN_FILESYSTEM_IO_OPERATION_READY = 1,
  OFSN_FILESYSTEM_IO_OPERATION_FAILED = 2,
  OFSN_FILESYSTEM_IO_OPERATION_CANCELLED = 3,
  OFSN_FILESYSTEM_IO_OPERATION_CONSUMED = 4,
} ofsn_filesystem_io_operation_state_t;
ofsn_status_t ofsn_file_async_read(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, ofsn_file_async_read_operation_t** out_operation);
ofsn_status_t ofsn_file_async_read_operation_poll(ofsn_file_async_read_operation_t* operation, ofsn_filesystem_io_operation_state_t* out_state);
ofsn_status_t ofsn_file_async_read_operation_take_bytes(ofsn_file_async_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_file_async_read_operation_cancel(ofsn_file_async_read_operation_t* operation);
ofsn_status_t ofsn_file_async_read_operation_destroy(ofsn_file_async_read_operation_t* operation);

typedef struct ofsn_file_async_write_operation_t ofsn_file_async_write_operation_t;
ofsn_status_t ofsn_file_async_write(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, const uint8_t* data, uint64_t data_len, ofsn_file_async_write_operation_t** out_operation);
ofsn_status_t ofsn_file_async_write_operation_poll(ofsn_file_async_write_operation_t* operation, ofsn_filesystem_io_operation_state_t* out_state);
ofsn_status_t ofsn_file_async_write_operation_take_scalar(ofsn_file_async_write_operation_t* operation, uint64_t* out_value);
ofsn_status_t ofsn_file_async_write_operation_cancel(ofsn_file_async_write_operation_t* operation);
ofsn_status_t ofsn_file_async_write_operation_destroy(ofsn_file_async_write_operation_t* operation);

typedef struct ofsn_file_contents_async_read_operation_t ofsn_file_contents_async_read_operation_t;
ofsn_status_t ofsn_file_contents_async_read(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, ofsn_file_contents_async_read_operation_t** out_operation);
ofsn_status_t ofsn_file_contents_async_read_operation_poll(ofsn_file_contents_async_read_operation_t* operation, ofsn_filesystem_io_operation_state_t* out_state);
ofsn_status_t ofsn_file_contents_async_read_operation_take_bytes(ofsn_file_contents_async_read_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_file_contents_async_read_operation_cancel(ofsn_file_contents_async_read_operation_t* operation);
ofsn_status_t ofsn_file_contents_async_read_operation_destroy(ofsn_file_contents_async_read_operation_t* operation);

typedef struct ofsn_file_contents_async_write_operation_t ofsn_file_contents_async_write_operation_t;
ofsn_status_t ofsn_file_contents_async_write(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, const uint8_t* data, uint64_t data_len, ofsn_file_contents_async_write_operation_t** out_operation);
ofsn_status_t ofsn_file_contents_async_write_operation_poll(ofsn_file_contents_async_write_operation_t* operation, ofsn_filesystem_io_operation_state_t* out_state);
ofsn_status_t ofsn_file_contents_async_write_operation_take_scalar(ofsn_file_contents_async_write_operation_t* operation, uint64_t* out_value);
ofsn_status_t ofsn_file_contents_async_write_operation_cancel(ofsn_file_contents_async_write_operation_t* operation);
ofsn_status_t ofsn_file_contents_async_write_operation_destroy(ofsn_file_contents_async_write_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_FILESYSTEM_IO_H */

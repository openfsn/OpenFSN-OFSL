/* 由 OFSL Generator 自动生成的 filesystem_watch 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for filesystem_watch. */
#ifndef OFSN_FILESYSTEM_WATCH_H
#define OFSN_FILESYSTEM_WATCH_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_watch ofsn_watch_t;



#define OFSN_FILESYSTEM_WATCH_ERR_NOT_FOUND (-35001)

#define OFSN_FILESYSTEM_WATCH_ERR_OPEN_NOT_FOUND (-35033)

#define OFSN_FILESYSTEM_WATCH_ERR_OPEN_ACCESS_DENIED (-35036)

#define OFSN_FILESYSTEM_WATCH_ERR_OPEN_INVALID_ARGUMENT (-35039)

#define OFSN_FILESYSTEM_WATCH_ERR_OPEN_TOO_MANY_OPEN_FILES (-35042)

#define OFSN_FILESYSTEM_WATCH_ERR_OPEN_IO (-35046)

#define OFSN_FILESYSTEM_WATCH_ERR_OPEN_UNSUPPORTED (-35048)

#define OFSN_FILESYSTEM_WATCH_ERR_OPEN_UNCLASSIFIED (-35053)

#define OFSN_FILESYSTEM_WATCH_ERR_READ_ACCESS_DENIED (-35068)

#define OFSN_FILESYSTEM_WATCH_ERR_READ_BAD_DESCRIPTOR (-35070)

#define OFSN_FILESYSTEM_WATCH_ERR_READ_IO (-35078)

#define OFSN_FILESYSTEM_WATCH_ERR_READ_UNSUPPORTED (-35080)

#define OFSN_FILESYSTEM_WATCH_ERR_READ_INTERRUPTED (-35084)

#define OFSN_FILESYSTEM_WATCH_ERR_READ_UNCLASSIFIED (-35085)

#define OFSN_FILESYSTEM_WATCH_ERR_CLOSE_BAD_DESCRIPTOR (-35134)

#define OFSN_FILESYSTEM_WATCH_ERR_CLOSE_IO (-35142)

#define OFSN_FILESYSTEM_WATCH_ERR_CLOSE_INTERRUPTED (-35148)

#define OFSN_FILESYSTEM_WATCH_ERR_CLOSE_UNCLASSIFIED (-35149)



ofsn_status_t ofsn_filesystem_watch_owner_cleanup(void);

ofsn_status_t ofsn_watch_open(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, ofsn_watch_t** out_handle);

ofsn_status_t ofsn_watch_peek(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_watch_t* handle, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_watch_close(ofsn_watch_t* handle);


typedef struct ofsn_watch_next_operation_t ofsn_watch_next_operation_t;
typedef enum ofsn_filesystem_watch_operation_state_t {
  OFSN_FILESYSTEM_WATCH_OPERATION_PENDING = 0,
  OFSN_FILESYSTEM_WATCH_OPERATION_READY = 1,
  OFSN_FILESYSTEM_WATCH_OPERATION_FAILED = 2,
  OFSN_FILESYSTEM_WATCH_OPERATION_CANCELLED = 3,
  OFSN_FILESYSTEM_WATCH_OPERATION_CONSUMED = 4,
} ofsn_filesystem_watch_operation_state_t;
ofsn_status_t ofsn_watch_next(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_watch_t* handle, uint32_t timeout_ms, ofsn_watch_next_operation_t** out_operation);
ofsn_status_t ofsn_watch_next_operation_poll(ofsn_watch_next_operation_t* operation, ofsn_filesystem_watch_operation_state_t* out_state);
ofsn_status_t ofsn_watch_next_operation_take_json(ofsn_watch_next_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_watch_next_operation_cancel(ofsn_watch_next_operation_t* operation);
ofsn_status_t ofsn_watch_next_operation_destroy(ofsn_watch_next_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_FILESYSTEM_WATCH_H */

/* 由 OFSL Generator 自动生成的 execution 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for execution. */
#ifndef OFSN_EXECUTION_H
#define OFSN_EXECUTION_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_callback ofsn_callback_t;
typedef struct ofsn_cancellation_token ofsn_cancellation_token_t;
typedef struct ofsn_executor ofsn_executor_t;
typedef struct ofsn_future ofsn_future_t;
typedef struct ofsn_task ofsn_task_t;
typedef struct ofsn_thread ofsn_thread_t;
typedef ofsn_status_t (*ofsn_execution_work_callback_fn)(void* user_data, int32_t kind, uint64_t scalar_payload, const uint8_t* bytes_payload, uint64_t bytes_payload_len, int32_t* out_kind, uint64_t* out_scalar_payload, uint8_t** out_bytes_payload, uint64_t* out_bytes_payload_len);
typedef void (*ofsn_execution_work_callback_release_fn)(void* user_data);


typedef int32_t ofsn_execution_task_state_t;
#define OFSN_EXECUTION_TASK_STATE_CREATED (1)
#define OFSN_EXECUTION_TASK_STATE_QUEUED (2)
#define OFSN_EXECUTION_TASK_STATE_RUNNING (3)
#define OFSN_EXECUTION_TASK_STATE_COMPLETED (4)
#define OFSN_EXECUTION_TASK_STATE_FAILED (5)
#define OFSN_EXECUTION_TASK_STATE_CANCELLED (6)


typedef int32_t ofsn_execution_thread_state_t;
#define OFSN_EXECUTION_THREAD_STATE_NEW (1)
#define OFSN_EXECUTION_THREAD_STATE_RUNNING (2)
#define OFSN_EXECUTION_THREAD_STATE_COMPLETED (3)
#define OFSN_EXECUTION_THREAD_STATE_JOINED (4)
#define OFSN_EXECUTION_THREAD_STATE_DETACHED (5)





ofsn_status_t ofsn_callback_create(ofsn_execution_work_callback_fn callback, ofsn_execution_work_callback_release_fn callback_release, void* callback_user_data, ofsn_callback_t** out_handle);

ofsn_status_t ofsn_callback_destroy(ofsn_callback_t* callback);

ofsn_status_t ofsn_cancellation_token_create(ofsn_cancellation_token_t** out_handle);

ofsn_status_t ofsn_cancellation_token_destroy(ofsn_cancellation_token_t* token);

ofsn_status_t ofsn_cancellation_token_cancel(ofsn_cancellation_token_t* token);

ofsn_status_t ofsn_cancellation_token_requested_get(ofsn_cancellation_token_t* token, int32_t* out_value);

ofsn_status_t ofsn_cancellation_token_wait(ofsn_cancellation_token_t* token, int64_t timeout_seconds, int32_t timeout_nanoseconds);

ofsn_status_t ofsn_executor_create(uint64_t capacity, uint32_t worker_count, ofsn_executor_t** out_handle);

ofsn_status_t ofsn_executor_destroy(ofsn_executor_t* executor);

ofsn_status_t ofsn_task_submit(ofsn_executor_t* executor, ofsn_callback_t* callback, ofsn_cancellation_token_t* token, int32_t kind, uint64_t scalar_payload, const uint8_t* bytes_payload, uint64_t bytes_payload_len, ofsn_task_t** out_handle);

ofsn_status_t ofsn_executor_run_one(ofsn_executor_t* executor, int32_t* out_value);

ofsn_status_t ofsn_executor_close(ofsn_executor_t* executor);

ofsn_status_t ofsn_task_destroy(ofsn_task_t* task);

ofsn_status_t ofsn_task_state_get(ofsn_task_t* task, ofsn_execution_task_state_t* out_value);

ofsn_status_t ofsn_task_cancel(ofsn_task_t* task);

ofsn_status_t ofsn_future_create(ofsn_task_t* task, ofsn_future_t** out_handle);

ofsn_status_t ofsn_future_destroy(ofsn_future_t* future);

ofsn_status_t ofsn_future_wait(ofsn_future_t* future, int64_t timeout_seconds, int32_t timeout_nanoseconds);

ofsn_status_t ofsn_future_state_get(ofsn_future_t* future, ofsn_execution_task_state_t* out_value);

ofsn_status_t ofsn_future_result_read(ofsn_future_t* future, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_thread_create(ofsn_callback_t* callback, int32_t kind, uint64_t scalar_payload, const uint8_t* bytes_payload, uint64_t bytes_payload_len, ofsn_thread_t** out_handle);

ofsn_status_t ofsn_thread_destroy(ofsn_thread_t* thread);

ofsn_status_t ofsn_thread_join(ofsn_thread_t* thread, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_thread_detach(ofsn_thread_t* thread);

ofsn_status_t ofsn_thread_state_get(ofsn_thread_t* thread, ofsn_execution_thread_state_t* out_value);

ofsn_status_t ofsn_thread_identifier_get(ofsn_thread_t* thread, uint64_t* out_value);

ofsn_status_t ofsn_current_thread_identifier_get(uint64_t* out_value);

ofsn_status_t ofsn_thread_yield();

ofsn_status_t ofsn_thread_sleep(int64_t seconds, int32_t nanoseconds);

ofsn_status_t ofsn_thread_hardware_concurrency_get(uint32_t* out_value);

ofsn_status_t ofsn_execution_capability_get(uint32_t capability, uint64_t* out_version, int32_t* out_supported);

ofsn_status_t ofsn_execution_owner_cleanup(void);

ofsn_status_t ofsn_execution_cancel_id_create(uint64_t* out_value);

ofsn_status_t ofsn_execution_cancel_id_cancel(uint64_t token_id, int32_t* out_value);

ofsn_status_t ofsn_execution_cancel_id_query(uint64_t token_id, int32_t* out_value);

ofsn_status_t ofsn_execution_cancel_id_destroy(uint64_t token_id);

ofsn_status_t ofsn_execution_stream_budget_get(int32_t is_wasm, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_EXECUTION_H */

/* 由 OFSL Generator 自动生成的 synchronization 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for synchronization. */
#ifndef OFSN_SYNCHRONIZATION_H
#define OFSN_SYNCHRONIZATION_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_bounded_queue ofsn_bounded_queue_t;
typedef struct ofsn_condition ofsn_condition_t;
typedef struct ofsn_event ofsn_event_t;
typedef struct ofsn_mutex ofsn_mutex_t;
typedef struct ofsn_once ofsn_once_t;
typedef struct ofsn_read_write_lock ofsn_read_write_lock_t;
typedef struct ofsn_semaphore ofsn_semaphore_t;


typedef int32_t ofsn_synchronization_event_reset_mode_t;
#define OFSN_SYNCHRONIZATION_EVENT_RESET_MODE_AUTOMATIC (1)
#define OFSN_SYNCHRONIZATION_EVENT_RESET_MODE_MANUAL (2)


typedef int32_t ofsn_synchronization_lock_mode_t;
#define OFSN_SYNCHRONIZATION_LOCK_MODE_READ (1)
#define OFSN_SYNCHRONIZATION_LOCK_MODE_WRITE (2)


typedef int32_t ofsn_synchronization_notify_mode_t;
#define OFSN_SYNCHRONIZATION_NOTIFY_MODE_ONE (1)
#define OFSN_SYNCHRONIZATION_NOTIFY_MODE_ALL (2)


typedef int32_t ofsn_synchronization_queue_value_kind_t;
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_NULL (1)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_BOOLEAN (2)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_INT8 (3)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_UINT8 (4)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_INT16 (5)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_UINT16 (6)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_INT32 (7)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_UINT32 (8)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_INT64 (9)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_UINT64 (10)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_FLOAT32 (11)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_FLOAT64 (12)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_CODE_POINT (13)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_STRING (14)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_BYTES (15)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_LIST (16)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_DEQUE (17)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_MAP (18)
#define OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_SET (19)





ofsn_status_t ofsn_mutex_create(ofsn_mutex_t** out_handle);

ofsn_status_t ofsn_mutex_destroy(ofsn_mutex_t* mutex);

ofsn_status_t ofsn_mutex_lock(ofsn_mutex_t* mutex);

ofsn_status_t ofsn_mutex_try_lock(ofsn_mutex_t* mutex, int64_t timeout_seconds, int32_t timeout_nanoseconds, int32_t* out_value);

ofsn_status_t ofsn_mutex_unlock(ofsn_mutex_t* mutex);

ofsn_status_t ofsn_read_write_lock_create(ofsn_read_write_lock_t** out_handle);

ofsn_status_t ofsn_read_write_lock_destroy(ofsn_read_write_lock_t* lock);

ofsn_status_t ofsn_read_write_lock_lock(ofsn_read_write_lock_t* lock, ofsn_synchronization_lock_mode_t mode);

ofsn_status_t ofsn_read_write_lock_try_lock(ofsn_read_write_lock_t* lock, ofsn_synchronization_lock_mode_t mode, int64_t timeout_seconds, int32_t timeout_nanoseconds, int32_t* out_value);

ofsn_status_t ofsn_read_write_lock_unlock(ofsn_read_write_lock_t* lock, ofsn_synchronization_lock_mode_t mode);

ofsn_status_t ofsn_condition_create(ofsn_mutex_t* mutex, ofsn_condition_t** out_handle);

ofsn_status_t ofsn_condition_destroy(ofsn_condition_t* condition);

ofsn_status_t ofsn_condition_wait(ofsn_condition_t* condition, ofsn_mutex_t* mutex, int64_t timeout_seconds, int32_t timeout_nanoseconds);

ofsn_status_t ofsn_condition_notify(ofsn_condition_t* condition, ofsn_synchronization_notify_mode_t mode);

ofsn_status_t ofsn_semaphore_create(uint64_t initial_count, uint64_t maximum_count, ofsn_semaphore_t** out_handle);

ofsn_status_t ofsn_semaphore_destroy(ofsn_semaphore_t* semaphore);

ofsn_status_t ofsn_semaphore_acquire(ofsn_semaphore_t* semaphore);

ofsn_status_t ofsn_semaphore_try_acquire(ofsn_semaphore_t* semaphore, int64_t timeout_seconds, int32_t timeout_nanoseconds, int32_t* out_value);

ofsn_status_t ofsn_semaphore_post(ofsn_semaphore_t* semaphore, uint64_t count);

ofsn_status_t ofsn_event_create(ofsn_synchronization_event_reset_mode_t reset_mode, int32_t initially_signaled, ofsn_event_t** out_handle);

ofsn_status_t ofsn_event_destroy(ofsn_event_t* event);

ofsn_status_t ofsn_event_wait(ofsn_event_t* event, int64_t timeout_seconds, int32_t timeout_nanoseconds);

ofsn_status_t ofsn_event_signal(ofsn_event_t* event);

ofsn_status_t ofsn_event_reset(ofsn_event_t* event);

ofsn_status_t ofsn_once_create(ofsn_once_t** out_handle);

ofsn_status_t ofsn_once_destroy(ofsn_once_t* once);

ofsn_status_t ofsn_once_begin(ofsn_once_t* once, int32_t* out_value);

ofsn_status_t ofsn_once_complete(ofsn_once_t* once);

ofsn_status_t ofsn_once_fail(ofsn_once_t* once);

ofsn_status_t ofsn_once_wait(ofsn_once_t* once, int64_t timeout_seconds, int32_t timeout_nanoseconds);

ofsn_status_t ofsn_bounded_queue_create(ofsn_synchronization_queue_value_kind_t kind, uint64_t capacity, uint64_t max_payload_bytes, ofsn_bounded_queue_t** out_handle);

ofsn_status_t ofsn_bounded_queue_destroy(ofsn_bounded_queue_t* queue);

ofsn_status_t ofsn_bounded_queue_close(ofsn_bounded_queue_t* queue);

ofsn_status_t ofsn_bounded_queue_size_get(ofsn_bounded_queue_t* queue, uint64_t* out_value);

ofsn_status_t ofsn_bounded_queue_capacity_get(ofsn_bounded_queue_t* queue, uint64_t* out_value);

ofsn_status_t ofsn_bounded_queue_push(ofsn_bounded_queue_t* queue, uint64_t scalar_payload, const uint8_t* bytes_payload, uint64_t bytes_payload_len, int64_t timeout_seconds, int32_t timeout_nanoseconds);

ofsn_status_t ofsn_bounded_queue_pop(ofsn_bounded_queue_t* queue, int64_t timeout_seconds, int32_t timeout_nanoseconds, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_synchronization_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_SYNCHRONIZATION_H */

/* 由 OFSL Generator 自动生成的 process 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for process. */
#ifndef OFSN_PROCESS_H
#define OFSN_PROCESS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_process ofsn_process_t;



#define OFSN_PROCESS_ERR_SPAWN_FAILED (-26001)

#define OFSN_PROCESS_ERR_EXECUTABLE_DENIED (-26002)

#define OFSN_PROCESS_ERR_NOT_RUNNING (-26003)

#define OFSN_PROCESS_ERR_PROCESS_LIMIT (-26004)

#define OFSN_PROCESS_ERR_CONTROL_FAILED (-26005)



ofsn_status_t ofsn_process_owner_cleanup(void);

ofsn_status_t ofsn_managed_process_info(const ofsn_context_t* context, ofsn_process_t* process, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_process_output_read(const ofsn_context_t* context, ofsn_process_t* process, uint32_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_process_wait(const ofsn_context_t* context, ofsn_process_t* process, uint32_t timeout_ms, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_process_stop(const ofsn_context_t* context, ofsn_process_t* process, uint32_t grace_ms, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_process_kill(const ofsn_context_t* context, ofsn_process_t* process, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_process_destroy(ofsn_process_t* process);

ofsn_status_t ofsn_process_probe_inspect(const ofsn_context_t* context, uint32_t process_id, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);


typedef struct ofsn_process_create_operation_t ofsn_process_create_operation_t;
typedef enum ofsn_process_operation_state_t {
  OFSN_PROCESS_OPERATION_PENDING = 0,
  OFSN_PROCESS_OPERATION_READY = 1,
  OFSN_PROCESS_OPERATION_FAILED = 2,
  OFSN_PROCESS_OPERATION_CANCELLED = 3,
  OFSN_PROCESS_OPERATION_CONSUMED = 4,
} ofsn_process_operation_state_t;
ofsn_status_t ofsn_process_create(const ofsn_context_t* context, const uint8_t* request, uint64_t request_len, ofsn_process_create_operation_t** out_operation);
ofsn_status_t ofsn_process_create_operation_poll(ofsn_process_create_operation_t* operation, ofsn_process_operation_state_t* out_state);
ofsn_status_t ofsn_process_create_operation_take_process(ofsn_process_create_operation_t* operation, ofsn_process_t** out_resource);
ofsn_status_t ofsn_process_create_operation_cancel(ofsn_process_create_operation_t* operation);
ofsn_status_t ofsn_process_create_operation_destroy(ofsn_process_create_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_PROCESS_H */

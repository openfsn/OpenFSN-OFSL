/* 由 OFSL Generator 自动生成的 execution_timer 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for execution_timer. */
#ifndef OFSN_EXECUTION_TIMER_H
#define OFSN_EXECUTION_TIMER_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_timer ofsn_timer_t;


typedef int32_t ofsn_execution_timer_timer_state_t;
#define OFSN_EXECUTION_TIMER_TIMER_STATE_IDLE (1)
#define OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED (2)
#define OFSN_EXECUTION_TIMER_TIMER_STATE_FIRED (3)
#define OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED (4)





ofsn_status_t ofsn_timer_create(ofsn_timer_t** out_handle);

ofsn_status_t ofsn_timer_destroy(ofsn_timer_t* timer);

ofsn_status_t ofsn_timer_begin(ofsn_timer_t* timer, uint64_t delay_ms, uint64_t interval_ms);

ofsn_status_t ofsn_timer_cancel(ofsn_timer_t* timer);

ofsn_status_t ofsn_timer_query(ofsn_timer_t* timer, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_timer_state_get(ofsn_timer_t* timer, ofsn_execution_timer_timer_state_t* out_value);

ofsn_status_t ofsn_execution_timer_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_EXECUTION_TIMER_H */

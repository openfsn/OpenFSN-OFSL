/* 由 OFSL Generator 自动生成的 debug 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for debug. */
#ifndef OFSN_DEBUG_H
#define OFSN_DEBUG_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_debug_console_level_t;
#define OFSN_DEBUG_CONSOLE_LEVEL_DEBUG (1)
#define OFSN_DEBUG_CONSOLE_LEVEL_LOG (2)
#define OFSN_DEBUG_CONSOLE_LEVEL_INFO (3)
#define OFSN_DEBUG_CONSOLE_LEVEL_WARN (4)
#define OFSN_DEBUG_CONSOLE_LEVEL_ERROR (5)



#define OFSN_DEBUG_ERR_TIMER_NOT_FOUND (-23001)

#define OFSN_DEBUG_ERR_TIMER_CAPACITY_EXCEEDED (-23002)

#define OFSN_DEBUG_ERR_TIMER_LABEL_TOO_LONG (-23003)



ofsn_status_t ofsn_console_debug_write(const char* message, uint64_t message_len);

ofsn_status_t ofsn_console_log_write(const char* message, uint64_t message_len);

ofsn_status_t ofsn_console_info_write(const char* message, uint64_t message_len);

ofsn_status_t ofsn_console_warn_write(const char* message, uint64_t message_len);

ofsn_status_t ofsn_console_error_write(const char* message, uint64_t message_len);

ofsn_status_t ofsn_console_timer_begin(const char* label, uint64_t label_len);

ofsn_status_t ofsn_console_timer_write(const char* label, uint64_t label_len, const char* message, uint64_t message_len, uint64_t* out_value);

ofsn_status_t ofsn_console_timer_complete(const char* label, uint64_t label_len, uint64_t* out_value);

ofsn_status_t ofsn_console_info(ofsn_debug_console_level_t level, int32_t* out_value);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_DEBUG_H */

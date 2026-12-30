/* 由 OFSL Generator 自动生成的 app_lifecycle 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for app_lifecycle. */
#ifndef OFSN_APP_LIFECYCLE_H
#define OFSN_APP_LIFECYCLE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_app_lifecycle_app_launch_kind_t;
#define OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_NORMAL (1)
#define OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_DEEPLINK (2)
#define OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_NOTIFICATION (3)
#define OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_BACKGROUND_TASK (4)
#define OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_RESTORE (5)
#define OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_UNKNOWN (6)


typedef int32_t ofsn_app_lifecycle_app_lifecycle_phase_t;
#define OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE (1)
#define OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_INACTIVE (2)
#define OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_BACKGROUND (3)
#define OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_SUSPENDED (4)
#define OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_TERMINATING (5)


typedef int32_t ofsn_app_lifecycle_memory_pressure_level_t;
#define OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_NORMAL (1)
#define OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_MODERATE (2)
#define OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_CRITICAL (3)



#define OFSN_APP_LIFECYCLE_ERR_LIFECYCLE_UNAVAILABLE (-64001)

#define OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED (-64002)



ofsn_status_t ofsn_app_lifecycle_state_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_app_memory_pressure_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_app_launch_info_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_APP_LIFECYCLE_H */

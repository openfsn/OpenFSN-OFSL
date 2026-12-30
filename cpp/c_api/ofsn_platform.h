/* 由 OFSL Generator 自动生成的 platform 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for platform. */
#ifndef OFSN_PLATFORM_H
#define OFSN_PLATFORM_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_platform_signal_watch ofsn_platform_signal_watch_t;


typedef int32_t ofsn_platform_app_directory_kind_t;
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_CONFIG (1)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_DATA (2)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_CACHE (3)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_TEMP (4)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_LOGS (5)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_HOME (6)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_DESKTOP (7)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_DOCUMENTS (8)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_DOWNLOADS (9)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_PICTURES (10)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_MUSIC (11)
#define OFSN_PLATFORM_APP_DIRECTORY_KIND_VIDEOS (12)


typedef int32_t ofsn_platform_coverage_t;
#define OFSN_PLATFORM_COVERAGE_COMPLETE (1)
#define OFSN_PLATFORM_COVERAGE_PARTIAL (2)


typedef int32_t ofsn_platform_device_category_t;
#define OFSN_PLATFORM_DEVICE_CATEGORY_CPU (1)
#define OFSN_PLATFORM_DEVICE_CATEGORY_RAM (2)
#define OFSN_PLATFORM_DEVICE_CATEGORY_GPU (3)
#define OFSN_PLATFORM_DEVICE_CATEGORY_DISPLAY (4)
#define OFSN_PLATFORM_DEVICE_CATEGORY_DISK (5)
#define OFSN_PLATFORM_DEVICE_CATEGORY_NETWORK (6)
#define OFSN_PLATFORM_DEVICE_CATEGORY_INPUT (7)
#define OFSN_PLATFORM_DEVICE_CATEGORY_AUDIO (8)
#define OFSN_PLATFORM_DEVICE_CATEGORY_CAMERA (9)
#define OFSN_PLATFORM_DEVICE_CATEGORY_SENSOR (10)
#define OFSN_PLATFORM_DEVICE_CATEGORY_POWER (11)
#define OFSN_PLATFORM_DEVICE_CATEGORY_BATTERY (12)
#define OFSN_PLATFORM_DEVICE_CATEGORY_OTHER (13)


typedef int32_t ofsn_platform_issue_reason_t;
#define OFSN_PLATFORM_ISSUE_REASON_UNSUPPORTED (1)
#define OFSN_PLATFORM_ISSUE_REASON_PERMISSION_REQUIRED (2)
#define OFSN_PLATFORM_ISSUE_REASON_REDACTED (3)
#define OFSN_PLATFORM_ISSUE_REASON_OS_ERROR (4)
#define OFSN_PLATFORM_ISSUE_REASON_PARTIAL (5)
#define OFSN_PLATFORM_ISSUE_REASON_STALE_REJECTED (6)
#define OFSN_PLATFORM_ISSUE_REASON_INVALID_SOURCE (7)


typedef int32_t ofsn_platform_issue_severity_t;
#define OFSN_PLATFORM_ISSUE_SEVERITY_INFO (1)
#define OFSN_PLATFORM_ISSUE_SEVERITY_WARNING (2)
#define OFSN_PLATFORM_ISSUE_SEVERITY_ERROR (3)


typedef int32_t ofsn_platform_source_t;
#define OFSN_PLATFORM_SOURCE_WINDOWS (1)
#define OFSN_PLATFORM_SOURCE_LINUX (2)
#define OFSN_PLATFORM_SOURCE_MACOS (3)
#define OFSN_PLATFORM_SOURCE_IOS (4)
#define OFSN_PLATFORM_SOURCE_ANDROID (5)
#define OFSN_PLATFORM_SOURCE_WEB (6)
#define OFSN_PLATFORM_SOURCE_UNKNOWN (7)


typedef int32_t ofsn_platform_visibility_t;
#define OFSN_PLATFORM_VISIBILITY_PUBLIC (1)
#define OFSN_PLATFORM_VISIBILITY_AUTHORIZED (2)
#define OFSN_PLATFORM_VISIBILITY_REDACTED (3)
#define OFSN_PLATFORM_VISIBILITY_UNAVAILABLE (4)





ofsn_status_t ofsn_runtime_info(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_system_info(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_capability_list(const ofsn_context_t* context, const uint8_t* category, uint64_t category_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_environment_variable_read(const ofsn_context_t* context, const char* name, uint64_t name_len, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_environment_info(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_app_directory_resolve(const ofsn_context_t* context, ofsn_platform_app_directory_kind_t kind, const char* app_id, uint64_t app_id_len, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_process_info(const ofsn_context_t* context, const uint8_t* query, uint64_t query_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_platform_owner_cleanup(void);

ofsn_status_t ofsn_platform_signal_watch_create(const ofsn_context_t* context, uint32_t signal_mask, ofsn_platform_signal_watch_t** out_handle);

ofsn_status_t ofsn_platform_signal_watch_next(const ofsn_context_t* context, ofsn_platform_signal_watch_t* handle, uint32_t timeout_ms, int32_t* out_value);

ofsn_status_t ofsn_platform_signal_watch_destroy(ofsn_platform_signal_watch_t* handle);

ofsn_status_t ofsn_os_runtime_stat(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_PLATFORM_H */

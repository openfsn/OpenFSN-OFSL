/* 由 OFSL Generator 自动生成的 app_shell 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for app_shell. */
#ifndef OFSN_APP_SHELL_H
#define OFSN_APP_SHELL_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_app_shell_clipboard_format_kind_t;
#define OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_PLAIN_TEXT (1)
#define OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_HTML (2)
#define OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_BYTES (3)
#define OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_IMAGE_PNG (4)
#define OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_URI_LIST (5)
#define OFSN_APP_SHELL_CLIPBOARD_FORMAT_KIND_OTHER (6)


typedef int32_t ofsn_app_shell_source_t;
#define OFSN_APP_SHELL_SOURCE_WINDOWS (1)
#define OFSN_APP_SHELL_SOURCE_LINUX (2)
#define OFSN_APP_SHELL_SOURCE_MACOS (3)
#define OFSN_APP_SHELL_SOURCE_IOS (4)
#define OFSN_APP_SHELL_SOURCE_ANDROID (5)
#define OFSN_APP_SHELL_SOURCE_WEB (6)
#define OFSN_APP_SHELL_SOURCE_UNKNOWN (7)



#define OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE (-45001)

#define OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE (-45002)

#define OFSN_APP_SHELL_ERR_NOTIFICATION_UNAVAILABLE (-45003)

#define OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED (-45004)

#define OFSN_APP_SHELL_ERR_LAUNCH_FAILED (-45005)

#define OFSN_APP_SHELL_ERR_HEADLESS_SESSION (-45006)

#define OFSN_APP_SHELL_ERR_FOCUS_REQUIRED (-45007)



ofsn_status_t ofsn_clipboard_text_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);

ofsn_status_t ofsn_clipboard_text_set(const ofsn_context_t* context, const char* text, uint64_t text_len);

ofsn_status_t ofsn_clipboard_bytes_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);

ofsn_status_t ofsn_clipboard_bytes_set(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len);

ofsn_status_t ofsn_clipboard_formats_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_clipboard_html_write(const ofsn_context_t* context, const char* html, uint64_t html_len, const uint8_t* plain_text_fallback, uint64_t plain_text_fallback_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_clipboard_html_read(const ofsn_context_t* context, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_notification_post(const ofsn_context_t* context, const char* title, uint64_t title_len, const char* body, uint64_t body_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_shell_uri_open(const ofsn_context_t* context, const char* uri, uint64_t uri_len);



typedef struct ofsn_clipboard_text_get_operation_t ofsn_clipboard_text_get_operation_t;
#ifndef OFSN_CALLBACK_SCOPE_T_DEFINED
#define OFSN_CALLBACK_SCOPE_T_DEFINED
typedef struct { uint64_t owner_token; uint64_t generation; uint64_t request_token; uint64_t causal_token; } ofsn_callback_scope_t;
#endif
typedef enum ofsn_clipboard_text_get_operation_t_state { OFSN_APP_SHELL_DEFERRED_OPERATION_PENDING = 0, OFSN_APP_SHELL_DEFERRED_OPERATION_READY = 1, OFSN_APP_SHELL_DEFERRED_OPERATION_FAILED = 2, OFSN_APP_SHELL_DEFERRED_OPERATION_CANCELLED = 3, OFSN_APP_SHELL_DEFERRED_OPERATION_CONSUMED = 4 } ofsn_clipboard_text_get_operation_t_state;
ofsn_status_t ofsn_clipboard_text_get_operation_start(const ofsn_context_t* context, uint64_t scope_owner_token, uint64_t scope_generation, uint64_t scope_request_token, uint64_t scope_causal_token, ofsn_clipboard_text_get_operation_t** out_operation);
ofsn_status_t ofsn_clipboard_text_get_operation_request_take(ofsn_clipboard_text_get_operation_t* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token);
ofsn_status_t ofsn_clipboard_text_get_operation_complete(ofsn_clipboard_text_get_operation_t* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status);
ofsn_status_t ofsn_clipboard_text_get_operation_poll(ofsn_clipboard_text_get_operation_t* operation, ofsn_clipboard_text_get_operation_t_state* out_state);
ofsn_status_t ofsn_clipboard_text_get_operation_take(ofsn_clipboard_text_get_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_clipboard_text_get_operation_cancel(ofsn_clipboard_text_get_operation_t* operation);
ofsn_status_t ofsn_clipboard_text_get_operation_destroy(ofsn_clipboard_text_get_operation_t* operation);

typedef struct ofsn_clipboard_text_set_operation_t ofsn_clipboard_text_set_operation_t;
#ifndef OFSN_CALLBACK_SCOPE_T_DEFINED
#define OFSN_CALLBACK_SCOPE_T_DEFINED
typedef struct { uint64_t owner_token; uint64_t generation; uint64_t request_token; uint64_t causal_token; } ofsn_callback_scope_t;
#endif
typedef ofsn_clipboard_text_get_operation_t_state ofsn_clipboard_text_set_operation_t_state;
ofsn_status_t ofsn_clipboard_text_set_operation_start(const ofsn_context_t* context, uint64_t scope_owner_token, uint64_t scope_generation, uint64_t scope_request_token, uint64_t scope_causal_token, const char* text, uint64_t text_len, ofsn_clipboard_text_set_operation_t** out_operation);
ofsn_status_t ofsn_clipboard_text_set_operation_request_take(ofsn_clipboard_text_set_operation_t* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token);
ofsn_status_t ofsn_clipboard_text_set_operation_complete(ofsn_clipboard_text_set_operation_t* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status);
ofsn_status_t ofsn_clipboard_text_set_operation_poll(ofsn_clipboard_text_set_operation_t* operation, ofsn_clipboard_text_set_operation_t_state* out_state);
ofsn_status_t ofsn_clipboard_text_set_operation_take(ofsn_clipboard_text_set_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_clipboard_text_set_operation_cancel(ofsn_clipboard_text_set_operation_t* operation);
ofsn_status_t ofsn_clipboard_text_set_operation_destroy(ofsn_clipboard_text_set_operation_t* operation);

typedef struct ofsn_clipboard_bytes_get_operation_t ofsn_clipboard_bytes_get_operation_t;
#ifndef OFSN_CALLBACK_SCOPE_T_DEFINED
#define OFSN_CALLBACK_SCOPE_T_DEFINED
typedef struct { uint64_t owner_token; uint64_t generation; uint64_t request_token; uint64_t causal_token; } ofsn_callback_scope_t;
#endif
typedef ofsn_clipboard_text_get_operation_t_state ofsn_clipboard_bytes_get_operation_t_state;
ofsn_status_t ofsn_clipboard_bytes_get_operation_start(const ofsn_context_t* context, uint64_t scope_owner_token, uint64_t scope_generation, uint64_t scope_request_token, uint64_t scope_causal_token, ofsn_clipboard_bytes_get_operation_t** out_operation);
ofsn_status_t ofsn_clipboard_bytes_get_operation_request_take(ofsn_clipboard_bytes_get_operation_t* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token);
ofsn_status_t ofsn_clipboard_bytes_get_operation_complete(ofsn_clipboard_bytes_get_operation_t* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status);
ofsn_status_t ofsn_clipboard_bytes_get_operation_poll(ofsn_clipboard_bytes_get_operation_t* operation, ofsn_clipboard_bytes_get_operation_t_state* out_state);
ofsn_status_t ofsn_clipboard_bytes_get_operation_take(ofsn_clipboard_bytes_get_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_clipboard_bytes_get_operation_cancel(ofsn_clipboard_bytes_get_operation_t* operation);
ofsn_status_t ofsn_clipboard_bytes_get_operation_destroy(ofsn_clipboard_bytes_get_operation_t* operation);

typedef struct ofsn_clipboard_bytes_set_operation_t ofsn_clipboard_bytes_set_operation_t;
#ifndef OFSN_CALLBACK_SCOPE_T_DEFINED
#define OFSN_CALLBACK_SCOPE_T_DEFINED
typedef struct { uint64_t owner_token; uint64_t generation; uint64_t request_token; uint64_t causal_token; } ofsn_callback_scope_t;
#endif
typedef ofsn_clipboard_text_get_operation_t_state ofsn_clipboard_bytes_set_operation_t_state;
ofsn_status_t ofsn_clipboard_bytes_set_operation_start(const ofsn_context_t* context, uint64_t scope_owner_token, uint64_t scope_generation, uint64_t scope_request_token, uint64_t scope_causal_token, const uint8_t* data, uint64_t data_len, ofsn_clipboard_bytes_set_operation_t** out_operation);
ofsn_status_t ofsn_clipboard_bytes_set_operation_request_take(ofsn_clipboard_bytes_set_operation_t* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token);
ofsn_status_t ofsn_clipboard_bytes_set_operation_complete(ofsn_clipboard_bytes_set_operation_t* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status);
ofsn_status_t ofsn_clipboard_bytes_set_operation_poll(ofsn_clipboard_bytes_set_operation_t* operation, ofsn_clipboard_bytes_set_operation_t_state* out_state);
ofsn_status_t ofsn_clipboard_bytes_set_operation_take(ofsn_clipboard_bytes_set_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_clipboard_bytes_set_operation_cancel(ofsn_clipboard_bytes_set_operation_t* operation);
ofsn_status_t ofsn_clipboard_bytes_set_operation_destroy(ofsn_clipboard_bytes_set_operation_t* operation);

typedef struct ofsn_notification_post_operation_t ofsn_notification_post_operation_t;
#ifndef OFSN_CALLBACK_SCOPE_T_DEFINED
#define OFSN_CALLBACK_SCOPE_T_DEFINED
typedef struct { uint64_t owner_token; uint64_t generation; uint64_t request_token; uint64_t causal_token; } ofsn_callback_scope_t;
#endif
typedef ofsn_clipboard_text_get_operation_t_state ofsn_notification_post_operation_t_state;
ofsn_status_t ofsn_notification_post_operation_start(const ofsn_context_t* context, uint64_t scope_owner_token, uint64_t scope_generation, uint64_t scope_request_token, uint64_t scope_causal_token, const char* title, uint64_t title_len, const char* body, uint64_t body_len, const uint8_t* options, uint64_t options_len, ofsn_notification_post_operation_t** out_operation);
ofsn_status_t ofsn_notification_post_operation_request_take(ofsn_notification_post_operation_t* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token);
ofsn_status_t ofsn_notification_post_operation_complete(ofsn_notification_post_operation_t* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status);
ofsn_status_t ofsn_notification_post_operation_poll(ofsn_notification_post_operation_t* operation, ofsn_notification_post_operation_t_state* out_state);
ofsn_status_t ofsn_notification_post_operation_take(ofsn_notification_post_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_notification_post_operation_cancel(ofsn_notification_post_operation_t* operation);
ofsn_status_t ofsn_notification_post_operation_destroy(ofsn_notification_post_operation_t* operation);

#ifdef __cplusplus
}
#endif

#endif /* OFSN_APP_SHELL_H */

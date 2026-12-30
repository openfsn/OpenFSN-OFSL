/* 由 OFSL Generator 自动生成的 logger 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for logger. */
#ifndef OFSN_LOGGER_H
#define OFSN_LOGGER_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_logger_session ofsn_logger_session_t;


typedef int32_t ofsn_logger_log_level_t;
#define OFSN_LOGGER_LOG_LEVEL_ERROR (0)
#define OFSN_LOGGER_LOG_LEVEL_WARN (1)
#define OFSN_LOGGER_LOG_LEVEL_INFO (2)
#define OFSN_LOGGER_LOG_LEVEL_DEBUG (3)


typedef int32_t ofsn_logger_sink_profile_kind_t;
#define OFSN_LOGGER_SINK_PROFILE_KIND_MEMORY_RING (1)
#define OFSN_LOGGER_SINK_PROFILE_KIND_STDOUT (2)
#define OFSN_LOGGER_SINK_PROFILE_KIND_ROTATING_SLOT (3)



#define OFSN_LOGGER_ERR_INVALID_LEVEL (-5001)

#define OFSN_LOGGER_ERR_INVALID_SPAN (-5002)

#define OFSN_LOGGER_ERR_SINK_PROFILE_UNAVAILABLE (-5003)



ofsn_status_t ofsn_logger_owner_cleanup(void);

ofsn_status_t ofsn_logger_session_create(const uint8_t* options, uint64_t options_len, ofsn_logger_session_t** out_handle);

ofsn_status_t ofsn_logger_session_destroy(ofsn_logger_session_t* session);

ofsn_status_t ofsn_logger_session_flush(const ofsn_context_t* context, ofsn_logger_session_t* session);

ofsn_status_t ofsn_logger_event_emit(const ofsn_context_t* context, ofsn_logger_session_t* session, const uint8_t* record, uint64_t record_len);

ofsn_status_t ofsn_logger_span_begin(const ofsn_context_t* context, ofsn_logger_session_t* session, const char* name, uint64_t name_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_logger_span_complete(const ofsn_context_t* context, ofsn_logger_session_t* session, const char* span_id, uint64_t span_id_len, int32_t ok);

ofsn_status_t ofsn_logger_diagnostics_read(const ofsn_context_t* context, ofsn_logger_session_t* session, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_logger_recent_query(const ofsn_context_t* context, ofsn_logger_session_t* session, uint32_t limit, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_logger_sink_bind(const ofsn_context_t* context, ofsn_logger_session_t* session, const uint8_t* config, uint64_t config_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_LOGGER_H */

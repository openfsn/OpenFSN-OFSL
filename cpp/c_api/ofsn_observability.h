/* 由 OFSL Generator 自动生成的 observability 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for observability. */
#ifndef OFSN_OBSERVABILITY_H
#define OFSN_OBSERVABILITY_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_observability_metrics_registry ofsn_observability_metrics_registry_t;



#define OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS (-72001)

#define OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_METRIC_NAME (-72002)

#define OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL (-72003)

#define OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_VALUE (-72004)

#define OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER (-72005)



ofsn_status_t ofsn_observability_metrics_registry_create(const uint8_t* options, uint64_t options_len, ofsn_observability_metrics_registry_t** out_handle);

ofsn_status_t ofsn_observability_metrics_counter_add(ofsn_observability_metrics_registry_t* registry, const char* name, uint64_t name_len, double delta, const uint8_t* labels, uint64_t labels_len);

ofsn_status_t ofsn_observability_metrics_gauge_set(ofsn_observability_metrics_registry_t* registry, const char* name, uint64_t name_len, double value, const uint8_t* labels, uint64_t labels_len);

ofsn_status_t ofsn_observability_metrics_histogram_emit(ofsn_observability_metrics_registry_t* registry, const char* name, uint64_t name_len, double value, const uint8_t* labels, uint64_t labels_len);

ofsn_status_t ofsn_observability_metrics_registry_format(ofsn_observability_metrics_registry_t* registry, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_observability_metrics_registry_destroy(ofsn_observability_metrics_registry_t* registry);

ofsn_status_t ofsn_observability_stacktrace_normalize(const char* raw_stacktrace, uint64_t raw_stacktrace_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_observability_trace_parent_parse(const char* header, uint64_t header_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_observability_trace_parent_format(const char* trace_id, uint64_t trace_id_len, const char* parent_id, uint64_t parent_id_len, int32_t sampled, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_observability_trace_state_normalize(const char* header, uint64_t header_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_observability_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_OBSERVABILITY_H */

/* 由 OFSL Generator 自动生成的 config 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for config. */
#ifndef OFSN_CONFIG_H
#define OFSN_CONFIG_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_config ofsn_config_t;


typedef int32_t ofsn_config_config_source_kind_t;
#define OFSN_CONFIG_CONFIG_SOURCE_KIND_JSON (1)
#define OFSN_CONFIG_CONFIG_SOURCE_KIND_KEY_VALUE_ENV (2)
#define OFSN_CONFIG_CONFIG_SOURCE_KIND_FLAT_PROPERTIES (3)



#define OFSN_CONFIG_ERR_KEY_NOT_FOUND (-20001)

#define OFSN_CONFIG_ERR_TYPE_MISMATCH (-20002)



ofsn_status_t ofsn_config_create(ofsn_config_t** out_handle);

ofsn_status_t ofsn_config_exists(ofsn_config_t* config, const char* path, uint64_t path_len, int32_t* out_value);

ofsn_status_t ofsn_config_find(ofsn_config_t* config, const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_config_get(ofsn_config_t* config, const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_config_string_get(ofsn_config_t* config, const char* path, uint64_t path_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_config_boolean_get(ofsn_config_t* config, const char* path, uint64_t path_len, int32_t* out_value);

ofsn_status_t ofsn_config_number_get(ofsn_config_t* config, const char* path, uint64_t path_len, double* out_value);

ofsn_status_t ofsn_config_pointer_find(ofsn_config_t* config, const char* pointer, uint64_t pointer_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_config_pointer_get(ofsn_config_t* config, const char* pointer, uint64_t pointer_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_config_value_source_get(ofsn_config_t* config, const char* pointer, uint64_t pointer_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_config_destroy(ofsn_config_t* config);


typedef struct ofsn_config_sources_set_operation_t ofsn_config_sources_set_operation_t;
typedef enum ofsn_config_operation_state_t {
  OFSN_CONFIG_OPERATION_PENDING = 0,
  OFSN_CONFIG_OPERATION_READY = 1,
  OFSN_CONFIG_OPERATION_FAILED = 2,
  OFSN_CONFIG_OPERATION_CANCELLED = 3,
  OFSN_CONFIG_OPERATION_CONSUMED = 4,
} ofsn_config_operation_state_t;
ofsn_status_t ofsn_config_sources_set(ofsn_config_t* config, const uint8_t* request, uint64_t request_len, ofsn_config_sources_set_operation_t** out_operation);
ofsn_status_t ofsn_config_sources_set_operation_poll(ofsn_config_sources_set_operation_t* operation, ofsn_config_operation_state_t* out_state);
ofsn_status_t ofsn_config_sources_set_operation_take(ofsn_config_sources_set_operation_t* operation);
ofsn_status_t ofsn_config_sources_set_operation_cancel(ofsn_config_sources_set_operation_t* operation);
ofsn_status_t ofsn_config_sources_set_operation_destroy(ofsn_config_sources_set_operation_t* operation);

typedef struct ofsn_config_layered_sources_set_operation_t ofsn_config_layered_sources_set_operation_t;
ofsn_status_t ofsn_config_layered_sources_set(ofsn_config_t* config, const uint8_t* sources, uint64_t sources_len, ofsn_config_layered_sources_set_operation_t** out_operation);
ofsn_status_t ofsn_config_layered_sources_set_operation_poll(ofsn_config_layered_sources_set_operation_t* operation, ofsn_config_operation_state_t* out_state);
ofsn_status_t ofsn_config_layered_sources_set_operation_take(ofsn_config_layered_sources_set_operation_t* operation);
ofsn_status_t ofsn_config_layered_sources_set_operation_cancel(ofsn_config_layered_sources_set_operation_t* operation);
ofsn_status_t ofsn_config_layered_sources_set_operation_destroy(ofsn_config_layered_sources_set_operation_t* operation);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_CONFIG_H */

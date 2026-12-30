/* 由 OFSL Generator 自动生成的 id_snowflake 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for id_snowflake. */
#ifndef OFSN_ID_SNOWFLAKE_H
#define OFSN_ID_SNOWFLAKE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_snowflake_id128 ofsn_snowflake_id128_t;
typedef struct ofsn_snowflake ofsn_snowflake_t;





ofsn_status_t ofsn_snowflake_create(uint64_t epoch_ms, uint8_t datacenter_id, uint8_t worker_id, const uint8_t* state, uint64_t state_len, ofsn_snowflake_t** out_handle);

ofsn_status_t ofsn_snowflake_read(ofsn_snowflake_t* handle, uint64_t timestamp_ms, uint64_t* out_value);

ofsn_status_t ofsn_snowflake_parse(uint64_t id, uint64_t epoch_ms, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_snowflake_get(ofsn_snowflake_t* handle, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_snowflake_destroy(ofsn_snowflake_t* handle);

ofsn_status_t ofsn_uuid_v4_generate(uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_uuid_v7_generate(uint64_t timestamp_ms, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_uuid_parse(const char* text, uint64_t text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_id_snowflake_owner_cleanup(void);

ofsn_status_t ofsn_snowflake_id128_create(uint64_t epoch_ms, uint32_t node_id, const uint8_t* state, uint64_t state_len, ofsn_snowflake_id128_t** out_handle);

ofsn_status_t ofsn_snowflake_id128_next(ofsn_snowflake_id128_t* handle, uint64_t timestamp_ms, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_snowflake_id128_parse(const char* id_hex, uint64_t id_hex_len, uint64_t epoch_ms, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_snowflake_id128_get(ofsn_snowflake_id128_t* handle, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_snowflake_id128_destroy(ofsn_snowflake_id128_t* handle);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_ID_SNOWFLAKE_H */

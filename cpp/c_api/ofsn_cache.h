/* 由 OFSL Generator 自动生成的 cache 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for cache. */
#ifndef OFSN_CACHE_H
#define OFSN_CACHE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_cache ofsn_cache_t;



#define OFSN_CACHE_ERR_CACHE_KEY_INVALID (-71001)

#define OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID (-71002)



ofsn_status_t ofsn_cache_open(const ofsn_context_t* context, const uint8_t* options, uint64_t options_len, ofsn_cache_t** out_handle);

ofsn_status_t ofsn_cache_set(const ofsn_context_t* context, ofsn_cache_t* cache, const char* key, uint64_t key_len, const uint8_t* value, uint64_t value_len, const uint8_t* ttl_ms, uint64_t ttl_ms_len);

ofsn_status_t ofsn_cache_get(const ofsn_context_t* context, ofsn_cache_t* cache, const char* key, uint64_t key_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_cache_exists(const ofsn_context_t* context, ofsn_cache_t* cache, const char* key, uint64_t key_len, int32_t* out_value);

ofsn_status_t ofsn_cache_remove(const ofsn_context_t* context, ofsn_cache_t* cache, const char* key, uint64_t key_len, int32_t* out_value);

ofsn_status_t ofsn_cache_clear(const ofsn_context_t* context, ofsn_cache_t* cache);

ofsn_status_t ofsn_cache_stat(const ofsn_context_t* context, ofsn_cache_t* cache, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_cache_close(const ofsn_context_t* context, ofsn_cache_t* cache);

ofsn_status_t ofsn_cache_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CACHE_H */

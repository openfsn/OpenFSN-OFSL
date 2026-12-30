/* 由 OFSL Generator 自动生成的 collections_concurrent 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for collections_concurrent. */
#ifndef OFSN_COLLECTIONS_CONCURRENT_H
#define OFSN_COLLECTIONS_CONCURRENT_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_collections_concurrent_list ofsn_collections_concurrent_list_t;
typedef struct ofsn_collections_concurrent_map ofsn_collections_concurrent_map_t;
typedef struct ofsn_collections_concurrent_set ofsn_collections_concurrent_set_t;


typedef int32_t ofsn_collections_concurrent_value_kind_t;
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_NULL (1)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_BOOLEAN (2)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_INT8 (3)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_UINT8 (4)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_INT16 (5)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_UINT16 (6)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_INT32 (7)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_UINT32 (8)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_INT64 (9)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_UINT64 (10)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_FLOAT32 (11)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_FLOAT64 (12)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_CODE_POINT (13)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_STRING (14)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_BYTES (15)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_LIST (16)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_DEQUE (17)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_MAP (18)
#define OFSN_COLLECTIONS_CONCURRENT_VALUE_KIND_SET (19)





ofsn_status_t ofsn_collections_concurrent_list_create(ofsn_collections_concurrent_list_t** out_handle);

ofsn_status_t ofsn_collections_concurrent_list_destroy(ofsn_collections_concurrent_list_t* list);

ofsn_status_t ofsn_collections_concurrent_list_count(ofsn_collections_concurrent_list_t* list, uint64_t* out_value);

ofsn_status_t ofsn_collections_concurrent_list_clear(ofsn_collections_concurrent_list_t* list);

ofsn_status_t ofsn_collections_concurrent_list_push(ofsn_collections_concurrent_list_t* list, const uint8_t* value, uint64_t value_len, uint64_t* out_value);

ofsn_status_t ofsn_collections_concurrent_list_pop(ofsn_collections_concurrent_list_t* list, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_concurrent_list_get(ofsn_collections_concurrent_list_t* list, uint64_t index, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_concurrent_list_set(ofsn_collections_concurrent_list_t* list, uint64_t index, const uint8_t* value, uint64_t value_len);

ofsn_status_t ofsn_collections_concurrent_list_list(ofsn_collections_concurrent_list_t* list, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_concurrent_map_create(ofsn_collections_concurrent_map_t** out_handle);

ofsn_status_t ofsn_collections_concurrent_map_destroy(ofsn_collections_concurrent_map_t* map);

ofsn_status_t ofsn_collections_concurrent_map_count(ofsn_collections_concurrent_map_t* map, uint64_t* out_value);

ofsn_status_t ofsn_collections_concurrent_map_clear(ofsn_collections_concurrent_map_t* map);

ofsn_status_t ofsn_collections_concurrent_map_set(ofsn_collections_concurrent_map_t* map, const char* key, uint64_t key_len, const uint8_t* value, uint64_t value_len);

ofsn_status_t ofsn_collections_concurrent_map_get(ofsn_collections_concurrent_map_t* map, const char* key, uint64_t key_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_concurrent_map_exists(ofsn_collections_concurrent_map_t* map, const char* key, uint64_t key_len, int32_t* out_value);

ofsn_status_t ofsn_collections_concurrent_map_remove(ofsn_collections_concurrent_map_t* map, const char* key, uint64_t key_len, int32_t* out_value);

ofsn_status_t ofsn_collections_concurrent_map_list(ofsn_collections_concurrent_map_t* map, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_concurrent_set_create(ofsn_collections_concurrent_set_t** out_handle);

ofsn_status_t ofsn_collections_concurrent_set_destroy(ofsn_collections_concurrent_set_t* set);

ofsn_status_t ofsn_collections_concurrent_set_count(ofsn_collections_concurrent_set_t* set, uint64_t* out_value);

ofsn_status_t ofsn_collections_concurrent_set_clear(ofsn_collections_concurrent_set_t* set);

ofsn_status_t ofsn_collections_concurrent_set_add(ofsn_collections_concurrent_set_t* set, const uint8_t* value, uint64_t value_len, int32_t* out_value);

ofsn_status_t ofsn_collections_concurrent_set_exists(ofsn_collections_concurrent_set_t* set, const uint8_t* value, uint64_t value_len, int32_t* out_value);

ofsn_status_t ofsn_collections_concurrent_set_remove(ofsn_collections_concurrent_set_t* set, const uint8_t* value, uint64_t value_len, int32_t* out_value);

ofsn_status_t ofsn_collections_concurrent_set_list(ofsn_collections_concurrent_set_t* set, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_concurrent_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_COLLECTIONS_CONCURRENT_H */

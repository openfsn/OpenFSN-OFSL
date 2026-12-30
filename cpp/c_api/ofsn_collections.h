/* 由 OFSL Generator 自动生成的 collections 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for collections. */
#ifndef OFSN_COLLECTIONS_H
#define OFSN_COLLECTIONS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_collections_deque ofsn_collections_deque_t;


typedef int32_t ofsn_collections_deque_end_t;
#define OFSN_COLLECTIONS_DEQUE_END_FRONT (1)
#define OFSN_COLLECTIONS_DEQUE_END_BACK (2)


typedef int32_t ofsn_collections_sort_order_t;
#define OFSN_COLLECTIONS_SORT_ORDER_ASCENDING (1)
#define OFSN_COLLECTIONS_SORT_ORDER_DESCENDING (2)


typedef int32_t ofsn_collections_value_kind_t;
#define OFSN_COLLECTIONS_VALUE_KIND_NULL (1)
#define OFSN_COLLECTIONS_VALUE_KIND_BOOLEAN (2)
#define OFSN_COLLECTIONS_VALUE_KIND_INT8 (3)
#define OFSN_COLLECTIONS_VALUE_KIND_UINT8 (4)
#define OFSN_COLLECTIONS_VALUE_KIND_INT16 (5)
#define OFSN_COLLECTIONS_VALUE_KIND_UINT16 (6)
#define OFSN_COLLECTIONS_VALUE_KIND_INT32 (7)
#define OFSN_COLLECTIONS_VALUE_KIND_UINT32 (8)
#define OFSN_COLLECTIONS_VALUE_KIND_INT64 (9)
#define OFSN_COLLECTIONS_VALUE_KIND_UINT64 (10)
#define OFSN_COLLECTIONS_VALUE_KIND_FLOAT32 (11)
#define OFSN_COLLECTIONS_VALUE_KIND_FLOAT64 (12)
#define OFSN_COLLECTIONS_VALUE_KIND_CODE_POINT (13)
#define OFSN_COLLECTIONS_VALUE_KIND_STRING (14)
#define OFSN_COLLECTIONS_VALUE_KIND_BYTES (15)
#define OFSN_COLLECTIONS_VALUE_KIND_LIST (16)
#define OFSN_COLLECTIONS_VALUE_KIND_DEQUE (17)
#define OFSN_COLLECTIONS_VALUE_KIND_MAP (18)
#define OFSN_COLLECTIONS_VALUE_KIND_SET (19)





ofsn_status_t ofsn_collections_deque_create(ofsn_collections_value_kind_t element_kind, uint64_t max_entries, uint64_t max_payload_bytes, ofsn_collections_deque_t** out_handle);

ofsn_status_t ofsn_collections_value_create(ofsn_collections_value_kind_t kind, uint64_t scalar_payload, const uint8_t* bytes_payload, uint64_t bytes_payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_value_copy(const uint8_t* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_value_kind_get(const uint8_t* value, uint64_t value_len, ofsn_collections_value_kind_t* out_value);

ofsn_status_t ofsn_collections_value_scalar_get(const uint8_t* value, uint64_t value_len, uint64_t* out_value);

ofsn_status_t ofsn_collections_value_bytes_copy(const uint8_t* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_deque_destroy(ofsn_collections_deque_t* deque);

ofsn_status_t ofsn_collections_deque_size_get(ofsn_collections_deque_t* deque, uint64_t* out_value);

ofsn_status_t ofsn_collections_deque_clear(ofsn_collections_deque_t* deque);

ofsn_status_t ofsn_collections_deque_push(ofsn_collections_deque_t* deque, ofsn_collections_deque_end_t end, const uint8_t* value, uint64_t value_len);

ofsn_status_t ofsn_collections_deque_peek(ofsn_collections_deque_t* deque, ofsn_collections_deque_end_t end, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);

ofsn_status_t ofsn_collections_deque_pop(ofsn_collections_deque_t* deque, ofsn_collections_deque_end_t end, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);

ofsn_status_t ofsn_collections_list_sort(const uint8_t* list, uint64_t list_len, ofsn_collections_sort_order_t order, uint64_t offset, uint64_t count, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_list_binary_search_find(const uint8_t* list, uint64_t list_len, const uint8_t* value, uint64_t value_len, ofsn_collections_sort_order_t order, uint64_t offset, uint64_t count, uint64_t* out_value, int32_t* out_present);

ofsn_status_t ofsn_collections_list_reverse(const uint8_t* list, uint64_t list_len, uint64_t offset, uint64_t count, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_list_rotate(const uint8_t* list, uint64_t list_len, uint64_t offset, uint64_t count, int64_t distance, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_list_equal(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, int32_t* out_value);

ofsn_status_t ofsn_collections_value_canonical_json_encode(const uint8_t* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_value_canonical_json_decode(ofsn_collections_value_kind_t expected_kind, const uint8_t* payload, uint64_t payload_len, uint32_t max_depth, uint64_t max_nodes, uint64_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_owner_cleanup(void);

ofsn_status_t ofsn_collections_bitset_create(uint32_t bit_capacity, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_bitset_set(const uint8_t* bits, uint64_t bits_len, uint32_t bit_index, int32_t value, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_bitset_get(const uint8_t* bits, uint64_t bits_len, uint32_t bit_index, int32_t* out_value);

ofsn_status_t ofsn_collections_bitset_count(const uint8_t* bits, uint64_t bits_len, uint32_t* out_value);

ofsn_status_t ofsn_collections_bitset_and_execute(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_bitset_or_execute(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_bitset_xor_execute(const uint8_t* left, uint64_t left_len, const uint8_t* right, uint64_t right_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_ordered_map_set(const uint8_t* entries, uint64_t entries_len, const char* key, uint64_t key_len, const char* value_json, uint64_t value_json_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_ordered_map_get(const uint8_t* entries, uint64_t entries_len, const char* key, uint64_t key_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);

ofsn_status_t ofsn_collections_ordered_map_remove(const uint8_t* entries, uint64_t entries_len, const char* key, uint64_t key_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_ordered_map_range_query(const uint8_t* entries, uint64_t entries_len, const char* min_key, uint64_t min_key_len, const char* max_key, uint64_t max_key_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_ordered_set_insert(const uint8_t* items, uint64_t items_len, const char* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_ordered_set_remove(const uint8_t* items, uint64_t items_len, const char* value, uint64_t value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_ordered_set_exists(const uint8_t* items, uint64_t items_len, const char* value, uint64_t value_len, int32_t* out_value);

ofsn_status_t ofsn_collections_ordered_set_range_query(const uint8_t* items, uint64_t items_len, const char* min_value, uint64_t min_value_len, const char* max_value, uint64_t max_value_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_priority_queue_push(const uint8_t* items, uint64_t items_len, int64_t priority, const char* payload_json, uint64_t payload_json_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_collections_priority_queue_peek(const uint8_t* items, uint64_t items_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);

ofsn_status_t ofsn_collections_priority_queue_pop(const uint8_t* items, uint64_t items_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_COLLECTIONS_H */

/* 由 OFSL Generator 自动生成的 atomic 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for atomic. */
#ifndef OFSN_ATOMIC_H
#define OFSN_ATOMIC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_atomic_value ofsn_atomic_value_t;


typedef int32_t ofsn_atomic_fetch_operation_t;
#define OFSN_ATOMIC_FETCH_OPERATION_ADD (1)
#define OFSN_ATOMIC_FETCH_OPERATION_SUBTRACT (2)
#define OFSN_ATOMIC_FETCH_OPERATION_BITWISE_AND (3)
#define OFSN_ATOMIC_FETCH_OPERATION_BITWISE_OR (4)
#define OFSN_ATOMIC_FETCH_OPERATION_BITWISE_XOR (5)


typedef int32_t ofsn_atomic_memory_order_t;
#define OFSN_ATOMIC_MEMORY_ORDER_RELAXED (1)
#define OFSN_ATOMIC_MEMORY_ORDER_ACQUIRE (2)
#define OFSN_ATOMIC_MEMORY_ORDER_RELEASE (3)
#define OFSN_ATOMIC_MEMORY_ORDER_ACQUIRE_RELEASE (4)
#define OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT (5)


typedef int32_t ofsn_atomic_type_t;
#define OFSN_ATOMIC_TYPE_BOOLEAN (1)
#define OFSN_ATOMIC_TYPE_INT32 (2)
#define OFSN_ATOMIC_TYPE_UINT32 (3)
#define OFSN_ATOMIC_TYPE_INT64 (4)
#define OFSN_ATOMIC_TYPE_UINT64 (5)





ofsn_status_t ofsn_atomic_value_create(ofsn_atomic_type_t type, uint64_t initial_value, ofsn_atomic_value_t** out_handle);

ofsn_status_t ofsn_atomic_value_destroy(ofsn_atomic_value_t* value);

ofsn_status_t ofsn_atomic_value_load(ofsn_atomic_value_t* value, ofsn_atomic_memory_order_t order, uint64_t* out_value);

ofsn_status_t ofsn_atomic_value_store(ofsn_atomic_value_t* value, uint64_t new_value, ofsn_atomic_memory_order_t order);

ofsn_status_t ofsn_atomic_value_exchange_execute(ofsn_atomic_value_t* value, uint64_t new_value, ofsn_atomic_memory_order_t order, uint64_t* out_value);

ofsn_status_t ofsn_atomic_value_compare_exchange_execute(ofsn_atomic_value_t* value, uint64_t expected, uint64_t desired, ofsn_atomic_memory_order_t success_order, ofsn_atomic_memory_order_t failure_order, uint64_t* out_observed, int32_t* out_exchanged);

ofsn_status_t ofsn_atomic_value_fetch_operation_execute(ofsn_atomic_value_t* value, ofsn_atomic_fetch_operation_t operation, uint64_t operand, ofsn_atomic_memory_order_t order, uint64_t* out_value);

ofsn_status_t ofsn_atomic_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_ATOMIC_H */

/* 由 OFSL Generator 自动生成的 storage 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for storage. */
#ifndef OFSN_STORAGE_H
#define OFSN_STORAGE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_storage ofsn_storage_t;



#define OFSN_STORAGE_ERR_NOT_FOUND (-2001)

#define OFSN_STORAGE_ERR_NOT_INITIALIZED (-2002)

#define OFSN_STORAGE_ERR_CORRUPT_BLOB (-2003)



ofsn_status_t ofsn_storage_create(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, ofsn_storage_t** out_handle);

ofsn_status_t ofsn_storage_set(const ofsn_context_t* context, ofsn_storage_t* store, const uint8_t* key, uint64_t key_len, const uint8_t* value, uint64_t value_len);

ofsn_status_t ofsn_storage_get(const ofsn_context_t* context, ofsn_storage_t* store, const uint8_t* key, uint64_t key_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_storage_remove(const ofsn_context_t* context, ofsn_storage_t* store, const uint8_t* key, uint64_t key_len);

ofsn_status_t ofsn_storage_clear(const ofsn_context_t* context, ofsn_storage_t* store);

ofsn_status_t ofsn_storage_save(const ofsn_context_t* context, ofsn_storage_t* store, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_storage_load(const ofsn_context_t* context, ofsn_storage_t* store, const uint8_t* snapshot, uint64_t snapshot_len);

ofsn_status_t ofsn_storage_destroy(ofsn_storage_t* store);

ofsn_status_t ofsn_storage_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_STORAGE_H */

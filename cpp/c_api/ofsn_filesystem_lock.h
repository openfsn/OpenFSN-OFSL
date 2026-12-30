/* 由 OFSL Generator 自动生成的 filesystem_lock 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for filesystem_lock. */
#ifndef OFSN_FILESYSTEM_LOCK_H
#define OFSN_FILESYSTEM_LOCK_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_lock_handle ofsn_lock_handle_t;



#define OFSN_FILESYSTEM_LOCK_ERR_NOT_FOUND (-36001)

#define OFSN_FILESYSTEM_LOCK_ERR_ACCESS_DENIED (-36003)

#define OFSN_FILESYSTEM_LOCK_ERR_LOCK_CONFLICT (-36005)

#define OFSN_FILESYSTEM_LOCK_ERR_IS_DIRECTORY (-36006)

#define OFSN_FILESYSTEM_LOCK_ERR_IO_FAILED (-36008)

#define OFSN_FILESYSTEM_LOCK_ERR_INVALID_SIZE (-36009)



ofsn_status_t ofsn_filesystem_lock_owner_cleanup(void);

ofsn_status_t ofsn_lock_handle_open(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, const uint8_t* request, uint64_t request_len, ofsn_lock_handle_t** out_handle);

ofsn_status_t ofsn_lock_handle_stat(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_lock_handle_t* handle, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_lock_handle_flush(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_lock_handle_t* handle);

ofsn_status_t ofsn_lock_handle_resize(const ofsn_context_t* context, const uint8_t* owner, uint64_t owner_len, ofsn_lock_handle_t* handle, uint64_t length);

ofsn_status_t ofsn_lock_handle_unlock(ofsn_lock_handle_t* handle);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FILESYSTEM_LOCK_H */

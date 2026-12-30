/* 由 OFSL Generator 自动生成的 secret_store 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for secret_store. */
#ifndef OFSN_SECRET_STORE_H
#define OFSN_SECRET_STORE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE (-44001)

#define OFSN_SECRET_STORE_ERR_SECRET_NOT_FOUND (-44002)

#define OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE (-44003)

#define OFSN_SECRET_STORE_ERR_HEADLESS_SESSION (-44004)



ofsn_status_t ofsn_secret_entry_set(const ofsn_context_t* context, const char* service, uint64_t service_len, const char* account, uint64_t account_len, const uint8_t* secret, uint64_t secret_len);

ofsn_status_t ofsn_secret_entry_get(const ofsn_context_t* context, const char* service, uint64_t service_len, const char* account, uint64_t account_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len, int32_t* out_present);

ofsn_status_t ofsn_secret_entry_remove(const ofsn_context_t* context, const char* service, uint64_t service_len, const char* account, uint64_t account_len, int32_t* out_value);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_SECRET_STORE_H */

/* 由 OFSL Generator 自动生成的 network_tls 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for network_tls. */
#ifndef OFSN_NETWORK_TLS_H
#define OFSN_NETWORK_TLS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_tls_session ofsn_tls_session_t;



#define OFSN_NETWORK_TLS_ERR_INVALID_ARG (-3001)

#define OFSN_NETWORK_TLS_ERR_NOT_INITIALIZED (-3002)

#define OFSN_NETWORK_TLS_ERR_NOT_SUPPORTED (-3003)

#define OFSN_NETWORK_TLS_ERR_RESOURCE_EXHAUSTED (-3004)

#define OFSN_NETWORK_TLS_ERR_BUSY (-3005)

#define OFSN_NETWORK_TLS_ERR_TIMEOUT (-3006)

#define OFSN_NETWORK_TLS_ERR_PERMISSION_DENIED (-3007)

#define OFSN_NETWORK_TLS_ERR_INTERNAL (-3008)



ofsn_status_t ofsn_tls_connect(const ofsn_context_t* context, const uint8_t* options, uint64_t options_len, ofsn_tls_session_t** out_handle);

ofsn_status_t ofsn_tls_session_info(const ofsn_context_t* context, ofsn_tls_session_t* session, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_tls_session_write(const ofsn_context_t* context, ofsn_tls_session_t* session, const uint8_t* data, uint64_t data_len, uint64_t* out_value);

ofsn_status_t ofsn_tls_session_read(const ofsn_context_t* context, ofsn_tls_session_t* session, uint64_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_tls_session_connect(const ofsn_context_t* context, ofsn_tls_session_t* session, const char* server_name, uint64_t server_name_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_tls_session_destroy(ofsn_tls_session_t* session);

ofsn_status_t ofsn_network_tls_owner_cleanup(void);

ofsn_status_t ofsn_network_tls_redirect_validate(const char* target_url, uint64_t target_url_len, const uint8_t* blocked_cidrs, uint64_t blocked_cidrs_len, int32_t allow_private_ip, int32_t* out_value);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_NETWORK_TLS_H */

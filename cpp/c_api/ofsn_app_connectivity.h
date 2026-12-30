/* 由 OFSL Generator 自动生成的 app_connectivity 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for app_connectivity. */
#ifndef OFSN_APP_CONNECTIVITY_H
#define OFSN_APP_CONNECTIVITY_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_app_connectivity_network_connectivity_state_t;
#define OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE (1)
#define OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE (2)
#define OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_METERED (3)
#define OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_RESTRICTED (4)


typedef int32_t ofsn_app_connectivity_network_transport_kind_t;
#define OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_ETHERNET (1)
#define OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_WIFI (2)
#define OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_CELLULAR (3)
#define OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_LOOPBACK (4)
#define OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN (5)


typedef int32_t ofsn_app_connectivity_proxy_mode_t;
#define OFSN_APP_CONNECTIVITY_PROXY_MODE_DIRECT (1)
#define OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTP (2)
#define OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTPS (3)
#define OFSN_APP_CONNECTIVITY_PROXY_MODE_SOCKS5 (4)



#define OFSN_APP_CONNECTIVITY_ERR_CONNECTIVITY_UNAVAILABLE (-65001)

#define OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL (-65002)

#define OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED (-65003)



ofsn_status_t ofsn_app_network_status_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_app_proxy_resolve(const ofsn_context_t* context, const char* target_url, uint64_t target_url_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_APP_CONNECTIVITY_H */

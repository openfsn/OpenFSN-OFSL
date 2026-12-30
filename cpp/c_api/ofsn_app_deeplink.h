/* 由 OFSL Generator 自动生成的 app_deeplink 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for app_deeplink. */
#ifndef OFSN_APP_DEEPLINK_H
#define OFSN_APP_DEEPLINK_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_APP_DEEPLINK_ERR_URI_TOO_LONG (-67001)

#define OFSN_APP_DEEPLINK_ERR_SCHEME_DENIED (-67002)

#define OFSN_APP_DEEPLINK_ERR_INVALID_URI (-67003)

#define OFSN_APP_DEEPLINK_ERR_OPEN_FAILED (-67004)

#define OFSN_APP_DEEPLINK_ERR_HEADLESS_SESSION (-67005)



ofsn_status_t ofsn_app_deeplink_uri_validate(const char* raw_uri, uint64_t raw_uri_len, const uint8_t* policy, uint64_t policy_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_app_deeplink_uri_open(const ofsn_context_t* context, const char* raw_uri, uint64_t raw_uri_len, const uint8_t* policy, uint64_t policy_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_app_initial_deeplink_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_APP_DEEPLINK_H */

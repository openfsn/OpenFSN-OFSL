/* 由 OFSL Generator 自动生成的 app_permissions 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for app_permissions. */
#ifndef OFSN_APP_PERMISSIONS_H
#define OFSN_APP_PERMISSIONS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_app_permissions_permission_grant_status_t;
#define OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED (1)
#define OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED (2)
#define OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_PROMPT (3)
#define OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_RESTRICTED (4)
#define OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED (5)



#define OFSN_APP_PERMISSIONS_ERR_INVALID_PERMISSION_NAME (-66001)

#define OFSN_APP_PERMISSIONS_ERR_QUERY_UNAVAILABLE (-66002)



ofsn_status_t ofsn_app_permission_status_query(const ofsn_context_t* context, const char* permission_name, uint64_t permission_name_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_app_supported_permissions_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_APP_PERMISSIONS_H */

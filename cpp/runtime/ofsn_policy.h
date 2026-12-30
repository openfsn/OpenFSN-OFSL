// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#ifndef OFSN_POLICY_H
// 管理ABI仅接收受管配置与原authority令牌，宿主能力由真实Provider验证。
#define OFSN_POLICY_H
#include "ofsn_authority.h"
#ifdef __cplusplus
extern "C" {
#endif
ofsn_status_t ofsn_trusted_application_authority_create_v1(const uint8_t*, uint64_t, uint8_t*, uint64_t, uint64_t*);
ofsn_status_t ofsn_host_authority_bind_managed_v1(const uint8_t*, uint64_t, uint8_t*, uint64_t, uint64_t*);
ofsn_status_t ofsn_resource_owner_create_managed_v1(const uint8_t*, uint64_t, const uint8_t*, uint64_t,
    uint8_t*, uint64_t, uint64_t*);
ofsn_status_t ofsn_policy_publish_v1(const uint8_t*, uint64_t, const uint8_t*, uint64_t, uint8_t*, uint64_t, uint64_t*);
ofsn_status_t ofsn_policy_query_v1(const uint8_t*, uint64_t, uint8_t*, uint64_t, uint64_t*);
#ifdef __cplusplus
}
#endif
#endif

// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
// 身份仅由可信宿主签发，令牌绑定所属Runtime；生产缺保护启动材料时拒绝绑定。
#ifndef OFSN_AUTHORITY_H
#define OFSN_AUTHORITY_H

#include "ofsn_context.h"
#include "ofsn_status.h"
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define OFSN_AUTHORITY_TOKEN_BYTES 32
#define OFSN_GRANT_SCOPE_EXACT 1
#define OFSN_GRANT_SCOPE_SUBTREE 2

ofsn_status_t ofsn_host_authority_bind_v1(uint8_t* out_authority, uint64_t out_capacity, uint64_t* out_length);
ofsn_status_t ofsn_resource_owner_create_v1(const uint8_t* authority, uint64_t authority_len,
    const char* authenticated_subject, uint64_t subject_len, const char* resource_domain,
    uint64_t domain_len, uint64_t maximum_contexts, uint8_t* out_owner,
    uint64_t out_capacity, uint64_t* out_length);
ofsn_status_t ofsn_grant_issue_v1(const uint8_t* authority, uint64_t authority_len,
    const uint8_t* owner, uint64_t owner_len, const char* canonical_uri, uint64_t uri_len,
    int32_t scope_kind, const uint8_t* scopes_json, uint64_t scopes_len,
    uint64_t expires_at_ms, uint8_t* out_grant, uint64_t out_capacity,
    uint64_t* out_length, uint64_t* out_generation);
ofsn_status_t ofsn_grant_revoke_v1(const uint8_t* authority, uint64_t authority_len,
    uint8_t* grant_inout, uint64_t grant_len, uint64_t expected_generation, uint64_t* out_generation);
ofsn_status_t ofsn_verified_context_bind_v1(const uint8_t* authority, uint64_t authority_len,
    const uint8_t* owner, uint64_t owner_len, const uint8_t* grant, uint64_t grant_len,
    uint64_t expected_generation, ofsn_context_t** out_context);
ofsn_status_t ofsn_verified_context_destroy_v1(const uint8_t* owner, uint64_t owner_len,
    ofsn_context_t** context_inout);
ofsn_status_t ofsn_resource_cleanup_v1(const uint8_t* owner, uint64_t owner_len,
    uint8_t* resource_inout, uint64_t resource_len);
ofsn_status_t ofsn_resource_owner_close_v1(uint8_t* owner_inout, uint64_t owner_len);
ofsn_status_t ofsn_resource_owner_shutdown_v1(uint8_t* owner_inout, uint64_t owner_len);
ofsn_status_t ofsn_host_authority_shutdown_v1(uint8_t* authority_inout, uint64_t authority_len);

#ifdef __cplusplus
}
#endif
#endif

// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/context-runtime
// 共享设施 ofsn_context：Zero Trust 运行时权限载体的稳定 C ABI 入口。
// 调用方用 canonical UTF-8 JSON string array 创建 context，再以 borrow 方式传给模块；
// 模块与 C++ Core 只能查询权限，不能解析或持有其内部表示。
#ifndef OFSN_CONTEXT_H
#define OFSN_CONTEXT_H

#include <stdint.h>

#include "ofsn_status.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct ofsn_context ofsn_context_t;

enum ofsn_authorization_route {
  OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL = 1,
  OFSN_AUTHORIZATION_ROUTE_MANAGED_R1 = 2
};
ofsn_status_t ofsn_context_check_authorization_route_v1(const ofsn_context_t* context, uint32_t route);
ofsn_status_t ofsn_context_verify_condition_v1(const ofsn_context_t* context, const char* condition_id,
    uint64_t condition_len, int32_t* out_satisfied);

enum ofsn_tls_material_purpose {
  OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE = 1,
  OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY = 2,
  OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE = 3
};

typedef ofsn_status_t (*ofsn_tls_material_resolve_fn)(
    void* user_data,
    const char* reference,
    uint64_t reference_length,
    uint32_t purpose,
    uint64_t maximum_bytes,
    const uint8_t** out_bytes,
    uint64_t* out_length,
    void** out_token);

typedef void (*ofsn_tls_material_release_fn)(void* user_data, void* token);

ofsn_status_t ofsn_context_create_from_json(
    const uint8_t* permissions_json,
    uint64_t permissions_len,
    ofsn_context_t** out_context);

ofsn_status_t ofsn_context_destroy(ofsn_context_t* context);

ofsn_status_t ofsn_context_has_permission(
    const ofsn_context_t* context,
    const char* scope,
    uint64_t scope_len,
    int32_t* out_allowed);

ofsn_status_t ofsn_context_set_tls_material_resolver(
    ofsn_context_t* context,
    ofsn_tls_material_resolve_fn resolve,
    ofsn_tls_material_release_fn release,
    void* user_data);

#ifdef __cplusplus
}
#endif

#endif /* OFSN_CONTEXT_H */

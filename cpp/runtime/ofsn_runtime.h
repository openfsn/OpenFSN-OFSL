// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/context-runtime
// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/permission-error-code
// runtime 聚合头：一次性引入 OFSL 共享运行时设施，供 C++ Core 与 C API 胶水层统一包含。
// 汇总跨边界堆分配（ofsn_alloc）、权限 context（ofsn_context）、CSPRNG（ofsn_random）与全局状态码（ofsn_status），
// 这些设施被所有模块的 .wasm 静态链入，不属于任何单一业务模块。
#ifndef OFSN_RUNTIME_H
#define OFSN_RUNTIME_H

#include "ofsn_alloc.h"
#include "ofsn_authority.h"
#include "ofsn_context.h"
#include "ofsn_runtime_debug.h"
#include "ofsn_policy.h"
#include "ofsn_random.h"
#include "ofsn_status.h"

#endif /* OFSN_RUNTIME_H */

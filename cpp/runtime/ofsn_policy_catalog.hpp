// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#pragma once
#include <string_view>

#if !defined(OFSN_POLICY_CATALOG_SEPARATE) && defined(OFSN_COMPILED_POLICY_CATALOG_INCLUDE)
#include OFSN_COMPILED_POLICY_CATALOG_INCLUDE
#endif

namespace ofsl::runtime::policy {
#if defined(OFSN_POLICY_CATALOG_SEPARATE)
// 每个物理库必须绑定自己的目录，不能被其他已加载库抢占。
#if defined(__GNUC__) && !defined(_WIN32)
__attribute__((visibility("hidden")))
#endif
std::string_view compiledPolicyCatalog() noexcept;
#else
// 保留直接编译 policy.cpp 的既有测试入口，不增加外部链接要求。
static inline std::string_view compiledPolicyCatalog() noexcept {
#if defined(OFSN_COMPILED_POLICY_CATALOG_INCLUDE)
  return kOfsnCompiledPolicyCatalog;
#else
  return {};
#endif
}
#endif
}

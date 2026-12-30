// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#include "ofsn_policy_catalog.hpp"
#if defined(OFSN_COMPILED_POLICY_CATALOG_INCLUDE)
#include OFSN_COMPILED_POLICY_CATALOG_INCLUDE
#endif

namespace ofsl::runtime::policy {
// 目录数据归当前物理 Runtime 独占，共享实现只读取本实例的绑定。
std::string_view compiledPolicyCatalog() noexcept {
#if defined(OFSN_COMPILED_POLICY_CATALOG_INCLUDE)
  return kOfsnCompiledPolicyCatalog;
#else
  return {};
#endif
}
}

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_lifecycle Core 实现：统一守卫 P14 权限、空指针与两阶段缓冲契约（零未授权 STL、零异常）。
#include "app_lifecycle_core.h"

#include "../../pal/app_lifecycle/app_lifecycle_pal.hpp"

#include <cstdint>

namespace ofsl::app_lifecycle {
namespace {

constexpr const char kPermLifecycleRead[] = "app.lifecycle.read";
constexpr std::uint64_t kPermLifecycleReadLen = 18ULL;

ofsn_status_t verifyReadPermission(const ofsn_context_t* context) noexcept {
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeStatus = ofsn_context_check_authorization_route_v1(
      context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeStatus != OFSN_OK) return routeStatus;
  std::int32_t allowed = 0;
  const ofsn_status_t permStatus = ofsn_context_has_permission(
      context, kPermLifecycleRead, kPermLifecycleReadLen, &allowed);
  if (permStatus != OFSN_OK) return permStatus;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

}  // namespace

ofsn_status_t getState(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  const ofsn_status_t authStatus = verifyReadPermission(context);
  if (authStatus != OFSN_OK) {
    *out_len = 0ULL;
    return authStatus;
  }
  return ofsl::pal::app_lifecycle::query_state_json(out_buf, out_cap, out_len);
}

ofsn_status_t getMemoryPressure(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  const ofsn_status_t authStatus = verifyReadPermission(context);
  if (authStatus != OFSN_OK) {
    *out_len = 0ULL;
    return authStatus;
  }
  return ofsl::pal::app_lifecycle::query_memory_pressure_json(out_buf, out_cap, out_len);
}

ofsn_status_t getLaunchInfo(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  const ofsn_status_t authStatus = verifyReadPermission(context);
  if (authStatus != OFSN_OK) {
    *out_len = 0ULL;
    return authStatus;
  }
  return ofsl::pal::app_lifecycle::query_launch_info_json(out_buf, out_cap, out_len);
}

}  // namespace ofsl::app_lifecycle

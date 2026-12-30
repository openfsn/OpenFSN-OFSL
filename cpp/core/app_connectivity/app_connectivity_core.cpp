// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_connectivity Core 实现：统一守卫 P14 权限、targetUrl 合法性与凭据剥离不变量（零未授权 STL、零异常）。
#include "app_connectivity_core.h"

#include "../../pal/app_connectivity/app_connectivity_pal.hpp"
#include "../../pal/app_connectivity/app_connectivity_proxy_sanitize.hpp"

#include <cstddef>
#include <cstdint>

namespace ofsl::app_connectivity {
namespace {

constexpr const char kPermConnectivityRead[] = "app.connectivity.read";
constexpr std::uint64_t kPermConnectivityReadLen = 21ULL;

ofsn_status_t verifyReadPermission(const ofsn_context_t* context) noexcept {
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeStatus = ofsn_context_check_authorization_route_v1(
      context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeStatus != OFSN_OK) return routeStatus;
  std::int32_t allowed = 0;
  const ofsn_status_t permStatus = ofsn_context_has_permission(
      context, kPermConnectivityRead, kPermConnectivityReadLen, &allowed);
  if (permStatus != OFSN_OK) return permStatus;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

}  // namespace

ofsn_status_t getNetworkStatus(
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
  return ofsl::pal::app_connectivity::query_network_status_json(out_buf, out_cap, out_len);
}

ofsn_status_t resolveProxy(
    const ofsn_context_t* context,
    const char* target_url,
    std::uint64_t target_url_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (target_url == nullptr && target_url_len != 0ULL) {
    *out_len = 0ULL;
    return OFSN_ERR_NULL_PTR;
  }
  const ofsn_status_t authStatus = verifyReadPermission(context);
  if (authStatus != OFSN_OK) {
    *out_len = 0ULL;
    return authStatus;
  }
  ofsl::pal::app_connectivity::ParsedTargetUrl parsed{};
  const ofsn_status_t urlStatus = ofsl::pal::app_connectivity::validate_and_parse_target_url(
      target_url, target_url_len, &parsed);
  if (urlStatus != OFSN_OK) {
    *out_len = 0ULL;
    return urlStatus;
  }
  return ofsl::pal::app_connectivity::resolve_proxy_json(
      target_url, target_url_len, out_buf, out_cap, out_len);
}

}  // namespace ofsl::app_connectivity

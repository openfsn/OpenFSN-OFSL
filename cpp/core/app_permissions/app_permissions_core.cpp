// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_permissions Core 实现：统一守卫 P14 权限、白名单权限名强校验与纯只读无弹窗语义（零未授权 STL、零异常）。
#include "app_permissions_core.h"

#include "../../pal/app_permissions/app_permissions_common.hpp"
#include "../../pal/app_permissions/app_permissions_pal.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::app_permissions {
namespace {

constexpr const char kPermQuery[] = "app.permissions.query";
constexpr std::uint64_t kPermQueryLen = 21ULL;

ofsn_status_t verifyQueryPermission(const ofsn_context_t* context) noexcept {
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeStatus = ofsn_context_check_authorization_route_v1(
      context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeStatus != OFSN_OK) return routeStatus;
  std::int32_t allowed = 0;
  const ofsn_status_t permStatus = ofsn_context_has_permission(
      context, kPermQuery, kPermQueryLen, &allowed);
  if (permStatus != OFSN_OK) return permStatus;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

}  // namespace

ofsn_status_t queryStatus(
    const ofsn_context_t* context,
    const char* permission_name,
    std::uint64_t permission_name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (permission_name == nullptr && permission_name_len != 0ULL) {
    *out_len = 0ULL;
    return OFSN_ERR_NULL_PTR;
  }
  const ofsn_status_t authStatus = verifyQueryPermission(context);
  if (authStatus != OFSN_OK) {
    *out_len = 0ULL;
    return authStatus;
  }
  if (permission_name_len == 0ULL || permission_name_len > 64ULL ||
      !ofsl::runtime::is_valid_utf8(
          reinterpret_cast<const std::uint8_t*>(permission_name),
          static_cast<std::size_t>(permission_name_len)) ||
      ofsl::pal::app_permissions::find_known_permission_index(
          permission_name, static_cast<std::size_t>(permission_name_len)) < 0) {
    *out_len = 0ULL;
    return OFSN_APP_PERMISSIONS_ERR_INVALID_PERMISSION_NAME;
  }
  return ofsl::pal::app_permissions::query_permission_status_json(
      permission_name, permission_name_len, out_buf, out_cap, out_len);
}

ofsn_status_t listSupportedPermissions(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  const ofsn_status_t authStatus = verifyQueryPermission(context);
  if (authStatus != OFSN_OK) {
    *out_len = 0ULL;
    return authStatus;
  }
  return ofsl::pal::app_permissions::list_supported_permissions_json(out_buf, out_cap, out_len);
}

}  // namespace ofsl::app_permissions

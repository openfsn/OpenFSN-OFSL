// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_permissions Core 公开契约类型与 C ABI 锚点声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_APP_PERMISSIONS_APP_PERMISSIONS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_APP_PERMISSIONS_APP_PERMISSIONS_CORE_H_

#include "../../c_api/ofsn_app_permissions.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::app_permissions {

// 操作系统权限授权状态枚举。
enum class PermissionGrantStatus : std::int32_t {
  GRANTED = 1,
  DENIED = 2,
  PROMPT = 3,
  RESTRICTED = 4,
  UNSUPPORTED = 5,
};

// 单个操作系统权限的纯只读状态查询结果。
struct PermissionStatusResult final {
  ofsl::ofstd::TextStorage permissionName;
  PermissionGrantStatus status = PermissionGrantStatus::UNSUPPORTED;
  bool canRequestInHostUi = false;
  bool requiresOsSettings = false;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> detail;
};

// 宿主支持只读查询的权限条目描述符。
struct SupportedPermissionDescriptor final {
  ofsl::ofstd::TextStorage permissionName;
  bool supported = false;
  bool canRequestInHostUi = false;
  bool requiresOsSettings = false;
};

// 宿主支持只读查询的权限清单结果。
struct SupportedPermissionsResult final {
  ofsl::ofstd::ValueStorage<SupportedPermissionDescriptor> items;
};

ofsn_status_t queryStatus(
    const ofsn_context_t* context,
    const char* permission_name,
    std::uint64_t permission_name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t listSupportedPermissions(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::app_permissions

#endif  // OPENFSN_OFSL_CPP_CORE_APP_PERMISSIONS_APP_PERMISSIONS_CORE_H_

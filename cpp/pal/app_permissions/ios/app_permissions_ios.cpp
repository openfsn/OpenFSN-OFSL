// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// iOS 平台纯只读权限查询 PAL 实现（绝不触发系统权限请求弹窗）。
#include "../app_permissions_common.hpp"
#include "../app_permissions_pal.hpp"

#include <cstddef>
#include <cstdint>

namespace ofsl::pal::app_permissions {

ofsn_status_t query_permission_status_json(
    const char* permission_name,
    std::uint64_t permission_name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  const int idx = find_known_permission_index(
      permission_name, static_cast<std::size_t>(permission_name_len));
  if (idx < 0) {
    if (out_len != nullptr) *out_len = 0ULL;
    return OFSN_APP_PERMISSIONS_ERR_INVALID_PERMISSION_NAME;
  }
  const char* canonical = kKnownPermissionNames[idx];
  switch (idx) {
    case kPermUsb:
      return encode_permission_status_json(
          canonical, OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED,
          false, false, "ios_usb_unsupported", out_buf, out_cap, out_len);
    case kPermStorage:
      return encode_permission_status_json(
          canonical, OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED,
          false, false, "ios_app_container", out_buf, out_cap, out_len);
    default:
      return encode_permission_status_json(
          canonical, OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_PROMPT,
          true, true, "ios_host_ui_required", out_buf, out_cap, out_len);
  }
}

ofsn_status_t list_supported_permissions_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static constexpr PermissionDescriptorRow kRows[kKnownPermissionCount] = {
      {"biometrics", true, true, true},
      {"bluetooth", true, true, true},
      {"camera", true, true, true},
      {"clipboard.read", true, true, true},
      {"clipboard.write", true, true, true},
      {"location", true, true, true},
      {"microphone", true, true, true},
      {"notifications", true, true, true},
      {"storage", true, false, false},
      {"usb", false, false, false},
  };
  return encode_supported_permissions_json(
      kRows, kKnownPermissionCount, out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_permissions

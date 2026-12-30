// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// Linux 平台纯只读权限查询 PAL 实现（检测桌面会话与设备节点只读权限，绝不弹窗）。
#include "../app_permissions_common.hpp"
#include "../app_permissions_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdlib>

#if defined(__linux__)
#include <unistd.h>
#endif

namespace ofsl::pal::app_permissions {
namespace {

#if defined(__linux__)
bool hasDesktopSession() noexcept {
  const char* d = std::getenv("DISPLAY");
  const char* w = std::getenv("WAYLAND_DISPLAY");
  return (d != nullptr && d[0] != '\0') || (w != nullptr && w[0] != '\0');
}
#endif

}  // namespace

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
#if defined(__linux__)
  const char* canonical = kKnownPermissionNames[idx];
  std::int32_t status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED;
  bool canRequest = false;
  bool requiresSettings = false;
  const char* detail = nullptr;

  switch (idx) {
    case kPermClipboardRead:
    case kPermClipboardWrite:
    case kPermNotifications: {
      const bool desktop = hasDesktopSession();
      status = desktop ? OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED
                       : OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_RESTRICTED;
      detail = desktop ? "linux_desktop_session" : "headless_session";
      break;
    }
    case kPermStorage:
      status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED;
      detail = "posix_process_access";
      break;
    case kPermCamera:
      status = (::access("/dev/video0", R_OK) == 0)
                   ? OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED
                   : OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED;
      requiresSettings = (status == OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED);
      detail = "v4l2_device_node";
      break;
    case kPermMicrophone:
      status = (::access("/dev/snd", R_OK) == 0)
                   ? OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED
                   : OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED;
      requiresSettings = (status == OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED);
      detail = "alsa_device_node";
      break;
    case kPermUsb:
      status = (::access("/dev/bus/usb", R_OK) == 0)
                   ? OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED
                   : OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED;
      requiresSettings = (status == OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED);
      detail = "usb_device_node";
      break;
    case kPermLocation:
    case kPermBiometrics:
    case kPermBluetooth:
      status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED;
      detail = "linux_host_readonly";
      break;
    default:
      return OFSN_APP_PERMISSIONS_ERR_INVALID_PERMISSION_NAME;
  }
  return encode_permission_status_json(
      canonical, status, canRequest, requiresSettings, detail, out_buf, out_cap, out_len);
#else
  if (out_len != nullptr) *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t list_supported_permissions_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
#if defined(__linux__)
  static constexpr PermissionDescriptorRow kRows[kKnownPermissionCount] = {
      {"biometrics", false, false, false},
      {"bluetooth", false, false, false},
      {"camera", true, false, true},
      {"clipboard.read", true, false, false},
      {"clipboard.write", true, false, false},
      {"location", false, false, false},
      {"microphone", true, false, true},
      {"notifications", true, false, false},
      {"storage", true, false, false},
      {"usb", true, false, true},
  };
  return encode_supported_permissions_json(
      kRows, kKnownPermissionCount, out_buf, out_cap, out_len);
#else
  if (out_len != nullptr) *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::app_permissions

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_permissions 权限白名单定义与零异常 Canonical JSON 编码辅助（供六端 PAL 共享，严禁任何 GUI 弹窗）。
#ifndef OFSL_PAL_APP_PERMISSIONS_COMMON_HPP
#define OFSL_PAL_APP_PERMISSIONS_COMMON_HPP

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#include "ofsn_app_permissions.h"
#include "ofsn_status.h"

namespace ofsl::pal::app_permissions {

enum KnownPermissionId : int {
  kPermBiometrics = 0,
  kPermBluetooth = 1,
  kPermCamera = 2,
  kPermClipboardRead = 3,
  kPermClipboardWrite = 4,
  kPermLocation = 5,
  kPermMicrophone = 6,
  kPermNotifications = 7,
  kPermStorage = 8,
  kPermUsb = 9,
  kKnownPermissionCount = 10,
};

inline constexpr const char* kKnownPermissionNames[kKnownPermissionCount] = {
    "biometrics",
    "bluetooth",
    "camera",
    "clipboard.read",
    "clipboard.write",
    "location",
    "microphone",
    "notifications",
    "storage",
    "usb",
};

struct PermissionDescriptorRow final {
  const char* name;
  bool supported;
  bool canRequestInHostUi;
  bool requiresOsSettings;
};

inline int find_known_permission_index(const char* name, std::size_t len) noexcept {
  if (name == nullptr || len == 0U || len > 64U) return -1;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(name[i]);
    const bool ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-';
    if (!ok) return -1;
  }
  for (int idx = 0; idx < kKnownPermissionCount; ++idx) {
    const std::size_t expectedLen = std::strlen(kKnownPermissionNames[idx]);
    if (len == expectedLen && std::memcmp(name, kKnownPermissionNames[idx], len) == 0) {
      return idx;
    }
  }
  return -1;
}

inline ofsn_status_t copy_json_out(
    const char* data,
    std::size_t len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

inline ofsn_status_t encode_permission_status_json(
    const char* permName,
    std::int32_t status,
    bool canRequestInHostUi,
    bool requiresOsSettings,
    const char* detail,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  char json[384]{};
  int n = 0;
  if (detail != nullptr && detail[0] != '\0') {
    n = std::snprintf(
        json,
        sizeof(json),
        "{\"canRequestInHostUi\":%s,\"detail\":\"%s\",\"permissionName\":\"%s\",\"requiresOsSettings\":%s,\"status\":%d}",
        canRequestInHostUi ? "true" : "false",
        detail,
        permName,
        requiresOsSettings ? "true" : "false",
        static_cast<int>(status));
  } else {
    n = std::snprintf(
        json,
        sizeof(json),
        "{\"canRequestInHostUi\":%s,\"detail\":null,\"permissionName\":\"%s\",\"requiresOsSettings\":%s,\"status\":%d}",
        canRequestInHostUi ? "true" : "false",
        permName,
        requiresOsSettings ? "true" : "false",
        static_cast<int>(status));
  }
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_PERMISSIONS_ERR_QUERY_UNAVAILABLE;
  }
  return copy_json_out(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
}

inline ofsn_status_t encode_supported_permissions_json(
    const PermissionDescriptorRow* rows,
    std::size_t count,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  char json[2048]{};
  std::size_t pos = 0U;
  const int head = std::snprintf(json, sizeof(json), "{\"items\":[");
  if (head <= 0) return OFSN_APP_PERMISSIONS_ERR_QUERY_UNAVAILABLE;
  pos = static_cast<std::size_t>(head);

  for (std::size_t i = 0U; i < count; ++i) {
    const int written = std::snprintf(
        json + pos,
        sizeof(json) - pos,
        "%s{\"canRequestInHostUi\":%s,\"permissionName\":\"%s\",\"requiresOsSettings\":%s,\"supported\":%s}",
        i == 0U ? "" : ",",
        rows[i].canRequestInHostUi ? "true" : "false",
        rows[i].name,
        rows[i].requiresOsSettings ? "true" : "false",
        rows[i].supported ? "true" : "false");
    if (written <= 0 || static_cast<std::size_t>(written) >= sizeof(json) - pos) {
      return OFSN_APP_PERMISSIONS_ERR_QUERY_UNAVAILABLE;
    }
    pos += static_cast<std::size_t>(written);
  }
  if (pos + 2U >= sizeof(json)) return OFSN_APP_PERMISSIONS_ERR_QUERY_UNAVAILABLE;
  json[pos++] = ']';
  json[pos++] = '}';
  json[pos] = '\0';
  return copy_json_out(json, pos, out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_permissions

#endif  // OFSL_PAL_APP_PERMISSIONS_COMMON_HPP

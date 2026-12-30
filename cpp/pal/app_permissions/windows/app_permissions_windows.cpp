// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// Windows 平台纯只读权限查询 PAL 实现（只读注册表 ConsentStore/ToastEnabled 与桌面会话探测，绝不弹窗）。
#include "../app_permissions_common.hpp"
#include "../app_permissions_pal.hpp"

#include <cstddef>
#include <cstdint>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace ofsl::pal::app_permissions {
namespace {

#if defined(_WIN32)

bool isInteractiveDesktop() noexcept {
  HWINSTA winsta = GetProcessWindowStation();
  if (winsta == nullptr) return false;
  USEROBJECTFLAGS flags{};
  DWORD needed = 0;
  if (GetUserObjectInformationW(winsta, UOI_FLAGS, &flags, sizeof(flags), &needed) == FALSE) {
    return false;
  }
  return (flags.dwFlags & WSF_VISIBLE) != 0U;
}

std::int32_t queryWindowsConsentStore(const wchar_t* subKey) noexcept {
  wchar_t valBuf[64]{};
  DWORD bufBytes = sizeof(valBuf);
  const LONG rc = RegGetValueW(
      HKEY_CURRENT_USER, subKey, L"Value", RRF_RT_REG_SZ, nullptr, valBuf, &bufBytes);
  if (rc != ERROR_SUCCESS) {
    return OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_PROMPT;
  }
  if (_wcsicmp(valBuf, L"Allow") == 0) {
    return OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED;
  }
  if (_wcsicmp(valBuf, L"Deny") == 0) {
    return OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED;
  }
  return OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_PROMPT;
}

std::int32_t queryWindowsToastEnabled() noexcept {
  DWORD enabled = 1U;
  DWORD size = sizeof(enabled);
  const LONG rc = RegGetValueW(
      HKEY_CURRENT_USER,
      L"Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications",
      L"ToastEnabled",
      RRF_RT_REG_DWORD,
      nullptr,
      &enabled,
      &size);
  if (rc == ERROR_SUCCESS && enabled == 0U) {
    return OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED;
  }
  return OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED;
}

bool hasWinBioDll() noexcept {
  HMODULE mod = LoadLibraryExW(L"winbio.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (mod == nullptr) return false;
  FreeLibrary(mod);
  return true;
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
#if defined(_WIN32)
  const char* canonical = kKnownPermissionNames[idx];
  std::int32_t status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED;
  bool canRequest = false;
  bool requiresSettings = false;
  const char* detail = nullptr;

  switch (idx) {
    case kPermClipboardRead:
    case kPermClipboardWrite: {
      const bool interactive = isInteractiveDesktop();
      status = interactive ? OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED
                           : OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_RESTRICTED;
      detail = interactive ? "windows_desktop_session" : "headless_session";
      break;
    }
    case kPermStorage:
      status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED;
      detail = "windows_user_sandbox";
      break;
    case kPermNotifications:
      status = queryWindowsToastEnabled();
      requiresSettings = (status == OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_DENIED);
      detail = "windows_push_notifications";
      break;
    case kPermCamera:
      status = queryWindowsConsentStore(
          L"Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam");
      requiresSettings = (status != OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED);
      detail = "windows_consent_store";
      break;
    case kPermMicrophone:
      status = queryWindowsConsentStore(
          L"Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone");
      requiresSettings = (status != OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED);
      detail = "windows_consent_store";
      break;
    case kPermLocation:
      status = queryWindowsConsentStore(
          L"Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\location");
      requiresSettings = (status != OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED);
      detail = "windows_consent_store";
      break;
    case kPermBiometrics:
      if (hasWinBioDll()) {
        status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_PROMPT;
        canRequest = true;
        requiresSettings = true;
        detail = "windows_hello_readonly";
      } else {
        status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED;
        detail = "winbio_unavailable";
      }
      break;
    case kPermBluetooth:
    case kPermUsb:
      status = OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED;
      detail = "windows_desktop_device_access";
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
#if defined(_WIN32)
  static constexpr PermissionDescriptorRow kRows[kKnownPermissionCount] = {
      {"biometrics", true, true, true},
      {"bluetooth", true, false, false},
      {"camera", true, false, true},
      {"clipboard.read", true, false, false},
      {"clipboard.write", true, false, false},
      {"location", true, false, true},
      {"microphone", true, false, true},
      {"notifications", true, false, true},
      {"storage", true, false, false},
      {"usb", true, false, false},
  };
  return encode_supported_permissions_json(
      kRows, kKnownPermissionCount, out_buf, out_cap, out_len);
#else
  if (out_len != nullptr) *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::app_permissions

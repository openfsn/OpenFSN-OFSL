// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// WASM 平台纯只读权限真实探测 PAL 实现（读取 Notification.permission、宿主只读预探测快照与 Web API 能力，绝不弹窗）。
#include "../app_permissions_common.hpp"
#include "../app_permissions_pal.hpp"

#include <cstddef>
#include <cstdint>

#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>

// 同步纯只读探测浏览器权限状态（绝不调用 requestPermission 或触发交互式弹窗）：
// bit 0..3 = PermissionGrantStatus；bit 4 = canRequestInHostUi；bit 5 = requiresOsSettings；bit 8..11 = detail 码。
EM_JS(int, ofsl_wasm_probe_permission_bits, (int permId), {
  const GRANTED = 1;
  const DENIED = 2;
  const PROMPT = 3;
  const RESTRICTED = 4;
  const UNSUPPORTED = 5;
  const pack = (st, canReq, reqSet, detailCode) =>
      (st & 0xF) | (canReq ? 16 : 0) | (reqSet ? 32 : 0) | ((detailCode & 0xF) << 8);

  const names = [
    "biometrics", "bluetooth", "camera", "clipboard.read", "clipboard.write",
    "location", "microphone", "notifications", "storage", "usb",
  ];
  if (permId < 0 || permId >= names.length) return pack(UNSUPPORTED, false, false, 6);
  const name = names[permId];

  try {
    // 1. 若宿主已注入只读预探测权限快照，优先反映真实异步探测结果。
    const snap =
        typeof globalThis !== "undefined" &&
        globalThis.__OFSL_PERMISSION_SNAPSHOT__ &&
        typeof globalThis.__OFSL_PERMISSION_SNAPSHOT__ === "object"
            ? globalThis.__OFSL_PERMISSION_SNAPSHOT__
            : null;
    if (snap && Object.prototype.hasOwnProperty.call(snap, name)) {
      const raw = typeof snap[name] === "string" ? snap[name].toLowerCase() : "";
      if (raw === "granted") return pack(GRANTED, false, false, 2);
      if (raw === "denied") return pack(DENIED, false, true, 2);
      if (raw === "prompt" || raw === "default") return pack(PROMPT, true, false, 2);
      if (raw === "restricted") return pack(RESTRICTED, false, true, 2);
      if (raw === "unsupported") return pack(UNSUPPORTED, false, false, 2);
    }

    const hasGlobal = typeof globalThis !== "undefined";
    const nav = hasGlobal && globalThis.navigator ? globalThis.navigator : null;

    // 2. 通知权限直接读取浏览器同步标准属性 Notification.permission。
    if (permId === 7) {
      const notif = hasGlobal ? globalThis.Notification : null;
      if (notif && typeof notif.permission === "string") {
        const p = notif.permission.toLowerCase();
        if (p === "granted") return pack(GRANTED, false, false, 1);
        if (p === "denied") return pack(DENIED, false, true, 1);
        if (p === "default") return pack(PROMPT, true, false, 1);
      }
      return pack(UNSUPPORTED, false, false, nav ? 5 : 7);
    }

    // 3. 剪贴板按 navigator.clipboard 读写接口真实存在性判定。
    if (permId === 3) {
      const cb = nav && nav.clipboard ? nav.clipboard : null;
      if (cb && (typeof cb.readText === "function" || typeof cb.read === "function")) {
        return pack(PROMPT, true, false, 3);
      }
      return pack(UNSUPPORTED, false, false, nav ? 4 : 7);
    }
    if (permId === 4) {
      const cb = nav && nav.clipboard ? nav.clipboard : null;
      if (cb && (typeof cb.writeText === "function" || typeof cb.write === "function")) {
        return pack(PROMPT, true, false, 3);
      }
      return pack(UNSUPPORTED, false, false, nav ? 4 : 7);
    }

    // 4. 摄像头/麦克风/定位按 Web 媒体与地理位置只读 API 存在性判定。
    if (permId === 2 || permId === 6) {
      const md = nav && nav.mediaDevices ? nav.mediaDevices : null;
      if (md && typeof md.getUserMedia === "function") {
        return pack(PROMPT, true, false, 0);
      }
      return pack(UNSUPPORTED, false, false, nav ? 5 : 7);
    }
    if (permId === 5) {
      const geo = nav && nav.geolocation ? nav.geolocation : null;
      if (geo && typeof geo.getCurrentPosition === "function") {
        return pack(PROMPT, true, false, 0);
      }
      return pack(UNSUPPORTED, false, false, nav ? 5 : 7);
    }

    // 5. 其余系统级权限（biometrics/bluetooth/storage/usb）在浏览器沙箱诚实返回 UNSUPPORTED。
    return pack(UNSUPPORTED, false, false, 6);
  } catch (_) {
    return pack(UNSUPPORTED, false, false, 6);
  }
});
#endif

namespace ofsl::pal::app_permissions {
#if defined(__EMSCRIPTEN__)
namespace {

const char* detailTextForCode(int code) noexcept {
  switch (code) {
    case 0: return "web_permissions_subset";
    case 1: return "web_notification_api";
    case 2: return "web_permission_snapshot";
    case 3: return "web_clipboard_api_available";
    case 4: return "web_clipboard_api_unavailable";
    case 5: return "web_api_unavailable";
    case 6: return "web_sandbox_unsupported";
    case 7: return "web_non_browser_env";
    default: return "web_permissions_subset";
  }
}

}  // namespace
#endif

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
#if defined(__EMSCRIPTEN__)
  const int packed = ofsl_wasm_probe_permission_bits(idx);
  const int rawStatus = packed & 0xF;
  const std::int32_t status =
      (rawStatus >= OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED &&
       rawStatus <= OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED)
          ? static_cast<std::int32_t>(rawStatus)
          : OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED;
  const bool canReq = (packed & 16) != 0;
  const bool reqSet = (packed & 32) != 0;
  const int detailCode = (packed >> 8) & 0xF;
  return encode_permission_status_json(
      canonical, status, canReq, reqSet, detailTextForCode(detailCode), out_buf, out_cap, out_len);
#else
  switch (idx) {
    case kPermClipboardRead:
    case kPermClipboardWrite:
    case kPermNotifications:
    case kPermCamera:
    case kPermMicrophone:
    case kPermLocation:
      return encode_permission_status_json(
          canonical, OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_PROMPT,
          true, false, "web_permissions_subset", out_buf, out_cap, out_len);
    case kPermStorage:
    case kPermBiometrics:
    case kPermBluetooth:
    case kPermUsb:
      return encode_permission_status_json(
          canonical, OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED,
          false, false, "web_sandbox_unsupported", out_buf, out_cap, out_len);
    default:
      return OFSN_APP_PERMISSIONS_ERR_INVALID_PERMISSION_NAME;
  }
#endif
}

ofsn_status_t list_supported_permissions_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
#if defined(__EMSCRIPTEN__)
  PermissionDescriptorRow rows[kKnownPermissionCount]{};
  for (int idx = 0; idx < kKnownPermissionCount; ++idx) {
    const int packed = ofsl_wasm_probe_permission_bits(idx);
    const int rawStatus = packed & 0xF;
    const bool supported =
        rawStatus >= OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_GRANTED &&
        rawStatus < OFSN_APP_PERMISSIONS_PERMISSION_GRANT_STATUS_UNSUPPORTED;
    rows[idx] = {
        kKnownPermissionNames[idx],
        supported,
        (packed & 16) != 0,
        (packed & 32) != 0,
    };
  }
  return encode_supported_permissions_json(
      rows, kKnownPermissionCount, out_buf, out_cap, out_len);
#else
  static constexpr PermissionDescriptorRow kRows[kKnownPermissionCount] = {
      {"biometrics", false, false, false},
      {"bluetooth", false, false, false},
      {"camera", true, true, false},
      {"clipboard.read", true, true, false},
      {"clipboard.write", true, true, false},
      {"location", true, true, false},
      {"microphone", true, true, false},
      {"notifications", true, true, false},
      {"storage", false, false, false},
      {"usb", false, false, false},
  };
  return encode_supported_permissions_json(
      kRows, kKnownPermissionCount, out_buf, out_cap, out_len);
#endif
}

}  // namespace ofsl::pal::app_permissions

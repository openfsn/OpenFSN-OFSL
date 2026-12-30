// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// WASM 平台网络连通性真实探测（navigator.onLine + navigator.connection）与 DIRECT 脱敏代理决议 PAL 实现（零未授权 STL、零异常）。
#include "../app_connectivity_pal.hpp"
#include "../app_connectivity_proxy_sanitize.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>

#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>

// 读取浏览器 navigator.onLine 与 Network Information API，返回位打包结果：
// bit 0..3 = NetworkConnectivityState；bit 4..7 = NetworkTransportKind；bit 8 = isMetered。
EM_JS(int, ofsl_wasm_probe_connectivity_bits, (), {
  const STATE_ONLINE = 1;
  const STATE_OFFLINE = 2;
  const STATE_METERED = 3;
  const KIND_ETHERNET = 1;
  const KIND_WIFI = 2;
  const KIND_CELLULAR = 3;
  const KIND_UNKNOWN = 5;
  try {
    if (typeof globalThis === "undefined" || !globalThis.navigator) {
      return STATE_ONLINE | (KIND_UNKNOWN << 4);
    }
    const nav = globalThis.navigator;
    const isOnline = typeof nav.onLine === "boolean" ? nav.onLine : true;
    const conn = nav.connection || nav.mozConnection || nav.webkitConnection || null;
    const rawType = conn && typeof conn.type === "string" ? conn.type.toLowerCase() : "";
    const effType =
        conn && typeof conn.effectiveType === "string" ? conn.effectiveType.toLowerCase() : "";
    const saveData = Boolean(conn && conn.saveData === true);

    let transport = KIND_UNKNOWN;
    if (rawType === "ethernet") {
      transport = KIND_ETHERNET;
    } else if (rawType === "wifi" || rawType === "wimax") {
      transport = KIND_WIFI;
    } else if (rawType === "cellular") {
      transport = KIND_CELLULAR;
    } else if (effType === "slow-2g" || effType === "2g" || effType === "3g") {
      transport = KIND_CELLULAR;
    }

    const isMetered = saveData || transport === KIND_CELLULAR;
    let state = STATE_ONLINE;
    if (!isOnline || rawType === "none") {
      state = STATE_OFFLINE;
    } else if (isMetered) {
      state = STATE_METERED;
    }
    return (state & 0xF) | ((transport & 0xF) << 4) | (isMetered ? 256 : 0);
  } catch (_) {
    return STATE_ONLINE | (KIND_UNKNOWN << 4);
  }
});
#endif

namespace ofsl::pal::app_connectivity {

ofsn_status_t query_network_status_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }

  std::int32_t state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE;
  std::int32_t transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN;
  bool isMetered = false;

#if defined(__EMSCRIPTEN__)
  const int packed = ofsl_wasm_probe_connectivity_bits();
  const int rawState = packed & 0xF;
  const int rawTransport = (packed >> 4) & 0xF;
  if (rawState >= OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE &&
      rawState <= OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_RESTRICTED) {
    state = static_cast<std::int32_t>(rawState);
  }
  if (rawTransport >= OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_ETHERNET &&
      rawTransport <= OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN) {
    transport = static_cast<std::int32_t>(rawTransport);
  }
  isMetered = (packed & 256) != 0;
#endif

  char json[192]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"hasProxy\":false,\"isMetered\":%s,\"state\":%d,\"transportKind\":%d}",
      isMetered ? "true" : "false",
      static_cast<int>(state),
      static_cast<int>(transport));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_CONNECTIVITY_ERR_CONNECTIVITY_UNAVAILABLE;
  }
  return detail::copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
}

ofsn_status_t resolve_proxy_json(
    const char* target_url,
    std::uint64_t target_url_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  ParsedTargetUrl target{};
  const ofsn_status_t urlSt = validate_and_parse_target_url(target_url, target_url_len, &target);
  if (urlSt != OFSN_OK) {
    if (out_len != nullptr) *out_len = 0ULL;
    return urlSt;
  }
  return resolve_sanitized_proxy_json_from_raw(
      target, nullptr, nullptr, nullptr, out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_connectivity

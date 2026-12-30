// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// iOS 平台网络连通性与受控脱敏代理决议 PAL 实现（零未授权 STL、零异常）。
#include "../app_connectivity_pal.hpp"
#include "../app_connectivity_proxy_sanitize.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>

namespace ofsl::pal::app_connectivity {

ofsn_status_t query_network_status_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  char json[192]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"hasProxy\":false,\"isMetered\":false,\"state\":%d,\"transportKind\":%d}",
      static_cast<int>(OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE),
      static_cast<int>(OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN));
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

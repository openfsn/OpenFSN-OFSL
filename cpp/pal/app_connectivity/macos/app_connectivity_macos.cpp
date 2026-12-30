// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// macOS 平台网络连通性（getifaddrs）与环境变量脱敏代理决议 PAL 实现（零未授权 STL、零异常）。
#include "../app_connectivity_pal.hpp"
#include "../app_connectivity_proxy_sanitize.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#if defined(__APPLE__) && defined(__MACH__)
#include <ifaddrs.h>
#include <net/if.h>
#endif

namespace ofsl::pal::app_connectivity {

ofsn_status_t query_network_status_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__APPLE__) && defined(__MACH__)
  std::int32_t state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE;
  std::int32_t transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN;
  bool hasLoopback = false;

  struct ifaddrs* ifaddr = nullptr;
  if (::getifaddrs(&ifaddr) == 0 && ifaddr != nullptr) {
    for (struct ifaddrs* cur = ifaddr; cur != nullptr; cur = cur->ifa_next) {
      if ((cur->ifa_flags & IFF_UP) == 0U || (cur->ifa_flags & IFF_RUNNING) == 0U) continue;
      if ((cur->ifa_flags & IFF_LOOPBACK) != 0U) {
        hasLoopback = true;
        continue;
      }
      state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE;
      if (cur->ifa_name != nullptr && std::strncmp(cur->ifa_name, "en0", 3U) == 0) {
        transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_WIFI;
      } else if (transport == OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN) {
        transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_ETHERNET;
      }
    }
    ::freeifaddrs(ifaddr);
  }
  if (state == OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE && hasLoopback) {
    transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_LOOPBACK;
  }
  const bool hasProxy = has_any_env_proxy();

  char json[192]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"hasProxy\":%s,\"isMetered\":false,\"state\":%d,\"transportKind\":%d}",
      hasProxy ? "true" : "false",
      static_cast<int>(state),
      static_cast<int>(transport));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_CONNECTIVITY_ERR_CONNECTIVITY_UNAVAILABLE;
  }
  return detail::copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
#else
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t resolve_proxy_json(
    const char* target_url,
    std::uint64_t target_url_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__APPLE__) && defined(__MACH__)
  ParsedTargetUrl target{};
  const ofsn_status_t urlSt = validate_and_parse_target_url(target_url, target_url_len, &target);
  if (urlSt != OFSN_OK) {
    *out_len = 0ULL;
    return urlSt;
  }
  const char* rawProxy = select_env_proxy_for_target(target.isSecure);
  const char* noProxyUpper = read_env_non_empty("NO_PROXY");
  const char* noProxyLower = read_env_non_empty("no_proxy");
  return resolve_sanitized_proxy_json_from_raw(
      target, rawProxy, noProxyUpper, noProxyLower, out_buf, out_cap, out_len);
#else
  static_cast<void>(target_url);
  static_cast<void>(target_url_len);
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::app_connectivity

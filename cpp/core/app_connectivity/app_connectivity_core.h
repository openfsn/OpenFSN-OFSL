// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_connectivity Core 公开契约类型与 C ABI 锚点声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_APP_CONNECTIVITY_APP_CONNECTIVITY_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_APP_CONNECTIVITY_APP_CONNECTIVITY_CORE_H_

#include "../../c_api/ofsn_app_connectivity.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::app_connectivity {

// 网络连通性整体状态枚举。
enum class NetworkConnectivityState : std::int32_t {
  ONLINE = 1,
  OFFLINE = 2,
  METERED = 3,
  RESTRICTED = 4,
};

// 主网络传输介质类别枚举。
enum class NetworkTransportKind : std::int32_t {
  ETHERNET = 1,
  WIFI = 2,
  CELLULAR = 3,
  LOOPBACK = 4,
  UNKNOWN = 5,
};

// 系统代理协议模式枚举。
enum class ProxyMode : std::int32_t {
  DIRECT = 1,
  HTTP = 2,
  HTTPS = 3,
  SOCKS5 = 4,
};

// 网络连通性与代理存在状态快照。
struct NetworkStatus final {
  NetworkConnectivityState state = NetworkConnectivityState::OFFLINE;
  NetworkTransportKind transportKind = NetworkTransportKind::UNKNOWN;
  bool isMetered = false;
  bool hasProxy = false;
};

// 面向目标 URL 的脱敏代理决议结果（不含凭据）。
struct ProxyResolution final {
  ProxyMode mode = ProxyMode::DIRECT;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> host;
  ofsl::ofstd::Optional<std::uint32_t> port;
  bool credentialsStripped = false;
  bool bypassMatched = false;
};

ofsn_status_t getNetworkStatus(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t resolveProxy(
    const ofsn_context_t* context,
    const char* target_url,
    std::uint64_t target_url_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::app_connectivity

#endif  // OPENFSN_OFSL_CPP_CORE_APP_CONNECTIVITY_APP_CONNECTIVITY_CORE_H_

#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_PROVIDER_HPP_

// Network Provider SPI 是所有宿主实现共享的能力与授权边界。

#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_authority_internal.hpp"

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network::pal {

enum class NetworkUnitId {
  Capability,
  DNS,
  TCP,
  UDP,
  HTTP,
  WebSocket,
  QUIC,
  Server,
};

enum class NetworkPlatform {
  Native,
  StandardWeb,
};

enum class NetworkPlacement {
  Local,
  Auto,
  Gateway,
};

enum class NetworkProviderMode : std::int32_t {
  Auto = 1,
  Native = 2,
  Browser = 3,
  HostBridge = 4,
  Direct = 5,
  WebTransportGateway = 6,
  WebSocketGateway = 7,
};

enum class NetworkTransportSemantics : std::int32_t {
  Native = 1,
  RemoteStream = 2,
  RemoteDatagram = 3,
  ReliableTunnel = 4,
};

enum class NetworkProviderAttemptStatus {
  Selected,
  Unsupported,
  PermissionDenied,
};

struct NetworkProviderAuthorization final {
  std::vector<std::string> permissions;
  std::vector<NetworkProviderMode> allowedModes;
  NetworkPlacement placement = NetworkPlacement::Auto;
};

struct NetworkProviderIdentity final {
  NetworkProviderMode mode;
  std::string name;
  std::optional<std::string> version;
  std::vector<std::string> capabilities;
  std::vector<std::string> limitations;
  std::optional<NetworkTransportSemantics> transportSemantics;
};

struct NetworkProviderAttempt final {
  NetworkProviderMode mode;
  NetworkProviderAttemptStatus status;
  bool available;
  bool authorized;
};

struct NetworkProviderDecision final {
  NetworkProviderMode requested;
  std::optional<NetworkProviderMode> resolved;
  std::optional<NetworkProviderIdentity> identity;
  std::vector<std::string> authorizedOperations;
  std::vector<NetworkProviderAttempt> attempts;
  ofsn_status_t status = OFSN_OK;
};

struct NetworkCapabilitySnapshot final {
  std::string unit;
  NetworkProviderIdentity provider;
  std::vector<std::string> operations;
  std::vector<std::string> limitations;
};

[[nodiscard]] std::string_view networkUnitName(NetworkUnitId unit);
[[nodiscard]] NetworkUnitId networkUnitId(std::string_view unit);
[[nodiscard]] std::vector<std::string> networkUnitOperations(NetworkUnitId unit);
[[nodiscard]] std::string_view networkOperationPermission(
    NetworkUnitId unit,
    std::string_view operation);

class NetworkProviderError final : public std::runtime_error {
public:
  NetworkProviderError(ofsn_status_t status, const char* message);

  [[nodiscard]] ofsn_status_t status() const noexcept;

private:
  ofsn_status_t status_;
};

// 强制执行 SSRF 策略：受管/MiniApp 上下文禁止关闭 rejectPrivateIp，缺失 context 直接拒绝。
// inline 置于头文件确保在持有 Context 的调用方模块内部查询同源 Runtime。
inline void enforceSsrfPolicyForContext(const ofsn_context_t* context, bool& rejectPrivateIp) {
  if (context == nullptr) {
    rejectPrivateIp = true;
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "SSRF 策略校验缺少有效 context");
  }
  if (!rejectPrivateIp && ofsl::runtime::isManagedVerifiedContext(context)) {
    rejectPrivateIp = true;
    throw NetworkProviderError(
        OFSN_ERR_PERMISSION_DENIED, "受管/MiniApp 上下文禁止关闭 rejectPrivateIp SSRF 防护");
  }
}

class NetworkProviderResolver final {
public:
  explicit NetworkProviderResolver(
      std::map<NetworkProviderMode, bool> availability = {});

  [[nodiscard]] NetworkProviderDecision resolve(
      NetworkUnitId unit,
      NetworkPlatform platform,
      NetworkProviderMode requested,
      const NetworkProviderAuthorization& authorization) const;

private:
  [[nodiscard]] bool isAvailable(NetworkUnitId unit,
                                 NetworkPlatform platform,
                                 NetworkProviderMode mode) const;

  std::map<NetworkProviderMode, bool> availability_;
};

class NetworkUnitProvider final {
public:
  NetworkUnitProvider(NetworkUnitId unit,
                      NetworkProviderIdentity identity,
                      std::vector<std::string> authorizedOperations = {});
  NetworkUnitProvider(const NetworkUnitProvider&) = delete;
  NetworkUnitProvider& operator=(const NetworkUnitProvider&) = delete;
  NetworkUnitProvider(NetworkUnitProvider&&) noexcept;
  NetworkUnitProvider& operator=(NetworkUnitProvider&&) noexcept;
  ~NetworkUnitProvider() noexcept;

  [[nodiscard]] NetworkProviderIdentity identity() const;
  [[nodiscard]] NetworkCapabilitySnapshot capabilities() const;
  void dispose() noexcept;

private:
  void assertActive() const;

  NetworkUnitId unit_;
  NetworkProviderIdentity identity_;
  std::vector<std::string> authorizedOperations_;
  bool disposed_ = false;
};

class NetworkProviderFactory final {
public:
  [[nodiscard]] std::unique_ptr<NetworkUnitProvider> create(
      NetworkUnitId unit,
      const ofsl::runtime::ContextLease& context,
      const NetworkProviderDecision& decision) const;
};

}  // namespace ofsl::network::pal

namespace openfsn::network::pal {
using NetworkCapabilitySnapshot = ::ofsl::network::pal::NetworkCapabilitySnapshot;
using NetworkPlacement = ::ofsl::network::pal::NetworkPlacement;
using NetworkPlatform = ::ofsl::network::pal::NetworkPlatform;
using NetworkProviderAttempt = ::ofsl::network::pal::NetworkProviderAttempt;
using NetworkProviderAttemptStatus = ::ofsl::network::pal::NetworkProviderAttemptStatus;
using NetworkProviderAuthorization = ::ofsl::network::pal::NetworkProviderAuthorization;
using NetworkProviderDecision = ::ofsl::network::pal::NetworkProviderDecision;
using NetworkProviderError = ::ofsl::network::pal::NetworkProviderError;
using NetworkProviderFactory = ::ofsl::network::pal::NetworkProviderFactory;
using NetworkProviderIdentity = ::ofsl::network::pal::NetworkProviderIdentity;
using NetworkProviderMode = ::ofsl::network::pal::NetworkProviderMode;
using NetworkProviderResolver = ::ofsl::network::pal::NetworkProviderResolver;
using NetworkTransportSemantics = ::ofsl::network::pal::NetworkTransportSemantics;
using NetworkUnitId = ::ofsl::network::pal::NetworkUnitId;
using NetworkUnitProvider = ::ofsl::network::pal::NetworkUnitProvider;
}  // namespace openfsn::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_PROVIDER_HPP_

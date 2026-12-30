// @aiep ofsl-network-v2-1-shared-contract-provider-plan#feature/network-v2-provider-spi
#include "network_provider.hpp"

#include <algorithm>
#include <string_view>
#include <utility>

namespace ofsl::network::pal {

std::string_view networkUnitName(NetworkUnitId unit) {
  switch (unit) {
    case NetworkUnitId::Capability: return "network_capability";
    case NetworkUnitId::DNS: return "network_dns";
    case NetworkUnitId::TCP: return "network_tcp";
    case NetworkUnitId::UDP: return "network_udp";
    case NetworkUnitId::HTTP: return "network_http";
    case NetworkUnitId::WebSocket: return "network_websocket";
    case NetworkUnitId::QUIC: return "network_quic";
    case NetworkUnitId::Server: return "network_server";
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "未知的 network unit");
}

NetworkUnitId networkUnitId(std::string_view unit) {
  if (unit == "network_capability") return NetworkUnitId::Capability;
  if (unit == "network_dns") return NetworkUnitId::DNS;
  if (unit == "network_tcp") return NetworkUnitId::TCP;
  if (unit == "network_udp") return NetworkUnitId::UDP;
  if (unit == "network_http") return NetworkUnitId::HTTP;
  if (unit == "network_websocket") return NetworkUnitId::WebSocket;
  if (unit == "network_quic") return NetworkUnitId::QUIC;
  if (unit == "network_server") return NetworkUnitId::Server;
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "未知的 network unit");
}

std::vector<std::string> networkUnitOperations(NetworkUnitId unit) {
  switch (unit) {
    case NetworkUnitId::Capability: return {"info"};
    case NetworkUnitId::DNS: return {"resolve"};
    case NetworkUnitId::TCP: return {"connect", "read", "write", "info"};
    case NetworkUnitId::UDP: return {"bind", "read", "write", "info"};
    case NetworkUnitId::HTTP: return {"execute", "open", "write", "read", "info", "cancel"};
    case NetworkUnitId::WebSocket: return {"connect", "read", "write", "info", "close"};
    case NetworkUnitId::QUIC: return {"connect", "listen", "accept", "open", "read", "write", "close"};
    case NetworkUnitId::Server: return {"listen", "accept", "read", "write", "close", "info"};
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "未知的 network unit");
}

std::string_view networkOperationPermission(NetworkUnitId unit, std::string_view operation) {
  if (unit == NetworkUnitId::Capability && operation == "info") return "network.capability.read";
  if (unit == NetworkUnitId::DNS && operation == "resolve") return "network.dns.resolve";
  if (unit == NetworkUnitId::TCP && operation == "connect") return "network.tcp.connect";
  if (unit == NetworkUnitId::TCP && (operation == "read" || operation == "info")) return "network.tcp.read";
  if (unit == NetworkUnitId::TCP && operation == "write") return "network.tcp.write";
  if (unit == NetworkUnitId::UDP && operation == "bind") return "network.udp.bind";
  if (unit == NetworkUnitId::UDP && (operation == "read" || operation == "info")) return "network.udp.read";
  if (unit == NetworkUnitId::UDP && operation == "write") return "network.udp.write";
  if (unit == NetworkUnitId::HTTP && operation == "execute") return "network.http.execute";
  if (unit == NetworkUnitId::HTTP && operation == "open") return "network.http.open";
  if (unit == NetworkUnitId::HTTP && operation == "write") return "network.http.write";
  if (unit == NetworkUnitId::HTTP && (operation == "read" || operation == "info")) return "network.http.read";
  if (unit == NetworkUnitId::HTTP && operation == "cancel") return "network.http.cancel";
  if (unit == NetworkUnitId::WebSocket && operation == "connect") return "network.websocket.connect";
  if (unit == NetworkUnitId::WebSocket && (operation == "read" || operation == "info")) return "network.websocket.read";
  if (unit == NetworkUnitId::WebSocket && operation == "write") return "network.websocket.write";
  if (unit == NetworkUnitId::WebSocket && operation == "close") return "network.websocket.close";
  if (unit == NetworkUnitId::QUIC && operation == "connect") return "network.quic.connect";
  if (unit == NetworkUnitId::QUIC && operation == "listen") return "network.quic.listen";
  if (unit == NetworkUnitId::QUIC && operation == "accept") return "network.quic.accept";
  if (unit == NetworkUnitId::QUIC && operation == "open") return "network.quic.open";
  if (unit == NetworkUnitId::QUIC && operation == "read") return "network.quic.read";
  if (unit == NetworkUnitId::QUIC && operation == "write") return "network.quic.write";
  if (unit == NetworkUnitId::QUIC && operation == "close") return "network.quic.close";
  if (unit == NetworkUnitId::Server && operation == "listen") return "network.server.listen";
  if (unit == NetworkUnitId::Server && operation == "accept") return "network.server.accept";
  if (unit == NetworkUnitId::Server && (operation == "read" || operation == "info")) return "network.server.read";
  if (unit == NetworkUnitId::Server && operation == "write") return "network.server.write";
  if (unit == NetworkUnitId::Server && operation == "close") return "network.server.close";
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "未知的 network operation");
}

namespace {

struct ProviderMetadata final {
  const char* name;
  NetworkTransportSemantics transport;
  std::vector<std::string> capabilities;
  std::vector<std::string> limitations;
};

ProviderMetadata metadata(NetworkProviderMode mode) {
  switch (mode) {
    case NetworkProviderMode::Native:
      return {"ofsl-native", NetworkTransportSemantics::Native,
              {"network.capability.read"}, {}};
    case NetworkProviderMode::Browser:
      return {"standard-web-browser", NetworkTransportSemantics::RemoteStream,
              {"network.capability.read"}, {"browser-hosted"}};
    case NetworkProviderMode::HostBridge:
      return {"ofsl-host-bridge", NetworkTransportSemantics::RemoteStream,
              {"network.capability.read"}, {"host-bridge-authorized"}};
    case NetworkProviderMode::Direct:
      return {"ofsl-direct-network", NetworkTransportSemantics::Native,
              {"network.capability.read"}, {"direct-network-authorized"}};
    case NetworkProviderMode::WebTransportGateway:
      return {"ofsl-webtransport-gateway", NetworkTransportSemantics::RemoteStream,
              {"network.capability.read"}, {"gateway-authorized"}};
    case NetworkProviderMode::WebSocketGateway:
      return {"ofsl-websocket-gateway", NetworkTransportSemantics::ReliableTunnel,
              {"network.capability.read"}, {"gateway-authorized", "reliable-tunnel"}};
    case NetworkProviderMode::Auto:
      break;
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Provider identity 必须使用已解析的 mode");
}

bool contains(const std::vector<NetworkProviderMode>& values, NetworkProviderMode value) {
  return std::find(values.begin(), values.end(), value) != values.end();
}

bool authorized(const NetworkProviderAuthorization& authorization,
                NetworkUnitId unit,
                NetworkProviderMode mode) {
  if (!authorization.allowedModes.empty() && !contains(authorization.allowedModes, mode)) return false;
  if (std::find(authorization.permissions.begin(), authorization.permissions.end(), "*") != authorization.permissions.end()) return true;
  const auto declaredOperations = networkUnitOperations(unit);
  return std::any_of(declaredOperations.begin(), declaredOperations.end(), [&](const std::string& operation) {
    const auto required = networkOperationPermission(unit, operation);
    return std::find(authorization.permissions.begin(), authorization.permissions.end(), required)
        != authorization.permissions.end();
  });
}

std::vector<std::string> authorizedOperations(const NetworkProviderAuthorization& authorization, NetworkUnitId unit) {
  const auto full = networkUnitOperations(unit);
  if (std::find(authorization.permissions.begin(), authorization.permissions.end(), "*") != authorization.permissions.end()) return full;
  std::vector<std::string> result;
  for (const auto& operation : full) {
    const auto required = networkOperationPermission(unit, operation);
    if (std::find(authorization.permissions.begin(), authorization.permissions.end(), required) != authorization.permissions.end()) result.push_back(operation);
  }
  return result;
}

NetworkProviderIdentity makeIdentity(NetworkProviderMode mode) {
  const auto provider = metadata(mode);
  NetworkProviderIdentity identity{
      mode, provider.name, std::nullopt, std::move(provider.capabilities),
      std::move(provider.limitations), provider.transport};
  std::sort(identity.capabilities.begin(), identity.capabilities.end());
  std::sort(identity.limitations.begin(), identity.limitations.end());
  identity.capabilities.erase(std::unique(identity.capabilities.begin(), identity.capabilities.end()), identity.capabilities.end());
  identity.limitations.erase(std::unique(identity.limitations.begin(), identity.limitations.end()), identity.limitations.end());
  return identity;
}

std::vector<NetworkProviderMode> candidates(NetworkUnitId unit,
                                            NetworkPlatform platform,
                                            NetworkProviderMode requested,
                                            NetworkPlacement placement) {
  if (requested != NetworkProviderMode::Auto) return {requested};
  if (platform == NetworkPlatform::StandardWeb) return {NetworkProviderMode::Browser};
  if (platform == NetworkPlatform::Native && unit == NetworkUnitId::Server && placement == NetworkPlacement::Gateway) {
    return {NetworkProviderMode::WebTransportGateway, NetworkProviderMode::WebSocketGateway};
  }
  if (platform == NetworkPlatform::Native) return {NetworkProviderMode::Native};
  if (unit == NetworkUnitId::Server && placement == NetworkPlacement::Local) return {};
  if (unit == NetworkUnitId::HTTP || unit == NetworkUnitId::WebSocket) {
    return {NetworkProviderMode::Browser, NetworkProviderMode::HostBridge,
            NetworkProviderMode::Direct, NetworkProviderMode::WebTransportGateway,
            NetworkProviderMode::WebSocketGateway};
  }
  return {NetworkProviderMode::HostBridge, NetworkProviderMode::Direct,
          NetworkProviderMode::WebTransportGateway, NetworkProviderMode::WebSocketGateway};
}

}  // namespace

NetworkProviderError::NetworkProviderError(ofsn_status_t status, const char* message)
    : std::runtime_error(message), status_(status) {}

ofsn_status_t NetworkProviderError::status() const noexcept {
  return status_;
}

NetworkProviderResolver::NetworkProviderResolver(std::map<NetworkProviderMode, bool> availability)
    : availability_(std::move(availability)) {}

bool NetworkProviderResolver::isAvailable(NetworkUnitId unit,
                                          NetworkPlatform platform,
                                          NetworkProviderMode mode) const {
  if (mode == NetworkProviderMode::WebTransportGateway || mode == NetworkProviderMode::WebSocketGateway) return false;
  const auto configured = availability_.find(mode);
  if (configured != availability_.end()) return configured->second;
  if (mode == NetworkProviderMode::Native) {
    // WHY：共享 resolver 不得把全局迁移开关推断为所有 Native unit 都已随当前 target 交付。
    (void)unit;
    (void)platform;
    return false;
  }
  if (mode == NetworkProviderMode::Browser) return platform == NetworkPlatform::StandardWeb;
  (void)unit;
  return false;
}

NetworkProviderDecision NetworkProviderResolver::resolve(
    NetworkUnitId unit,
    NetworkPlatform platform,
    NetworkProviderMode requested,
    const NetworkProviderAuthorization& authorization) const {
  const auto modes = candidates(unit, platform, requested, authorization.placement);
  NetworkProviderDecision result{requested, std::nullopt, std::nullopt, {}, {}, OFSN_OK};
  for (const auto mode : modes) {
    if (!authorized(authorization, unit, mode)) {
      result.attempts.push_back({mode, NetworkProviderAttemptStatus::PermissionDenied, false, false});
      result.status = OFSN_ERR_PERMISSION_DENIED;
      return result;
    }
    if (!isAvailable(unit, platform, mode)) {
      result.attempts.push_back({mode, NetworkProviderAttemptStatus::Unsupported, false, true});
      continue;
    }
    result.attempts.push_back({mode, NetworkProviderAttemptStatus::Selected, true, true});
    result.resolved = mode;
    result.identity = makeIdentity(mode);
    result.authorizedOperations = authorizedOperations(authorization, unit);
    return result;
  }
  result.status = OFSN_ERR_NOT_SUPPORTED;
  return result;
}

NetworkUnitProvider::NetworkUnitProvider(NetworkUnitId unit,
                                         NetworkProviderIdentity identity,
                                         std::vector<std::string> authorizedOperations)
    : unit_(unit), identity_(std::move(identity)), authorizedOperations_(std::move(authorizedOperations)) {}

NetworkUnitProvider::NetworkUnitProvider(NetworkUnitProvider&& other) noexcept
    : unit_(other.unit_), identity_(std::move(other.identity_)),
      authorizedOperations_(std::move(other.authorizedOperations_)), disposed_(other.disposed_) {
  other.disposed_ = true;
}

NetworkUnitProvider& NetworkUnitProvider::operator=(NetworkUnitProvider&& other) noexcept {
  if (this == &other) return *this;
  unit_ = other.unit_;
  identity_ = std::move(other.identity_);
  authorizedOperations_ = std::move(other.authorizedOperations_);
  disposed_ = other.disposed_;
  other.disposed_ = true;
  return *this;
}

NetworkUnitProvider::~NetworkUnitProvider() noexcept {
  dispose();
}

void NetworkUnitProvider::assertActive() const {
  if (disposed_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Provider 已释放");
}

NetworkProviderIdentity NetworkUnitProvider::identity() const {
  assertActive();
  return identity_;
}

NetworkCapabilitySnapshot NetworkUnitProvider::capabilities() const {
  assertActive();
  std::vector<std::string> visible;
  for (const auto& operation : networkUnitOperations(unit_)) {
    if (std::find(authorizedOperations_.begin(), authorizedOperations_.end(), operation) != authorizedOperations_.end()) visible.push_back(operation);
  }
  return {std::string(networkUnitName(unit_)), identity_, std::move(visible), identity_.limitations};
}

void NetworkUnitProvider::dispose() noexcept {
  disposed_ = true;
}

std::unique_ptr<NetworkUnitProvider> NetworkProviderFactory::create(
    NetworkUnitId unit,
    const ofsl::runtime::ContextLease& context,
    const NetworkProviderDecision& decision) const {
  if (decision.status == OFSN_ERR_PERMISSION_DENIED) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "Provider 授权被拒绝");
  }
  if (decision.status != OFSN_OK || !decision.resolved || !decision.identity) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "请求的 Provider 不可用");
  }
  if (decision.identity->mode != *decision.resolved || *decision.resolved == NetworkProviderMode::Auto) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Provider 决策的 identity 与 resolved 不一致");
  }
  if (!context) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "Provider context 不能为空");
  }

  std::vector<std::string> verifiedOperations;
  for (const auto& operation : decision.authorizedOperations) {
    const auto permission = networkOperationPermission(unit, operation);
    std::int32_t allowed = 0;
    const auto status = context.hasPermission(permission, &allowed);
    if (status != OFSN_OK) {
      throw NetworkProviderError(status, "Provider context 权限查询失败");
    }
    if (allowed != 0) verifiedOperations.push_back(operation);
  }
  if (verifiedOperations.empty()) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "Provider context 未授权任何 operation");
  }
  return std::make_unique<NetworkUnitProvider>(unit, *decision.identity, std::move(verifiedOperations));
}

}  // namespace ofsl::network::pal

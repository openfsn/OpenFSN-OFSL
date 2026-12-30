// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-udp-unit
#include "network_udp_core.h"
#include "../../pal/network/network_native_runtime.hpp"

#include <algorithm>
#include <cctype>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace ofsl::network_udp {
namespace {

void requirePermission(const ofsn_context_t* context, std::string_view permission) {
  if (context == nullptr) {
    throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "UDP context 不能为空");
  }
  std::int32_t allowed = 0;
  const auto status = ofsn_context_has_permission(
      context, permission.data(), static_cast<std::uint64_t>(permission.size()), &allowed);
  if (status != OFSN_OK) throw network::pal::NetworkProviderError(status, "UDP 权限查询失败");
  if (allowed == 0) throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "UDP 权限被拒绝");
}

void validateProviderMode(NetworkProviderMode mode) {
  const auto value = static_cast<std::int32_t>(mode);
  if (value < static_cast<std::int32_t>(NetworkProviderMode::Auto)
      || value > static_cast<std::int32_t>(NetworkProviderMode::WebSocketGateway)) {
    throw std::invalid_argument("UDP Provider mode 非法");
  }
}

void validateIPv4(std::string_view value) {
  int parts = 0;
  std::size_t begin = 0;
  while (begin < value.size()) {
    const auto end = value.find('.', begin);
    const auto partEnd = end == std::string_view::npos ? value.size() : end;
    if (partEnd == begin || partEnd - begin > 3) throw std::invalid_argument("UDP IPv4 非法");
    unsigned number = 0;
    for (std::size_t index = begin; index < partEnd; ++index) {
      if (value[index] < '0' || value[index] > '9') throw std::invalid_argument("UDP IPv4 非法");
      number = number * 10U + static_cast<unsigned>(value[index] - '0');
    }
    if (number > 255U) throw std::invalid_argument("UDP IPv4 非法");
    ++parts;
    if (end == std::string_view::npos) break;
    begin = end + 1;
  }
  if (parts != 4) throw std::invalid_argument("UDP IPv4 非法");
}

void validateIPv6(std::string_view value) {
  if (value.empty() || value.find(':') == std::string_view::npos) throw std::invalid_argument("UDP IPv6 非法");
  for (const char character : value) {
    const auto byte = static_cast<unsigned char>(character);
    if (std::isxdigit(byte) == 0 && character != ':' && character != '.' && character != '%') {
      throw std::invalid_argument("UDP IPv6 非法");
    }
  }
}

[[nodiscard]] network::pal::UDPProviderEndpoint toProviderEndpoint(const IPEndpointWire& endpoint) {
  return {
      endpoint.address.family == IPFamilyWire::IPv4
          ? network::pal::UDPProviderFamily::IPv4
          : network::pal::UDPProviderFamily::IPv6,
      endpoint.address.value,
      endpoint.address.scopeId,
      endpoint.port,
  };
}

[[nodiscard]] IPEndpointWire fromProviderEndpoint(const network::pal::UDPProviderEndpoint& endpoint) {
  return {{
      endpoint.family == network::pal::UDPProviderFamily::IPv4 ? IPFamilyWire::IPv4 : IPFamilyWire::IPv6,
      endpoint.address,
      endpoint.scopeId,
  }, endpoint.port};
}

class ActivityGuard final {
public:
  explicit ActivityGuard(std::atomic_flag& flag) : flag_(flag) {
    if (flag_.test_and_set()) throw network::pal::NetworkProviderError(OFSN_ERR_BUSY, "UDP 同方向操作忙");
  }
  ~ActivityGuard() { flag_.clear(); }

private:
  std::atomic_flag& flag_;
};

}  // namespace

UDPSocketCore::UDPSocketCore(std::unique_ptr<network::pal::NetworkUDPProvider> provider,
                             bool broadcastAllowed)
    : provider_(std::move(provider)), broadcastAllowed_(broadcastAllowed) {
  if (!provider_) throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 不能为空");
}

UDPSocketCore::~UDPSocketCore() noexcept { dispose(); }

void UDPSocketCore::assertActive() const {
  if (disposed_.load() || !provider_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP socket 已释放");
  }
}

UDPDatagram UDPSocketCore::read(const ofsn_context_t* context,
                                std::uint32_t maxBytes,
                                NetworkOperationOptions options) {
  requirePermission(context, "network.udp.read");
  assertActive();
  ActivityGuard guard(readActive_);
  if (maxBytes == 0) throw std::invalid_argument("UDP maxBytes 必须大于 0");
  validateProviderMode(options.provider);
  if (options.provider != NetworkProviderMode::Auto && options.provider != NetworkProviderMode::Native) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "UDP socket Provider 与请求不一致");
  }
  if (options.timeoutMs == 0) throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "UDP timeoutMs=0 不等待");
  auto datagram = provider_->receive(maxBytes, options.timeoutMs);
  return {fromProviderEndpoint(datagram.peer), std::move(datagram.payload), false};
}

std::uint64_t UDPSocketCore::write(const ofsn_context_t* context,
                                   IPEndpointWire peer,
                                   std::span<const std::byte> payload,
                                   NetworkOperationOptions options) {
  requirePermission(context, "network.udp.write");
  assertActive();
  ActivityGuard guard(writeActive_);
  validateProviderMode(options.provider);
  if (options.provider != NetworkProviderMode::Auto && options.provider != NetworkProviderMode::Native) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "UDP socket Provider 与请求不一致");
  }
  if (options.timeoutMs == 0) throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "UDP timeoutMs=0 不等待");
  peer = UDPCore{}.normalizeEndpoint(std::move(peer), false);
  if (peer.address.family == IPFamilyWire::IPv4
      && peer.address.value == "255.255.255.255"
      && !broadcastAllowed_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "UDP broadcast 未授权");
  }
  return provider_->send(
      toProviderEndpoint(peer), std::vector<std::byte>(payload.begin(), payload.end()),
      options.timeoutMs);
}

UDPSocketInfo UDPSocketCore::info(const ofsn_context_t* context) const {
  requirePermission(context, "network.udp.read");
  assertActive();
  return {fromProviderEndpoint(provider_->localEndpoint()), provider_->identity(), NetworkResourceStateWire::Open};
}

void UDPSocketCore::dispose() noexcept {
  if (disposed_.exchange(true)) return;
  if (provider_) provider_->dispose();
}

IPEndpointWire UDPCore::normalizeEndpoint(IPEndpointWire endpoint, bool allowZeroPort) const {
  if (!allowZeroPort && endpoint.port == 0) throw std::invalid_argument("UDP peer port 不能为 0");
  if (endpoint.address.family == IPFamilyWire::IPv4) {
    validateIPv4(endpoint.address.value);
    if (endpoint.address.scopeId.has_value()) throw std::invalid_argument("IPv4 不允许 scopeId");
  } else if (endpoint.address.family == IPFamilyWire::IPv6) {
    validateIPv6(endpoint.address.value);
  } else {
    throw std::invalid_argument("UDP IP family 非法");
  }
  std::transform(endpoint.address.value.begin(), endpoint.address.value.end(), endpoint.address.value.begin(), [](char value) {
    return static_cast<char>(std::tolower(static_cast<unsigned char>(value)));
  });
  return endpoint;
}

NetworkOperationOptions UDPCore::normalizeOperationOptions(NetworkOperationOptions options) const {
  validateProviderMode(options.provider);
  return options;
}

UDPBindOptions UDPCore::normalizeBindOptions(UDPBindOptions options) const {
  (void)normalizeOperationOptions(options);
  return options;
}

std::unique_ptr<UDPSocketCore> UDPCore::bind(
    const ofsn_context_t* context,
    IPEndpointWire endpoint,
    UDPBindOptions options) const {
  network::pal::requireNetworkRuntimeIdentity();
  endpoint = normalizeEndpoint(std::move(endpoint), true);
  options = normalizeBindOptions(options);
  if (options.timeoutMs == 0) throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "UDP timeoutMs=0 不等待");
  auto provider = network::pal::createNativeUDPProvider(
      context, options.provider, toProviderEndpoint(endpoint), options.reuseAddress, options.broadcast);
  return std::make_unique<UDPSocketCore>(std::move(provider), options.broadcast);
}

void UDPSocketCore::multicast(
    const ofsn_context_t* context,
    const IPAddressWire* group,
    const IPAddressWire* iface,
    bool join,
    const network::pal::MulticastSettings& settings) {
  if (group != nullptr) {
    requirePermission(context, join ? "network.udp.join" : "network.udp.detach");
  } else {
    requirePermission(context, "network.udp.configure");
  }
  assertActive();
  const auto endpoint = [](const IPAddressWire& address) {
    return toProviderEndpoint(UDPCore{}.normalizeEndpoint({address, 0}, true));
  };
  network::pal::UDPProviderEndpoint groupEndpoint;
  network::pal::UDPProviderEndpoint ifaceEndpoint;
  if (group != nullptr) groupEndpoint = endpoint(*group);
  if (iface != nullptr) ifaceEndpoint = endpoint(*iface);
#if defined(__EMSCRIPTEN__)
  (void)groupEndpoint;
  (void)ifaceEndpoint;
  (void)join;
  (void)settings;
#else
  provider_->multicast(
      group != nullptr ? &groupEndpoint : nullptr,
      iface != nullptr ? &ifaceEndpoint : nullptr,
      join,
      settings);
#endif
}

}  // namespace ofsl::network_udp

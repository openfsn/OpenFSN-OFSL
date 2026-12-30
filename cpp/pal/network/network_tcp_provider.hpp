#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_TCP_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_TCP_PROVIDER_HPP_

// TCP Provider 将宿主 stream socket 投影为受控资源。

#include "network_provider.hpp"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network::pal {

enum class TCPProviderAddressFamily {
  IPv4,
  IPv6,
};

struct TCPProviderEndpoint final {
  TCPProviderAddressFamily family = TCPProviderAddressFamily::IPv4;
  std::string address;
  std::optional<std::uint32_t> scopeId;
  std::uint16_t port = 0;
};

struct TCPProviderConnectOptions final {
  std::uint32_t timeoutMs = 30000;
  bool noDelay = true;
  std::optional<std::uint32_t> keepAliveMs;
  bool enableTls = false;
  std::optional<std::string> sniHostname;
  std::optional<std::string> trustRef;
  std::optional<std::string> clientCertificateRef;
  std::optional<std::string> clientPrivateKeyRef;
  std::optional<std::string> pinnedCertSha256Hex;
  std::optional<std::string> pinnedSpkiSha256Base64;
  std::optional<std::vector<std::string>> alpnProtocols;
  std::optional<std::string> udsPath;
  bool rejectPrivateIp = true;
};

using TCPTextStorage = std::string;
using TCPStringListStorage = std::vector<std::string>;

struct TCPProviderSocketInfo final {
  TCPProviderEndpoint local;
  TCPProviderEndpoint peer;
  NetworkProviderIdentity provider;
};

class TCPOperationControl final {
public:
  void cancel() noexcept;
  [[nodiscard]] bool cancelled() const noexcept;

private:
  std::atomic<bool> cancelled_{false};
};

class NetworkTCPSocketProvider final {
public:
  NetworkTCPSocketProvider(std::unique_ptr<NetworkUnitProvider> provider,
                           std::uintptr_t nativeSocket);
  NetworkTCPSocketProvider(const NetworkTCPSocketProvider&) = delete;
  NetworkTCPSocketProvider& operator=(const NetworkTCPSocketProvider&) = delete;
  ~NetworkTCPSocketProvider() noexcept;

  [[nodiscard]] std::vector<std::byte> read(
      std::uint32_t maxBytes,
      std::uint32_t timeoutMs,
      const TCPOperationControl* control = nullptr);
  [[nodiscard]] std::uint64_t write(
      std::span<const std::byte> data,
      std::uint32_t timeoutMs,
      const TCPOperationControl* control = nullptr);
  [[nodiscard]] TCPProviderSocketInfo info() const;
  void configure(std::optional<bool> noDelay, std::optional<std::uint32_t> keepAliveMs);
  [[nodiscard]] NetworkProviderIdentity identity() const;
  void dispose() noexcept;

private:
  struct Impl;
  void assertActive() const;

  std::unique_ptr<NetworkUnitProvider> provider_;
  std::unique_ptr<Impl> impl_;
};

// 仅可信宿主通过 PAL 注册逻辑本地端点标识；小程序只传 profileId，零 OS 路径暴露。
void registerLocalTCPProfile(
    const ofsl::runtime::ContextLease& context,
    std::string_view id,
    std::string_view endpoint);

[[nodiscard]] std::unique_ptr<NetworkTCPSocketProvider> connectLocalTCP(
    const ofsl::runtime::ContextLease& context,
    std::string_view id,
    std::uint32_t timeoutMs);

[[nodiscard]] std::unique_ptr<NetworkTCPSocketProvider> connectNativeTCP(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const TCPProviderEndpoint& endpoint,
    const TCPProviderConnectOptions& options,
    const TCPOperationControl* control = nullptr);

}  // namespace ofsl::network::pal

namespace openfsn::network::pal {
using NetworkTCPSocketProvider = ::ofsl::network::pal::NetworkTCPSocketProvider;
using TCPOperationControl = ::ofsl::network::pal::TCPOperationControl;
using TCPProviderAddressFamily = ::ofsl::network::pal::TCPProviderAddressFamily;
using TCPProviderConnectOptions = ::ofsl::network::pal::TCPProviderConnectOptions;
using TCPProviderEndpoint = ::ofsl::network::pal::TCPProviderEndpoint;
using TCPProviderSocketInfo = ::ofsl::network::pal::TCPProviderSocketInfo;
using ::ofsl::network::pal::connectLocalTCP;
using ::ofsl::network::pal::connectNativeTCP;
using ::ofsl::network::pal::registerLocalTCPProfile;
}  // namespace openfsn::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_TCP_PROVIDER_HPP_

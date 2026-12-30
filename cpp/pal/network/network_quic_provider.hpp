// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_QUIC_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_QUIC_PROVIDER_HPP_

// network_quic PAL Provider：基于 libuv UDP + ngtcp2 + AWS-LC 实现 RFC 9000/9001/9221。

#include "network_provider.hpp"

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <vector>

namespace ofsl::network::pal {

enum class QuicAddressFamily : std::int32_t {
  IPv4 = 1,
  IPv6 = 2,
};

struct QuicEndpoint final {
  QuicAddressFamily family = QuicAddressFamily::IPv4;
  std::string address;
  std::optional<std::uint32_t> scopeId;
  std::uint16_t port = 0;
};

struct QuicConnectOptions final {
  std::optional<std::string> sniHostname;
  std::vector<std::string> alpnProtocols;
  std::optional<std::string> trustRef;
  std::optional<std::string> clientCertificateRef;
  std::optional<std::string> clientPrivateKeyRef;
  std::optional<std::string> pinnedCertSha256Hex;
  std::optional<std::string> pinnedSpkiSha256Base64;
  std::uint32_t idleTimeoutMs = 30000;
  std::uint32_t maxDatagramFrameSize = 1200;
  bool rejectPrivateIp = true;
  std::uint32_t timeoutMs = 30000;
  NetworkProviderMode provider = NetworkProviderMode::Auto;
};

struct QuicListenOptions final {
  QuicEndpoint endpoint;
  std::string certificateRef;
  std::string privateKeyRef;
  std::optional<std::string> clientTrustRef;
  bool requireClientCert = false;
  std::vector<std::string> alpnProtocols;
  bool enableAddressValidation = false;
  std::uint32_t idleTimeoutMs = 30000;
  std::uint32_t maxConnections = 1024;
  std::uint32_t maxDatagramFrameSize = 1200;
  NetworkProviderMode provider = NetworkProviderMode::Auto;
};

enum class QuicResourceState : std::int32_t {
  Open = 1,
  Disposed = 2,
  Failed = 3,
};

struct QuicConnectionInfo final {
  QuicEndpoint local;
  QuicEndpoint peer;
  std::string alpn;
  bool addressValidated = false;
  bool peerAuthenticated = false;
  std::optional<std::string> peerCertSha256Hex;
  std::optional<std::string> peerSpkiSha256Base64;
  std::uint32_t maxDatagramPayloadBytes = 0;
  NetworkProviderIdentity provider;
  QuicResourceState state = QuicResourceState::Open;
};

struct QuicStreamReadResult final {
  std::vector<std::byte> data;
  bool fin = false;
};

struct QuicConnState;
struct QuicListenerState;
struct QuicStreamState;

class NetworkQuicStreamProvider final {
public:
  NetworkQuicStreamProvider(
      std::shared_ptr<QuicConnState> connection,
      std::shared_ptr<QuicStreamState> stream);
  NetworkQuicStreamProvider(const NetworkQuicStreamProvider&) = delete;
  NetworkQuicStreamProvider& operator=(const NetworkQuicStreamProvider&) = delete;
  ~NetworkQuicStreamProvider() noexcept;

  [[nodiscard]] QuicStreamReadResult read(
      std::uint32_t maxBytes,
      std::optional<std::uint32_t> timeoutMs);
  void unread(std::span<const std::byte> data) noexcept;
  [[nodiscard]] std::uint32_t write(
      std::span<const std::byte> data,
      bool fin,
      std::optional<std::uint32_t> timeoutMs);
  void dispose() noexcept;

private:
  std::shared_ptr<QuicConnState> connection_;
  std::shared_ptr<QuicStreamState> stream_;
  bool disposed_ = false;
};

class NetworkQuicConnectionProvider final {
public:
  NetworkQuicConnectionProvider(
      std::unique_ptr<NetworkUnitProvider> provider,
      std::shared_ptr<QuicConnState> state);
  NetworkQuicConnectionProvider(const NetworkQuicConnectionProvider&) = delete;
  NetworkQuicConnectionProvider& operator=(const NetworkQuicConnectionProvider&) = delete;
  ~NetworkQuicConnectionProvider() noexcept;

  [[nodiscard]] QuicConnectionInfo info() const;
  [[nodiscard]] std::unique_ptr<NetworkQuicStreamProvider> openStream(bool bidirectional);
  [[nodiscard]] std::unique_ptr<NetworkQuicStreamProvider> acceptStream(
      std::optional<std::uint32_t> timeoutMs);
  void sendDatagram(std::span<const std::byte> data);
  [[nodiscard]] std::vector<std::byte> receiveDatagram(std::optional<std::uint32_t> timeoutMs);
  void unreadDatagram(std::span<const std::byte> data) noexcept;
  void close(std::uint64_t appErrorCode, std::optional<std::string_view> reason);
  void dispose() noexcept;

private:
  std::unique_ptr<NetworkUnitProvider> provider_;
  std::shared_ptr<QuicConnState> state_;
};

class NetworkQuicListenerProvider final {
public:
  NetworkQuicListenerProvider(
      std::unique_ptr<NetworkUnitProvider> provider,
      std::shared_ptr<QuicListenerState> state);
  NetworkQuicListenerProvider(const NetworkQuicListenerProvider&) = delete;
  NetworkQuicListenerProvider& operator=(const NetworkQuicListenerProvider&) = delete;
  ~NetworkQuicListenerProvider() noexcept;

  [[nodiscard]] std::unique_ptr<NetworkQuicConnectionProvider> accept(
      const ofsl::runtime::ContextLease& context,
      std::optional<std::uint32_t> timeoutMs);
  [[nodiscard]] QuicEndpoint localEndpoint() const;
  void dispose() noexcept;

private:
  std::unique_ptr<NetworkUnitProvider> provider_;
  std::shared_ptr<QuicListenerState> state_;
};

[[nodiscard]] std::unique_ptr<NetworkQuicConnectionProvider> connectNativeQUIC(
    const ofsl::runtime::ContextLease& context,
    const QuicEndpoint& endpoint,
    const QuicConnectOptions& options);

[[nodiscard]] std::unique_ptr<NetworkQuicListenerProvider> listenNativeQUIC(
    const ofsl::runtime::ContextLease& context,
    const QuicListenOptions& options);

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_QUIC_PROVIDER_HPP_

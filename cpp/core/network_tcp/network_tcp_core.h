// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-tcp-unit
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_TCP_NETWORK_TCP_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_TCP_NETWORK_TCP_CORE_H_

// TCP Core 只表达公开生命周期与稳定错误语义。

#include "../../pal/network/network_tcp_provider.hpp"
#include "../../c_api/ofsn_network_tcp.h"
#include "../../runtime/ofsn_context.h"
#include "../ofstd/ofstd_storage.h"
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <vector>

namespace ofsl::network_tcp {

enum class IPFamilyWire : std::int32_t {
  IPv4 = 1,
  IPv6 = 2,
};

struct IPAddressWire final {
  IPFamilyWire family = IPFamilyWire::IPv4;
  std::string value;
  std::optional<std::uint32_t> scopeId;
};

struct IPEndpointWire final {
  IPAddressWire address;
  std::uint16_t port = 0;
};

using NetworkProviderIdentityWire = network::pal::NetworkProviderIdentity;

struct NetworkOperationOptionsWire {
  std::uint32_t timeoutMs = 30000;
  network::pal::NetworkProviderMode provider = network::pal::NetworkProviderMode::Auto;
};

struct TCPConnectOptions final : NetworkOperationOptionsWire {
  bool noDelay = true;
  std::optional<std::uint32_t> keepAliveMs; ofsl::ofstd::Optional<bool> enableTls; ofsl::ofstd::Optional<network::pal::TCPTextStorage> sniHostname; ofsl::ofstd::Optional<network::pal::TCPTextStorage> trustRef; ofsl::ofstd::Optional<network::pal::TCPTextStorage> clientCertificateRef; ofsl::ofstd::Optional<network::pal::TCPTextStorage> clientPrivateKeyRef; ofsl::ofstd::Optional<network::pal::TCPTextStorage> pinnedCertSha256Hex; ofsl::ofstd::Optional<network::pal::TCPTextStorage> pinnedSpkiSha256Base64; ofsl::ofstd::Optional<network::pal::TCPStringListStorage> alpnProtocols; ofsl::ofstd::Optional<network::pal::TCPTextStorage> udsPath; ofsl::ofstd::Optional<bool> rejectPrivateIp;
};

enum class NetworkResourceStateWire : std::int32_t {
  Open = 1,
  Disposed = 2,
  Failed = 3,
};

struct TCPSocketInfo final {
  IPEndpointWire local;
  IPEndpointWire peer;
  NetworkProviderIdentityWire provider;
  NetworkResourceStateWire state = NetworkResourceStateWire::Open;
};

class TCPSocketCore final {
public:
  explicit TCPSocketCore(std::unique_ptr<network::pal::NetworkTCPSocketProvider> provider);
  TCPSocketCore(const TCPSocketCore&) = delete;
  TCPSocketCore& operator=(const TCPSocketCore&) = delete;
  ~TCPSocketCore() noexcept;

  [[nodiscard]] std::vector<std::byte> read(
      const ofsn_context_t* context,
      std::uint32_t maxBytes,
      NetworkOperationOptionsWire options = {},
      const network::pal::TCPOperationControl* control = nullptr);
  [[nodiscard]] std::uint64_t write(
      const ofsn_context_t* context,
      std::span<const std::byte> data,
      NetworkOperationOptionsWire options = {},
      const network::pal::TCPOperationControl* control = nullptr);
  [[nodiscard]] TCPSocketInfo info(const ofsn_context_t* context) const;
  void dispose() noexcept;
  void configure(const ofsn_context_t* context, const struct TCPSocketTuneOptions& options);
private:
  void assertOpen() const;
  void validateProvider(network::pal::NetworkProviderMode requested) const;

  std::unique_ptr<network::pal::NetworkTCPSocketProvider> provider_;
  std::atomic<NetworkResourceStateWire> state_{NetworkResourceStateWire::Open};
};

class TCPCore final {
public:
  [[nodiscard]] IPEndpointWire normalizeEndpoint(IPEndpointWire endpoint) const;
  [[nodiscard]] TCPConnectOptions normalizeOptions(TCPConnectOptions options) const;
  [[nodiscard]] std::unique_ptr<TCPSocketCore> connect(
      const ofsn_context_t* context,
      IPEndpointWire endpoint,
      TCPConnectOptions options = {},
      const network::pal::TCPOperationControl* control = nullptr) const;
};

ofsn_status_t copyNetworkBytes(
    std::span<const std::byte> value,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;

ofsn_status_t connect(
    const ofsn_context_t* auth,
    const std::uint8_t* endpoint,
    std::uint64_t endpointLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    ofsn_tcp_socket_t** outHandle) noexcept;
ofsn_status_t read(
    const ofsn_context_t* auth,
    ofsn_tcp_socket_t* socket,
    std::uint32_t maxBytes,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t write(
    const ofsn_context_t* auth,
    ofsn_tcp_socket_t* socket,
    const std::uint8_t* data,
    std::uint64_t dataLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint64_t* outValue) noexcept;
ofsn_status_t info(
    const ofsn_context_t* auth,
    ofsn_tcp_socket_t* socket,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t dispose(ofsn_tcp_socket_t* socket) noexcept;

struct TCPSocketTuneOptions final {
  ofsl::ofstd::Optional<bool> noDelay;
  ofsl::ofstd::Optional<std::uint32_t> keepAliveMs;
};

ofsn_status_t generatedCanonicalDecodeTCPSocketTuneOptions(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    TCPSocketTuneOptions* output) noexcept;

ofsn_status_t configure(
    const ofsn_context_t* context,
    ofsn_tcp_socket_t* socket,
    const std::uint8_t* options,
    std::uint64_t optionsLength) noexcept;

ofsn_status_t connectLocalProfile(
    const ofsn_context_t* context,
    const std::uint8_t* profile,
    std::uint64_t profileLength,
    ofsn_tcp_socket_t** outHandle) noexcept;

}  // namespace ofsl::network_tcp

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_TCP_NETWORK_TCP_CORE_H_

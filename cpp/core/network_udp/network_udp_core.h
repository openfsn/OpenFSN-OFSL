// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-udp-unit
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_UDP_NETWORK_UDP_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_UDP_NETWORK_UDP_CORE_H_

// UDP Core 保持 datagram 语义，不直接依赖宿主 socket API。

#include "../../pal/network/network_udp_provider.hpp"
#include "../../c_api/ofsn_network_udp.h"
#include "../../runtime/ofsn_context.h"
#include "../ofstd/ofstd_storage.h"
#include <atomic>
#include <compare>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <vector>

namespace ofsl::network_udp {

enum class IPFamilyWire : std::int32_t { IPv4 = 1, IPv6 = 2 };

struct IPAddressWire final {
  IPFamilyWire family = IPFamilyWire::IPv4;
  std::string value;
  std::optional<std::uint32_t> scopeId;
  auto operator<=>(const IPAddressWire&) const = default;
};

struct IPEndpointWire final {
  IPAddressWire address;
  std::uint16_t port = 0;
  auto operator<=>(const IPEndpointWire&) const = default;
};

using NetworkProviderMode = network::pal::NetworkProviderMode;
using NetworkProviderIdentityWire = network::pal::NetworkProviderIdentity;
using NetworkBytesWire = std::vector<std::byte>;

struct NetworkOperationOptions {
  std::uint32_t timeoutMs = 30000;
  NetworkProviderMode provider = NetworkProviderMode::Auto;
};

struct UDPBindOptions final : NetworkOperationOptions {
  bool reuseAddress = false;
  bool broadcast = false;
};

struct UDPDatagram final {
  IPEndpointWire peer;
  NetworkBytesWire payload;
  bool truncated = false;
};

enum class NetworkResourceStateWire : std::int32_t { Open = 1, Disposed = 2, Failed = 3 };

struct UDPSocketInfo final {
  IPEndpointWire local;
  NetworkProviderIdentityWire provider;
  NetworkResourceStateWire state = NetworkResourceStateWire::Open;
};

class UDPSocketCore final {
public:
  UDPSocketCore(std::unique_ptr<network::pal::NetworkUDPProvider> provider,
                bool broadcastAllowed);
  UDPSocketCore(const UDPSocketCore&) = delete;
  UDPSocketCore& operator=(const UDPSocketCore&) = delete;
  ~UDPSocketCore() noexcept;

  [[nodiscard]] UDPDatagram read(const ofsn_context_t* context,
                                 std::uint32_t maxBytes,
                                 NetworkOperationOptions options = {});
  [[nodiscard]] std::uint64_t write(const ofsn_context_t* context,
                                    IPEndpointWire peer,
                                    std::span<const std::byte> payload,
                                    NetworkOperationOptions options = {});
  [[nodiscard]] UDPSocketInfo info(const ofsn_context_t* context) const;
  void dispose() noexcept;
  void multicast(const ofsn_context_t* context, const IPAddressWire* group, const IPAddressWire* iface, bool join, const network::pal::MulticastSettings& settings);
private:
  void assertActive() const;

  std::unique_ptr<network::pal::NetworkUDPProvider> provider_;
  bool broadcastAllowed_ = false;
  std::atomic<bool> disposed_{false};
  std::atomic_flag readActive_ = ATOMIC_FLAG_INIT;
  std::atomic_flag writeActive_ = ATOMIC_FLAG_INIT;
};

class UDPCore final {
public:
  [[nodiscard]] IPEndpointWire normalizeEndpoint(IPEndpointWire endpoint,
                                                  bool allowZeroPort) const;
  [[nodiscard]] NetworkOperationOptions normalizeOperationOptions(
      NetworkOperationOptions options) const;
  [[nodiscard]] UDPBindOptions normalizeBindOptions(UDPBindOptions options) const;
  [[nodiscard]] std::unique_ptr<UDPSocketCore> bind(
      const ofsn_context_t* context,
      IPEndpointWire endpoint,
      UDPBindOptions options = {}) const;
};

ofsn_status_t bind(
    const ofsn_context_t* auth,
    const std::uint8_t* endpoint,
    std::uint64_t endpointLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    ofsn_udp_socket_t** outHandle) noexcept;
ofsn_status_t read(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    std::uint32_t maxBytes,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* infoOutput,
    std::uint64_t infoCapacity,
    std::uint64_t* infoLength,
    std::uint8_t* payloadOutput,
    std::uint64_t payloadCapacity,
    std::uint64_t* payloadLength) noexcept;
ofsn_status_t write(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* peer,
    std::uint64_t peerLength,
    const std::uint8_t* payload,
    std::uint64_t payloadLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint64_t* outValue) noexcept;
ofsn_status_t info(
    const ofsn_context_t* auth,
    ofsn_udp_socket_t* socket,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t dispose(ofsn_udp_socket_t* socket) noexcept;

struct UDPMulticastGroup final {
  IPAddressWire groupAddress;
  ofsl::ofstd::Optional<IPAddressWire> interfaceAddress;
  ofsl::ofstd::Optional<std::uint8_t> ttl;
  ofsl::ofstd::Optional<bool> loopback;
};

ofsn_status_t generatedCanonicalDecodeUDPMulticastGroup(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    UDPMulticastGroup* output) noexcept;

ofsn_status_t generatedCanonicalDecodeConfigureMulticastTtl(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    ofsl::ofstd::Optional<std::uint8_t>* output) noexcept;

ofsn_status_t generatedCanonicalDecodeConfigureMulticastLoopback(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    ofsl::ofstd::Optional<bool>* output) noexcept;

ofsn_status_t joinMulticast(
    const ofsn_context_t* context,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* group,
    std::uint64_t groupLength) noexcept;

ofsn_status_t leaveMulticast(
    const ofsn_context_t* context,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* group,
    std::uint64_t groupLength) noexcept;

ofsn_status_t configureMulticast(
    const ofsn_context_t* context,
    ofsn_udp_socket_t* socket,
    const std::uint8_t* ttl,
    std::uint64_t ttlLength,
    const std::uint8_t* loopback,
    std::uint64_t loopbackLength) noexcept;

}  // namespace ofsl::network_udp

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_UDP_NETWORK_UDP_CORE_H_

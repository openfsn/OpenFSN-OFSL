// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic Core Canonical Wire 结构体定义，供生成 C API adapter 与 Core 共享。

#include "../../pal/network/network_provider.hpp"

#include <cstdint>
#include <optional>
#include <string>

namespace ofsl::network_quic {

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

using NetworkProviderIdentityWire = ofsl::network::pal::NetworkProviderIdentity;

enum class NetworkResourceStateWire : std::int32_t {
  Open = 1,
  Disposed = 2,
  Failed = 3,
};

struct QuicConnectionInfo final {
  IPEndpointWire local;
  IPEndpointWire peer;
  std::string alpn;
  bool addressValidated = false;
  bool peerAuthenticated = false;
  std::optional<std::string> peerCertSha256Hex;
  std::optional<std::string> peerSpkiSha256Base64;
  std::uint32_t maxDatagramPayloadBytes = 0;
  NetworkProviderIdentityWire provider;
  NetworkResourceStateWire state = NetworkResourceStateWire::Open;
};

}  // namespace ofsl::network_quic

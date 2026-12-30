// @aiep ofsl-network-v2-1-shared-contract-provider-plan#feature/network-v2-capability
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_CAPABILITY_NETWORK_CAPABILITY_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_CAPABILITY_NETWORK_CAPABILITY_CORE_H_

#include "../../pal/network/network_provider.hpp"
#include "../../runtime/ofsn_context.h"

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network_capability {

enum class IPFamily : std::int32_t {
  IPv4 = 1,
  IPv6 = 2,
};

using NetworkProviderMode = network::pal::NetworkProviderMode;
using NetworkTransportSemantics = network::pal::NetworkTransportSemantics;
using NetworkProviderIdentity = network::pal::NetworkProviderIdentity;
using NetworkCapabilitySnapshot = network::pal::NetworkCapabilitySnapshot;

struct IPAddress final {
  IPFamily family = IPFamily::IPv4;
  std::string value;
  std::optional<std::uint32_t> scopeId;
};

struct IPEndpoint final {
  IPAddress address;
  std::uint16_t port = 0;
};

struct NetworkOperationOptions final {
  std::uint32_t timeoutMs = 30000;
  NetworkProviderMode provider = NetworkProviderMode::Auto;
};

struct NetworkErrorInfo final {
  std::int32_t code = 0;
  std::string operation;
  bool retryable = false;
  std::optional<NetworkProviderIdentity> provider;
  std::optional<std::string> detail;
};

using NetworkBytes = std::vector<std::byte>;

struct NetworkHeader final {
  std::string name;
  std::string value;
};

struct NetworkHeaders final {
  std::vector<NetworkHeader> entries;
};

enum class NetworkMessageKind : std::int32_t {
  Text = 1,
  Binary = 2,
};

struct NetworkMessage final {
  NetworkMessageKind kind = NetworkMessageKind::Text;
  std::optional<std::string> text;
  std::optional<NetworkBytes> data;
};

class NetworkCore final {
public:
  IPAddress normalizeIPAddress(IPAddress address) const;
  IPEndpoint normalizeEndpoint(IPEndpoint endpoint, bool allowZeroPort) const;
  NetworkProviderIdentity normalizeProviderIdentity(NetworkProviderIdentity identity) const;
  NetworkOperationOptions normalizeOperationOptions(NetworkOperationOptions options) const;
  NetworkErrorInfo normalizeErrorInfo(NetworkErrorInfo error) const;
  NetworkCapabilitySnapshot normalizeSnapshot(NetworkCapabilitySnapshot snapshot) const;
  NetworkHeaders normalizeHeaders(NetworkHeaders headers) const;
  NetworkMessage normalizeMessage(NetworkMessage message) const;
};

// generatedCoreAnchor 对齐 Generator 的 raw UTF-8 JSON carrier ABI。
ofsn_status_t info(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::network_capability

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_CAPABILITY_NETWORK_CAPABILITY_CORE_H_

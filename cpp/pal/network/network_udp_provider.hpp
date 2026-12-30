#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_UDP_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_UDP_PROVIDER_HPP_

// UDP Provider 保持 datagram 边界与截断失败语义。

#include "network_provider.hpp"
#include "../../runtime/ofsn_context.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <shared_mutex>
#include <string>
#include <vector>

namespace ofsl::network::pal {

enum class UDPProviderFamily {
  IPv4,
  IPv6,
};

struct UDPProviderEndpoint final {
  UDPProviderFamily family = UDPProviderFamily::IPv4;
  std::string address;
  std::optional<std::uint32_t> scopeId;
  std::uint16_t port = 0;
};

struct MulticastSettings final {
  std::optional<std::uint32_t> ttl;
  std::optional<bool> loopback;
};

struct UDPProviderDatagram final {
  UDPProviderEndpoint peer;
  std::vector<std::byte> payload;
};

class NetworkUDPProvider final {
public:
  NetworkUDPProvider(std::unique_ptr<NetworkUnitProvider> provider,
                     UDPProviderEndpoint endpoint,
                     bool reuseAddress,
                     bool broadcast);
  NetworkUDPProvider(const NetworkUDPProvider&) = delete;
  NetworkUDPProvider& operator=(const NetworkUDPProvider&) = delete;
  ~NetworkUDPProvider() noexcept;

  [[nodiscard]] UDPProviderEndpoint localEndpoint() const;
  [[nodiscard]] NetworkProviderIdentity identity() const;
  [[nodiscard]] UDPProviderDatagram receive(std::uint32_t maxBytes,
                                             std::uint32_t timeoutMs);
  [[nodiscard]] std::uint64_t send(const UDPProviderEndpoint& peer,
                                   const std::vector<std::byte>& payload,
                                   std::uint32_t timeoutMs);
  void multicast(const UDPProviderEndpoint* group,
                 const UDPProviderEndpoint* interfaceAddress,
                 bool join,
                 const MulticastSettings& settings);
  void dispose() noexcept;

private:
  void assertActive() const;

  std::unique_ptr<NetworkUnitProvider> provider_;
  std::atomic<std::uintptr_t> socket_{0};
  UDPProviderEndpoint local_;
  bool broadcast_ = false;
  mutable std::shared_mutex ioMutex_;
  std::atomic<bool> disposed_{false};
};

[[nodiscard]] std::unique_ptr<NetworkUDPProvider> createNativeUDPProvider(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    UDPProviderEndpoint endpoint,
    bool reuseAddress,
    bool broadcast);

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_UDP_PROVIDER_HPP_

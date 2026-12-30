#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_DNS_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_DNS_PROVIDER_HPP_

// DNS Provider 封装宿主解析器并映射为稳定 Network 错误。

#include "network_provider.hpp"
#include "../../runtime/ofsn_context.h"

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::network::pal {

enum class DNSProviderFamily {
  Any,
  IPv4,
  IPv6,
};

struct DNSProviderQuery final {
  std::string hostname;
  DNSProviderFamily family = DNSProviderFamily::Any;
  std::uint16_t maxResults = 16;
  std::uint32_t timeoutMs = 30000;
};

struct DNSProviderAddress final {
  DNSProviderFamily family = DNSProviderFamily::IPv4;
  std::string value;
  std::optional<std::uint32_t> scopeId;
};

struct DNSRecord final {
  std::string name;
  std::uint32_t ttl = 0;
  std::string target;
  std::vector<std::string> texts;
  std::uint16_t priority = 0;
  std::uint16_t weight = 0;
  std::uint16_t port = 0;
};

class NetworkDNSProvider final {
public:
  explicit NetworkDNSProvider(std::unique_ptr<NetworkUnitProvider> provider);
  NetworkDNSProvider(const NetworkDNSProvider&) = delete;
  NetworkDNSProvider& operator=(const NetworkDNSProvider&) = delete;
  ~NetworkDNSProvider() noexcept;

  [[nodiscard]] std::vector<DNSProviderAddress> resolve(const DNSProviderQuery& query);
  [[nodiscard]] std::vector<DNSRecord> resolveRecords(const DNSProviderQuery& query, std::int32_t type);
  [[nodiscard]] NetworkProviderIdentity identity() const;
  void dispose() noexcept;

private:
  void assertActive() const;

  std::unique_ptr<NetworkUnitProvider> provider_;
  bool disposed_ = false;
};

[[nodiscard]] std::unique_ptr<NetworkDNSProvider> createNativeDNSProvider(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested);

}  // namespace ofsl::network::pal

namespace openfsn::network::pal {
using DNSProviderAddress = ::ofsl::network::pal::DNSProviderAddress;
using DNSProviderFamily = ::ofsl::network::pal::DNSProviderFamily;
using DNSProviderQuery = ::ofsl::network::pal::DNSProviderQuery;
using DNSRecord = ::ofsl::network::pal::DNSRecord;
using NetworkDNSProvider = ::ofsl::network::pal::NetworkDNSProvider;
using ::ofsl::network::pal::createNativeDNSProvider;
}  // namespace openfsn::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_DNS_PROVIDER_HPP_

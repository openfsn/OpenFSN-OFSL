// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-dns-unit
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_DNS_NETWORK_DNS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_DNS_NETWORK_DNS_CORE_H_

#include "../../pal/network/network_dns_provider.hpp"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_utf8.h"
#include <compare>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network_dns {

enum class IPFamilyWire : std::int32_t {
  IPv4 = 1,
  IPv6 = 2,
};

struct IPAddressWire final {
  IPFamilyWire family = IPFamilyWire::IPv4;
  std::string value;
  std::optional<std::uint32_t> scopeId;

  auto operator<=>(const IPAddressWire&) const = default;
};

enum class DNSAddressFamily : std::int32_t {
  Any = 1,
  IPv4 = 2,
  IPv6 = 3,
};

struct DNSResolveOptions final {
  std::uint32_t timeoutMs = 30000;
  network::pal::NetworkProviderMode provider = network::pal::NetworkProviderMode::Auto;
  DNSAddressFamily family = DNSAddressFamily::Any;
  std::uint16_t maxResults = 16;
};

class DNSCore final {
public:
  [[nodiscard]] std::string normalizeHostname(std::string_view hostname, bool allowRecordLabels = false) const;
  [[nodiscard]] DNSResolveOptions normalizeOptions(DNSResolveOptions options) const;
  [[nodiscard]] std::vector<IPAddressWire> normalizeAddresses(
      std::vector<network::pal::DNSProviderAddress> addresses,
      std::uint16_t maxResults) const;
  [[nodiscard]] std::vector<IPAddressWire> resolve(
      const ofsn_context_t* context,
      std::string_view hostname,
      DNSResolveOptions options = {}) const;
};

// generatedCoreAnchor 对齐 Generator 的 raw UTF-8/JSON carrier ABI。
ofsn_status_t resolve(
    const ofsn_context_t* auth,
    const char* hostname,
    std::uint64_t hostname_length,
    const std::uint8_t* options_json,
    std::uint64_t options_json_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::network_dns

#include "../ofstd/ofstd_canonical_json_try.h"

namespace ofsl::network_dns {

ofsn_status_t resolveRecords(
    const ofsn_context_t* auth,
    const char* hostname,
    std::uint64_t hostname_length,
    std::int32_t record_type,
    const std::uint8_t* options_json,
    std::uint64_t options_json_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

namespace detail {

[[nodiscard]] ofsn_status_t resolveQuery(
    std::int32_t recordType,
    const ofsn_context_t* auth,
    const char* hostname,
    std::uint64_t hostname_length,
    const std::uint8_t* options_json,
    std::uint64_t options_json_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

[[nodiscard]] bool encodeRecordsCanonical(
    const network::pal::DNSRecord* records,
    std::size_t count,
    std::int32_t recordType,
    ofsl::ofstd::TextStorage& outJson) noexcept;

[[nodiscard]] ofsl::ofstd::TextStorage executeDnsRecordQuery(
    std::int32_t recordType,
    const ofsn_context_t* auth,
    const char* hostname,
    std::size_t hostnameLength,
    const std::uint8_t* optionsJson,
    std::size_t optionsLength,
    ofsn_status_t& outStatus);

}  // namespace detail

}  // namespace ofsl::network_dns

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_DNS_NETWORK_DNS_CORE_H_

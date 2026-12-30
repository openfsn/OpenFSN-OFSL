// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-dns-unit
#include "network_dns_core.h"
#include "../../pal/network/network_native_runtime.hpp"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <limits>
#include <stdexcept>
#include <utility>

namespace ofsl::network_dns {
namespace {

[[nodiscard]] bool asciiAlphaNumeric(char value) {
  const auto byte = static_cast<unsigned char>(value);
  return std::isalnum(byte) != 0;
}

void validateDnsName(std::string_view hostname, bool allowRecordLabels = false) {
  std::size_t begin = 0;
  while (begin < hostname.size()) {
    const auto end = hostname.find('.', begin);
    const auto labelEnd = end == std::string_view::npos ? hostname.size() : end;
    const auto length = labelEnd - begin;
    if (length == 0 || length > 63) throw std::invalid_argument("DNS label 非法");
    if ((!asciiAlphaNumeric(hostname[begin]) && !(allowRecordLabels && hostname[begin] == '_')) || !asciiAlphaNumeric(hostname[labelEnd - 1])) {
      throw std::invalid_argument("DNS label 边界非法");
    }
    for (std::size_t index = begin; index < labelEnd; ++index) {
      if (!asciiAlphaNumeric(hostname[index]) && hostname[index] != '-' && !(allowRecordLabels && index == begin && hostname[index] == '_')) {
        throw std::invalid_argument("DNS label 字符非法");
      }
    }
    if (end == std::string_view::npos) return;
    begin = end + 1;
    if (begin == hostname.size()) return;
  }
}

[[nodiscard]] bool looksLikeAddressLiteral(std::string_view hostname) {
  return hostname.find(':') != std::string_view::npos
      || std::all_of(hostname.begin(), hostname.end(), [](char value) {
           return (value >= '0' && value <= '9') || value == '.';
         });
}

void validateAddressLiteral(std::string_view hostname) {
  for (const char value : hostname) {
    const auto byte = static_cast<unsigned char>(value);
    if (std::isxdigit(byte) == 0 && value != ':' && value != '.' && value != '%') {
      throw std::invalid_argument("IP literal 字符非法");
    }
  }
}

[[nodiscard]] network::pal::DNSProviderFamily providerFamily(DNSAddressFamily family) {
  switch (family) {
    case DNSAddressFamily::Any: return network::pal::DNSProviderFamily::Any;
    case DNSAddressFamily::IPv4: return network::pal::DNSProviderFamily::IPv4;
    case DNSAddressFamily::IPv6: return network::pal::DNSProviderFamily::IPv6;
  }
  throw std::invalid_argument("DNS family 非法");
}

[[nodiscard]] IPFamilyWire wireFamily(network::pal::DNSProviderFamily family) {
  switch (family) {
    case network::pal::DNSProviderFamily::IPv4: return IPFamilyWire::IPv4;
    case network::pal::DNSProviderFamily::IPv6: return IPFamilyWire::IPv6;
    case network::pal::DNSProviderFamily::Any: break;
  }
  throw std::invalid_argument("Provider 地址 family 非法");
}

class OptionsParser final {
public:
  explicit OptionsParser(std::string_view input) : input_(input) {}

  [[nodiscard]] DNSResolveOptions parse() {
    DNSResolveOptions options;
    skipWhitespace();
    if (input_.empty() || consumeLiteral("null")) {
      requireEnd();
      return options;
    }
    expect('{');
    skipWhitespace();
    if (consume('}')) {
      requireEnd();
      return options;
    }

    bool timeoutSeen = false;
    bool providerSeen = false;
    bool familySeen = false;
    bool maxResultsSeen = false;
    while (true) {
      const auto key = parseString();
      skipWhitespace();
      expect(':');
      skipWhitespace();
      if (key == "timeoutMs") {
        rejectDuplicate(timeoutSeen);
        timeoutSeen = true;
        if (!consumeLiteral("null")) options.timeoutMs = parseUnsigned<std::uint32_t>();
      } else if (key == "provider") {
        rejectDuplicate(providerSeen);
        providerSeen = true;
        if (!consumeLiteral("null")) options.provider = parseProviderMode();
      } else if (key == "family") {
        rejectDuplicate(familySeen);
        familySeen = true;
        if (!consumeLiteral("null")) options.family = parseFamily();
      } else if (key == "maxResults") {
        rejectDuplicate(maxResultsSeen);
        maxResultsSeen = true;
        if (!consumeLiteral("null")) options.maxResults = parseUnsigned<std::uint16_t>();
      } else {
        throw std::invalid_argument("DNS options 包含未知字段");
      }
      skipWhitespace();
      if (consume('}')) break;
      expect(',');
      skipWhitespace();
    }
    requireEnd();
    return options;
  }

private:
  void skipWhitespace() {
    while (position_ < input_.size()) {
      const char value = input_[position_];
      if (value != ' ' && value != '\t' && value != '\r' && value != '\n') break;
      ++position_;
    }
  }

  [[nodiscard]] bool consume(char expected) {
    if (position_ >= input_.size() || input_[position_] != expected) return false;
    ++position_;
    return true;
  }

  [[nodiscard]] bool consumeLiteral(std::string_view literal) {
    if (input_.substr(position_, literal.size()) != literal) return false;
    position_ += literal.size();
    return true;
  }

  void expect(char expected) {
    if (!consume(expected)) throw std::invalid_argument("DNS options JSON 非法");
  }

  [[nodiscard]] std::string parseString() {
    expect('"');
    std::string result;
    while (position_ < input_.size()) {
      const char value = input_[position_++];
      if (value == '"') return result;
      if (value == '\\' || static_cast<unsigned char>(value) < 0x20U) {
        throw std::invalid_argument("DNS options string 非法");
      }
      result.push_back(value);
    }
    throw std::invalid_argument("DNS options string 未闭合");
  }

  template <typename Integer>
  [[nodiscard]] Integer parseUnsigned() {
    if (position_ >= input_.size() || input_[position_] < '0' || input_[position_] > '9') {
      throw std::invalid_argument("DNS options integer 非法");
    }
    std::uint64_t value = 0;
    while (position_ < input_.size() && input_[position_] >= '0' && input_[position_] <= '9') {
      const auto digit = static_cast<std::uint64_t>(input_[position_] - '0');
      if (value > (std::numeric_limits<std::uint64_t>::max() - digit) / 10U) {
        throw std::invalid_argument("DNS options integer 溢出");
      }
      value = value * 10U + digit;
      ++position_;
    }
    if (value > static_cast<std::uint64_t>(std::numeric_limits<Integer>::max())) {
      throw std::invalid_argument("DNS options integer 越界");
    }
    return static_cast<Integer>(value);
  }

  [[nodiscard]] network::pal::NetworkProviderMode parseProviderMode() {
    if (position_ < input_.size() && input_[position_] == '"') {
      const auto value = parseString();
      if (value == "auto") return network::pal::NetworkProviderMode::Auto;
      if (value == "native") return network::pal::NetworkProviderMode::Native;
      if (value == "browser") return network::pal::NetworkProviderMode::Browser;
      if (value == "host_bridge") return network::pal::NetworkProviderMode::HostBridge;
      if (value == "direct") return network::pal::NetworkProviderMode::Direct;
      if (value == "webtransport_gateway") return network::pal::NetworkProviderMode::WebTransportGateway;
      if (value == "websocket_gateway") return network::pal::NetworkProviderMode::WebSocketGateway;
      throw std::invalid_argument("DNS provider mode 非法");
    }
    const auto value = parseUnsigned<std::uint32_t>();
    if (value < 1 || value > 7) throw std::invalid_argument("DNS provider mode 非法");
    return static_cast<network::pal::NetworkProviderMode>(value);
  }

  [[nodiscard]] DNSAddressFamily parseFamily() {
    if (position_ < input_.size() && input_[position_] == '"') {
      const auto value = parseString();
      if (value == "any") return DNSAddressFamily::Any;
      if (value == "ipv4") return DNSAddressFamily::IPv4;
      if (value == "ipv6") return DNSAddressFamily::IPv6;
      throw std::invalid_argument("DNS family 非法");
    }
    const auto value = parseUnsigned<std::uint32_t>();
    if (value < 1 || value > 3) throw std::invalid_argument("DNS family 非法");
    return static_cast<DNSAddressFamily>(value);
  }

  void rejectDuplicate(bool seen) const {
    if (seen) throw std::invalid_argument("DNS options 字段重复");
  }

  void requireEnd() {
    skipWhitespace();
    if (position_ != input_.size()) throw std::invalid_argument("DNS options JSON 尾部非法");
  }

  std::string_view input_;
  std::size_t position_ = 0;
};

[[nodiscard]] std::string encodeAddresses(const std::vector<IPAddressWire>& addresses) {
  std::string output;
  auto list = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  for (const auto& address : addresses) {
    if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(address.value.data()), address.value.size())) return {};
    auto item = ofsl::ofstd::CanonicalJsonValue::emptyObject();
    item.setMember("family", ofsl::ofstd::CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(address.family)));
    item.setMember("scopeId", address.scopeId.has_value()
        ? ofsl::ofstd::CanonicalJsonValue::unsignedInteger(*address.scopeId) : ofsl::ofstd::CanonicalJsonValue{});
    item.setMember("value", ofsl::ofstd::CanonicalJsonValue::text(address.value.data(), address.value.size()));
    list.pushElement(std::move(item));
  }
  if (!ofsl::ofstd::tryEncodeCanonicalJsonText(list, output)) output.clear();
  return output;
}


}  // namespace

std::string DNSCore::normalizeHostname(std::string_view hostname, bool allowRecordLabels) const {
  if (hostname.empty() || hostname.size() > 253) throw std::invalid_argument("hostname 长度非法");
  for (const char value : hostname) {
    const auto byte = static_cast<unsigned char>(value);
    if (byte < 0x21U || byte > 0x7EU) throw std::invalid_argument("hostname 必须是可见 ASCII");
  }
  if (!allowRecordLabels && looksLikeAddressLiteral(hostname)) {
    validateAddressLiteral(hostname);
  } else {
    validateDnsName(hostname, allowRecordLabels);
  }
  std::string normalized(hostname);
  std::transform(normalized.begin(), normalized.end(), normalized.begin(), [](char value) {
    return (value >= 'A' && value <= 'Z') ? static_cast<char>(value - 'A' + 'a') : value;
  });
  return normalized;
}

DNSResolveOptions DNSCore::normalizeOptions(DNSResolveOptions options) const {
  (void)providerFamily(options.family);
  const auto providerValue = static_cast<std::int32_t>(options.provider);
  if (providerValue < static_cast<std::int32_t>(network::pal::NetworkProviderMode::Auto)
      || providerValue > static_cast<std::int32_t>(network::pal::NetworkProviderMode::WebSocketGateway)) {
    throw std::invalid_argument("DNS provider mode 非法");
  }
  if (options.maxResults == 0) throw std::invalid_argument("maxResults 必须大于 0");
  return options;
}

std::vector<IPAddressWire> DNSCore::normalizeAddresses(
    std::vector<network::pal::DNSProviderAddress> addresses,
    std::uint16_t maxResults) const {
  if (maxResults == 0) throw std::invalid_argument("maxResults 必须大于 0");
  std::vector<IPAddressWire> normalized;
  normalized.reserve(std::min<std::size_t>(addresses.size(), maxResults));
  for (auto& address : addresses) {
    if (address.value.empty()) throw std::invalid_argument("Provider 返回空 IPAddress");
    normalized.push_back({wireFamily(address.family), std::move(address.value), address.scopeId});
  }
  std::sort(normalized.begin(), normalized.end());
  normalized.erase(std::unique(normalized.begin(), normalized.end()), normalized.end());
  if (normalized.size() > maxResults) normalized.resize(maxResults);
  return normalized;
}

std::vector<IPAddressWire> DNSCore::resolve(
    const ofsn_context_t* context,
    std::string_view hostname,
    DNSResolveOptions options) const {
  network::pal::requireNetworkRuntimeIdentity();
  const auto normalizedHostname = normalizeHostname(hostname);
  options = normalizeOptions(options);
  if (options.timeoutMs == 0) {
    throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "DNS timeoutMs=0 不等待");
  }

  auto provider = network::pal::createNativeDNSProvider(context, options.provider);
  auto addresses = provider->resolve(
      {normalizedHostname, providerFamily(options.family), options.maxResults, options.timeoutMs});
  auto normalized = normalizeAddresses(std::move(addresses), options.maxResults);
  if (normalized.empty()) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INTERNAL, "DNS Provider 未返回地址");
  }
  return normalized;
}

namespace detail {

ofsn_status_t resolveQuery(
    std::int32_t recordType, const ofsn_context_t* auth,
    const char* hostname,
    std::uint64_t hostname_length,
    const std::uint8_t* options_json, std::uint64_t options_json_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if ((hostname == nullptr && hostname_length != 0) || (options_json == nullptr && options_json_length != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (hostname_length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())
      || options_json_length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_INVALID_ARG;
  }

  try {
    const auto identityStatus = network::pal::verifyNetworkRuntimeIdentity();
    if (identityStatus != OFSN_OK) return identityStatus;
    const std::string_view hostnameView(hostname, static_cast<std::size_t>(hostname_length));
    const std::string_view optionsView(
        reinterpret_cast<const char*>(options_json), static_cast<std::size_t>(options_json_length));
    ofsn_status_t queryStatus = OFSN_OK;
    const auto json = recordType == 0 ? encodeAddresses(DNSCore{}.resolve(auth, hostnameView, OptionsParser(optionsView).parse())) : executeDnsRecordQuery(recordType, auth, hostnameView.data(), hostnameView.size(), options_json, static_cast<std::size_t>(options_json_length), queryStatus);
    if (queryStatus != OFSN_OK || json.empty()) return queryStatus != OFSN_OK ? queryStatus : OFSN_ERR_INTERNAL;
    *out_len = static_cast<std::uint64_t>(json.size());
    if (out_cap < *out_len || (out_buf == nullptr && *out_len != 0)) {
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    if (!json.empty()) std::memcpy(out_buf, json.data(), json.size());
    return OFSN_OK;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (const network::pal::NetworkProviderError& error) {
    return error.status();
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}
}  // namespace detail

ofsn_status_t resolve(
    const ofsn_context_t* auth,
    const char* hostname,
    std::uint64_t hostname_length,
    const std::uint8_t* options_json,
    std::uint64_t options_json_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return detail::resolveQuery(
      0, auth, hostname, hostname_length, options_json, options_json_length, out_buf, out_cap, out_len);
}

}  // namespace ofsl::network_dns

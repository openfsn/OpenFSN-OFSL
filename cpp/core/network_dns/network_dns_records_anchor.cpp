// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-transport-dns-lane
// DNS 记录查询与 Canonical JSON 编码入口：严禁手工拼接 JSON，统一经 OFSTD Canonical JSON 编码并校验 UTF-8。
#include "network_dns_core.h"
#include "../../pal/network/network_native_runtime.hpp"

#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::network_dns {
namespace {

[[nodiscard]] bool isValidUtf8Text(const ofsl::ofstd::TextStorage& text) noexcept {
  return ofsl::runtime::is_valid_utf8(
      reinterpret_cast<const std::uint8_t*>(text.data()),
      static_cast<std::uint64_t>(text.size()));
}

[[nodiscard]] bool parseProviderModeValue(
    const ofsl::ofstd::CanonicalJsonValue& value,
    network::pal::NetworkProviderMode& outMode) noexcept {
  using Kind = ofsl::ofstd::CanonicalJsonValue::Kind;
  if (value.kind == Kind::null_value) return true;
  if (value.kind == Kind::unsigned_integer) {
    if (value.unsignedValue < 1ULL || value.unsignedValue > 7ULL) return false;
    outMode = static_cast<network::pal::NetworkProviderMode>(value.unsignedValue);
    return true;
  }
  if (value.kind == Kind::signed_integer) {
    if (value.signedValue < 1LL || value.signedValue > 7LL) return false;
    outMode = static_cast<network::pal::NetworkProviderMode>(value.signedValue);
    return true;
  }
  if (value.kind == Kind::string) {
    if (value.stringValue == "auto") {
      outMode = network::pal::NetworkProviderMode::Auto;
      return true;
    }
    if (value.stringValue == "native") {
      outMode = network::pal::NetworkProviderMode::Native;
      return true;
    }
    if (value.stringValue == "browser") {
      outMode = network::pal::NetworkProviderMode::Browser;
      return true;
    }
    if (value.stringValue == "host_bridge") {
      outMode = network::pal::NetworkProviderMode::HostBridge;
      return true;
    }
    if (value.stringValue == "direct") {
      outMode = network::pal::NetworkProviderMode::Direct;
      return true;
    }
    if (value.stringValue == "webtransport_gateway") {
      outMode = network::pal::NetworkProviderMode::WebTransportGateway;
      return true;
    }
    if (value.stringValue == "websocket_gateway") {
      outMode = network::pal::NetworkProviderMode::WebSocketGateway;
      return true;
    }
  }
  return false;
}

[[nodiscard]] bool parseRecordQueryOptions(
    const std::uint8_t* optionsJson,
    std::size_t optionsLength,
    DNSResolveOptions& outOptions) noexcept {
  outOptions = DNSResolveOptions{};
  if (optionsLength == 0U) return true;
  if (optionsJson == nullptr) return false;
  if (optionsLength == 4U && std::memcmp(optionsJson, "null", 4U) == 0) return true;

  ofsl::ofstd::ByteStorage carrier(optionsJson, optionsJson + optionsLength);
  ofsl::ofstd::CanonicalJsonValue parsed;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(carrier, parsed)) return false;

  using Kind = ofsl::ofstd::CanonicalJsonValue::Kind;
  for (const auto& member : parsed.members) {
    if (member.first == "timeoutMs") {
      if (member.second.kind == Kind::null_value) continue;
      if (member.second.kind != Kind::unsigned_integer
          || member.second.unsignedValue > static_cast<std::uint64_t>(std::numeric_limits<std::uint32_t>::max())) {
        return false;
      }
      outOptions.timeoutMs = static_cast<std::uint32_t>(member.second.unsignedValue);
    } else if (member.first == "maxResults") {
      if (member.second.kind == Kind::null_value) continue;
      if (member.second.kind != Kind::unsigned_integer
          || member.second.unsignedValue == 0ULL
          || member.second.unsignedValue > static_cast<std::uint64_t>(std::numeric_limits<std::uint16_t>::max())) {
        return false;
      }
      outOptions.maxResults = static_cast<std::uint16_t>(member.second.unsignedValue);
    } else if (member.first == "provider") {
      if (!parseProviderModeValue(member.second, outOptions.provider)) return false;
    } else {
      return false;
    }
  }
  return true;
}

}  // namespace

namespace detail {

bool encodeRecordsCanonical(
    const network::pal::DNSRecord* records,
    std::size_t count,
    std::int32_t recordType,
    ofsl::ofstd::TextStorage& outJson) noexcept {
  outJson.clear();
  if (recordType < 1 || recordType > 3) return false;
  if (records == nullptr && count != 0U) return false;

  auto list = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  for (std::size_t index = 0U; index < count; ++index) {
    const auto& record = records[index];
    if (!isValidUtf8Text(record.name)) return false;

    auto item = ofsl::ofstd::CanonicalJsonValue::emptyObject();
    item.setMember("name", ofsl::ofstd::CanonicalJsonValue::text(record.name.data(), record.name.size()));
    item.setMember("recordType", ofsl::ofstd::CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(recordType)));
    item.setMember("ttl", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(record.ttl));

    if (recordType == 2) {
      item.setMember("target", ofsl::ofstd::CanonicalJsonValue{});
      auto textsArray = ofsl::ofstd::CanonicalJsonValue::emptyArray();
      for (const auto& textItem : record.texts) {
        if (!isValidUtf8Text(textItem)) return false;
        textsArray.pushElement(ofsl::ofstd::CanonicalJsonValue::text(textItem.data(), textItem.size()));
      }
      item.setMember("texts", std::move(textsArray));
    } else {
      if (!isValidUtf8Text(record.target)) return false;
      item.setMember("target", ofsl::ofstd::CanonicalJsonValue::text(record.target.data(), record.target.size()));
      item.setMember("texts", ofsl::ofstd::CanonicalJsonValue{});
    }

    if (recordType == 3) {
      item.setMember("priority", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(record.priority));
      item.setMember("weight", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(record.weight));
      item.setMember("port", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(record.port));
    } else {
      item.setMember("priority", ofsl::ofstd::CanonicalJsonValue{});
      item.setMember("weight", ofsl::ofstd::CanonicalJsonValue{});
      item.setMember("port", ofsl::ofstd::CanonicalJsonValue{});
    }
    list.pushElement(std::move(item));
  }
  return ofsl::ofstd::tryEncodeCanonicalJsonText(list, outJson);
}

ofsl::ofstd::TextStorage executeDnsRecordQuery(
    std::int32_t recordType,
    const ofsn_context_t* auth,
    const char* hostname,
    std::size_t hostnameLength,
    const std::uint8_t* optionsJson,
    std::size_t optionsLength,
    ofsn_status_t& outStatus) {
  outStatus = OFSN_OK;
  const auto identityStatus = network::pal::verifyNetworkRuntimeIdentity();
  if (identityStatus != OFSN_OK) {
    outStatus = identityStatus;
    return {};
  }
  DNSResolveOptions options;
  if (!parseRecordQueryOptions(optionsJson, optionsLength, options)) {
    outStatus = OFSN_ERR_INVALID_ARG;
    return {};
  }
  const auto normalizedHost = DNSCore{}.normalizeHostname({hostname, hostnameLength}, true);
  const auto normalizedOptions = DNSCore{}.normalizeOptions(options);
  if (normalizedOptions.timeoutMs == 0U) {
    outStatus = OFSN_ERR_TIMEOUT;
    return {};
  }
  auto provider = network::pal::createNativeDNSProvider(auth, normalizedOptions.provider);
#if defined(__EMSCRIPTEN__)
  (void)normalizedHost;
  (void)recordType;
  (void)provider;
  outStatus = OFSN_ERR_NOT_SUPPORTED;
  return {};
#else
  network::pal::DNSProviderQuery query;
  query.hostname = normalizedHost;
  query.maxResults = normalizedOptions.maxResults;
  query.timeoutMs = normalizedOptions.timeoutMs;
  const auto records = provider->resolveRecords(query, recordType);
  ofsl::ofstd::TextStorage encoded;
  if (!encodeRecordsCanonical(records.data(), records.size(), recordType, encoded)) {
    outStatus = OFSN_ERR_INTERNAL;
    return {};
  }
  return encoded;
#endif
}

}  // namespace detail

ofsn_status_t resolveRecords(
    const ofsn_context_t* auth,
    const char* hostname,
    std::uint64_t hostname_length,
    std::int32_t record_type,
    const std::uint8_t* options_json,
    std::uint64_t options_json_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if (hostname == nullptr && hostname_length != 0) return OFSN_ERR_NULL_PTR;
  if (options_json == nullptr && options_json_length != 0) return OFSN_ERR_NULL_PTR;
  if (hostname_length == 0 || hostname_length > 253 || record_type < 1 || record_type > 3) {
    return OFSN_ERR_INVALID_ARG;
  }
#if defined(__EMSCRIPTEN__)
  (void)auth;
  (void)options_json_length;
  (void)out_buf;
  (void)out_cap;
  return OFSN_ERR_NOT_SUPPORTED;
#else
  return detail::resolveQuery(
      record_type, auth, hostname, hostname_length, options_json, options_json_length,
      out_buf, out_cap, out_len);
#endif
}

}  // namespace ofsl::network_dns

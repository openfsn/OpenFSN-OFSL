// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// Server v2.17 Canonical JSON 可选扩展字段（TLS/mTLS/ALPN/H2/H3、抗 DoS 预算、UDS）兼容解码。

#include <charconv>
#include <cmath>

namespace {

[[nodiscard]] const CanonicalJsonValue* findOptionalMember(
    const CanonicalJsonValue& object,
    std::string_view key) noexcept {
  for (const auto& member : object.members) {
    if (member.first == key) return &member.second;
  }
  return nullptr;
}

[[nodiscard]] std::optional<std::string> lowerOptionalExtraString(
    const CanonicalJsonValue& object,
    std::string_view key) {
  const auto* item = findOptionalMember(object, key);
  if (item == nullptr || item->kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (item->kind != CanonicalJsonValue::Kind::string) {
    throw std::invalid_argument("Server v2.17 string 字段非法");
  }
  return item->stringValue;
}

[[nodiscard]] std::optional<bool> lowerOptionalExtraBool(
    const CanonicalJsonValue& object,
    std::string_view key) {
  const auto* item = findOptionalMember(object, key);
  if (item == nullptr || item->kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (item->kind != CanonicalJsonValue::Kind::boolean) {
    throw std::invalid_argument("Server v2.17 boolean 字段非法");
  }
  return item->booleanValue;
}

[[nodiscard]] std::optional<std::uint32_t> lowerOptionalExtraU32(
    const CanonicalJsonValue& object,
    std::string_view key) {
  const auto* item = findOptionalMember(object, key);
  if (item == nullptr || item->kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (item->kind == CanonicalJsonValue::Kind::unsigned_integer) {
    if (item->unsignedValue > static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)())) {
      throw std::invalid_argument("Server v2.17 uint32 越界");
    }
    return static_cast<std::uint32_t>(item->unsignedValue);
  }
  if (item->kind == CanonicalJsonValue::Kind::number) {
    const double val = item->numberValue;
    if (!std::isfinite(val) || std::trunc(val) != val || val < 0.0
        || val > static_cast<double>((std::numeric_limits<std::uint32_t>::max)())) {
      throw std::invalid_argument("Server v2.17 uint32 非法");
    }
    return static_cast<std::uint32_t>(val);
  }
  throw std::invalid_argument("Server v2.17 uint32 类型非法");
}

[[nodiscard]] std::optional<std::uint64_t> lowerOptionalExtraU64(
    const CanonicalJsonValue& object,
    std::string_view key) {
  const auto* item = findOptionalMember(object, key);
  if (item == nullptr || item->kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (item->kind == CanonicalJsonValue::Kind::unsigned_integer) {
    return item->unsignedValue;
  }
  if (item->kind == CanonicalJsonValue::Kind::string) {
    const auto& s = item->stringValue;
    if (s.empty()) throw std::invalid_argument("Server v2.17 uint64 为空");
    std::uint64_t parsed = 0ULL;
    const auto res = std::from_chars(s.data(), s.data() + s.size(), parsed);
    if (res.ec != std::errc{} || res.ptr != s.data() + s.size()) {
      throw std::invalid_argument("Server v2.17 uint64 格式非法");
    }
    return parsed;
  }
  if (item->kind == CanonicalJsonValue::Kind::number) {
    const double val = item->numberValue;
    if (!std::isfinite(val) || std::trunc(val) != val || val < 0.0
        || val > 9007199254740991.0) {
      throw std::invalid_argument("Server v2.17 uint64 非法");
    }
    return static_cast<std::uint64_t>(val);
  }
  throw std::invalid_argument("Server v2.17 uint64 类型非法");
}

void lowerServerV217ListenExtensions(
    const CanonicalJsonValue& listenObj,
    NetworkListenOptions& result) {
  result.udsPath = lowerOptionalExtraString(listenObj, "udsPath");
  const auto& tls = ofsl::ofstd::canonicalJsonMember(listenObj, "tls");
  if (tls.kind != CanonicalJsonValue::Kind::null_value) {
    result.tls.clientTrustRef = lowerOptionalExtraString(tls, "clientTrustRef");
    result.tls.requireClientCert = lowerOptionalExtraBool(tls, "requireClientCert").value_or(false);
    result.tls.enableHttp2 = lowerOptionalExtraBool(tls, "enableHttp2").value_or(false);
    result.tls.enableHttp3 = lowerOptionalExtraBool(tls, "enableHttp3").value_or(false);
    if (const auto* alpn = findOptionalMember(tls, "alpnProtocols");
        alpn != nullptr && alpn->kind != CanonicalJsonValue::Kind::null_value) {
      if (alpn->kind != CanonicalJsonValue::Kind::array) {
        throw std::invalid_argument("Server alpnProtocols 必须是数组");
      }
      result.tls.alpnProtocols.clear();
      result.tls.alpnProtocols.reserve(alpn->elements.size());
      for (const auto& entry : alpn->elements) {
        if (entry.kind != CanonicalJsonValue::Kind::string) {
          throw std::invalid_argument("Server alpnProtocols 元素必须是字符串");
        }
        result.tls.alpnProtocols.push_back(entry.stringValue);
      }
    }
  }
  const auto& limits = ofsl::ofstd::canonicalJsonMember(listenObj, "limits");
  if (limits.kind != CanonicalJsonValue::Kind::null_value) {
    result.limits.headerTimeoutMs = lowerOptionalExtraU32(limits, "headerTimeoutMs");
    result.limits.bodyTimeoutMs = lowerOptionalExtraU32(limits, "bodyTimeoutMs");
    result.limits.keepAliveTimeoutMs = lowerOptionalExtraU32(limits, "keepAliveTimeoutMs");
    result.limits.maxRequestsPerConnection = lowerOptionalExtraU32(limits, "maxRequestsPerConnection");
    result.limits.maxHeaderBytes = lowerOptionalExtraU32(limits, "maxHeaderBytes");
    result.limits.maxBodyBytes = lowerOptionalExtraU64(limits, "maxBodyBytes");
    result.limits.requireOrigin = lowerOptionalExtraBool(limits, "requireOrigin").value_or(false);
    if (const auto* origins = findOptionalMember(limits, "allowedOrigins");
        origins != nullptr && origins->kind != CanonicalJsonValue::Kind::null_value) {
      if (origins->kind != CanonicalJsonValue::Kind::array) {
        throw std::invalid_argument("Server allowedOrigins 必须是数组");
      }
      result.limits.allowedOrigins.clear();
      result.limits.allowedOrigins.reserve(origins->elements.size());
      for (const auto& entry : origins->elements) {
        if (entry.kind != CanonicalJsonValue::Kind::string || entry.stringValue.empty()) {
          throw std::invalid_argument("Server allowedOrigins 元素必须是非空字符串");
        }
        result.limits.allowedOrigins.push_back(entry.stringValue);
      }
    }
  }
}

}  // namespace

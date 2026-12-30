// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// TCP v2.17 Canonical JSON 解码与 PAL 转发辅助。

namespace ofsl::network_tcp {
namespace {

inline void decodeTcpV217ConnectOptions(
    const ofsl::ofstd::CanonicalJsonValue& value,
    TCPConnectOptions& result) {
  const auto readOptStr = [&](std::string_view key, auto& out) {
    for (const auto& m : value.members) {
      if (m.first != key) continue;
      if (m.second.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) { out = std::nullopt; return; }
      if (m.second.kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) {
        throw std::invalid_argument("TCP v2.17 字符串字段类型非法");
      }
      out = m.second.stringValue;
      return;
    }
  };
  const auto readOptBool = [&](std::string_view key, auto& out) {
    for (const auto& m : value.members) {
      if (m.first != key) continue;
      if (m.second.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) { out = std::nullopt; return; }
      if (m.second.kind != ofsl::ofstd::CanonicalJsonValue::Kind::boolean) {
        throw std::invalid_argument("TCP v2.17 布尔字段类型非法");
      }
      out = m.second.booleanValue;
      return;
    }
  };
  readOptBool("enableTls", result.enableTls);
  readOptStr("sniHostname", result.sniHostname);
  readOptStr("trustRef", result.trustRef);
  readOptStr("clientCertificateRef", result.clientCertificateRef);
  readOptStr("clientPrivateKeyRef", result.clientPrivateKeyRef);
  readOptStr("pinnedCertSha256Hex", result.pinnedCertSha256Hex);
  readOptStr("pinnedSpkiSha256Base64", result.pinnedSpkiSha256Base64);
  readOptStr("udsPath", result.udsPath);
  readOptBool("rejectPrivateIp", result.rejectPrivateIp);
  for (const auto& m : value.members) {
    if (m.first != "alpnProtocols") continue;
    if (m.second.kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) {
      result.alpnProtocols = std::nullopt;
      break;
    }
    if (m.second.kind != ofsl::ofstd::CanonicalJsonValue::Kind::array) {
      throw std::invalid_argument("TCP alpnProtocols 必须为数组或 null");
    }
    ofsl::network::pal::TCPStringListStorage items;
    items.reserve(m.second.elements.size());
    for (const auto& el : m.second.elements) {
      if (el.kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) {
        throw std::invalid_argument("TCP alpnProtocols 元素必须为字符串");
      }
      items.push_back(el.stringValue);
    }
    result.alpnProtocols = std::move(items);
    break;
  }
}

inline void normalizeTcpV217Options(const TCPConnectOptions& options) {
  const auto checkNonEmpty = [](const auto& field, const char* msg) {
    if (field.has_value() && field->empty()) throw std::invalid_argument(msg);
  };
  checkNonEmpty(options.sniHostname, "TCP sniHostname 不能为空");
  checkNonEmpty(options.trustRef, "TCP trustRef 不能为空");
  checkNonEmpty(options.clientCertificateRef, "TCP clientCertificateRef 不能为空");
  checkNonEmpty(options.clientPrivateKeyRef, "TCP clientPrivateKeyRef 不能为空");
  checkNonEmpty(options.pinnedCertSha256Hex, "TCP pinnedCertSha256Hex 不能为空");
  checkNonEmpty(options.pinnedSpkiSha256Base64, "TCP pinnedSpkiSha256Base64 不能为空");
  checkNonEmpty(options.udsPath, "TCP udsPath 不能为空");
  if (options.clientCertificateRef.has_value() != options.clientPrivateKeyRef.has_value()) {
    throw std::invalid_argument("TCP clientCertificateRef 与 clientPrivateKeyRef 必须成对提供");
  }
}

inline void forwardTcpV217Options(
    const TCPConnectOptions& options,
    ofsl::network::pal::TCPProviderConnectOptions& out) {
  out.enableTls = options.enableTls.value_or(false);
  out.sniHostname = options.sniHostname;
  out.trustRef = options.trustRef;
  out.clientCertificateRef = options.clientCertificateRef;
  out.clientPrivateKeyRef = options.clientPrivateKeyRef;
  out.pinnedCertSha256Hex = options.pinnedCertSha256Hex;
  out.pinnedSpkiSha256Base64 = options.pinnedSpkiSha256Base64;
  out.alpnProtocols = options.alpnProtocols;
  out.udsPath = options.udsPath;
  out.rejectPrivateIp = options.rejectPrivateIp.value_or(true);
}

}  // namespace
}  // namespace ofsl::network_tcp

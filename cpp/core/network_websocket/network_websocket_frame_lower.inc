// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// WebSocket v2.17 Canonical JSON 可选字段提取与 Core 转发辅助。

template <typename Options>
inline void lowerWebSocketV217Options(const CanonicalJsonValue& input, Options& options) {
  const auto readOptStr = [&](std::string_view key, auto& out) {
    for (const auto& m : input.members) {
      if (m.first != key) continue;
      if (m.second.kind == CanonicalJsonValue::Kind::null_value) { out = std::nullopt; return; }
      if (m.second.kind != CanonicalJsonValue::Kind::string) {
        throw std::invalid_argument("WebSocket v2.17 字符串字段类型非法");
      }
      out = m.second.stringValue;
      return;
    }
  };
  const auto readOptBool = [&](std::string_view key, auto& out) {
    for (const auto& m : input.members) {
      if (m.first != key) continue;
      if (m.second.kind == CanonicalJsonValue::Kind::null_value) { out = std::nullopt; return; }
      if (m.second.kind != CanonicalJsonValue::Kind::boolean) {
        throw std::invalid_argument("WebSocket v2.17 布尔字段类型非法");
      }
      out = m.second.booleanValue;
      return;
    }
  };
  readOptStr("clientCertificateRef", options.clientCertificateRef);
  readOptStr("clientPrivateKeyRef", options.clientPrivateKeyRef);
  readOptStr("pinnedCertSha256Hex", options.pinnedCertSha256Hex);
  readOptStr("pinnedSpkiSha256Base64", options.pinnedSpkiSha256Base64);
  readOptStr("connectAddress", options.connectAddress);
  readOptStr("sniHostname", options.sniHostname);
  readOptBool("rejectPrivateIp", options.rejectPrivateIp);
}

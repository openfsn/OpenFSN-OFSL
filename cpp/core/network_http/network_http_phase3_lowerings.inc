// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Phase 3 Canonical JSON 解码降级辅助函数。

[[nodiscard]] HTTPByteRange lowerRange(const CanonicalJsonValue& input) {
  HTTPByteRange range;
  range.start = ofsl::ofstd::canonicalJsonMember(input, "start").unsignedValue;
  range.end = lowerOptionalUnsigned<std::uint64_t>(
      ofsl::ofstd::canonicalJsonMember(input, "end"));
  return range;
}

[[nodiscard]] ofsl::ofstd::ValueStorage<HTTPMultipartFormFieldWire> lowerMultipartFields(
    const CanonicalJsonValue& input) {
  ofsl::ofstd::ValueStorage<HTTPMultipartFormFieldWire> fields;
  fields.reserve(input.elements.size());
  for (const auto& item : input.elements) {
    HTTPMultipartFormFieldWire field;
    field.name = ofsl::ofstd::canonicalJsonMember(item, "name").stringValue;
    const auto& filename = ofsl::ofstd::canonicalJsonMember(item, "filename");
    if (filename.kind != CanonicalJsonValue::Kind::null_value) field.filename = filename.stringValue;
    const auto& contentType = ofsl::ofstd::canonicalJsonMember(item, "contentType");
    if (contentType.kind != CanonicalJsonValue::Kind::null_value) {
      field.contentType = contentType.stringValue;
    }
    const auto& data = ofsl::ofstd::canonicalJsonMember(item, "data").bytesValue;
    field.data.reserve(data.size());
    for (const auto value : data) field.data.push_back(static_cast<std::byte>(value));
    fields.push_back(std::move(field));
  }
  return fields;
}

template <typename Options>
inline void lowerHttpV217Options(const CanonicalJsonValue& input, Options& options) {
  const auto readOptStr = [&](std::string_view key, auto& out) {
    for (const auto& m : input.members) {
      if (m.first != key) continue;
      if (m.second.kind == CanonicalJsonValue::Kind::null_value) { out = std::nullopt; return; }
      if (m.second.kind != CanonicalJsonValue::Kind::string) {
        throw std::invalid_argument("HTTP v2.17 字符串字段类型非法");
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
        throw std::invalid_argument("HTTP v2.17 布尔字段类型非法");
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
  readOptStr("udsPath", options.udsPath);
  if constexpr (requires { options.maxBufferedBytes; options.cancelId; }) {
    const auto readOptU64 = [&](std::string_view key, auto& out) {
      for (const auto& m : input.members) {
        if (m.first != key) continue;
        if (m.second.kind == CanonicalJsonValue::Kind::null_value) { out = std::nullopt; return; }
        if (m.second.kind == CanonicalJsonValue::Kind::unsigned_integer) {
          out = m.second.unsignedValue;
          return;
        }
        throw std::invalid_argument("HTTP RFC-0054 uint64 字段类型非法");
      }
    };
    readOptU64("maxBufferedBytes", options.maxBufferedBytes);
    readOptU64("cancelId", options.cancelId);
  }
}

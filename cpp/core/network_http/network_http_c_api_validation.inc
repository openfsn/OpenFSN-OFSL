// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// HTTP C API 内部校验、Canonical JSON 描述符与编解码辅助（由 network_http_c_api_anchor.cpp 拆分）。

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

inline constexpr std::int64_t kProviderModes[] = {1, 2, 3, 4, 5, 6, 7};
inline constexpr CanonicalJsonTypeDescriptor kProviderModeDescriptor{
    CanonicalJsonTypeKind::enumeration, "NetworkProviderModeWire", nullptr, nullptr,
    nullptr, nullptr, 0, kProviderModes, 7};
inline constexpr std::int64_t kRedirectModes[] = {1, 2};
inline constexpr CanonicalJsonTypeDescriptor kRedirectDescriptor{
    CanonicalJsonTypeKind::enumeration, "HTTPRedirectMode", nullptr, nullptr,
    nullptr, nullptr, 0, kRedirectModes, 2};
inline constexpr std::int64_t kVersionPreferences[] = {1, 2, 3, 4};
inline constexpr CanonicalJsonTypeDescriptor kVersionDescriptor{
    CanonicalJsonTypeKind::enumeration, "HTTPVersionPreference", nullptr, nullptr,
    nullptr, nullptr, 0, kVersionPreferences, 4};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUInt32Descriptor{
    CanonicalJsonTypeKind::optional, "optional_uint32", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalProviderDescriptor{
    CanonicalJsonTypeKind::optional, "optional_provider", &kProviderModeDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalRedirectDescriptor{
    CanonicalJsonTypeKind::optional, "optional_redirect", &kRedirectDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalVersionDescriptor{
    CanonicalJsonTypeKind::optional, "optional_version", &kVersionDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBoolDescriptor{
    CanonicalJsonTypeKind::optional, "optional_bool", &ofsl::ofstd::kCanonicalJsonBoolDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalTrustRefDescriptor{
    CanonicalJsonTypeKind::optional, "optional_string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr std::int64_t kBodyKinds[] = {1, 2, 3};
inline constexpr CanonicalJsonTypeDescriptor kBodyKindDescriptor{
    CanonicalJsonTypeKind::enumeration, "HTTPBodyKind", nullptr, nullptr,
    nullptr, nullptr, 0, kBodyKinds, 3};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUInt64Descriptor{
    CanonicalJsonTypeKind::optional, "optional_uint64", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalInt64Descriptor{
    CanonicalJsonTypeKind::optional, "optional_int64", &ofsl::ofstd::kCanonicalJsonInt64Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalStringDescriptorForCookie{
    CanonicalJsonTypeKind::optional, "optional_cookie_string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBoolDescriptorForCookie{
    CanonicalJsonTypeKind::optional, "optional_cookie_bool", &ofsl::ofstd::kCanonicalJsonBoolDescriptor};
inline constexpr std::int64_t kCookieSameSiteValues[] = {1, 2, 3};
inline constexpr CanonicalJsonTypeDescriptor kCookieSameSiteDescriptor{
    CanonicalJsonTypeKind::enumeration, "HTTPCookieSameSite", nullptr, nullptr,
    nullptr, nullptr, 0, kCookieSameSiteValues, 3};
inline constexpr CanonicalJsonTypeDescriptor kOptionalCookieSameSiteDescriptor{
    CanonicalJsonTypeKind::optional, "optional_cookie_same_site", &kCookieSameSiteDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kCookieFields[] = {
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"domain", &kOptionalStringDescriptorForCookie},
    {"path", &kOptionalStringDescriptorForCookie},
    {"expiresEpochMs", &kOptionalInt64Descriptor},
    {"secure", &kOptionalBoolDescriptorForCookie},
    {"httpOnly", &kOptionalBoolDescriptorForCookie},
    {"sameSite", &kOptionalCookieSameSiteDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kCookieDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPCookie", nullptr, nullptr,
    nullptr, kCookieFields, 8};
inline constexpr CanonicalJsonTypeDescriptor kCookieArrayDescriptor{
    CanonicalJsonTypeKind::array, "HTTPCookieArray", &kCookieDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kHeaderFields[] = {
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"value", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kHeaderDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkHeaderWire", nullptr, nullptr,
    nullptr, kHeaderFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kHeaderArrayDescriptor{
    CanonicalJsonTypeKind::array, "NetworkHeaderWireArray", &kHeaderDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kHeadersFields[] = {
    {"entries", &kHeaderArrayDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kHeadersDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkHeadersWire", nullptr, nullptr,
    nullptr, kHeadersFields, 1};
inline constexpr CanonicalJsonTypeDescriptor kOptionalHeadersDescriptor{
    CanonicalJsonTypeKind::optional, "optional_headers", &kHeadersDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kProxyFields[] = {
    {"url", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"headers", &kOptionalHeadersDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kProxyDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPProxyOptions", nullptr, nullptr,
    nullptr, kProxyFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalProxyDescriptor{
    CanonicalJsonTypeKind::optional, "optional_proxy", &kProxyDescriptor};
#include "network_http_phase3_descriptors.inc"
inline constexpr CanonicalJsonFieldDescriptor kBodyPartFields[] = {
    {"headers", &kHeadersDescriptor},
    {"offset", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor},
    {"length", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kBodyPartDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPMultipartPart", nullptr, nullptr,
    nullptr, kBodyPartFields, 3};
inline constexpr CanonicalJsonTypeDescriptor kBodyPartArrayDescriptor{
    CanonicalJsonTypeKind::array, "HTTPMultipartPartArray", &kBodyPartDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBodyPartArrayDescriptor{
    CanonicalJsonTypeKind::optional, "optional_body_parts", &kBodyPartArrayDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kBodyFields[] = {
    {"kind", &kBodyKindDescriptor},
    {"parts", &kOptionalBodyPartArrayDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kBodyDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPBody", nullptr, nullptr,
    nullptr, kBodyFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalBodyDescriptor{
    CanonicalJsonTypeKind::optional, "optional_body", &kBodyDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalCookieArrayDescriptor{
    CanonicalJsonTypeKind::optional, "optional_cookie_array", &kCookieArrayDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kRequestFields[] = {
    {"method", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"url", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"headers", &kOptionalHeadersDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kRequestDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPStreamRequest", nullptr, nullptr,
    nullptr, kRequestFields, 3};
inline constexpr CanonicalJsonFieldDescriptor kExecuteRequestFields[] = {
    {"method", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"url", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"headers", &kOptionalHeadersDescriptor},
    {"body", &kOptionalBodyDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kExecuteRequestDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPRequest", nullptr, nullptr,
    nullptr, kExecuteRequestFields, 4};
inline constexpr CanonicalJsonFieldDescriptor kOptionsFields[] = {
    {"timeoutMs", &kOptionalUInt32Descriptor},
    {"provider", &kOptionalProviderDescriptor},
    {"redirect", &kOptionalRedirectDescriptor},
    {"maxRedirects", &kOptionalUInt32Descriptor},
    {"version", &kOptionalVersionDescriptor},
    {"decompress", &kOptionalBoolDescriptor},
    {"maxChunkBytes", &kOptionalUInt32Descriptor},
    {"trustRef", &kOptionalTrustRefDescriptor},
    {"proxy", &kOptionalProxyDescriptor},
    {"cookies", &kOptionalCookieArrayDescriptor},
    {"range", &kOptionalByteRangeDescriptor},
    {"maxBufferedBytes", &kOptionalUInt64Descriptor},
    {"cancelId", &kOptionalUInt64Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kOptionsDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPOpenOptions", nullptr, nullptr,
    nullptr, kOptionsFields, 13};
inline constexpr CanonicalJsonTypeDescriptor kOptionalOptionsDescriptor{
    CanonicalJsonTypeKind::optional, "optional_options", &kOptionsDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kExecuteOptionsFields[] = {
    {"timeoutMs", &kOptionalUInt32Descriptor}, {"provider", &kOptionalProviderDescriptor},
    {"maxResponseBytes", &kOptionalUInt64Descriptor}, {"redirect", &kOptionalRedirectDescriptor},
    {"maxRedirects", &kOptionalUInt32Descriptor}, {"version", &kOptionalVersionDescriptor},
    {"decompress", &kOptionalBoolDescriptor}, {"proxy", &kOptionalProxyDescriptor},
    {"cookies", &kOptionalCookieArrayDescriptor}, {"trustRef", &kOptionalTrustRefDescriptor},
    {"range", &kOptionalByteRangeDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kExecuteOptionsDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPExecuteOptions", nullptr, nullptr,
    nullptr, kExecuteOptionsFields, 11};
inline constexpr CanonicalJsonTypeDescriptor kOptionalExecuteOptionsDescriptor{
    CanonicalJsonTypeKind::optional, "optional_execute_options", &kExecuteOptionsDescriptor};
constexpr std::uint64_t kMaxOperationBytes = 1024ULL * 1024ULL;
constexpr std::uint64_t kMaxExecuteBytes = 64ULL * 1024ULL * 1024ULL;
inline constexpr std::int64_t kTransportSemantics[] = {1, 2, 3, 4};
inline constexpr CanonicalJsonTypeDescriptor kTransportSemanticsDescriptor{
    CanonicalJsonTypeKind::enumeration, "NetworkTransportSemanticsWire", nullptr, nullptr, nullptr, nullptr, 0, kTransportSemantics, 4};
inline constexpr CanonicalJsonTypeDescriptor kOptionalTransportSemanticsDescriptor{
    CanonicalJsonTypeKind::optional, "optional_transport_semantics", &kTransportSemanticsDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalStringDescriptor{
    CanonicalJsonTypeKind::optional, "optional_string", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kStringArrayDescriptor{
    CanonicalJsonTypeKind::array, "string_array", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kProviderIdentityFields[] = {
    {"mode", &kProviderModeDescriptor},
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"version", &kOptionalStringDescriptor},
    {"capabilities", &kStringArrayDescriptor},
    {"limitations", &kStringArrayDescriptor},
    {"transportSemantics", &kOptionalTransportSemanticsDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kProviderIdentityDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkProviderIdentityWire", nullptr, nullptr,
    nullptr, kProviderIdentityFields, 6};
inline constexpr std::int64_t kHTTPVersionValues[] = {1, 2};
inline constexpr CanonicalJsonTypeDescriptor kHTTPVersionDescriptor{
    CanonicalJsonTypeKind::enumeration, "HTTPVersionWire", nullptr, nullptr,
    nullptr, nullptr, 0, kHTTPVersionValues, 2};
inline constexpr CanonicalJsonFieldDescriptor kResponseHeadFields[] = {
    {"status", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
    {"version", &kHTTPVersionDescriptor},
    {"headers", &kHeadersDescriptor},
    {"setCookies", &kCookieArrayDescriptor},
    {"provider", &kProviderIdentityDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kResponseHeadDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPResponseHead", nullptr, nullptr,
    nullptr, kResponseHeadFields, 5};
inline constexpr CanonicalJsonFieldDescriptor kExecuteResponseMetadataFields[] = {
    {"head", &kResponseHeadDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kExecuteResponseMetadataDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPResponseWireMetadata", nullptr, nullptr,
    nullptr, kExecuteResponseMetadataFields, 1};
inline constexpr CanonicalJsonFieldDescriptor kChunkMetadataFields[] = {
    {"end", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kChunkMetadataDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPChunkWireMetadata", nullptr, nullptr,
    nullptr, kChunkMetadataFields, 1};
inline constexpr CanonicalJsonFieldDescriptor kOperationOptionsFields[] = {
    {"timeoutMs", &kOptionalUInt32Descriptor},
    {"provider", &kOptionalProviderDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kOperationOptionsDescriptor{
    CanonicalJsonTypeKind::structure, "NetworkOperationOptionsWire", nullptr, nullptr,
    nullptr, kOperationOptionsFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalOperationOptionsDescriptor{
    CanonicalJsonTypeKind::optional, "optional_operation_options", &kOperationOptionsDescriptor};

[[nodiscard]] ByteStorage bytesOf(const std::uint8_t* data, std::uint64_t length, std::uint64_t maximum = kMaxOperationBytes) {
  if (length > maximum
      || length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP JSON carrier 超过受管上限");
  }
  if (length == 0) return {};
  return {data, data + static_cast<std::size_t>(length)};
}

[[nodiscard]] HTTPStreamRequest lowerRequest(const CanonicalJsonValue& input) {
  HTTPStreamRequest request;
  request.method = ofsl::ofstd::canonicalJsonMember(input, "method").stringValue;
  request.url = ofsl::ofstd::canonicalJsonMember(input, "url").stringValue;
  const auto& headers = ofsl::ofstd::canonicalJsonMember(input, "headers");
  if (headers.kind != CanonicalJsonValue::Kind::null_value) {
    NetworkHeadersWire lowered;
    const auto& entries = ofsl::ofstd::canonicalJsonMember(headers, "entries");
    lowered.entries.reserve(entries.elements.size());
    for (const auto& entry : entries.elements) {
      lowered.entries.push_back({
          ofsl::ofstd::canonicalJsonMember(entry, "name").stringValue,
          ofsl::ofstd::canonicalJsonMember(entry, "value").stringValue});
    }
    request.headers = std::move(lowered);
  }
  return request;
}

[[nodiscard]] NetworkHeadersWire lowerHeaders(const CanonicalJsonValue& input) {
  NetworkHeadersWire headers;
  const auto& entries = ofsl::ofstd::canonicalJsonMember(input, "entries");
  headers.entries.reserve(entries.elements.size());
  for (const auto& entry : entries.elements) {
    headers.entries.push_back({
        ofsl::ofstd::canonicalJsonMember(entry, "name").stringValue,
        ofsl::ofstd::canonicalJsonMember(entry, "value").stringValue});
  }
  return headers;
}

[[nodiscard]] HTTPCookie lowerCookie(const CanonicalJsonValue& input) {
  HTTPCookie cookie;
  cookie.name = ofsl::ofstd::canonicalJsonMember(input, "name").stringValue;
  cookie.value = ofsl::ofstd::canonicalJsonMember(input, "value").stringValue;
  const auto& domain = ofsl::ofstd::canonicalJsonMember(input, "domain");
  if (domain.kind != CanonicalJsonValue::Kind::null_value) cookie.domain = domain.stringValue;
  const auto& path = ofsl::ofstd::canonicalJsonMember(input, "path");
  if (path.kind != CanonicalJsonValue::Kind::null_value) cookie.path = path.stringValue;
  const auto& expires = ofsl::ofstd::canonicalJsonMember(input, "expiresEpochMs");
  if (expires.kind != CanonicalJsonValue::Kind::null_value) cookie.expiresEpochMs = expires.signedValue;
  const auto& secure = ofsl::ofstd::canonicalJsonMember(input, "secure");
  if (secure.kind != CanonicalJsonValue::Kind::null_value) cookie.secure = secure.booleanValue;
  const auto& httpOnly = ofsl::ofstd::canonicalJsonMember(input, "httpOnly");
  if (httpOnly.kind != CanonicalJsonValue::Kind::null_value) cookie.httpOnly = httpOnly.booleanValue;
  const auto& sameSite = ofsl::ofstd::canonicalJsonMember(input, "sameSite");
  if (sameSite.kind != CanonicalJsonValue::Kind::null_value) {
    cookie.sameSite = static_cast<std::int32_t>(sameSite.signedValue);
  }
  return cookie;
}

[[nodiscard]] HTTPProxyOptions lowerProxy(const CanonicalJsonValue& input) {
  HTTPProxyOptions proxy;
  proxy.url = ofsl::ofstd::canonicalJsonMember(input, "url").stringValue;
  const auto& headers = ofsl::ofstd::canonicalJsonMember(input, "headers");
  if (headers.kind != CanonicalJsonValue::Kind::null_value) proxy.headers = lowerHeaders(headers);
  return proxy;
}

[[nodiscard]] HTTPExecuteRequest lowerExecuteRequest(const CanonicalJsonValue& input) {
  HTTPExecuteRequest request;
  request.request.method = ofsl::ofstd::canonicalJsonMember(input, "method").stringValue;
  request.request.url = ofsl::ofstd::canonicalJsonMember(input, "url").stringValue;
  const auto& headers = ofsl::ofstd::canonicalJsonMember(input, "headers");
  if (headers.kind != CanonicalJsonValue::Kind::null_value) {
    request.request.headers = lowerHeaders(headers);
  }
  const auto& body = ofsl::ofstd::canonicalJsonMember(input, "body");
  if (body.kind == CanonicalJsonValue::Kind::null_value) return request;
  HTTPBodyWire lowered;
  lowered.kind = static_cast<std::int32_t>(
      ofsl::ofstd::canonicalJsonMember(body, "kind").signedValue);
  const auto& parts = ofsl::ofstd::canonicalJsonMember(body, "parts");
  if (parts.kind != CanonicalJsonValue::Kind::null_value) {
    std::vector<HTTPBodyPartWire> values;
    values.reserve(parts.elements.size());
    for (const auto& part : parts.elements) {
      values.push_back({
          lowerHeaders(ofsl::ofstd::canonicalJsonMember(part, "headers")),
          ofsl::ofstd::canonicalJsonMember(part, "offset").unsignedValue,
          ofsl::ofstd::canonicalJsonMember(part, "length").unsignedValue});
    }
    lowered.parts = std::move(values);
  }
  request.body = std::move(lowered);
  return request;
}

template <typename Value>
[[nodiscard]] std::optional<Value> lowerOptionalUnsigned(const CanonicalJsonValue& input) {
  if (input.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  if (input.unsignedValue > static_cast<std::uint64_t>(std::numeric_limits<Value>::max())) {
    throw std::invalid_argument("HTTP canonical integer 越界");
  }
  return static_cast<Value>(input.unsignedValue);
}

template <typename Value>
[[nodiscard]] std::optional<Value> lowerOptionalEnum(const CanonicalJsonValue& input) {
  if (input.kind == CanonicalJsonValue::Kind::null_value) return std::nullopt;
  return static_cast<Value>(input.signedValue);
}

#include "network_http_phase3_lowerings.inc"
[[nodiscard]] HTTPOpenOptions lowerOptions(const CanonicalJsonValue& input) {
  HTTPOpenOptions options;
  options.timeoutMs = lowerOptionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(input, "timeoutMs"));
  options.provider = lowerOptionalEnum<network::pal::NetworkProviderMode>(ofsl::ofstd::canonicalJsonMember(input, "provider"));
  options.redirect = lowerOptionalEnum<HTTPRedirectMode>(ofsl::ofstd::canonicalJsonMember(input, "redirect"));
  options.maxRedirects = lowerOptionalUnsigned<std::uint16_t>(ofsl::ofstd::canonicalJsonMember(input, "maxRedirects"));
  options.version = lowerOptionalEnum<HTTPVersionPreference>(ofsl::ofstd::canonicalJsonMember(input, "version"));
  const auto& decompress = ofsl::ofstd::canonicalJsonMember(input, "decompress");
  if (decompress.kind != CanonicalJsonValue::Kind::null_value) options.decompress = decompress.booleanValue;
  options.maxChunkBytes = lowerOptionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(input, "maxChunkBytes"));
  const auto& trustRef = ofsl::ofstd::canonicalJsonMember(input, "trustRef");
  if (trustRef.kind != CanonicalJsonValue::Kind::null_value) options.trustRef = trustRef.stringValue;
  const auto& proxy = ofsl::ofstd::canonicalJsonMember(input, "proxy");
  if (proxy.kind != CanonicalJsonValue::Kind::null_value) options.proxy = lowerProxy(proxy);
  const auto& cookies = ofsl::ofstd::canonicalJsonMember(input, "cookies");
  if (cookies.kind != CanonicalJsonValue::Kind::null_value) {
    ofsl::ofstd::ValueStorage<HTTPCookie> values;
    values.reserve(cookies.elements.size());
    for (const auto& cookie : cookies.elements) values.push_back(lowerCookie(cookie));
    options.cookies = std::move(values);
  }
  const auto& range = ofsl::ofstd::canonicalJsonMember(input, "range");
  if (range.kind != CanonicalJsonValue::Kind::null_value) options.range = lowerRange(range); lowerHttpV217Options(input, options);
  return options;
}

[[nodiscard]] HTTPExecuteOptions lowerExecuteOptions(const CanonicalJsonValue& input) {
  HTTPExecuteOptions options;
  options.timeoutMs = lowerOptionalUnsigned<std::uint32_t>(ofsl::ofstd::canonicalJsonMember(input, "timeoutMs"));
  options.provider = lowerOptionalEnum<network::pal::NetworkProviderMode>(ofsl::ofstd::canonicalJsonMember(input, "provider"));
  options.maxResponseBytes = lowerOptionalUnsigned<std::uint64_t>(ofsl::ofstd::canonicalJsonMember(input, "maxResponseBytes"));
  options.redirect = lowerOptionalEnum<HTTPRedirectMode>(ofsl::ofstd::canonicalJsonMember(input, "redirect"));
  options.maxRedirects = lowerOptionalUnsigned<std::uint16_t>(ofsl::ofstd::canonicalJsonMember(input, "maxRedirects"));
  options.version = lowerOptionalEnum<HTTPVersionPreference>(ofsl::ofstd::canonicalJsonMember(input, "version"));
  const auto& decompress = ofsl::ofstd::canonicalJsonMember(input, "decompress");
  if (decompress.kind != CanonicalJsonValue::Kind::null_value) {
    options.decompress = decompress.booleanValue;
  }
  const auto& proxy = ofsl::ofstd::canonicalJsonMember(input, "proxy");
  if (proxy.kind != CanonicalJsonValue::Kind::null_value) {
    options.proxy = lowerProxy(proxy);
  }
  const auto& cookies = ofsl::ofstd::canonicalJsonMember(input, "cookies");
  if (cookies.kind != CanonicalJsonValue::Kind::null_value) {
    std::vector<HTTPCookie> values;
    values.reserve(cookies.elements.size());
    for (const auto& cookie : cookies.elements) values.push_back(lowerCookie(cookie));
    options.cookies = std::move(values);
  }
  const auto& trustRef = ofsl::ofstd::canonicalJsonMember(input, "trustRef");
  if (trustRef.kind != CanonicalJsonValue::Kind::null_value) options.trustRef = trustRef.stringValue;
  const auto& range = ofsl::ofstd::canonicalJsonMember(input, "range");
  if (range.kind != CanonicalJsonValue::Kind::null_value) options.range = lowerRange(range); lowerHttpV217Options(input, options);
  return options;
}

[[nodiscard]] HTTPOpenOptions decodeOptions(const std::uint8_t* input, std::uint64_t length) {
  if (length == 0) return {};
  const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
      bytesOf(input, length), kOptionalOptionsDescriptor);
  return decoded.kind == CanonicalJsonValue::Kind::null_value
      ? HTTPOpenOptions{}
      : lowerOptions(decoded);
}

[[nodiscard]] NetworkOperationOptionsWire decodeOperationOptions(
    const std::uint8_t* input,
    std::uint64_t length) {
  NetworkOperationOptionsWire result;
  if (length == 0) return result;
  const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
      bytesOf(input, length), kOptionalOperationOptionsDescriptor);
  if (decoded.kind == CanonicalJsonValue::Kind::null_value) return result;
  const auto& timeout = ofsl::ofstd::canonicalJsonMember(decoded, "timeoutMs");
  if (timeout.kind != CanonicalJsonValue::Kind::null_value) {
    result.timeoutMs = static_cast<std::uint32_t>(timeout.unsignedValue);
  }
  const auto& provider = ofsl::ofstd::canonicalJsonMember(decoded, "provider");
  if (provider.kind != CanonicalJsonValue::Kind::null_value) {
    result.provider = static_cast<network::pal::NetworkProviderMode>(provider.signedValue);
  }
  return result;
}

[[nodiscard]] HTTPExecuteOptions decodeExecuteOptions(
    const std::uint8_t* input,
    std::uint64_t length) {
  if (length == 0) return {};
  const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
      bytesOf(input, length), kOptionalExecuteOptionsDescriptor);
  return decoded.kind == CanonicalJsonValue::Kind::null_value
      ? HTTPExecuteOptions{}
      : lowerExecuteOptions(decoded);
}

void validateExecuteBody(const HTTPExecuteRequest& request,
                        std::uint64_t bodyLength) {
  if (!request.body.has_value()) {
    if (bodyLength != 0) throw std::invalid_argument("HTTP execute body metadata 缺失");
    return;
  }
  const auto kind = request.body->kind;
  if (kind == 1) {
    if (bodyLength != 0) throw std::invalid_argument("HTTP none body 不得携带 raw body");
    return;
  }
  if (kind == 2) return;
  if (kind != 3 || !request.body->parts.has_value()) {
    throw std::invalid_argument("HTTP multipart body metadata 缺失");
  }
  std::uint64_t previousEnd = 0;
  for (const auto& part : *request.body->parts) {
    if (part.offset > bodyLength || part.length > bodyLength - part.offset
        || part.offset < previousEnd) {
      throw std::invalid_argument("HTTP multipart body range 非法");
    }
    previousEnd = part.offset + part.length;
  }
}

[[nodiscard]] CanonicalJsonValue encodeStrings(const std::vector<std::string>& input) {
  std::vector<CanonicalJsonValue> values;
  values.reserve(input.size());
  for (const auto& item : input) values.push_back(CanonicalJsonValue::string(item));
  return CanonicalJsonValue::array(std::move(values));
}

[[nodiscard]] CanonicalJsonValue encodeHeaders(const NetworkHeadersWire& headers) {
  std::vector<CanonicalJsonValue> entries;
  entries.reserve(headers.entries.size());
  for (const auto& entry : headers.entries) {
    entries.push_back(CanonicalJsonValue::object({
        {"name", CanonicalJsonValue::string(entry.name)},
        {"value", CanonicalJsonValue::string(entry.value)},
    }));
  }
  return CanonicalJsonValue::object({
      {"entries", CanonicalJsonValue::array(std::move(entries))},
  });
}

[[nodiscard]] CanonicalJsonValue encodeCookies(const std::vector<HTTPCookie>& cookies) {
  std::vector<CanonicalJsonValue> values;
  values.reserve(cookies.size());
  for (const auto& cookie : cookies) {
    values.push_back(CanonicalJsonValue::object({
        {"domain", cookie.domain.has_value()
            ? CanonicalJsonValue::string(*cookie.domain) : CanonicalJsonValue{}},
        {"expiresEpochMs", cookie.expiresEpochMs.has_value()
            ? CanonicalJsonValue::signedInteger(*cookie.expiresEpochMs) : CanonicalJsonValue{}},
        {"httpOnly", cookie.httpOnly.has_value()
            ? CanonicalJsonValue::boolean(*cookie.httpOnly) : CanonicalJsonValue{}},
        {"name", CanonicalJsonValue::string(cookie.name)},
        {"path", cookie.path.has_value()
            ? CanonicalJsonValue::string(*cookie.path) : CanonicalJsonValue{}},
        {"sameSite", cookie.sameSite.has_value()
            ? CanonicalJsonValue::signedInteger(*cookie.sameSite) : CanonicalJsonValue{}},
        {"secure", cookie.secure.has_value()
            ? CanonicalJsonValue::boolean(*cookie.secure) : CanonicalJsonValue{}},
        {"value", CanonicalJsonValue::string(cookie.value)},
    }));
  }
  return CanonicalJsonValue::array(std::move(values));
}

[[nodiscard]] CanonicalJsonValue encodeProvider(
    const NetworkProviderIdentityWire& provider) {
  return CanonicalJsonValue::object({
      {"capabilities", encodeStrings(provider.capabilities)},
      {"limitations", encodeStrings(provider.limitations)},
      {"mode", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(provider.mode))},
      {"name", CanonicalJsonValue::string(provider.name)},
      {"transportSemantics", provider.transportSemantics.has_value()
          ? CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(*provider.transportSemantics))
          : CanonicalJsonValue{}},
      {"version", provider.version.has_value()
          ? CanonicalJsonValue::string(*provider.version) : CanonicalJsonValue{}},
  });
}

[[nodiscard]] CanonicalJsonValue encodeInfoValue(const HTTPResponseHead& info) {
  return CanonicalJsonValue::object({
      {"headers", encodeHeaders(info.headers)},
      {"provider", encodeProvider(info.provider)},
      {"setCookies", encodeCookies(info.setCookies)},
      {"status", CanonicalJsonValue::unsignedInteger(info.status)},
      {"version", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(info.version))},
  });
}

[[nodiscard]] ByteStorage encodeInfo(const HTTPResponseHead& info) {
  return ofsl::ofstd::encodeCanonicalJsonValue(encodeInfoValue(info), kResponseHeadDescriptor);
}

[[nodiscard]] ByteStorage encodeExecuteInfo(const HTTPResponseHead& info) {
  return ofsl::ofstd::encodeCanonicalJsonValue(CanonicalJsonValue::object({
      {"head", encodeInfoValue(info)},
  }), kExecuteResponseMetadataDescriptor);
}

[[nodiscard]] ofsn_status_t copyBytes(
    std::span<const std::byte> value,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = static_cast<std::uint64_t>(value.size());
  if (outCapacity < *outLength || (outBuffer == nullptr && *outLength != 0)) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!value.empty()) std::memcpy(outBuffer, value.data(), value.size());
  return OFSN_OK;
}

template <typename Function>
ofsn_status_t translateAnchor(Function&& function) noexcept {
  try {
    function();
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (const network::pal::NetworkProviderError& error) {
    return error.status();
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}
#include "network_http_phase3_c_api_helpers.inc"

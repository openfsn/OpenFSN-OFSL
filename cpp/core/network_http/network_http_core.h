// @aiep ofsl-network-v2-3-http-plan#feature/network-http-providers
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_CORE_H_

// Network HTTP Core 只负责协议语义，宿主 I/O 统一下沉到 PAL。

#include "../../pal/network/network_http_provider.hpp"
#include "../../c_api/ofsn_network_http.h"
#include "../../runtime/ofsn_context.h"
#include "../ofstd/ofstd_storage.h"
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::network_http {

struct NetworkHeaderWire final {
  std::string name;
  std::string value;
};

struct NetworkHeadersWire final {
  std::vector<NetworkHeaderWire> entries;
};

struct HTTPStreamRequest final {
  std::string method;
  std::string url;
  std::optional<NetworkHeadersWire> headers;
};

struct HTTPCookie final {
  std::string name;
  std::string value;
  std::optional<std::string> domain;
  std::optional<std::string> path;
  std::optional<std::int64_t> expiresEpochMs;
  std::optional<bool> secure;
  std::optional<bool> httpOnly;
  std::optional<std::int32_t> sameSite;
};

struct HTTPBodyPartWire final {
  NetworkHeadersWire headers;
  std::uint64_t offset = 0;
  std::uint64_t length = 0;
};

struct HTTPBodyWire final {
  std::int32_t kind = 1;
  std::optional<std::vector<HTTPBodyPartWire>> parts;
};

struct HTTPExecuteRequest final {
  HTTPStreamRequest request;
  std::optional<HTTPBodyWire> body;
};

enum class HTTPRedirectMode : std::int32_t {
  Manual = 1,
  Follow = 2,
};

enum class HTTPVersionPreference : std::int32_t {
  Auto = 1,
  HTTP1_1 = 2,
  HTTP2 = 3, HTTP3 = 4,
};

enum class HTTPVersion : std::int32_t {
  HTTP1_1 = 1,
  HTTP2 = 2,
};

struct HTTPProxyOptions final {
  std::string url;
  std::optional<NetworkHeadersWire> headers;
};
#include "network_http_phase3_types.inc"
struct HTTPExecuteOptions final {
  std::optional<std::uint32_t> timeoutMs;
  std::optional<network::pal::NetworkProviderMode> provider;
  std::optional<std::uint64_t> maxResponseBytes;
  std::optional<HTTPRedirectMode> redirect;
  std::optional<std::uint16_t> maxRedirects;
  std::optional<HTTPVersionPreference> version;
  std::optional<bool> decompress;
  std::optional<HTTPProxyOptions> proxy;
  std::optional<std::vector<HTTPCookie>> cookies;
  std::optional<std::string> trustRef;
  ofsl::ofstd::Optional<HTTPByteRange> range; ofsl::ofstd::Optional<ofsl::ofstd::ValueStorage<HTTPMultipartFormFieldWire>> multipartFields; ofsl::ofstd::Optional<ofsl::ofstd::ValueStorage<HTTPMultipartPartPayload>> multipartParts; std::shared_ptr<network::pal::NetworkHTTPCookieJarProvider> cookieJar; ofsl::ofstd::Optional<HTTPTextStorage> clientCertificateRef; ofsl::ofstd::Optional<HTTPTextStorage> clientPrivateKeyRef; ofsl::ofstd::Optional<HTTPTextStorage> pinnedCertSha256Hex; ofsl::ofstd::Optional<HTTPTextStorage> pinnedSpkiSha256Base64; ofsl::ofstd::Optional<HTTPTextStorage> connectAddress; ofsl::ofstd::Optional<HTTPTextStorage> sniHostname; ofsl::ofstd::Optional<bool> rejectPrivateIp; ofsl::ofstd::Optional<HTTPTextStorage> udsPath; };

struct HTTPOpenOptions final {
  std::optional<std::uint32_t> timeoutMs;
  std::optional<network::pal::NetworkProviderMode> provider;
  std::optional<HTTPRedirectMode> redirect;
  std::optional<std::uint16_t> maxRedirects;
  std::optional<HTTPVersionPreference> version;
  std::optional<bool> decompress;
  std::optional<std::uint32_t> maxChunkBytes;
  std::optional<std::string> trustRef;
  ofsl::ofstd::Optional<HTTPProxyOptions> proxy; ofsl::ofstd::Optional<ofsl::ofstd::ValueStorage<HTTPCookie>> cookies; ofsl::ofstd::Optional<HTTPByteRange> range; ofsl::ofstd::Optional<HTTPTextStorage> clientCertificateRef; ofsl::ofstd::Optional<HTTPTextStorage> clientPrivateKeyRef; ofsl::ofstd::Optional<HTTPTextStorage> pinnedCertSha256Hex; ofsl::ofstd::Optional<HTTPTextStorage> pinnedSpkiSha256Base64; ofsl::ofstd::Optional<HTTPTextStorage> connectAddress; ofsl::ofstd::Optional<HTTPTextStorage> sniHostname; ofsl::ofstd::Optional<bool> rejectPrivateIp; ofsl::ofstd::Optional<HTTPTextStorage> udsPath; ofsl::ofstd::Optional<std::uint64_t> maxBufferedBytes; ofsl::ofstd::Optional<std::uint64_t> cancelId; };

using NetworkProviderIdentityWire = network::pal::NetworkProviderIdentity;

struct NetworkOperationOptionsWire final {
  std::uint32_t timeoutMs = 30000;
  network::pal::NetworkProviderMode provider = network::pal::NetworkProviderMode::Auto;
};

struct HTTPResponseHead final {
  std::uint16_t status = 0;
  HTTPVersion version = HTTPVersion::HTTP1_1;
  NetworkHeadersWire headers;
  std::vector<HTTPCookie> setCookies;
  NetworkProviderIdentityWire provider;
};

struct HTTPChunk final {
  std::vector<std::byte> data;
  bool end = false;
};

class HTTPExchangeCore;

class HTTPCore final {
public:
  [[nodiscard]] HTTPStreamRequest normalizeRequest(HTTPStreamRequest request) const;
  [[nodiscard]] HTTPOpenOptions normalizeOptions(HTTPOpenOptions options) const;
  [[nodiscard]] std::unique_ptr<HTTPExchangeCore> open(
      const ofsn_context_t* context,
      HTTPStreamRequest request,
      HTTPOpenOptions options = {}) const;
  [[nodiscard]] std::unique_ptr<HTTPExchangeCore> openForExecute(
      const ofsn_context_t* context,
      HTTPStreamRequest request,
      HTTPExecuteOptions options = {}) const;
};

ofsn_status_t open(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    ofsn_http_exchange_t** outHandle) noexcept;
ofsn_status_t write(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    const std::uint8_t* chunk,
    std::uint64_t chunkLength,
    std::int32_t end,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint64_t* outValue) noexcept;
ofsn_status_t read(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    std::uint32_t maxBytes,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outPayload,
    std::uint64_t outPayloadCapacity,
    std::uint64_t* outPayloadLength) noexcept;
ofsn_status_t info(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t cancel(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange) noexcept;
ofsn_status_t dispose(ofsn_http_exchange_t* exchange) noexcept;
ofsn_status_t execute(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* requestBody,
    std::uint64_t requestBodyLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept;
ofsn_status_t executeWithProxy(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* requestBody,
    std::uint64_t requestBodyLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept;
ofsn_status_t executeMultipart(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* fields,
    std::uint64_t fieldsLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept;
ofsn_status_t cookieJarExecute(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* requestBody,
    std::uint64_t requestBodyLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept;
ofsn_status_t progress(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t cookieJarCreate(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t** outHandle) noexcept;
ofsn_status_t cookieJarSet(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar,
    const char* url,
    std::uint64_t urlLength,
    const std::uint8_t* cookie,
    std::uint64_t cookieLength) noexcept;
ofsn_status_t cookieJarList(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar,
    const char* url,
    std::uint64_t urlLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t cookieJarClear(
    const ofsn_context_t* auth,
    ofsn_http_cookie_jar_t* jar) noexcept;
ofsn_status_t cookieJarDispose(ofsn_http_cookie_jar_t* jar) noexcept;
ofsn_status_t urlParse(
    const char* input,
    std::uint64_t inputLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t urlFormat(
    const std::uint8_t* parts,
    std::uint64_t partsLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t urlQueryParse(
    const char* query,
    std::uint64_t queryLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t urlQueryFormat(
    const std::uint8_t* entries,
    std::uint64_t entriesLength,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;

struct MultipartPartInfo final {
  ofsl::ofstd::TextStorage name;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> filename;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> contentType;
  ofsl::ofstd::TextStorage headersJson;
  ofsl::ofstd::TextStorage bodyBase64;
};

ofsn_status_t mimeLookupByExtension(
    const char* extension_or_name,
    std::uint64_t extension_or_name_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;
ofsn_status_t mimeSniffBytes(
    const std::uint8_t* header_bytes,
    std::uint64_t header_bytes_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;
ofsn_status_t mimeValidateContentType(
    const char* content_type,
    std::uint64_t content_type_len,
    std::int32_t* out_value) noexcept;
ofsn_status_t multipartParse(
    const std::uint8_t* body,
    std::uint64_t body_len,
    const char* boundary,
    std::uint64_t boundary_len,
    std::uint32_t max_parts,
    std::uint64_t max_part_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;
ofsn_status_t multipartBuild(
    const std::uint8_t* parts,
    std::uint64_t parts_len,
    const char* boundary,
    std::uint64_t boundary_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::network_http

#include "network_http_url.hpp"

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_CORE_H_

// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Phase 3 Core 校验与 PAL 选项构造辅助函数。
#include "../../runtime/ofsn_cancel_id_registry.hpp"
#include "../../runtime/ofsn_security_limits.h"

namespace ofsl::network_http {
namespace {

[[nodiscard]] inline bool isValidMultipartFieldText(std::string_view value) {
  if (value.empty()) return false;
  for (const char ch : value) {
    const auto byte = static_cast<unsigned char>(ch);
    // 严格拦截 CR/LF/NUL、所有 ASCII 控制字符以及双引号注入。
    if (byte < 0x20U || byte == 0x7fU || ch == '"') return false;
  }
  return true;
}

inline void validateProxyUrlOrThrow(std::string_view proxyUrl) {
  if (proxyUrl.empty() || proxyUrl.find_first_of("\r\n\0") != std::string_view::npos) {
    throw std::invalid_argument("HTTP proxy URL 非法");
  }
  for (const char value : proxyUrl) {
    const auto byte = static_cast<unsigned char>(value);
    if (byte <= 0x20U || byte == 0x7fU) {
      throw std::invalid_argument("HTTP proxy URL 非法");
    }
  }
  if (!proxyUrl.starts_with("http://") && !proxyUrl.starts_with("https://")) {
    throw std::invalid_argument("HTTP proxy URL 仅允许 http:// 或 https:// 协议");
  }
  const auto schemeEnd = proxyUrl.find("://");
  const auto authorityStart = schemeEnd + 3U;
  const auto authorityEnd = proxyUrl.find_first_of("/?#", authorityStart);
  const auto authority = proxyUrl.substr(
      authorityStart,
      authorityEnd == std::string_view::npos ? std::string_view::npos
                                             : authorityEnd - authorityStart);
  if (authority.empty() || authority.find('@') != std::string_view::npos) {
    throw std::invalid_argument("HTTP proxy URL 不得内嵌 user:pass@ 凭据");
  }
  const URLParts parsed = parseUrl(proxyUrl);
  if ((parsed.scheme != "http" && parsed.scheme != "https")
      || parsed.host.empty()
      || parsed.username.has_value()
      || parsed.password.has_value()
      || parsed.query.has_value()
      || parsed.fragment.has_value()) {
    throw std::invalid_argument("HTTP proxy URL authority 或参数非法");
  }
}

inline void validateByteRange(const std::optional<HTTPByteRange>& range) {
  if (range.has_value() && range->end.has_value() && *range->end < range->start) {
    throw std::invalid_argument("HTTP byte range end 小于 start");
  }
}

inline void validateRangeHeaderConflict(
    const HTTPStreamRequest& request,
    const std::optional<HTTPByteRange>& range) {
  if (!range.has_value() || !request.headers.has_value()) return;
  for (const auto& header : request.headers->entries) {
    if (header.name == "range") {
      throw std::invalid_argument("HTTP structured range 与 Range header 冲突");
    }
  }
}

inline void validateMultipartField(const HTTPMultipartFormFieldWire& field) {
  if (!isValidMultipartFieldText(field.name)) {
    throw std::invalid_argument("HTTP multipart field name 非法");
  }
  if (field.filename.has_value() && !isValidMultipartFieldText(*field.filename)) {
    throw std::invalid_argument("HTTP multipart filename 非法");
  }
  if (field.contentType.has_value() && !isValidMultipartFieldText(*field.contentType)) {
    throw std::invalid_argument("HTTP multipart contentType 非法");
  }
}

[[nodiscard]] inline bool validateContentDispositionHeader(std::string_view value) {
  for (const char ch : value) {
    const auto byte = static_cast<unsigned char>(ch);
    if (byte < 0x20U || byte == 0x7fU) return false;
  }
  // 校验证实参数引号成对出现且引号内部不存在未转义换行或控制字符。
  bool inQuotes = false;
  for (const char ch : value) {
    if (ch == '"') inQuotes = !inQuotes;
  }
  return !inQuotes;
}

inline void validateMultipartPartsPayload(
    const HTTPStreamRequest& request,
    const std::vector<HTTPMultipartPartPayload>& parts) {
  if (request.method != "POST") {
    throw std::invalid_argument("HTTP multipart 仅支持 POST");
  }
  if (parts.empty()) {
    throw std::invalid_argument("HTTP multipart parts 不能为空");
  }
  if (request.headers.has_value()) {
    for (const auto& header : request.headers->entries) {
      if (header.name == "content-type"
          || header.name == "content-length"
          || header.name == "transfer-encoding") {
        throw std::invalid_argument("HTTP multipart 不接受显式 Content-Type/Content-Length/Transfer-Encoding");
      }
    }
  }
  constexpr std::uint64_t maximumMultipartBytes = 16ULL * 1024ULL * 1024ULL;
  std::uint64_t payloadBytes = 0U;
  for (const auto& part : parts) {
    for (const auto& header : part.headers.entries) {
      if (header.name.empty()) {
        throw std::invalid_argument("HTTP multipart part header name 不能为空");
      }
      if (header.name == "content-length" || header.name == "transfer-encoding") {
        throw std::invalid_argument("HTTP multipart part 不允许覆盖长度头");
      }
      if (header.name == "content-type" && !isValidMultipartFieldText(header.value)) {
        throw std::invalid_argument("HTTP multipart part Content-Type 非法");
      }
      if (header.name == "content-disposition" && !validateContentDispositionHeader(header.value)) {
        throw std::invalid_argument("HTTP multipart part Content-Disposition 非法");
      }
    }
    if (part.data.size() > maximumMultipartBytes - payloadBytes) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP multipart payload 超过 16 MiB");
    }
    payloadBytes += static_cast<std::uint64_t>(part.data.size());
  }
}

inline void copyExecuteV217OptionsToOpen(
    HTTPOpenOptions& openOptions,
    const HTTPExecuteOptions& executeOptions) {
  openOptions.clientCertificateRef = executeOptions.clientCertificateRef;
  openOptions.clientPrivateKeyRef = executeOptions.clientPrivateKeyRef;
  openOptions.pinnedCertSha256Hex = executeOptions.pinnedCertSha256Hex;
  openOptions.pinnedSpkiSha256Base64 = executeOptions.pinnedSpkiSha256Base64;
  openOptions.connectAddress = executeOptions.connectAddress;
  openOptions.sniHostname = executeOptions.sniHostname;
  openOptions.rejectPrivateIp = executeOptions.rejectPrivateIp;
  openOptions.udsPath = executeOptions.udsPath;
}

inline void validateV217OpenOptions(const HTTPOpenOptions& options) {
  const auto requireNonEmptyIfPresent = [](const auto& field, const char* msg) {
    if (field.has_value() && field->empty()) throw std::invalid_argument(msg);
  };
  requireNonEmptyIfPresent(options.clientCertificateRef, "HTTP clientCertificateRef 不能为空");
  requireNonEmptyIfPresent(options.clientPrivateKeyRef, "HTTP clientPrivateKeyRef 不能为空");
  requireNonEmptyIfPresent(options.pinnedCertSha256Hex, "HTTP pinnedCertSha256Hex 不能为空");
  requireNonEmptyIfPresent(options.pinnedSpkiSha256Base64, "HTTP pinnedSpkiSha256Base64 不能为空");
  requireNonEmptyIfPresent(options.connectAddress, "HTTP connectAddress 不能为空");
  requireNonEmptyIfPresent(options.sniHostname, "HTTP sniHostname 不能为空");
  requireNonEmptyIfPresent(options.udsPath, "HTTP udsPath 不能为空");
  if (options.clientCertificateRef.has_value() != options.clientPrivateKeyRef.has_value()) {
    throw std::invalid_argument("HTTP clientCertificateRef 与 clientPrivateKeyRef 必须成对提供");
  }
}

inline void attachV217ProviderOptions(
    network::pal::HTTPProviderOpenOptions& providerOptions,
    const HTTPOpenOptions& options) {
  providerOptions.httpVersion = static_cast<network::pal::HTTPProviderVersionPreference>(
      static_cast<std::int32_t>(options.version.value_or(HTTPVersionPreference::Auto)));
  providerOptions.clientCertificateRef = options.clientCertificateRef;
  providerOptions.clientPrivateKeyRef = options.clientPrivateKeyRef;
  providerOptions.pinnedCertSha256Hex = options.pinnedCertSha256Hex;
  providerOptions.pinnedSpkiSha256Base64 = options.pinnedSpkiSha256Base64;
  providerOptions.connectAddress = options.connectAddress;
  providerOptions.sniHostname = options.sniHostname;
  providerOptions.rejectPrivateIp = options.rejectPrivateIp.value_or(true);
  providerOptions.udsPath = options.udsPath;
}

inline void validateOpenOptionsPhase3(const HTTPOpenOptions& options) {
  validateByteRange(options.range);
  validateV217OpenOptions(options);
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
  constexpr std::uint64_t kMaxHttpBufferedBytes = 16ULL * 1024ULL * 1024ULL;
#else
  constexpr std::uint64_t kMaxHttpBufferedBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#endif
  if (options.maxBufferedBytes.has_value()) {
    if (*options.maxBufferedBytes == 0ULL || *options.maxBufferedBytes > kMaxHttpBufferedBytes) {
      throw std::invalid_argument("HTTP maxBufferedBytes 超出 RFC-0054 硬顶");
    }
  }
  if (options.cancelId.has_value()) {
    const auto extQuery = (*options.cancelId != 0ULL
                           && *options.cancelId != ofsl::runtime::kCancelIdTriggeredSentinel)
        ? ofsl::runtime::resolveExternalCancelIdQueryFn()
        : nullptr;
    if (ofsl::runtime::isCancelIdTriggered(*options.cancelId, extQuery)) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP open 已因 cancelId 取消");
    }
  }
}

inline void validateExecuteOptionsPhase3(
    const HTTPStreamRequest& request,
    const HTTPExecuteOptions& options) {
  validateByteRange(options.range);
  validateRangeHeaderConflict(request, options.range);
  if (options.multipartFields.has_value() && options.multipartParts.has_value()) {
    throw std::invalid_argument("HTTP multipart fields 与 parts 不可同时设置");
  }
  if (options.multipartFields.has_value()) {
    if (request.method != "POST") {
      throw std::invalid_argument("HTTP multipart 仅支持 POST");
    }
    if (request.headers.has_value()) {
      for (const auto& header : request.headers->entries) {
        if (header.name == "content-type"
            || header.name == "content-length"
            || header.name == "transfer-encoding") {
          throw std::invalid_argument("HTTP multipart 不接受显式 Content-Type/Content-Length/Transfer-Encoding");
        }
      }
    }
    constexpr std::uint64_t maximumMultipartBytes = 16ULL * 1024ULL * 1024ULL;
    std::uint64_t payloadBytes = 0U;
    for (const auto& field : *options.multipartFields) {
      validateMultipartField(field);
      if (field.data.size() > maximumMultipartBytes - payloadBytes) {
        throw network::pal::NetworkProviderError(
            OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP multipart payload 超过 16 MiB");
      }
      payloadBytes += static_cast<std::uint64_t>(field.data.size());
    }
  }
  if (options.multipartParts.has_value()) {
    validateMultipartPartsPayload(request, *options.multipartParts);
  }
}

inline void attachExecuteProviderOptionsPhase3(
    network::pal::HTTPProviderOpenOptions& providerOptions,
    const HTTPOpenOptions& openOptions,
    const HTTPExecuteOptions& executeOptions) {
  if (openOptions.range.has_value()) {
    providerOptions.range = network::pal::HTTPProviderRange{
        openOptions.range->start, openOptions.range->end};
  }
  if (executeOptions.multipartFields.has_value()) {
    std::vector<network::pal::HTTPProviderMultipartFormField> fields;
    fields.reserve(executeOptions.multipartFields->size());
    for (const auto& field : *executeOptions.multipartFields) {
      fields.push_back({field.name, field.filename, field.contentType, field.data});
    }
    providerOptions.multipartFields = std::move(fields);
  }
  if (executeOptions.multipartParts.has_value()) {
    std::vector<network::pal::HTTPProviderMultipartPart> parts;
    parts.reserve(executeOptions.multipartParts->size());
    for (const auto& part : *executeOptions.multipartParts) {
      std::vector<network::pal::HTTPProviderHeader> headers;
      headers.reserve(part.headers.entries.size());
      for (const auto& header : part.headers.entries) {
        headers.push_back({header.name, header.value});
      }
      parts.push_back({std::move(headers), part.data});
    }
    providerOptions.multipartParts = std::move(parts);
  }
  providerOptions.cookieJar = executeOptions.cookieJar;
  attachV217ProviderOptions(providerOptions, openOptions);
}

}  // namespace
}  // namespace ofsl::network_http

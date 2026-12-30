// @aiep ofsl-network-v2-3-http-plan#feature/network-http-providers
#include "network_http_core.h"
#include "../../pal/network/network_native_runtime.hpp"

#include "http_exchange_core.h"

#include <algorithm>
#include <cctype>
#include <stdexcept>
#include <string_view>
#include <utility>
#include "network_http_phase3_core_helpers.inc"
namespace ofsl::network_http {
namespace {

[[nodiscard]] bool isTokenCharacter(unsigned char value) {
  if (std::isalnum(value) != 0) return true;
  constexpr std::string_view punctuation = "!#$%&'*+-.^_`|~";
  return punctuation.find(static_cast<char>(value)) != std::string_view::npos;
}

[[nodiscard]] std::string normalizeMethod(std::string method) {
  if (method.empty() || !std::all_of(method.begin(), method.end(), [](char value) {
        return isTokenCharacter(static_cast<unsigned char>(value));
      })) {
    throw std::invalid_argument("HTTP method 非法");
  }
  std::transform(method.begin(), method.end(), method.begin(), [](char value) {
    return static_cast<char>(std::toupper(static_cast<unsigned char>(value)));
  });
  return method;
}

void validateURL(std::string_view url) {
  // 维持全仓 HTTP PAL 安全不变量：严格要求小写 http:// 或 https:// 前缀，防止大写 HTTPS:// 绕过防降级重定向与 TLS 校验。
  if (!url.starts_with("http://") && !url.starts_with("https://")) {
    throw std::invalid_argument("HTTP URL 非法");
  }
  const URLParts parsed = parseUrl(url);
  if ((parsed.scheme != "http" && parsed.scheme != "https") || parsed.fragment.has_value()) {
    throw std::invalid_argument("HTTP URL 非法");
  }
  if (parsed.username.has_value() || parsed.password.has_value()) {
    throw std::invalid_argument("HTTP URL authority 非法");
  }
  // 保持与原有行号边界对齐：
  // 1) 无需在 Core 保留第二套手工字符串切片解析逻辑；
  // 2) Native 与 WASM 双轨严格共用唯一 parseUrl 入口；
  // 3) 维持原有异常类型 std::invalid_argument。
  (void)parsed;
}

[[nodiscard]] NetworkHeaderWire normalizeHeader(NetworkHeaderWire header) {
  if (header.name.empty() || !std::all_of(header.name.begin(), header.name.end(), [](char value) {
        return isTokenCharacter(static_cast<unsigned char>(value));
      })) {
    throw std::invalid_argument("HTTP header name 非法");
  }
  for (const char value : header.value) {
    const auto byte = static_cast<unsigned char>(value);
    if (value == '\r' || value == '\n' || value == '\0'
        || (byte < 0x20U && value != '\t') || byte == 0x7fU) {
      throw std::invalid_argument("HTTP header value 非法");
    }
  }
  std::transform(header.name.begin(), header.name.end(), header.name.begin(), [](char value) {
    return static_cast<char>(std::tolower(static_cast<unsigned char>(value)));
  });
  return header;
}

void validateProviderMode(network::pal::NetworkProviderMode mode) {
  const auto value = static_cast<std::int32_t>(mode);
  if (value < static_cast<std::int32_t>(network::pal::NetworkProviderMode::Auto)
      || value > static_cast<std::int32_t>(network::pal::NetworkProviderMode::WebSocketGateway)) {
    throw std::invalid_argument("HTTP provider mode 非法");
  }
}

void validateCookieText(std::string_view value, std::string_view subject) {
  if (value.empty() || value.find_first_of("\t\r\n\0") != std::string_view::npos) {
    throw std::invalid_argument(std::string(subject) + " 非法");
  }
}

[[nodiscard]] HTTPCookie normalizeCookie(HTTPCookie cookie) {
  if (cookie.name.empty() || !std::all_of(cookie.name.begin(), cookie.name.end(), [](char value) {
        return isTokenCharacter(static_cast<unsigned char>(value));
      })) {
    throw std::invalid_argument("HTTP cookie name 非法");
  }
  if (cookie.value.find_first_of(";\t\r\n\0") != std::string::npos) {
    throw std::invalid_argument("HTTP cookie value 非法");
  }
  if (cookie.domain.has_value()) validateCookieText(*cookie.domain, "HTTP cookie domain");
  if (cookie.path.has_value()) {
    validateCookieText(*cookie.path, "HTTP cookie path");
    if (!cookie.path->starts_with('/')) {
      throw std::invalid_argument("HTTP cookie path 非法");
    }
  }
  if (cookie.expiresEpochMs.has_value() && *cookie.expiresEpochMs < 0) {
    throw std::invalid_argument("HTTP cookie expiresEpochMs 非法");
  }
  if (cookie.sameSite.has_value() && (*cookie.sameSite < 1 || *cookie.sameSite > 3)) {
    // 允许合法 SameSite 枚举透传，确保 cookieJarList() 可直接回传给 options.cookies。
    throw std::invalid_argument("HTTP cookie sameSite 非法");
  }
  return cookie;
}

[[nodiscard]] HTTPProxyOptions normalizeProxy(HTTPProxyOptions proxy) {
  if (proxy.url.empty() || proxy.url.find_first_of("\r\n\0") != std::string::npos) {
    throw std::invalid_argument("HTTP proxy URL 非法");
  }
  for (const char value : proxy.url) {
    const auto byte = static_cast<unsigned char>(value);
    if (byte <= 0x20U || byte == 0x7fU) throw std::invalid_argument("HTTP proxy URL 非法");
  }
  validateProxyUrlOrThrow(proxy.url);
  if (proxy.headers.has_value()) {
    for (auto& header : proxy.headers->entries) header = normalizeHeader(std::move(header));
  }
  return proxy;
}
[[nodiscard]] network::pal::HTTPProviderProxy toProviderProxy(const HTTPProxyOptions& proxy) {
  network::pal::HTTPProviderProxy result;
  result.url = proxy.url;
  if (proxy.headers.has_value()) {
    result.headers.reserve(proxy.headers->entries.size());
    for (const auto& header : proxy.headers->entries) {
      result.headers.push_back({header.name, header.value});
    }
  }
  return result;
}

[[nodiscard]] network::pal::HTTPProviderCookie toProviderCookie(const HTTPCookie& cookie) {
  return {cookie.name, cookie.value, cookie.domain, cookie.path, cookie.expiresEpochMs,
          cookie.secure, cookie.httpOnly, cookie.sameSite};
}

[[nodiscard]] bool hasRequestCookieHeader(const HTTPStreamRequest& request) {
  if (!request.headers.has_value()) return false;
  return std::any_of(request.headers->entries.begin(), request.headers->entries.end(),
                     [](const NetworkHeaderWire& header) { return header.name == "cookie"; });
}
#include "network_http_phase3_open_helper.inc"
}  // namespace

HTTPStreamRequest HTTPCore::normalizeRequest(HTTPStreamRequest request) const {
  request.method = normalizeMethod(std::move(request.method));
  validateURL(request.url);
  if (request.headers.has_value()) {
    for (auto& header : request.headers->entries) header = normalizeHeader(std::move(header));
  }
  return request;
}

HTTPOpenOptions HTTPCore::normalizeOptions(HTTPOpenOptions options) const {
  if (!options.timeoutMs.has_value()) options.timeoutMs = 30000;
  if (!options.provider.has_value()) options.provider = network::pal::NetworkProviderMode::Auto;
  if (!options.redirect.has_value()) options.redirect = HTTPRedirectMode::Manual;
  if (!options.maxRedirects.has_value()) options.maxRedirects = std::uint16_t{5};
  if (!options.version.has_value()) options.version = HTTPVersionPreference::Auto;
  if (!options.decompress.has_value()) options.decompress = true;
  if (!options.maxChunkBytes.has_value()) options.maxChunkBytes = 1048576;
  if (options.trustRef.has_value() && options.trustRef->empty()) {
    throw std::invalid_argument("HTTP trustRef 不能为空");
  }
  validateProviderMode(*options.provider);
  if (*options.redirect != HTTPRedirectMode::Manual
      && *options.redirect != HTTPRedirectMode::Follow) {
    throw std::invalid_argument("HTTP redirect mode 非法");
  }
  constexpr std::uint16_t kMaxAllowedRedirects = 20;
  if (*options.maxRedirects > kMaxAllowedRedirects) {
    throw std::invalid_argument("HTTP maxRedirects 超过上限 20");
  }
  if (*options.version != HTTPVersionPreference::Auto && *options.version != HTTPVersionPreference::HTTP1_1 && *options.version != HTTPVersionPreference::HTTP2 && *options.version != HTTPVersionPreference::HTTP3) {
    throw std::invalid_argument("HTTP version preference 非法");
  }
  if (*options.maxChunkBytes == 0) {
    throw std::invalid_argument("HTTP maxChunkBytes 必须非零");
  } validateOpenOptionsPhase3(options);
  return options;
}

std::unique_ptr<HTTPExchangeCore> HTTPCore::open(
    const ofsn_context_t* context,
    HTTPStreamRequest request,
    HTTPOpenOptions options) const {
  network::pal::requireNetworkRuntimeIdentity();
  request = normalizeRequest(std::move(request));
  options = normalizeOptions(options);
  if (*options.timeoutMs == 0) {
    throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "HTTP open timeoutMs=0 不等待");
  }
  network::pal::HTTPProviderRequest providerRequest;
  providerRequest.method = request.method;
  providerRequest.url = request.url;
  if (request.headers.has_value()) {
    providerRequest.headers.reserve(request.headers->entries.size());
    for (const auto& header : request.headers->entries) {
      providerRequest.headers.push_back({header.name, header.value});
    }
  }
  auto providerOptions = buildOpenProviderOptionsFromNormalized(request, options);
  network::pal::enforceSsrfPolicyForContext(context, providerOptions.rejectPrivateIp);
  auto provider = network::pal::openNativeHTTP(
      context, *options.provider, providerRequest,
      providerOptions, "network.http.open");
  return std::make_unique<HTTPExchangeCore>(std::move(provider), options);
}

std::unique_ptr<HTTPExchangeCore> HTTPCore::openForExecute(
    const ofsn_context_t* context,
    HTTPStreamRequest request,
    HTTPExecuteOptions options) const {
  network::pal::requireNetworkRuntimeIdentity();
  request = normalizeRequest(std::move(request));
  HTTPOpenOptions openOptions;
  openOptions.timeoutMs = options.timeoutMs;
  openOptions.provider = options.provider;
  openOptions.redirect = options.redirect;
  openOptions.maxRedirects = options.maxRedirects;
  openOptions.version = options.version;
  openOptions.decompress = options.decompress;
  openOptions.maxChunkBytes = std::uint32_t{16777216};
  openOptions.trustRef = options.trustRef;
  openOptions.proxy = options.proxy; openOptions.cookies = options.cookies; openOptions.range = options.range; copyExecuteV217OptionsToOpen(openOptions, options);
  openOptions = normalizeOptions(openOptions);
  std::optional<HTTPProxyOptions> proxy;
  if (options.proxy.has_value()) proxy = normalizeProxy(std::move(*options.proxy));
  std::vector<HTTPCookie> cookies;
  if (options.cookies.has_value()) {
    if (hasRequestCookieHeader(request)) {
      throw std::invalid_argument("HTTP execute Cookie header 与 cookies 参数冲突");
    }
    cookies.reserve(options.cookies->size());
    for (auto& cookie : *options.cookies) cookies.push_back(normalizeCookie(std::move(cookie)));
  }
  if (*openOptions.timeoutMs == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "HTTP execute timeoutMs=0 不等待");
  } validateExecuteOptionsPhase3(request, options);
  network::pal::HTTPProviderRequest providerRequest;
  providerRequest.method = request.method;
  providerRequest.url = request.url;
  if (request.headers.has_value()) {
    providerRequest.headers.reserve(request.headers->entries.size());
    for (const auto& header : request.headers->entries) {
      providerRequest.headers.push_back({header.name, header.value});
    }
  }
  std::optional<network::pal::HTTPProviderProxy> providerProxy;
  if (proxy.has_value()) providerProxy = toProviderProxy(*proxy);
  std::vector<network::pal::HTTPProviderCookie> providerCookies;
  providerCookies.reserve(cookies.size());
  for (const auto& cookie : cookies) providerCookies.push_back(toProviderCookie(cookie));
  network::pal::HTTPProviderOpenOptions providerOptions{
      *openOptions.timeoutMs, *openOptions.maxChunkBytes, *openOptions.decompress,
      std::move(providerProxy), std::move(providerCookies), openOptions.trustRef,
      *openOptions.redirect == HTTPRedirectMode::Follow, *openOptions.maxRedirects};
  attachExecuteProviderOptionsPhase3(providerOptions, openOptions, options);
  network::pal::enforceSsrfPolicyForContext(context, providerOptions.rejectPrivateIp);
  auto provider = network::pal::openNativeHTTP(
      context, *openOptions.provider, providerRequest, providerOptions, "network.http.execute");
  return std::make_unique<HTTPExchangeCore>(std::move(provider), openOptions);
}

}  // namespace ofsl::network_http

#include "network_websocket_provider.hpp"
// @aiep ofsl-network-v2-4-websocket-plan#feature/network-websocket-providers

#include "network_tls_helpers.hpp"
#include "libcurl_uv_multi.hpp"
#include "network_operation_deadline.hpp"
#include "network_tls_material.hpp"

#include <curl/curl.h>
#include <curl/websockets.h>

#include <algorithm>
#include <atomic>
#include <charconv>
#include <cctype>
#include <climits>
#include <cstdint>
#include <cstring>
#include <functional>
#include <limits>
#include <mutex>
#include <string_view>
#include <system_error>
#include <utility>

namespace ofsl::network::pal {
namespace {

[[nodiscard]] std::string lowerAscii(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](unsigned char character) {
    return static_cast<char>(std::tolower(character));
  });
  return value;
}

[[nodiscard]] std::string_view trimAscii(std::string_view value) {
  while (!value.empty() && (value.front() == ' ' || value.front() == '\t')) value.remove_prefix(1);
  while (!value.empty() && (value.back() == ' ' || value.back() == '\t')) value.remove_suffix(1);
  return value;
}

[[noreturn]] void throwCurlWebSocketError(CURLcode code) {
  switch (code) {
    case CURLE_OPERATION_TIMEDOUT:
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "libcurl WebSocket operation 超时");
    case CURLE_GOT_NOTHING:
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket peer 已关闭");
    case CURLE_URL_MALFORMAT:
    case CURLE_UNSUPPORTED_PROTOCOL:
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "libcurl WebSocket URL 或协议非法");
    case CURLE_OUT_OF_MEMORY:
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl WebSocket 内存不足");
    case CURLE_SSL_CACERT_BADFILE:
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS trust bundle 格式非法");
    case CURLE_PEER_FAILED_VERIFICATION:
    case CURLE_SSL_CONNECT_ERROR:
    case CURLE_SSL_ISSUER_ERROR:
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TLS peer 验证失败");
    case CURLE_ABORTED_BY_CALLBACK:
      throw NetworkProviderError(OFSN_ERR_BUSY, "WebSocket operation 已取消");
    default:
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket operation 失败");
  }
}

void requireCurl(CURLcode code) {
  if (code != CURLE_OK) throwCurlWebSocketError(code);
}

[[noreturn]] void throwCurlWebSocketReceiveError(CURLcode code) {
  if (code == CURLE_RECV_ERROR) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket peer frame 非法");
  }
  throwCurlWebSocketError(code);
}

[[nodiscard]] WebSocketFrameOpcode decodeOpcode(int flags) {
  if ((flags & CURLWS_CLOSE) != 0) return WebSocketFrameOpcode::Close;
  if ((flags & CURLWS_PING) != 0) return WebSocketFrameOpcode::Ping;
  if ((flags & CURLWS_PONG) != 0) return WebSocketFrameOpcode::Pong;
  if ((flags & CURLWS_TEXT) != 0) return WebSocketFrameOpcode::Text;
  if ((flags & CURLWS_BINARY) != 0) return WebSocketFrameOpcode::Binary;
  if ((flags & CURLWS_CONT) != 0) return WebSocketFrameOpcode::Continuation;
  throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket frame opcode 非法");
}

[[nodiscard]] unsigned int encodeOpcode(WebSocketFrameOpcode opcode) {
  switch (opcode) {
    case WebSocketFrameOpcode::Text: return CURLWS_TEXT;
    case WebSocketFrameOpcode::Binary: return CURLWS_BINARY;
    case WebSocketFrameOpcode::Close: return CURLWS_CLOSE;
    case WebSocketFrameOpcode::Ping: return CURLWS_PING;
    case WebSocketFrameOpcode::Pong: return CURLWS_PONG;
    case WebSocketFrameOpcode::Continuation:
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket 不能主动发送 continuation frame");
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket frame opcode 非法");
}

[[nodiscard]] bool validWebSocketPort(std::string_view value) {
  if (value.empty()) return false;
  unsigned int port = 0U;
  const auto [end, error] = std::from_chars(value.data(), value.data() + value.size(), port);
  return error == std::errc{} && end == value.data() + value.size() && port > 0U && port <= 65535U;
}

[[nodiscard]] bool validWebSocketHost(std::string_view value) {
  if (value.empty()) return false;
  for (const unsigned char character : value) {
    if (character <= 0x20U || character == 0x7fU || character == '@' ||
        character == '/' || character == '?' || character == '#' || character == '\\') {
      return false;
    }
  }
  return true;
}

[[nodiscard]] bool validWebSocketAuthority(std::string_view authority) {
  if (authority.empty() || authority.find('@') != std::string_view::npos) return false;
  if (authority.front() == '[') {
    const auto closingBracket = authority.find(']');
    if (closingBracket == std::string_view::npos || closingBracket == 1U) return false;
    const auto suffix = authority.substr(closingBracket + 1U);
    return suffix.empty() || (suffix.starts_with(':') && validWebSocketPort(suffix.substr(1U)));
  }

  const auto firstColon = authority.find(':');
  if (firstColon == std::string_view::npos) return validWebSocketHost(authority);
  if (firstColon != authority.rfind(':')) return false;
  return validWebSocketHost(authority.substr(0U, firstColon)) &&
         validWebSocketPort(authority.substr(firstColon + 1U));
}

[[nodiscard]] bool validWebSocketURL(std::string_view url) {
  const auto schemeEnd = url.find("://");
  if (schemeEnd == std::string_view::npos) return false;
  const auto scheme = url.substr(0U, schemeEnd);
  if (scheme != "ws" && scheme != "wss") return false;
  if (url.find_first_of(" \t\r\n\\") != std::string_view::npos) return false;
  const auto remainder = url.substr(schemeEnd + 3U);
  if (remainder.find('#') != std::string_view::npos) return false;
  const auto authorityEnd = remainder.find_first_of("/?#");
  return validWebSocketAuthority(remainder.substr(0U, authorityEnd));
}

void appendWebSocketCacheIdentityPart(
    std::string& target,
    std::string_view name,
    std::string_view value) {
  target.append(name);
  target.push_back('=');
  target.append(std::to_string(value.size()));
  target.push_back(':');
  target.append(value);
  target.push_back(';');
}

[[nodiscard]] std::string webSocketCacheOrigin(std::string_view url) {
  const auto schemeEnd = url.find("://");
  if (schemeEnd == std::string_view::npos) return "invalid:" + std::string(url);
  const auto authorityStart = schemeEnd + 3U;
  const auto authorityEnd = url.find_first_of("/?#", authorityStart);
  const auto scheme = lowerAscii(std::string(url.substr(0U, schemeEnd)));
  const auto authority = lowerAscii(std::string(url.substr(
      authorityStart, authorityEnd == std::string_view::npos ? std::string_view::npos
                                                               : authorityEnd - authorityStart)));
  if (scheme.empty() || authority.empty()) return "invalid:" + std::string(url);
  return scheme + "://" + authority;
}

[[nodiscard]] LibcurlConnectionCacheKey makeWebSocketConnectionCacheKey(
    const ofsl::runtime::ContextLease& context,
    std::string_view url,
    const std::vector<WebSocketProviderHeader>& headers,
    std::string_view tlsIdentity,
    std::string_view routingAndTlsIdentity) {
  std::string credentialIdentity;
  for (const auto& header : headers) {
    const auto name = lowerAscii(header.name);
    if (name == "authorization" || name == "proxy-authorization" || name == "cookie") {
      appendWebSocketCacheIdentityPart(credentialIdentity, name, header.value);
    }
  }
  const auto origin = webSocketCacheOrigin(url);
  const auto schemeEnd = origin.find("://");
  const auto scheme = schemeEnd == std::string::npos ? std::string{} : origin.substr(0U, schemeEnd);
  return {origin,
          credentialIdentity.empty() ? "anonymous" : credentialIdentity,
          "direct",
          context.cacheIdentity(),
          scheme == "ws" ? "cleartext" : std::string(tlsIdentity),
          std::string(routingAndTlsIdentity)};
}

struct LibcurlWebSocketImplementation final {
  std::shared_ptr<LibcurlUvMulti> bridge;
  CURL* easy = nullptr;
  curl_slist* requestHeaders = nullptr;
  curl_slist* connectToList = nullptr;
  std::string url;
  std::vector<WebSocketProviderHeader> headerValues;
  std::vector<std::string> subprotocolValues;
  ResolvedTLSMaterial trustMaterial;
  std::shared_ptr<CurlTlsAndSsrfBinding> tlsAndSsrfBinding;
  CurlResolvedRoute resolvedRoute;
  std::string routingAndTlsIdentity;
  LibcurlConnectionCacheKey connectionCacheKey;
  std::optional<std::string> selectedSubprotocol;
  std::uint32_t timeoutMs = 30000;
  curl_socket_t activeSocket = CURL_SOCKET_BAD;
  CURLcode completionCode = CURLE_OK;
  std::atomic<std::uint64_t> interruptionGeneration{0};
  bool transferCompleted = false;
  bool connected = false;
  bool callbackFailed = false;
  std::mutex ioMutex;

  LibcurlWebSocketImplementation(const ofsl::runtime::ContextLease& context,
                                  std::string inputUrl,
                                  WebSocketProviderConnectOptions options)
      : url(std::move(inputUrl)),
        headerValues(std::move(options.headers)),
        subprotocolValues(std::move(options.subprotocols)),
        timeoutMs(options.timeoutMs) {
    const bool secure = url.starts_with("wss://");
    if (options.clientCertificateRef.has_value() != options.clientPrivateKeyRef.has_value()) {
      throw NetworkProviderError(
          OFSN_ERR_INVALID_ARG, "WebSocket clientCertificateRef 与 clientPrivateKeyRef 必须成对提供");
    }
    if (!secure && (options.trustRef.has_value() || options.clientCertificateRef.has_value()
                    || options.pinnedCertSha256Hex.has_value()
                    || options.pinnedSpkiSha256Base64.has_value()
                    || options.sniHostname.has_value())) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "cleartext WebSocket 不接受 TLS 选项");
    }
    std::optional<std::string> normalizedCertPin;
    if (options.pinnedCertSha256Hex.has_value()) {
      normalizedCertPin = normalizeSha256HexPin(*options.pinnedCertSha256Hex);
      if (!normalizedCertPin.has_value()) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket pinnedCertSha256Hex 格式非法");
      }
    }
    if (options.pinnedSpkiSha256Base64.has_value()
        && !isValidSha256Base64Pin(*options.pinnedSpkiSha256Base64)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket pinnedSpkiSha256Base64 格式非法");
    }
    ResolvedTLSMaterial clientCertMat;
    ResolvedTLSMaterial clientKeyMat;
    if (secure) {
      trustMaterial = resolveTLSMaterial(
          context, options.trustRef, OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE);
      if (options.clientCertificateRef.has_value()) {
        clientCertMat = resolveTLSMaterial(
            context, options.clientCertificateRef, OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE);
        clientKeyMat = resolveTLSMaterial(
            context, options.clientPrivateKeyRef, OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY);
        validateTLSCertificatePrivateKeyPair(clientCertMat.bytes(), clientKeyMat.bytes());
      }
    }
    const auto trustCacheId = trustMaterial.cacheIdentity();
    resolvedRoute = buildCurlRouteWithSniAndConnectAddress(
        url, options.connectAddress, options.sniHostname);
    if (resolvedRoute.preservedHostHeader.has_value()) {
      const bool hasExplicitHost = std::any_of(
          headerValues.begin(), headerValues.end(),
          [](const WebSocketProviderHeader& h) { return lowerAscii(h.name) == "host"; });
      if (!hasExplicitHost) {
        headerValues.insert(
            headerValues.begin(), WebSocketProviderHeader{"Host", *resolvedRoute.preservedHostHeader});
      }
    }
    auto binding = std::make_shared<CurlTlsAndSsrfBinding>();
    binding->isTls = secure;
    binding->rejectPrivateIp = options.rejectPrivateIp;
    binding->pinnedCertSha256Hex = std::move(normalizedCertPin);
    binding->pinnedSpkiSha256Base64 = options.pinnedSpkiSha256Base64;
    if (trustMaterial.explicitMaterial()) {
      const auto span = trustMaterial.bytes();
      binding->trustBytes.assign(span.begin(), span.end());
      trustMaterial.clear();
    }
    if (clientCertMat.explicitMaterial()) {
      const auto cspan = clientCertMat.bytes();
      binding->clientCertBytes.assign(cspan.begin(), cspan.end());
      const auto kspan = clientKeyMat.bytes();
      binding->clientKeyBytes.assign(kspan.begin(), kspan.end());
      clientCertMat.clear();
      clientKeyMat.clear();
    }
    tlsAndSsrfBinding = std::move(binding);

    appendWebSocketCacheIdentityPart(routingAndTlsIdentity, "ssrf", options.rejectPrivateIp ? "1" : "0");
    appendWebSocketCacheIdentityPart(routingAndTlsIdentity, "conn", options.connectAddress.value_or(""));
    appendWebSocketCacheIdentityPart(routingAndTlsIdentity, "sni", options.sniHostname.value_or(""));
    appendWebSocketCacheIdentityPart(routingAndTlsIdentity, "mcert", clientCertMat.cacheIdentity());
    appendWebSocketCacheIdentityPart(routingAndTlsIdentity, "mkey", clientKeyMat.cacheIdentity());
    appendWebSocketCacheIdentityPart(routingAndTlsIdentity, "pcert", tlsAndSsrfBinding->pinnedCertSha256Hex.value_or(""));
    appendWebSocketCacheIdentityPart(routingAndTlsIdentity, "pspki", tlsAndSsrfBinding->pinnedSpkiSha256Base64.value_or(""));

    connectionCacheKey = makeWebSocketConnectionCacheKey(
        context, url, headerValues, trustCacheId, routingAndTlsIdentity);
    bridge = acquireRuntimeLibcurlMulti(connectionCacheKey);
    bridge->invoke([this](CURLM*) {
      easy = curl_easy_init();
      if (easy == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl WebSocket easy 初始化失败");
      }
      try {
        configureOnLoop();
      } catch (...) {
        if (requestHeaders != nullptr) curl_slist_free_all(requestHeaders);
        if (connectToList != nullptr) curl_slist_free_all(connectToList);
        if (tlsAndSsrfBinding) tlsAndSsrfBinding->cleanseSecrets();
        requestHeaders = nullptr;
        connectToList = nullptr;
        curl_easy_cleanup(easy);
        easy = nullptr;
        throw;
      }
    });
  }

  LibcurlWebSocketImplementation(const LibcurlWebSocketImplementation&) = delete;
  LibcurlWebSocketImplementation& operator=(const LibcurlWebSocketImplementation&) = delete;

  ~LibcurlWebSocketImplementation() noexcept {
    bridge->remove(easy);
    try {
      bridge->invoke([this](CURLM*) {
        if (requestHeaders != nullptr) curl_slist_free_all(requestHeaders);
        if (connectToList != nullptr) curl_slist_free_all(connectToList);
        if (tlsAndSsrfBinding) tlsAndSsrfBinding->cleanseSecrets();
        requestHeaders = nullptr;
        connectToList = nullptr;
        if (easy != nullptr) curl_easy_cleanup(easy);
        easy = nullptr;
      });
    } catch (...) {
      // runtime 停止后只允许由其受控路径完成资源回收，析构不得抛出。
    }
  }

  void configureOnLoop() {
    requireCurl(curl_easy_setopt(easy, CURLOPT_URL, resolvedRoute.effectiveUrl.c_str()));
    requireCurl(curl_easy_setopt(easy, CURLOPT_CONNECT_ONLY, 2L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_FOLLOWLOCATION, 0L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_VERIFYPEER, 1L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_VERIFYHOST, 2L));
    if (tlsAndSsrfBinding && tlsAndSsrfBinding->isTls) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_CTX_FUNCTION, &curlAwsLcSslCtxCallback));
      requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_CTX_DATA, tlsAndSsrfBinding.get()));
    }
    if (tlsAndSsrfBinding && tlsAndSsrfBinding->rejectPrivateIp) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_OPENSOCKETFUNCTION, &curlSsrfGuardOpenSocketCallback));
      requireCurl(curl_easy_setopt(easy, CURLOPT_OPENSOCKETDATA, tlsAndSsrfBinding.get()));
    }
    if (!resolvedRoute.connectToEntry.empty()) {
      connectToList = curl_slist_append(nullptr, resolvedRoute.connectToEntry.c_str());
      if (connectToList == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl WebSocket CONNECT_TO 分配失败");
      }
      requireCurl(curl_easy_setopt(easy, CURLOPT_CONNECT_TO, connectToList));
    }
    // WHY：WebSocket 无公开 proxy 参数，必须显式禁用环境 proxy 才能与 direct cache key 一致。
    requireCurl(curl_easy_setopt(easy, CURLOPT_PROXY, ""));
    requireCurl(curl_easy_setopt(easy, CURLOPT_NOPROXY, ""));
    requireCurl(curl_easy_setopt(easy, CURLOPT_NOSIGNAL, 1L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_1_1));
    requireCurl(curl_easy_setopt(easy, CURLOPT_CONNECTTIMEOUT_MS,
                                 boundedLibcurlTimeoutMs(timeoutMs)));
    requireCurl(curl_easy_setopt(easy, CURLOPT_TIMEOUT_MS,
                                 boundedLibcurlTimeoutMs(timeoutMs)));
    requireCurl(curl_easy_setopt(easy, CURLOPT_HEADERFUNCTION, &LibcurlWebSocketImplementation::onHeader));
    requireCurl(curl_easy_setopt(easy, CURLOPT_HEADERDATA, this));
    for (const auto& header : headerValues) appendHeader(header.name + ": " + header.value);
    if (!subprotocolValues.empty()) {
      std::string protocolLine = "Sec-WebSocket-Protocol: ";
      for (std::size_t index = 0; index < subprotocolValues.size(); ++index) {
        if (index != 0U) protocolLine.append(", ");
        protocolLine.append(subprotocolValues[index]);
      }
      appendHeader(std::move(protocolLine));
    }
    if (requestHeaders != nullptr) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_HTTPHEADER, requestHeaders));
    }
  }

  void appendHeader(std::string line) {
    auto* next = curl_slist_append(requestHeaders, line.c_str());
    if (next == nullptr) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl WebSocket header 分配失败");
    }
    requestHeaders = next;
  }

  void start() { bridge->add(easy); }

  void collectCompletion() {
    const auto completion = bridge->takeCompletion(easy);
    if (!completion.has_value()) return;
    std::lock_guard lock(ioMutex);
    transferCompleted = true;
    completionCode = *completion;
  }

  [[nodiscard]] bool isTransferCompleted() {
    std::lock_guard lock(ioMutex);
    return transferCompleted;
  }

  void throwIfFailed() {
    collectCompletion();
    std::lock_guard lock(ioMutex);
    if (callbackFailed) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket handshake callback 失败");
    }
    if (transferCompleted && completionCode != CURLE_OK) {
      if (tlsAndSsrfBinding) {
        if (tlsAndSsrfBinding->ssrfBlocked.load(std::memory_order_acquire)) {
          throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "WebSocket SSRF 防护拦截私网或保留 IP");
        }
        if (tlsAndSsrfBinding->pinRejected.load(std::memory_order_acquire)) {
          throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "WebSocket TLS 证书 Pin 校验不匹配");
        }
        if (tlsAndSsrfBinding->tlsConfigInvalid.load(std::memory_order_acquire)) {
          throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket TLS 凭证或信任束格式非法");
        }
        if (tlsAndSsrfBinding->peerVerifyFailed.load(std::memory_order_acquire)) {
          throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "WebSocket TLS 对端证书链或主机名校验失败");
        }
      }
      throwCurlWebSocketError(completionCode);
    }
  }

  void completeConnect() {
    throwIfFailed();
    if (!isTransferCompleted()) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket handshake 未完成");
    }
    bridge->invoke([this](CURLM*) {
      long status = 0;
      requireCurl(curl_easy_getinfo(easy, CURLINFO_RESPONSE_CODE, &status));
      if (status != 101L) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "WebSocket handshake 未返回 101");
      }
      requireCurl(curl_easy_getinfo(easy, CURLINFO_ACTIVESOCKET, &activeSocket));
    });
    if (activeSocket == CURL_SOCKET_BAD) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket active socket 缺失");
    }
    // WHY：multi connect-only handle 在连接使用期必须保持附着，否则 libcurl 的 WebSocket frame API 无法重新关联 socket。
    connected = true;
  }

  void waitReadable(std::uint32_t timeout, const std::function<void()>& validate) {
    bridge->waitForSocket(activeSocket, UV_READABLE, timeout, validate);
  }

  void waitWritable(std::uint32_t timeout, const std::function<void()>& validate) {
    bridge->waitForSocket(activeSocket, UV_WRITABLE, timeout, validate);
  }

  static std::size_t onHeader(char* data, std::size_t size, std::size_t count, void* opaque) noexcept {
    auto* self = static_cast<LibcurlWebSocketImplementation*>(opaque);
    const auto bytes = size * count;
    if (self == nullptr || (bytes != 0U && data == nullptr)) return CURL_WRITEFUNC_ERROR;
    try {
      std::lock_guard lock(self->ioMutex);
      std::string_view line(data, bytes);
      while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.remove_suffix(1);
      const auto colon = line.find(':');
      if (colon == std::string_view::npos || colon == 0U) return bytes;
      const auto name = lowerAscii(std::string(line.substr(0U, colon)));
      if (name == "sec-websocket-protocol") {
        self->selectedSubprotocol = std::string(trimAscii(line.substr(colon + 1U)));
      }
      return bytes;
    } catch (...) {
      std::lock_guard lock(self->ioMutex);
      self->callbackFailed = true;
      return CURL_WRITEFUNC_ERROR;
    }
  }
};

void deleteLibcurlWebSocketImplementation(void* value) {
  delete static_cast<LibcurlWebSocketImplementation*>(value);
}

}  // namespace

struct NetworkWebSocketProvider::Impl final {
  explicit Impl(std::unique_ptr<void, void (*)(void*)> value)
      : implementation(std::move(value)) {}

  [[nodiscard]] LibcurlWebSocketImplementation& native() const {
    return *static_cast<LibcurlWebSocketImplementation*>(implementation.get());
  }

  std::unique_ptr<void, void (*)(void*)> implementation;
  std::atomic<bool> disposed{false};
  std::mutex lifecycleMutex;
  std::mutex interruptMutex;
};

void WebSocketOperationControl::cancel() noexcept { cancelled_.store(true); }

bool WebSocketOperationControl::cancelled() const noexcept { return cancelled_.load(); }

NetworkWebSocketProvider::NetworkWebSocketProvider(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::unique_ptr<void, void (*)(void*)> implementation,
    std::string url,
    std::optional<std::string> subprotocol)
    : provider_(std::move(provider)),
      impl_(std::make_unique<Impl>(std::move(implementation))),
      url_(std::move(url)),
      subprotocol_(std::move(subprotocol)) {
  if (!provider_ || !impl_->implementation) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket Provider 初始化失败");
  }
}

NetworkWebSocketProvider::~NetworkWebSocketProvider() noexcept { dispose(); }

void NetworkWebSocketProvider::assertActive() const {
  if (!impl_ || impl_->disposed.load() || !impl_->implementation || !provider_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已释放");
  }
}

WebSocketProviderFrame NetworkWebSocketProvider::readFrame(
    std::uint64_t maxPayloadBytes,
    std::uint32_t timeoutMs,
    const WebSocketOperationControl* control) {
  std::lock_guard lifecycleLock(impl_->lifecycleMutex);
  assertActive();
  auto& value = impl_->native();
  std::lock_guard ioLock(value.ioMutex);
  if (!value.connected || maxPayloadBytes == 0U || timeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket read 参数非法");
  }
  const auto generation = value.interruptionGeneration.load();
  const auto deadline = makeNetworkOperationDeadline(timeoutMs);
  const auto validate = [this, &value, generation, control] {
    assertActive();
    if ((control != nullptr && control->cancelled())
        || value.interruptionGeneration.load() != generation) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "WebSocket operation 已取消");
    }
  };
  const auto capacity = static_cast<std::size_t>(maxPayloadBytes < 65536U ? maxPayloadBytes : 65536U);
  std::vector<std::byte> buffer(capacity);
  std::vector<std::byte> payload;
  int flags = 0;
  bool firstPiece = true;
  for (;;) {
    validate();
    struct ReceiveResult final {
      CURLcode code = CURLE_OK;
      std::size_t received = 0;
      int flags = 0;
      curl_off_t bytesLeft = 0;
      bool hasMetadata = false;
    };
    const auto received = value.bridge->invoke([&value, &buffer](CURLM*) {
      ReceiveResult result;
      const curl_ws_frame* metadata = nullptr;
      result.code = curl_ws_recv(value.easy, buffer.data(), buffer.size(), &result.received, &metadata);
      if (metadata != nullptr) {
        result.hasMetadata = true;
        result.flags = metadata->flags;
        result.bytesLeft = metadata->bytesleft;
      }
      return result;
    });
    if (received.code == CURLE_AGAIN) {
      value.waitReadable(remainingNetworkOperationTimeoutMs(deadline), validate);
      continue;
    }
    if (received.code != CURLE_OK) throwCurlWebSocketReceiveError(received.code);
    const auto payloadBytes = static_cast<std::uint64_t>(payload.size());
    const auto accountedPayload = payloadBytes < maxPayloadBytes ? payloadBytes : maxPayloadBytes;
    if (!received.hasMetadata || received.bytesLeft < 0 || received.received > buffer.size()
        || received.received > maxPayloadBytes - accountedPayload) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket frame 超过限制");
    }
    if (firstPiece) {
      flags = received.flags;
      firstPiece = false;
    } else if (received.flags != flags) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket fragment metadata 不一致");
    }
    payload.insert(payload.end(), buffer.begin(), buffer.begin() + static_cast<std::ptrdiff_t>(received.received));
    if (received.bytesLeft == 0) {
      return {decodeOpcode(flags), (flags & CURLWS_FINAL) != 0, std::move(payload)};
    }
    if (payload.size() >= maxPayloadBytes) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket frame 超过限制");
    }
  }
}

void NetworkWebSocketProvider::sendFrame(
    WebSocketFrameOpcode opcode,
    bool final,
    std::span<const std::byte> payload,
    std::uint32_t timeoutMs,
    const WebSocketOperationControl* control) {
  std::lock_guard lifecycleLock(impl_->lifecycleMutex);
  assertActive();
  auto& value = impl_->native();
  std::lock_guard ioLock(value.ioMutex);
  if (!value.connected || timeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket write 参数非法");
  }
  const auto opcodeValue = static_cast<std::uint8_t>(opcode);
  if (opcodeValue >= static_cast<std::uint8_t>(WebSocketFrameOpcode::Close)
      && (!final || payload.size() > 125U)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket control frame 非法");
  }
  const auto generation = value.interruptionGeneration.load();
  const auto deadline = makeNetworkOperationDeadline(timeoutMs);
  const auto validate = [this, &value, generation, control] {
    assertActive();
    if ((control != nullptr && control->cancelled())
        || value.interruptionGeneration.load() != generation) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "WebSocket operation 已取消");
    }
  };
  auto flags = encodeOpcode(opcode);
  if (!final) flags |= CURLWS_CONT;
  std::size_t offset = 0;
  bool first = true;
  std::byte empty{};
  do {
    validate();
    const auto* data = payload.empty() ? static_cast<const void*>(&empty)
                                       : static_cast<const void*>(payload.data() + offset);
    const auto sent = value.bridge->invoke([&value, data, &payload, offset, flags](CURLM*) {
      std::size_t sentBytes = 0U;
      const auto code = curl_ws_send(
          value.easy, data, payload.size() - offset, &sentBytes, 0, flags);
      return std::pair{code, sentBytes};
    });
    if (sent.first == CURLE_AGAIN) {
      if (sent.second > payload.size() - offset) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket write 长度非法");
      }
      offset += sent.second;
      value.waitWritable(remainingNetworkOperationTimeoutMs(deadline), validate);
      continue;
    }
    if (sent.first != CURLE_OK) throwCurlWebSocketError(sent.first);
    if (sent.second > payload.size() - offset) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl WebSocket write 长度非法");
    }
    offset += sent.second;
    first = false;
    if (offset < payload.size()) {
      value.waitWritable(remainingNetworkOperationTimeoutMs(deadline), validate);
    }
  } while (first || offset < payload.size());
}

NetworkProviderIdentity NetworkWebSocketProvider::identity() const {
  std::lock_guard lifecycleLock(impl_->lifecycleMutex);
  assertActive();
  return provider_->identity();
}

const std::string& NetworkWebSocketProvider::url() const noexcept { return url_; }

const std::optional<std::string>& NetworkWebSocketProvider::subprotocol() const noexcept {
  return subprotocol_;
}

void NetworkWebSocketProvider::interruptPending() noexcept {
  if (!impl_) return;
  std::lock_guard lock(impl_->interruptMutex);
  if (!impl_->implementation) return;
  auto& value = impl_->native();
  (void)value.interruptionGeneration.fetch_add(1U);
  value.bridge->wakeup();
}

void NetworkWebSocketProvider::dispose() noexcept {
  if (!impl_ || impl_->disposed.exchange(true)) return;
  interruptPending();
  std::scoped_lock locks(impl_->lifecycleMutex, impl_->interruptMutex);
  impl_->implementation.reset();
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkWebSocketProvider> connectNativeWebSocket(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const std::string& url,
    const WebSocketProviderConnectOptions& options,
    const WebSocketOperationControl* control) {
  if (requested != NetworkProviderMode::Auto && requested != NetworkProviderMode::Native) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native WebSocket 不支持请求的 Provider mode");
  }
  if (!validWebSocketURL(url) || options.timeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native WebSocket 请求参数非法");
  }
  if (control != nullptr && control->cancelled()) {
    throw NetworkProviderError(OFSN_ERR_BUSY, "WebSocket operation 已取消");
  }
  const NetworkProviderAuthorization authorization{
      {"network.websocket.connect"}, {NetworkProviderMode::Native}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(
      NetworkUnitId::WebSocket, NetworkPlatform::Native, requested, authorization);
  const NetworkProviderFactory factory;
  auto provider = factory.create(NetworkUnitId::WebSocket, context, decision);
  auto value = std::make_unique<LibcurlWebSocketImplementation>(context, url, options);
  value->start();
  const auto validate = [control] {
    if (control != nullptr && control->cancelled()) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "WebSocket operation 已取消");
    }
  };
  value->bridge->waitUntil(
      [&value] {
        value->throwIfFailed();
        return value->isTransferCompleted();
      },
      options.timeoutMs, validate);
  value->completeConnect();
  if (value->selectedSubprotocol.has_value()
      && std::find(options.subprotocols.begin(), options.subprotocols.end(), *value->selectedSubprotocol)
          == options.subprotocols.end()) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "WebSocket server 返回未请求的 subprotocol");
  }
  auto selectedSubprotocol = value->selectedSubprotocol;
  std::unique_ptr<void, void (*)(void*)> opaque(value.release(), deleteLibcurlWebSocketImplementation);
  return std::make_unique<NetworkWebSocketProvider>(
      std::move(provider), std::move(opaque), url, std::move(selectedSubprotocol));
}

}  // namespace ofsl::network::pal

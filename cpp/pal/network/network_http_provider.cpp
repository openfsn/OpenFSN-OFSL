#include "network_http_provider.hpp"
// @aiep ofsl-network-v2-3-http-plan#feature/network-http-providers
// v2.13.0 HTTP 扩展遵循 Plan 0011 约束（同文件保持单一 docId 绑定）。

#include "network_tls_helpers.hpp"
#include "libcurl_uv_multi.hpp"
#include "network_ascii.hpp"
#include "network_http_cookie_support.hpp"
#include "network_http_provider_test_access.hpp"
#include "network_tls_material.hpp"

#include <curl/curl.h>
#include <curl/urlapi.h>

#include <algorithm>
#include <atomic>
#include <charconv>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <deque>
#include <ctime>
#include <limits>
#include <map>
#include <mutex>
#include <string_view>
#include <tuple>
#include <utility>

namespace ofsl::network::pal {
namespace {

std::atomic<std::uint64_t> responsePauseCountForTest{0};
std::atomic<std::uint64_t> responseResumeCountForTest{0};
std::atomic<std::size_t> responseQueuePeakBytesForTest{0};

void observeResponseQueuePeakForTest(std::size_t value) noexcept {
  auto observed = responseQueuePeakBytesForTest.load(std::memory_order_relaxed);
  while (observed < value
         && !responseQueuePeakBytesForTest.compare_exchange_weak(
             observed, value, std::memory_order_relaxed, std::memory_order_relaxed)) {
  }
}

class BusyGuard final {
public:
  explicit BusyGuard(std::atomic<bool>& active) : active_(active) {
    bool expected = false;
    if (!active_.compare_exchange_strong(expected, true)) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "HTTP 同方向 operation 正在执行");
    }
  }
  ~BusyGuard() noexcept { active_.store(false); }

private:
  std::atomic<bool>& active_;
};

using detail::lowerAscii;
using detail::trimAscii;

void appendCacheIdentityPart(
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

[[nodiscard]] std::string cacheOrigin(std::string_view url) {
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

[[nodiscard]] std::string cacheCredentialIdentity(
    const std::vector<HTTPProviderHeader>& headers,
    const std::vector<HTTPProviderCookie>& cookies,
    const std::vector<HTTPProviderCookie>& jarCookies) {
  std::string result;
  for (const auto& header : headers) {
    const auto name = lowerAscii(header.name);
    if (name == "authorization" || name == "proxy-authorization" || name == "cookie") {
      appendCacheIdentityPart(result, name, header.value);
    }
  }
  const auto appendCookies = [&](const std::vector<HTTPProviderCookie>& list, std::string_view prefix) {
    for (const auto& cookie : list) {
      appendCacheIdentityPart(result, prefix, cookie.name);
      appendCacheIdentityPart(result, "cookie-value", cookie.value);
      appendCacheIdentityPart(result, "cookie-domain", cookie.domain.value_or(""));
      appendCacheIdentityPart(result, "cookie-path", cookie.path.value_or(""));
      appendCacheIdentityPart(result, "cookie-expires", cookie.expiresEpochMs.has_value()
          ? std::to_string(*cookie.expiresEpochMs) : "");
      appendCacheIdentityPart(result, "cookie-secure", cookie.secure.value_or(false) ? "1" : "0");
      appendCacheIdentityPart(result, "cookie-http-only", cookie.httpOnly.value_or(false) ? "1" : "0");
      appendCacheIdentityPart(result, "cookie-same-site", std::to_string(cookie.sameSite.value_or(0)));
    }
  };
  appendCookies(jarCookies, "jar-cookie-name");
  appendCookies(cookies, "cookie-name");
  return result.empty() ? "anonymous" : result;
}

[[nodiscard]] std::string cacheProxyIdentity(const std::optional<HTTPProviderProxy>& proxy) {
  if (!proxy.has_value()) return "direct";
  std::string result = "proxy:" + proxy->url + ";";
  for (const auto& header : proxy->headers) {
    appendCacheIdentityPart(result, lowerAscii(header.name), header.value);
  }
  return result;
}

[[nodiscard]] LibcurlConnectionCacheKey makeHTTPConnectionCacheKey(
    const ofsl::runtime::ContextLease& context,
    std::string_view url,
    const std::vector<HTTPProviderHeader>& headers,
    const std::optional<HTTPProviderProxy>& proxy,
    const std::vector<HTTPProviderCookie>& cookies,
    const std::vector<HTTPProviderCookie>& jarCookies,
    std::string_view tlsIdentity,
    std::string_view routingAndTlsIdentity) {
  const auto origin = cacheOrigin(url);
  const auto schemeEnd = origin.find("://");
  const auto scheme = schemeEnd == std::string::npos ? std::string{} : origin.substr(0U, schemeEnd);
  return {origin,
          cacheCredentialIdentity(headers, cookies, jarCookies),
          cacheProxyIdentity(proxy),
          context.cacheIdentity(),
          scheme == "http" ? "cleartext" : std::string(tlsIdentity),
          std::string(routingAndTlsIdentity)};
}

[[nodiscard]] std::optional<curl_off_t> declaredHTTPContentLength(
    const std::vector<HTTPProviderHeader>& headers) {
  std::optional<curl_off_t> result;
  bool hasTransferEncoding = false;
  for (const auto& header : headers) {
    const auto name = lowerAscii(header.name);
    if (name == "transfer-encoding") {
      hasTransferEncoding = true;
      continue;
    }
    if (name != "content-length") continue;
    const auto value = trimAscii(header.value);
    std::uint64_t parsed = 0U;
    const auto conversion = std::from_chars(value.data(), value.data() + value.size(), parsed);
    if (value.empty() || conversion.ec != std::errc{} || conversion.ptr != value.data() + value.size()
        || parsed > static_cast<std::uint64_t>((std::numeric_limits<curl_off_t>::max)())) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP Content-Length 非法");
    }
    const auto contentLength = static_cast<curl_off_t>(parsed);
    if (result.has_value() && *result != contentLength) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP Content-Length 不一致");
    }
    result = contentLength;
  }
  if (result.has_value() && hasTransferEncoding) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP Content-Length 与 Transfer-Encoding 不可并存");
  }
  return result;
}

[[nodiscard]] bool isDecodedContentEncoding(std::string_view value) {
  const auto coding = lowerAscii(std::string(trimAscii(value)));
  return !coding.empty() && coding != "identity";
}

[[noreturn]] void throwCurlError(CURLcode code) {
  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const char* reason = "libcurl HTTP operation 失败";
  switch (code) {
    case CURLE_OPERATION_TIMEDOUT:
      status = OFSN_ERR_TIMEOUT;
      reason = "libcurl HTTP operation 超时";
      break;
    case CURLE_URL_MALFORMAT:
    case CURLE_UNSUPPORTED_PROTOCOL:
      status = OFSN_ERR_INVALID_ARG;
      reason = "libcurl HTTP URL 或协议非法";
      break;
    case CURLE_OUT_OF_MEMORY:
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      reason = "libcurl HTTP 内存不足";
      break;
    case CURLE_TOO_MANY_REDIRECTS:
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      reason = "libcurl HTTP 重定向次数超限";
      break;
    case CURLE_SEND_FAIL_REWIND:
      status = OFSN_ERR_INVALID_ARG;
      reason = "libcurl HTTP 流式请求体不支持重定向重放";
      break;
    case CURLE_SSL_CACERT_BADFILE:
      status = OFSN_ERR_INVALID_ARG;
      reason = "TLS trust bundle 格式非法";
      break;
    case CURLE_PEER_FAILED_VERIFICATION:
    case CURLE_SSL_CONNECT_ERROR:
    case CURLE_SSL_ISSUER_ERROR:
      status = OFSN_ERR_PERMISSION_DENIED;
      reason = "TLS peer 验证失败";
      break;
    case CURLE_ABORTED_BY_CALLBACK:
      status = OFSN_ERR_NOT_INITIALIZED;
      reason = "HTTP exchange 已取消";
      break;
    default:
      break;
  }
  const auto detail = std::string(reason) + " code=" + std::to_string(static_cast<int>(code))
      + " (" + curl_easy_strerror(code) + ")";
  throw NetworkProviderError(status, detail.c_str());
}

void requireCurl(CURLcode code) {
  if (code != CURLE_OK) throwCurlError(code);
}

[[nodiscard]] bool isRedirectStatus(std::uint16_t status) noexcept {
  // WHY：与 libcurl 8.10.1 http.c 跟随条件保持一致，避免 300 等 3xx 状态行被误判为最终响应。
  return status >= 300U && status < 400U;
}

struct LibcurlHTTPImplementation final {
  std::shared_ptr<LibcurlUvMulti> bridge;
  CURL* easy = nullptr;
  curl_mime* mime = nullptr;
  curl_slist* requestHeaders = nullptr;
  curl_slist* proxyHeaders = nullptr;
  ofsl::runtime::ContextLease context;
  std::string requiredPermission;
  std::string method;
  std::string url;
  std::string initialOrigin;
  std::vector<HTTPProviderHeader> requestHeaderValues;
  std::optional<HTTPProviderProxy> proxy;
  std::vector<HTTPProviderCookie> requestCookies;
  std::shared_ptr<NetworkHTTPCookieJarProvider> cookieJar;
  std::optional<HTTPProviderRange> range;
  std::optional<std::vector<HTTPProviderMultipartFormField>> multipartFields;
  std::optional<std::vector<HTTPProviderMultipartPart>> multipartParts;
  std::string rangeValue;
  ResolvedTLSMaterial trustMaterial;
#include "network_http_tls_setup.inc"
  LibcurlConnectionCacheKey connectionCacheKey;
  std::optional<curl_off_t> declaredContentLength;
  std::deque<std::vector<std::byte>> requestChunks;
  std::vector<std::byte> bufferedPostBody;
  std::size_t requestChunkOffset = 0;
  std::size_t requestQueuedBytes = 0;
  std::uint64_t requestAcceptedBytes = 0U;
  std::size_t requestQueueLimit = CURL_MAX_WRITE_SIZE;
  std::deque<std::vector<std::byte>> responseChunks;
  std::size_t responseChunkOffset = 0;
  std::size_t responseQueuedBytes = 0;
  std::size_t responseQueueLimit = CURL_MAX_WRITE_SIZE;
  std::vector<HTTPProviderHeader> responseHeaders;
  std::vector<HTTPProviderCookie> responseCookies;
  std::shared_ptr<HTTPProgressAtomicState> progressState;
  std::uint32_t timeoutMs = 30000;
  std::uint32_t maxChunkBytes = 1048576;
  bool decompress = true;
  bool followRedirects = false;
  std::uint16_t maxRedirects = 5;
  std::uint16_t redirectsFollowed = 0;
  bool currentResponseHasLocation = false;
  bool initialRequestWasSecure = false;
  bool everCrossOrigin = false;
  bool requestBodyStreaming = false;
  bool requestBodyBuffered = false;
  bool requestBodyReplayable = false;
  bool discardEntityHeaders = false;
  bool transferDeadlineStarted = false;
  std::chrono::steady_clock::time_point transferDeadline{};
  std::uint16_t responseStatus = 0;
  std::string responseVersion = "http1_1";
  CURLcode completionCode = CURLE_OK;
  std::optional<ofsn_status_t> transferErrorStatus;
  std::string transferErrorDetail;
  bool requestEnded = false;
  bool transferStarted = false;
  bool transferCompleted = false;
  bool responseHeadReady = false;
  bool responseBodyWasDecoded = false;
  bool requestPaused = false;
  bool responsePaused = false;
  bool callbackFailed = false;
  std::atomic<bool> transportCancelled{false};
  std::atomic<std::uint64_t> generation{1};
  std::atomic<std::uint64_t> activeGeneration{0};
  std::atomic<bool> transportTerminal{false};
  mutable std::mutex ioMutex;
  std::mutex redirectMutex;

  LibcurlHTTPImplementation(const ofsl::runtime::ContextLease& contextLease,
                            HTTPProviderRequest request,
                            HTTPProviderOpenOptions options,
                            std::string_view permission)
      : context(contextLease),
        requiredPermission(permission),
        method(std::move(request.method)),
        url(std::move(request.url)),
        initialOrigin(cacheOrigin(url)),
        requestHeaderValues(std::move(request.headers)),
        proxy(std::move(options.proxy)),
        requestCookies(std::move(options.cookies)),
        cookieJar(std::move(options.cookieJar)),
        range(std::move(options.range)),
        multipartFields(std::move(options.multipartFields)),
        multipartParts(std::move(options.multipartParts)),
        progressState(std::make_shared<HTTPProgressAtomicState>()),
        timeoutMs(options.timeoutMs),
        maxChunkBytes(options.maxChunkBytes),
        decompress(options.decompress),
        followRedirects(options.followRedirects),
        maxRedirects(options.maxRedirects) {
    const bool secure = url.starts_with("https://");
    initialRequestWasSecure = secure;
    if (!secure && options.trustRef.has_value()) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "cleartext HTTP 不接受 trustRef");
    }
    if (secure) {
      trustMaterial = resolveTLSMaterial(
          context, options.trustRef, OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE);
    }
    const auto trustCacheId = trustMaterial.cacheIdentity();
    initV217TlsAndRouting(options, secure);
    // 支持完整 16 MiB 请求/响应队列硬预算，消除原 1 MiB/4 MiB 截断。
    constexpr std::size_t maximumQueueBytes = 16U * 1024U * 1024U;
    const auto requestedQueueBytes = static_cast<std::size_t>(maxChunkBytes);
    requestQueueLimit = std::clamp(requestedQueueBytes,
                                   static_cast<std::size_t>(CURL_MAX_WRITE_SIZE),
                                   maximumQueueBytes);
    responseQueueLimit = requestQueueLimit;
    std::vector<HTTPProviderCookie> initialJarCookies;
    if (cookieJar) {
      if (cookieJar->isDisposed()) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Cookie Jar 已释放");
      }
      initialJarCookies = cookieJar->listForRequest(url);
    }
    connectionCacheKey = makeHTTPConnectionCacheKey(
        context, url, requestHeaderValues, proxy, requestCookies, initialJarCookies,
        trustCacheId, routingAndTlsIdentity);
    declaredContentLength = declaredHTTPContentLength(requestHeaderValues);
    if (declaredContentLength.has_value()) {
      progressState->uploadTotalBytes.store(
          static_cast<std::int64_t>(*declaredContentLength), std::memory_order_relaxed);
    }
    bridge = acquireRuntimeLibcurlMulti(connectionCacheKey);
    bridge->invoke([this](CURLM*) {
      easy = curl_easy_init();
      if (easy == nullptr) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "libcurl HTTP easy 初始化失败");
      }
      try {
        configureOnLoop();
      } catch (...) {
        if (requestHeaders != nullptr) curl_slist_free_all(requestHeaders);
        if (proxyHeaders != nullptr) curl_slist_free_all(proxyHeaders);
        freeV217CurlResources();
        if (mime != nullptr) {
          (void)curl_easy_setopt(easy, CURLOPT_MIMEPOST, static_cast<curl_mime*>(nullptr));
          curl_mime_free(mime);
          mime = nullptr;
        }
        curl_easy_cleanup(easy);
        easy = nullptr;
        throw;
      }
    });
  }

  LibcurlHTTPImplementation(const LibcurlHTTPImplementation&) = delete;
  LibcurlHTTPImplementation& operator=(const LibcurlHTTPImplementation&) = delete;

  ~LibcurlHTTPImplementation() noexcept {
    abort();
    bridge->remove(easy);
    try {
      bridge->invoke([this](CURLM*) {
        if (requestHeaders != nullptr) curl_slist_free_all(requestHeaders);
        if (proxyHeaders != nullptr) curl_slist_free_all(proxyHeaders);
        freeV217CurlResources();
        if (mime != nullptr) {
          (void)curl_easy_setopt(easy, CURLOPT_MIMEPOST, static_cast<curl_mime*>(nullptr));
          curl_mime_free(mime);
        }
        requestHeaders = nullptr;
        proxyHeaders = nullptr;
        mime = nullptr;
        if (easy != nullptr) curl_easy_cleanup(easy);
        easy = nullptr;
      });
    } catch (...) {
      // runtime 已停止时由其受控清理路径回收附着的 easy；析构不得抛出。
    }
  }

  void configureOnLoop() {
    requireCurl(curl_easy_setopt(easy, CURLOPT_URL, resolvedRoute.effectiveUrl.c_str()));
    requireCurl(curl_easy_setopt(easy, CURLOPT_PROTOCOLS_STR, "http,https"));
    // WHY：重定向由本适配器逐跳授权与解析；禁止 libcurl 在 Core 检查前发起下一跳。
    requireCurl(curl_easy_setopt(easy, CURLOPT_FOLLOWLOCATION, 0L));
    // WHY：不允许 libcurl 自行跨主机转发请求凭据；逐跳代码还会过滤显式敏感头。
    requireCurl(curl_easy_setopt(easy, CURLOPT_UNRESTRICTED_AUTH, 0L));
    configureMethodOnLoop();
    requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_VERIFYPEER, 1L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_SSL_VERIFYHOST, 2L));
    configureProxy();
    configureCookiesForHop(url, false);
    if (range.has_value()) {
      if (range->end.has_value() && *range->end < range->start) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP byte range 非法");
      }
      constexpr auto maximum = static_cast<std::uint64_t>((std::numeric_limits<curl_off_t>::max)());
      if (range->start > maximum || (range->end.has_value() && *range->end > maximum)) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP byte range 超出 libcurl 范围");
      }
      rangeValue = std::to_string(range->start) + "-";
      if (range->end.has_value()) rangeValue += std::to_string(*range->end);
      requireCurl(curl_easy_setopt(easy, CURLOPT_RANGE, rangeValue.c_str()));
    }
    if (decompress) {
      requireCurl(curl_easy_setopt(easy, CURLOPT_ACCEPT_ENCODING, ""));
    } else {
      requireCurl(curl_easy_setopt(easy, CURLOPT_ACCEPT_ENCODING, static_cast<char*>(nullptr)));
    }
    requireCurl(curl_easy_setopt(easy, CURLOPT_NOSIGNAL, 1L));
    applyV217CurlOptionsOnLoop();
    requireCurl(curl_easy_setopt(easy, CURLOPT_CONNECTTIMEOUT_MS,
                                 boundedLibcurlTimeoutMs(timeoutMs)));
    requireCurl(curl_easy_setopt(easy, CURLOPT_TIMEOUT_MS,
                                 boundedLibcurlTimeoutMs(timeoutMs)));
    requireCurl(curl_easy_setopt(easy, CURLOPT_EXPECT_100_TIMEOUT_MS, 0L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_NOPROGRESS, 0L));
    requireCurl(curl_easy_setopt(easy, CURLOPT_XFERINFOFUNCTION, &LibcurlHTTPImplementation::onProgress));
    requireCurl(curl_easy_setopt(easy, CURLOPT_XFERINFODATA, this));
    requireCurl(curl_easy_setopt(easy, CURLOPT_READFUNCTION, &LibcurlHTTPImplementation::onRead));
    requireCurl(curl_easy_setopt(easy, CURLOPT_READDATA, this));
    requireCurl(curl_easy_setopt(easy, CURLOPT_WRITEFUNCTION, &LibcurlHTTPImplementation::onBody));
    requireCurl(curl_easy_setopt(easy, CURLOPT_WRITEDATA, this));
    requireCurl(curl_easy_setopt(easy, CURLOPT_HEADERFUNCTION, &LibcurlHTTPImplementation::onHeader));
    requireCurl(curl_easy_setopt(easy, CURLOPT_HEADERDATA, this));
    configureRequestHeadersOnLoop(false);
  }

  #include "network_http_request_setup.inc"

  void start(bool streaming, bool useBufferedPost = false) {
    {
      std::lock_guard lock(ioMutex);
      if (transferStarted) return;
      requestBodyStreaming = streaming;
      requestBodyBuffered = useBufferedPost;
      requestBodyReplayable = multipartFields.has_value() || multipartParts.has_value()
          || useBufferedPost || requestAcceptedBytes == 0U;
      transferDeadline = std::chrono::steady_clock::now()
          + std::chrono::milliseconds(timeoutMs);
      transferDeadlineStarted = true;
    }
    bridge->invoke([this](CURLM*) {
      configureRequestBodyOnLoop();
      std::lock_guard lock(ioMutex);
      activeGeneration.store(generation.load());
      transportTerminal.store(false);
      transferCompleted = false;
      completionCode = CURLE_OK;
      transferErrorStatus.reset();
      transferErrorDetail.clear();
      transferStarted = true;
    });
    bridge->add(easy);
  }

  void resumeUpload() {
    bridge->invoke([this](CURLM*) {
      int pauseMask = CURLPAUSE_CONT;
      {
        std::lock_guard lock(ioMutex);
        if (responsePaused) pauseMask |= CURLPAUSE_RECV;
      }
      if (!transportCancelled.load()) requireCurl(curl_easy_pause(easy, pauseMask));
    });
    // WHY：解除上传暂停不会产生新的 socket 事件，必须主动驱动 multi 继续请求已排队的 body。
    bridge->action(CURL_SOCKET_TIMEOUT, 0);
  }

  void resumeResponse() {
    bridge->invoke([this](CURLM*) {
      int pauseMask = CURLPAUSE_CONT;
      {
        std::lock_guard lock(ioMutex);
        if (requestPaused) pauseMask |= CURLPAUSE_SEND;
      }
      if (!transportCancelled.load()) requireCurl(curl_easy_pause(easy, pauseMask));
    });
    // WHY：解除响应暂停同样需要一次 timeout action，避免依赖不会到来的后续网络事件。
    bridge->action(CURL_SOCKET_TIMEOUT, 0);
  }

  void abort() noexcept {
    // 先置原子取消标志并唤醒等待者，再持 redirectMutex 从 multi 移除句柄。
    transportCancelled.store(true);
    (void)generation.fetch_add(1U);
    transportTerminal.store(true);
    bridge->wakeup();
    std::lock_guard redirectLock(redirectMutex);
    bridge->remove(easy);
  }

  [[nodiscard]] bool acceptsCallbacks() const noexcept {
    return !transportCancelled.load() && !transportTerminal.load()
        && activeGeneration.load() == generation.load();
  }

  #include "network_http_redirect_methods.inc"

  void throwIfFailed() {
    collectCompletion();
    std::lock_guard lock(ioMutex);
    if (transferErrorStatus.has_value()) {
      throw NetworkProviderError(*transferErrorStatus, transferErrorDetail.c_str());
    }
    if (callbackFailed) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "libcurl HTTP callback 处理失败");
    }
    if (transferCompleted && completionCode != CURLE_OK && !transportCancelled.load()) {
      translateV217CurlFailure();
      throwCurlError(completionCode);
    }
  }

  [[nodiscard]] bool hasReadableBody() const {
    std::lock_guard lock(ioMutex);
    return !responseChunks.empty();
  }

  [[nodiscard]] bool responseHeadReadyOrCompleted() const {
    std::lock_guard lock(ioMutex);
    return responseHeadReady || transferCompleted;
  }
};

void deleteLibcurlHTTPImplementation(void* value) {
  delete static_cast<LibcurlHTTPImplementation*>(value);
}

[[nodiscard]] LibcurlHTTPImplementation& implementation(
    const std::unique_ptr<void, void (*)(void*)>& value) {
  if (!value) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已释放");
  return *static_cast<LibcurlHTTPImplementation*>(value.get());
}

#include "network_http_cookie_jar.inc"

NetworkHTTPExchangeProvider::NetworkHTTPExchangeProvider(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::unique_ptr<void, void (*)(void*)> implementation,
    std::shared_ptr<HTTPProgressAtomicState> progressState)
    : provider_(std::move(provider)),
      implementation_(std::move(implementation)),
      progressState_(std::move(progressState)) {
  if (!provider_ || !implementation_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange Provider 初始化失败");
  }
  if (!progressState_) {
    progressState_ = std::make_shared<HTTPProgressAtomicState>();
  }
  interruptHandle_.store(reinterpret_cast<std::intptr_t>(implementation_.get()));
}

NetworkHTTPExchangeProvider::~NetworkHTTPExchangeProvider() noexcept { dispose(); }

void NetworkHTTPExchangeProvider::assertActive() const {
  if (disposed_.load() || !provider_ || !implementation_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已释放");
  }
  if (cancelled_.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已取消");
  }
}

std::uint64_t NetworkHTTPExchangeProvider::write(
    std::span<const std::byte> chunk,
    bool end,
    std::optional<std::uint32_t> timeoutMs) {
  BusyGuard busy(writeActive_);
  std::lock_guard lifecycleLock(lifecycleMutex_);
  assertActive();
  auto& value = implementation(implementation_);
  const auto effectiveTimeout = timeoutMs.value_or(value.timeoutMs);
  if (effectiveTimeout == 0U) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "HTTP write timeoutMs=0 不等待");
  }
  std::size_t accepted = 0U;
  bool start = false;
  bool streaming = false;
  bool useBufferedPost = false;
  bool resume = false;
  {
    std::lock_guard ioLock(value.ioMutex);
    if (value.requestEnded) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP request body 已结束");
    }
    if ((value.multipartFields.has_value() || value.multipartParts.has_value()) && !chunk.empty()) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP multipart 不接受额外 raw body");
    }
    const auto available = value.requestQueueLimit - value.requestQueuedBytes;
    if (chunk.size() > available) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP request body 队列已满");
    }
    constexpr auto maximum = (std::numeric_limits<std::uint64_t>::max)();
    if (chunk.size() > maximum - value.requestAcceptedBytes) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP request body 长度超限");
    }
    const auto nextAcceptedBytes = value.requestAcceptedBytes + static_cast<std::uint64_t>(chunk.size());
    if (value.declaredContentLength.has_value()
        && (nextAcceptedBytes > static_cast<std::uint64_t>(*value.declaredContentLength)
            || (end && nextAcceptedBytes != static_cast<std::uint64_t>(*value.declaredContentLength)))) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP request body 与 Content-Length 不一致");
    }
    accepted = chunk.size();
    const bool hasMultipart = value.multipartFields.has_value() || value.multipartParts.has_value();
    useBufferedPost = !hasMultipart && !value.transferStarted && end
        && value.followRedirects && value.method == "POST";
    if (value.transferStarted && accepted != 0U && !hasMultipart) {
      value.requestBodyReplayable = false;
    }
    if (useBufferedPost) {
      value.bufferedPostBody.assign(chunk.begin(), chunk.end());
    } else if (!chunk.empty()) {
      std::vector<std::byte> copied(accepted);
      std::copy_n(chunk.begin(), static_cast<std::ptrdiff_t>(accepted), copied.begin());
      value.requestQueuedBytes += copied.size();
      value.requestChunks.push_back(std::move(copied));
    }
    value.requestAcceptedBytes = nextAcceptedBytes;
    if (end) {
      value.requestEnded = true;
      if (value.progressState && !hasMultipart
          && nextAcceptedBytes <= static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
        value.progressState->uploadTotalBytes.store(
            static_cast<std::int64_t>(nextAcceptedBytes), std::memory_order_relaxed);
      }
    }
    start = !value.transferStarted;
    // WHY：未结束流或确有 body 时才启用上传；空 body 的 GET 必须保持普通请求语义。
    streaming = !hasMultipart && !useBufferedPost && (!end || !chunk.empty());
    resume = value.transferStarted && value.requestPaused
        && (accepted != 0U || value.requestEnded);
    if (resume) value.requestPaused = false;
  }
  if (cancelled_.load() || disposed_.load()) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已取消");
  }
  if (start) value.start(streaming, useBufferedPost);
  if (resume) value.resumeUpload();
  return static_cast<std::uint64_t>(accepted);
}

HTTPProviderChunk NetworkHTTPExchangeProvider::read(
    std::uint32_t maxBytes,
    std::optional<std::uint32_t> timeoutMs) {
  BusyGuard busy(readActive_);
  std::lock_guard lifecycleLock(lifecycleMutex_);
  assertActive();
  auto& value = implementation(implementation_);
  {
    std::lock_guard ioLock(value.ioMutex);
    if (!value.requestEnded || !value.transferStarted) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "HTTP request body 尚未结束");
    }
  }
  const auto effectiveTimeout = timeoutMs.value_or(value.timeoutMs);
  if (maxBytes == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP read maxBytes=0 非法");
  }
  if (effectiveTimeout == 0U) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "HTTP read timeoutMs=0 不等待");
  }
  const auto validate = [this] { assertActive(); };
  value.bridge->waitUntil(
      [&value] {
        value.throwIfFailed();
        return value.hasReadableBody() || value.transferCompleted;
      },
      effectiveTimeout, validate);
  value.throwIfFailed();
  HTTPProviderChunk result;
  bool resume = false;
  {
    std::lock_guard ioLock(value.ioMutex);
    if (value.responseChunks.empty()) return {{}, true};
    auto& source = value.responseChunks.front();
    const auto available = source.size() - value.responseChunkOffset;
    const auto requested = static_cast<std::size_t>(maxBytes);
    const auto count = available < requested ? available : requested;
    std::vector<std::byte> data(count);
    std::copy_n(source.begin() + static_cast<std::ptrdiff_t>(value.responseChunkOffset), count, data.begin());
    value.responseChunkOffset += count;
    value.responseQueuedBytes -= count;
    if (value.responseChunkOffset == source.size()) {
      value.responseChunks.pop_front();
      value.responseChunkOffset = 0U;
    }
    resume = value.responsePaused
        && value.responseQueuedBytes <= value.responseQueueLimit - CURL_MAX_WRITE_SIZE;
    if (resume) value.responsePaused = false;
    result = {std::move(data), value.responseChunks.empty() && value.transferCompleted};
  }
  if (resume) value.resumeResponse();
  if (resume) responseResumeCountForTest.fetch_add(1U, std::memory_order_relaxed);
  return result;
}

HTTPProviderResponseHead NetworkHTTPExchangeProvider::info() const {
  std::lock_guard lifecycleLock(lifecycleMutex_);
  assertActive();
  auto& value = implementation(implementation_);
  {
    std::lock_guard ioLock(value.ioMutex);
    if (!value.requestEnded || !value.transferStarted) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "HTTP response head 尚未就绪");
    }
  }
  const auto validate = [this] { assertActive(); };
  value.bridge->waitUntil(
      [&value] {
        value.throwIfFailed();
        return value.responseHeadReadyOrCompleted();
      },
      value.timeoutMs, validate);
  value.throwIfFailed();
  HTTPProviderResponseHead result;
  {
    std::lock_guard ioLock(value.ioMutex);
    if (!value.responseHeadReady) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "HTTP response head 缺失");
    }
    auto responseHeaders = value.responseHeaders;
    if (value.decompress && value.responseBodyWasDecoded) {
      // WHY：libcurl 已交付解压 body，压缩前 metadata 会误导公开消费者。
      std::erase_if(responseHeaders, [](const HTTPProviderHeader& header) {
        const auto name = lowerAscii(header.name);
        return name == "content-encoding" || name == "content-length";
      });
    }
    result = {value.responseStatus, value.responseVersion, std::move(responseHeaders),
              value.responseCookies, provider_->identity()};
  }
  return result;
}

HTTPProviderProgress NetworkHTTPExchangeProvider::progress() const {
  assertActive();
  HTTPProviderProgress result;
  if (!progressState_) return result;
  result.uploadedBytes = progressState_->uploadedBytes.load(std::memory_order_relaxed);
  const auto uploadTotal = progressState_->uploadTotalBytes.load(std::memory_order_relaxed);
  if (uploadTotal >= 0) result.uploadTotalBytes = static_cast<std::uint64_t>(uploadTotal);
  result.downloadedBytes = progressState_->downloadedBytes.load(std::memory_order_relaxed);
  const auto downloadTotal = progressState_->downloadTotalBytes.load(std::memory_order_relaxed);
  if (downloadTotal >= 0) result.downloadTotalBytes = static_cast<std::uint64_t>(downloadTotal);
  result.done = progressState_->done.load(std::memory_order_acquire);
  return result;
}

NetworkProviderIdentity NetworkHTTPExchangeProvider::identity() const {
  std::lock_guard lifecycleLock(lifecycleMutex_);
  assertActive();
  return provider_->identity();
}

NetworkHTTPProviderTestObservation networkHTTPProviderTestObservationForTest() noexcept {
  return {
      responsePauseCountForTest.load(std::memory_order_relaxed),
      responseResumeCountForTest.load(std::memory_order_relaxed),
      responseQueuePeakBytesForTest.load(std::memory_order_relaxed)};
}

void NetworkHTTPExchangeProvider::interruptTransport() noexcept {
  std::lock_guard lock(interruptMutex_);
  const auto raw = interruptHandle_.load();
  if (raw == -1) return;
  auto* value = reinterpret_cast<LibcurlHTTPImplementation*>(raw);
  value->abort();
}

void NetworkHTTPExchangeProvider::cancel() noexcept {
  if (cancelled_.exchange(true)) return;
  interruptTransport();
}

void NetworkHTTPExchangeProvider::dispose() noexcept {
  if (disposed_.exchange(true)) return;
  cancelled_.store(true);
  interruptTransport();
  std::scoped_lock locks(lifecycleMutex_, interruptMutex_);
  interruptHandle_.store(-1);
  implementation_.reset();
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkHTTPExchangeProvider> openNativeHTTP(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const HTTPProviderRequest& request,
    const HTTPProviderOpenOptions& options,
    std::string_view requiredPermission) {
  if (requested != NetworkProviderMode::Auto && requested != NetworkProviderMode::Native) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native HTTP 不支持请求的 Provider mode");
  }
  if (request.method.empty() || request.url.empty() || options.timeoutMs == 0U || options.maxChunkBytes == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native HTTP 请求参数非法");
  }
  const NetworkProviderAuthorization authorization{
      {std::string(requiredPermission)}, {NetworkProviderMode::Native}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(
      NetworkUnitId::HTTP, NetworkPlatform::Native, requested, authorization);
  const NetworkProviderFactory factory;
  auto provider = factory.create(NetworkUnitId::HTTP, context, decision);
  auto value = std::make_unique<LibcurlHTTPImplementation>(
      context, request, options, requiredPermission);
  auto progressState = value->progressState;
  std::unique_ptr<void, void (*)(void*)> opaque(value.release(), deleteLibcurlHTTPImplementation);
  return std::make_unique<NetworkHTTPExchangeProvider>(
      std::move(provider), std::move(opaque), std::move(progressState));
}

}  // namespace ofsl::network::pal

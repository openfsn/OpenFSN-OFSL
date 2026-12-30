#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_PROVIDER_HPP_

// HTTP Provider 负责跨平台请求传输与 exchange 生命周期。

#include "network_provider.hpp"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network::pal {

class NetworkHTTPCookieJarProvider;

struct HTTPProviderHeader final {
  std::string name;
  std::string value;
};

struct HTTPProviderRequest final {
  std::string method;
  std::string url;
  std::vector<HTTPProviderHeader> headers;
};

struct HTTPProviderProxy final {
  std::string url;
  std::vector<HTTPProviderHeader> headers;
};

struct HTTPProviderCookie final {
  std::string name;
  std::string value;
  std::optional<std::string> domain;
  std::optional<std::string> path;
  std::optional<std::int64_t> expiresEpochMs;
  std::optional<bool> secure;
  std::optional<bool> httpOnly;
  std::optional<std::int32_t> sameSite;
};

struct HTTPProviderRange final {
  std::uint64_t start = 0;
  std::optional<std::uint64_t> end;
};

struct HTTPProviderMultipartFormField final {
  std::string name;
  std::optional<std::string> filename;
  std::optional<std::string> contentType;
  std::vector<std::byte> data;
};

struct HTTPProviderMultipartPart final {
  std::vector<HTTPProviderHeader> headers;
  std::vector<std::byte> data;
};

struct HTTPProviderProgress final {
  std::uint64_t uploadedBytes = 0;
  std::optional<std::uint64_t> uploadTotalBytes;
  std::uint64_t downloadedBytes = 0;
  std::optional<std::uint64_t> downloadTotalBytes;
  bool done = false;
};

// WHY：进度快照独立于 lifecycleMutex_ 与 ioMutex，保证 read() 阻塞期间 progress() 零锁卡死。
struct HTTPProgressAtomicState final {
  std::atomic<std::uint64_t> uploadedBytes{0};
  std::atomic<std::int64_t> uploadTotalBytes{-1};
  std::atomic<std::uint64_t> downloadedBytes{0};
  std::atomic<std::int64_t> downloadTotalBytes{-1};
  std::atomic<bool> done{false};
};

enum class HTTPProviderVersionPreference : std::int32_t {
  Auto = 1,
  HTTP1_1 = 2,
  HTTP2 = 3,
  HTTP3 = 4,
};

struct HTTPProviderOpenOptions final {
  std::uint32_t timeoutMs = 30000;
  std::uint32_t maxChunkBytes = 1048576;
  bool decompress = true;
  std::optional<HTTPProviderProxy> proxy;
  std::vector<HTTPProviderCookie> cookies;
  std::optional<std::string> trustRef;
  bool followRedirects = false;
  std::uint16_t maxRedirects = 5;
  std::optional<HTTPProviderRange> range;
  std::optional<std::vector<HTTPProviderMultipartFormField>> multipartFields;
  std::optional<std::vector<HTTPProviderMultipartPart>> multipartParts;
  std::shared_ptr<NetworkHTTPCookieJarProvider> cookieJar;
  HTTPProviderVersionPreference httpVersion = HTTPProviderVersionPreference::Auto;
  std::optional<std::string> clientCertificateRef;
  std::optional<std::string> clientPrivateKeyRef;
  std::optional<std::string> pinnedCertSha256Hex;
  std::optional<std::string> pinnedSpkiSha256Base64;
  std::optional<std::string> connectAddress;
  std::optional<std::string> sniHostname;
  bool rejectPrivateIp = true;
  std::optional<std::string> udsPath;
};

struct HTTPProviderResponseHead final {
  std::uint16_t status = 0;
  std::string version;
  std::vector<HTTPProviderHeader> headers;
  std::vector<HTTPProviderCookie> setCookies;
  NetworkProviderIdentity provider;
};

struct HTTPProviderChunk final {
  std::vector<std::byte> data;
  bool end = false;
};

class NetworkHTTPExchangeProvider final {
public:
  NetworkHTTPExchangeProvider(
      std::unique_ptr<NetworkUnitProvider> provider,
      std::unique_ptr<void, void (*)(void*)> implementation,
      std::shared_ptr<HTTPProgressAtomicState> progressState = nullptr);
  NetworkHTTPExchangeProvider(const NetworkHTTPExchangeProvider&) = delete;
  NetworkHTTPExchangeProvider& operator=(const NetworkHTTPExchangeProvider&) = delete;
  ~NetworkHTTPExchangeProvider() noexcept;

  [[nodiscard]] std::uint64_t write(
      std::span<const std::byte> chunk,
      bool end,
      std::optional<std::uint32_t> timeoutMs = std::nullopt);
  [[nodiscard]] HTTPProviderChunk read(
      std::uint32_t maxBytes,
      std::optional<std::uint32_t> timeoutMs = std::nullopt);
  [[nodiscard]] HTTPProviderResponseHead info() const;
  [[nodiscard]] HTTPProviderProgress progress() const;
  [[nodiscard]] NetworkProviderIdentity identity() const;
  void cancel() noexcept;
  void dispose() noexcept;

private:
  struct Impl;
  void assertActive() const;
  void interruptTransport() noexcept;

  std::unique_ptr<NetworkUnitProvider> provider_;
  std::unique_ptr<void, void (*)(void*)> implementation_;
  std::shared_ptr<HTTPProgressAtomicState> progressState_;
  std::atomic<bool> disposed_{false};
  std::atomic<bool> cancelled_{false};
  std::atomic<bool> readActive_{false};
  std::atomic<bool> writeActive_{false};
  // WHY：中断信号必须独立于生命周期锁，才能唤醒正在阻塞的 I/O。
  std::atomic<std::intptr_t> interruptHandle_{-1};
  std::mutex interruptMutex_;
  mutable std::mutex lifecycleMutex_;
};

class NetworkHTTPCookieJarProvider final {
public:
  NetworkHTTPCookieJarProvider();
  NetworkHTTPCookieJarProvider(const NetworkHTTPCookieJarProvider&) = delete;
  NetworkHTTPCookieJarProvider& operator=(const NetworkHTTPCookieJarProvider&) = delete;
  ~NetworkHTTPCookieJarProvider() noexcept;

  void set(std::string_view url, HTTPProviderCookie cookie);
  void ingestResponseCookies(std::string_view url,
                             const std::vector<HTTPProviderCookie>& setCookies);
  [[nodiscard]] std::vector<HTTPProviderCookie> list(std::string_view url) const;
  [[nodiscard]] std::vector<HTTPProviderCookie> listForRequest(std::string_view url) const;
  void clear();
  void dispose() noexcept;
  [[nodiscard]] bool isDisposed() const noexcept;

private:
  [[nodiscard]] std::vector<HTTPProviderCookie> listInternal(
      std::string_view url,
      bool includeHttpOnly) const;
  struct Impl;
  std::unique_ptr<Impl> implementation_;
  mutable std::mutex mutex_;
};

[[nodiscard]] std::unique_ptr<NetworkHTTPExchangeProvider> openNativeHTTP(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const HTTPProviderRequest& request,
    const HTTPProviderOpenOptions& options,
    std::string_view requiredPermission = "network.http.open");

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_PROVIDER_HPP_

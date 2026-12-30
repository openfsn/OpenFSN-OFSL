// @aiep ofsl-network-v2-7-native-provider-migration-plan#feature/provider-integration
// @aiep ofsl-network-v2-7-native-provider-migration-plan#feature/public-api-compat
// @aiep ofsl-network-v2-7-native-provider-migration-plan#feature/libuv-transport
// @aiep ofsl-network-v2-7-native-provider-migration-plan#feature/libcurl-client
#include "network_dns_provider.hpp"
#include "network_http_provider.hpp"
#include "network_server_provider.hpp"
#include "network_tcp_provider.hpp"
#include "network_tls_socket.hpp"
#include "network_udp_provider.hpp"
#include "network_websocket_provider.hpp"

#include <utility>

namespace ofsl::network::pal {
namespace {

[[noreturn]] void throwStandardWebUnsupported() {
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Standard Web 不支持本机 Native Network Provider");
}

}  // namespace

NetworkDNSProvider::NetworkDNSProvider(std::unique_ptr<NetworkUnitProvider> provider)
    : provider_(std::move(provider)) {
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "DNS Provider 不能为空");
}

NetworkDNSProvider::~NetworkDNSProvider() noexcept { dispose(); }

void NetworkDNSProvider::assertActive() const {
  if (disposed_ || !provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "DNS Provider 已释放");
}

std::vector<DNSProviderAddress> NetworkDNSProvider::resolve(const DNSProviderQuery& query) {
  (void)query;
  throwStandardWebUnsupported();
}

std::vector<DNSRecord> NetworkDNSProvider::resolveRecords(const DNSProviderQuery& query, std::int32_t type) {
  (void)query;
  (void)type;
  throwStandardWebUnsupported();
}

NetworkProviderIdentity NetworkDNSProvider::identity() const {
  assertActive();
  return provider_->identity();
}

void NetworkDNSProvider::dispose() noexcept {
  if (disposed_) return;
  disposed_ = true;
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkDNSProvider> createNativeDNSProvider(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested) {
  (void)context;
  (void)requested;
  throwStandardWebUnsupported();
}

void TCPOperationControl::cancel() noexcept { cancelled_.store(true); }

bool TCPOperationControl::cancelled() const noexcept { return cancelled_.load(); }

struct NetworkTCPSocketProvider::Impl final {
  bool disposed = false;
};

NetworkTCPSocketProvider::NetworkTCPSocketProvider(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::uintptr_t nativeSocket)
    : provider_(std::move(provider)), impl_(std::make_unique<Impl>()) {
  (void)nativeSocket;
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP Provider 不能为空");
}

NetworkTCPSocketProvider::~NetworkTCPSocketProvider() noexcept { dispose(); }

void NetworkTCPSocketProvider::assertActive() const {
  if (!impl_ || impl_->disposed || !provider_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "TCP socket 已释放");
  }
}

std::vector<std::byte> NetworkTCPSocketProvider::read(
    std::uint32_t maxBytes,
    std::uint32_t timeoutMs,
    const TCPOperationControl* control) {
  (void)maxBytes;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

std::uint64_t NetworkTCPSocketProvider::write(
    std::span<const std::byte> data,
    std::uint32_t timeoutMs,
    const TCPOperationControl* control) {
  (void)data;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

TCPProviderSocketInfo NetworkTCPSocketProvider::info() const {
  throwStandardWebUnsupported();
}

void NetworkTCPSocketProvider::configure(std::optional<bool> noDelay, std::optional<std::uint32_t> keepAliveMs) {
  (void)noDelay;
  (void)keepAliveMs;
  throwStandardWebUnsupported();
}

NetworkProviderIdentity NetworkTCPSocketProvider::identity() const {
  assertActive();
  return provider_->identity();
}

void NetworkTCPSocketProvider::dispose() noexcept {
  if (!impl_ || impl_->disposed) return;
  impl_->disposed = true;
  if (provider_) provider_->dispose();
}

void registerLocalTCPProfile(
    const ofsl::runtime::ContextLease& context,
    std::string_view id,
    std::string_view endpoint) {
  (void)context;
  (void)id;
  (void)endpoint;
  throwStandardWebUnsupported();
}

std::unique_ptr<NetworkTCPSocketProvider> connectLocalTCP(
    const ofsl::runtime::ContextLease& context,
    std::string_view id,
    std::uint32_t timeoutMs) {
  (void)context;
  (void)id;
  (void)timeoutMs;
  throwStandardWebUnsupported();
}

std::unique_ptr<NetworkTCPSocketProvider> connectNativeTCP(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const TCPProviderEndpoint& endpoint,
    const TCPProviderConnectOptions& options,
    const TCPOperationControl* control) {
  (void)context;
  (void)requested;
  (void)endpoint;
  (void)options;
  (void)control;
  throwStandardWebUnsupported();
}

NetworkUDPProvider::NetworkUDPProvider(std::unique_ptr<NetworkUnitProvider> provider,
                                       UDPProviderEndpoint endpoint,
                                       bool reuseAddress,
                                       bool broadcast)
    : provider_(std::move(provider)), local_(std::move(endpoint)), broadcast_(broadcast) {
  (void)reuseAddress;
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 不能为空");
}

NetworkUDPProvider::~NetworkUDPProvider() noexcept { dispose(); }

void NetworkUDPProvider::assertActive() const {
  if (disposed_.load() || !provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "UDP Provider 已释放");
}

UDPProviderEndpoint NetworkUDPProvider::localEndpoint() const {
  assertActive();
  return local_;
}

NetworkProviderIdentity NetworkUDPProvider::identity() const {
  assertActive();
  return provider_->identity();
}

UDPProviderDatagram NetworkUDPProvider::receive(std::uint32_t maxBytes, std::uint32_t timeoutMs) {
  (void)maxBytes;
  (void)timeoutMs;
  throwStandardWebUnsupported();
}

std::uint64_t NetworkUDPProvider::send(const UDPProviderEndpoint& peer,
                                       const std::vector<std::byte>& payload,
                                       std::uint32_t timeoutMs) {
  (void)peer;
  (void)payload;
  (void)timeoutMs;
  throwStandardWebUnsupported();
}

void NetworkUDPProvider::multicast(const UDPProviderEndpoint* group,
                                   const UDPProviderEndpoint* interfaceAddress,
                                   bool join,
                                   const MulticastSettings& settings) {
  (void)group;
  (void)interfaceAddress;
  (void)join;
  (void)settings;
  throwStandardWebUnsupported();
}

void NetworkUDPProvider::dispose() noexcept {
  if (disposed_.exchange(true)) return;
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkUDPProvider> createNativeUDPProvider(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    UDPProviderEndpoint endpoint,
    bool reuseAddress,
    bool broadcast) {
  (void)context;
  (void)requested;
  (void)endpoint;
  (void)reuseAddress;
  (void)broadcast;
  throwStandardWebUnsupported();
}

NetworkHTTPExchangeProvider::NetworkHTTPExchangeProvider(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::unique_ptr<void, void (*)(void*)> implementation,
    std::shared_ptr<HTTPProgressAtomicState> progressState)
    : provider_(std::move(provider)), implementation_(std::move(implementation)),
      progressState_(std::move(progressState)) {
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP Provider 不能为空");
}

NetworkHTTPExchangeProvider::~NetworkHTTPExchangeProvider() noexcept { dispose(); }

void NetworkHTTPExchangeProvider::assertActive() const {
  if (disposed_.load() || !provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已释放");
}

void NetworkHTTPExchangeProvider::interruptTransport() noexcept {}

std::uint64_t NetworkHTTPExchangeProvider::write(
    std::span<const std::byte> chunk,
    bool end,
    std::optional<std::uint32_t> timeoutMs) {
  (void)chunk;
  (void)end;
  (void)timeoutMs;
  throwStandardWebUnsupported();
}

HTTPProviderChunk NetworkHTTPExchangeProvider::read(
    std::uint32_t maxBytes,
    std::optional<std::uint32_t> timeoutMs) {
  (void)maxBytes;
  (void)timeoutMs;
  throwStandardWebUnsupported();
}

HTTPProviderResponseHead NetworkHTTPExchangeProvider::info() const {
  throwStandardWebUnsupported();
}

HTTPProviderProgress NetworkHTTPExchangeProvider::progress() const {
  throwStandardWebUnsupported();
}

NetworkProviderIdentity NetworkHTTPExchangeProvider::identity() const {
  assertActive();
  return provider_->identity();
}

void NetworkHTTPExchangeProvider::cancel() noexcept {
  cancelled_.store(true);
  interruptTransport();
}

void NetworkHTTPExchangeProvider::dispose() noexcept {
  if (disposed_.exchange(true)) return;
  cancel();
  implementation_.reset();
  if (provider_) provider_->dispose();
}

struct NetworkHTTPCookieJarProvider::Impl final {
  bool disposed = false;
};

NetworkHTTPCookieJarProvider::NetworkHTTPCookieJarProvider()
    : implementation_(std::make_unique<Impl>()) {}

NetworkHTTPCookieJarProvider::~NetworkHTTPCookieJarProvider() noexcept = default;

void NetworkHTTPCookieJarProvider::set(std::string_view url, HTTPProviderCookie cookie) {
  (void)url;
  (void)cookie;
  throwStandardWebUnsupported();
}

void NetworkHTTPCookieJarProvider::ingestResponseCookies(
    std::string_view url,
    const std::vector<HTTPProviderCookie>& setCookies) {
  (void)url;
  (void)setCookies;
  throwStandardWebUnsupported();
}

std::vector<HTTPProviderCookie> NetworkHTTPCookieJarProvider::list(std::string_view url) const {
  (void)url;
  throwStandardWebUnsupported();
}

void NetworkHTTPCookieJarProvider::clear() {
  throwStandardWebUnsupported();
}

void NetworkHTTPCookieJarProvider::dispose() noexcept {
  if (implementation_) implementation_->disposed = true;
}

bool NetworkHTTPCookieJarProvider::isDisposed() const noexcept {
  return !implementation_ || implementation_->disposed;
}

std::unique_ptr<NetworkHTTPExchangeProvider> openNativeHTTP(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const HTTPProviderRequest& request,
    const HTTPProviderOpenOptions& options,
    std::string_view requiredPermission) {
  (void)context;
  (void)requested;
  (void)request;
  (void)options;
  (void)requiredPermission;
  throwStandardWebUnsupported();
}

#ifndef _WIN32
struct NetworkTLSSocket::Impl final {};

NetworkTLSSocket::NetworkTLSSocket(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}

NetworkTLSSocket::~NetworkTLSSocket() noexcept = default;

std::unique_ptr<NetworkTLSSocket> NetworkTLSSocket::connect(
    int socketValue,
    std::string_view host,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck operationCheck,
    void* operationContext) {
  (void)socketValue;
  (void)host;
  (void)timeoutMs;
  (void)operationCheck;
  (void)operationContext;
  throwStandardWebUnsupported();
}

std::size_t NetworkTLSSocket::read(
    std::span<std::byte> output,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck operationCheck,
    void* operationContext) {
  (void)output;
  (void)timeoutMs;
  (void)operationCheck;
  (void)operationContext;
  throwStandardWebUnsupported();
}

void NetworkTLSSocket::writeAll(
    std::span<const std::byte> input,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck operationCheck,
    void* operationContext) {
  (void)input;
  (void)timeoutMs;
  (void)operationCheck;
  (void)operationContext;
  throwStandardWebUnsupported();
}

void NetworkTLSSocket::closeNotify() noexcept {}
#endif

void WebSocketOperationControl::cancel() noexcept { cancelled_.store(true); }

bool WebSocketOperationControl::cancelled() const noexcept { return cancelled_.load(); }

struct NetworkWebSocketProvider::Impl final {
  bool disposed = false;
};

NetworkWebSocketProvider::NetworkWebSocketProvider(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::uintptr_t nativeSocket,
    std::string url,
    std::optional<std::string> subprotocol,
    std::vector<std::byte> pendingInput
#ifndef _WIN32
    , std::unique_ptr<NetworkTLSSocket> tls
#endif
    )
    : provider_(std::move(provider)), impl_(std::make_unique<Impl>()), url_(std::move(url)),
      subprotocol_(std::move(subprotocol)) {
  (void)nativeSocket;
  (void)pendingInput;
#ifndef _WIN32
  (void)tls;
#endif
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket Provider 不能为空");
}

NetworkWebSocketProvider::~NetworkWebSocketProvider() noexcept { dispose(); }

void NetworkWebSocketProvider::assertActive() const {
  if (!impl_ || impl_->disposed || !provider_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已释放");
  }
}

WebSocketProviderFrame NetworkWebSocketProvider::readFrame(
    std::uint64_t maxPayloadBytes,
    std::uint32_t timeoutMs,
    const WebSocketOperationControl* control) {
  (void)maxPayloadBytes;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

void NetworkWebSocketProvider::sendFrame(
    WebSocketFrameOpcode opcode,
    bool final,
    std::span<const std::byte> payload,
    std::uint32_t timeoutMs,
    const WebSocketOperationControl* control) {
  (void)opcode;
  (void)final;
  (void)payload;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

NetworkProviderIdentity NetworkWebSocketProvider::identity() const {
  assertActive();
  return provider_->identity();
}

const std::string& NetworkWebSocketProvider::url() const noexcept { return url_; }

const std::optional<std::string>& NetworkWebSocketProvider::subprotocol() const noexcept {
  return subprotocol_;
}

void NetworkWebSocketProvider::interruptPending() noexcept {}

void NetworkWebSocketProvider::dispose() noexcept {
  if (!impl_ || impl_->disposed) return;
  impl_->disposed = true;
  interruptPending();
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkWebSocketProvider> connectNativeWebSocket(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const std::string& url,
    const WebSocketProviderConnectOptions& options,
    const WebSocketOperationControl* control) {
  (void)context;
  (void)requested;
  (void)url;
  (void)options;
  (void)control;
  throwStandardWebUnsupported();
}

void ServerOperationControl::cancel() noexcept { cancelled_.store(true); }

bool ServerOperationControl::cancelled() const noexcept { return cancelled_.load(); }

struct NetworkServerProviderSession::Impl final {
  bool disposed = false;
};

NetworkServerProviderSession::NetworkServerProviderSession(
    std::uintptr_t nativeSocket,
    ServerProviderEndpoint local,
    ServerProviderEndpoint peer,
    NetworkProviderIdentity identity)
    : impl_(std::make_unique<Impl>()), local_(std::move(local)), peer_(std::move(peer)),
      identity_(std::move(identity)) {
  (void)nativeSocket;
}

NetworkServerProviderSession::NetworkServerProviderSession(
    std::shared_ptr<NativeServerBridgeSession> bridge,
    ServerProviderEndpoint local,
    ServerProviderEndpoint peer,
    NetworkProviderIdentity identity)
    : impl_(std::make_unique<Impl>()), local_(std::move(local)), peer_(std::move(peer)),
      identity_(std::move(identity)) {
  (void)bridge;
}

NetworkServerProviderSession::~NetworkServerProviderSession() noexcept { dispose(); }

void NetworkServerProviderSession::assertActive() const {
  if (!impl_ || impl_->disposed) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
}

std::vector<std::byte> NetworkServerProviderSession::readSome(
    std::uint32_t maxBytes,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  (void)maxBytes;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

void NetworkServerProviderSession::writeAll(
    std::span<const std::byte> data,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  (void)data;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

bool NetworkServerProviderSession::ownsProtocolParsing() const noexcept { return false; }

ServerProviderProtocolEvent NetworkServerProviderSession::readProtocolEvent(
    std::uint32_t maxBytes,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  (void)maxBytes;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

void NetworkServerProviderSession::writeHTTPResponse(
    ServerProviderHTTPResponse response,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  (void)response;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

void NetworkServerProviderSession::writeWebSocket(
    bool text,
    std::span<const std::byte> data,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  (void)text;
  (void)data;
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

void NetworkServerProviderSession::closeWebSocket(std::span<const std::byte> payload) noexcept {
  (void)payload;
}

ServerProviderSessionInfo NetworkServerProviderSession::info() const {
  assertActive();
  return {local_, peer_, identity_};
}

void NetworkServerProviderSession::interruptPending() noexcept {}

void NetworkServerProviderSession::releaseKeepAlive() noexcept { dispose(); }

void NetworkServerProviderSession::shutdownTransport() noexcept { interruptPending(); }

ServerProviderProtocol NetworkServerProviderSession::negotiatedProtocol() const noexcept {
  return ServerProviderProtocol::TCP;
}

void NetworkServerProviderSession::dispose() noexcept {
  if (!impl_ || impl_->disposed) return;
  impl_->disposed = true;
  interruptPending();
}

struct NetworkServerProviderListener::Impl final {
  bool disposed = false;
};

NetworkServerProviderListener::NetworkServerProviderListener(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::uintptr_t nativeSocket,
    ServerProviderEndpoint endpoint)
    : provider_(std::move(provider)), impl_(std::make_unique<Impl>()), endpoint_(std::move(endpoint)) {
  (void)nativeSocket;
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server Provider 不能为空");
}

NetworkServerProviderListener::NetworkServerProviderListener(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::shared_ptr<NativeServerBridgeListener> bridge,
    ServerProviderEndpoint endpoint)
    : provider_(std::move(provider)), impl_(std::make_unique<Impl>()), endpoint_(std::move(endpoint)) {
  (void)bridge;
  if (!provider_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server Provider 不能为空");
}

NetworkServerProviderListener::~NetworkServerProviderListener() noexcept { dispose(); }

void NetworkServerProviderListener::assertActive() const {
  if (!impl_ || impl_->disposed || !provider_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
}

std::unique_ptr<NetworkServerProviderSession> NetworkServerProviderListener::accept(
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  (void)timeoutMs;
  (void)control;
  throwStandardWebUnsupported();
}

ServerProviderEndpoint NetworkServerProviderListener::endpoint() const {
  assertActive();
  return endpoint_;
}

NetworkProviderIdentity NetworkServerProviderListener::identity() const {
  assertActive();
  return provider_->identity();
}

void NetworkServerProviderListener::drain(std::uint32_t timeoutMs) {
  (void)timeoutMs;
  throwStandardWebUnsupported();
}

void NetworkServerProviderListener::dispose() noexcept {
  if (!impl_ || impl_->disposed) return;
  impl_->disposed = true;
  if (provider_) provider_->dispose();
}

void registerHostStaticProfileRoot(std::string profileId, std::string rootDirectory) {
  (void)profileId;
  (void)rootDirectory;
  throwStandardWebUnsupported();
}

void unregisterHostStaticProfileRoot(std::string_view profileId) noexcept {
  (void)profileId;
}

std::string canonicalizeHostStaticProfileRoot(std::string_view rootDirectory) {
  (void)rootDirectory;
  throwStandardWebUnsupported();
}

ServerProviderStaticAsset readStaticProfileAssetFromRoot(
    std::string_view canonicalRoot,
    std::string_view requestPath,
    std::size_t maxBytes) {
  (void)canonicalRoot;
  (void)requestPath;
  (void)maxBytes;
  throwStandardWebUnsupported();
}

ServerProviderStaticAsset readHostStaticProfileAsset(
    std::string_view profileId,
    std::string_view requestPath,
    std::size_t maxBytes) {
  (void)profileId;
  (void)requestPath;
  (void)maxBytes;
  throwStandardWebUnsupported();
}

std::unique_ptr<NetworkServerProviderListener> listenNativeServer(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const ServerProviderEndpoint& endpoint,
    std::uint32_t backlog,
    ServerProviderProtocol protocol,
    std::uint64_t maximumFrameBytes,
    std::uint32_t idleTimeoutMs,
    ServerProviderTLSOptions tls,
    std::optional<std::string> udsPath,
    ServerProviderLimits limits) {
  (void)context;
  (void)requested;
  (void)endpoint;
  (void)backlog;
  (void)protocol;
  (void)maximumFrameBytes;
  (void)idleTimeoutMs;
  (void)tls;
  (void)udsPath;
  (void)limits;
  throwStandardWebUnsupported();
}

}  // namespace ofsl::network::pal

// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 统一单事件循环 Network Server PAL Listener（承接并替换旧 CivetWeb 服务端）：管理监听套接字、accept 接入、ALPN 配置、mTLS 上下文与优雅排空。

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#endif

#include "network_unified_server_internal.hpp"

#include <openssl/rand.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <system_error>
#include <utility>

namespace ofsl::network::pal {

void setNativeUnifiedServerTestHook(NativeUnifiedServerTestHook hook) noexcept {
  unified_detail::gTestHook.store(hook, std::memory_order_release);
}

#include "network_unified_server_static.inc"

namespace unified_detail {
namespace {

void onUdpAllocate(uv_handle_t*, std::size_t suggested, uv_buf_t* buf) noexcept {
  try {
    const auto cap = (std::max<std::size_t>)(suggested == 0U ? 4096U : suggested, 4096U);
    auto* mem = new (std::nothrow) char[cap];
    *buf = uv_buf_init(mem, mem != nullptr ? static_cast<unsigned int>(cap) : 0U);
  } catch (...) {
    if (buf != nullptr) *buf = uv_buf_init(nullptr, 0U);
  }
}

int alpnSelectTcpCallback(
    SSL*,
    const unsigned char** out,
    unsigned char* outlen,
    const unsigned char* in,
    unsigned int inlen,
    void* arg) noexcept {
  try {
    const auto* listener = static_cast<const UnifiedListenerState*>(arg);
    if (listener == nullptr || listener->configuredAlpn.empty()) return SSL_TLSEXT_ERR_NOACK;
    for (const auto& allowed : listener->configuredAlpn) {
      std::size_t off = 0U;
      while (off < inlen) {
        const auto len = static_cast<std::size_t>(in[off]);
        ++off;
        if (off + len > inlen) break;
        if (len == allowed.size() && std::memcmp(in + off, allowed.data(), len) == 0) {
          *out = in + off;
          *outlen = static_cast<unsigned char>(len);
          return SSL_TLSEXT_ERR_OK;
        }
        off += len;
      }
    }
  } catch (...) {}
  return SSL_TLSEXT_ERR_NOACK;
}

int alpnSelectQuicCallback(
    SSL*,
    const unsigned char** out,
    unsigned char* outlen,
    const unsigned char* in,
    unsigned int inlen,
    void*) noexcept {
  try {
    std::size_t off = 0U;
    while (off < inlen) {
      const auto len = static_cast<std::size_t>(in[off]);
      ++off;
      if (off + len > inlen) break;
      if (len == 2U && std::memcmp(in + off, "h3", 2U) == 0) {
        *out = in + off;
        *outlen = 2U;
        return SSL_TLSEXT_ERR_OK;
      }
      off += len;
    }
  } catch (...) {}
  return SSL_TLSEXT_ERR_ALERT_FATAL;
}

void onListenerStreamConnection(uv_stream_t* serverStream, int status) noexcept {
  try {
    if (serverStream == nullptr || serverStream->data == nullptr || status < 0) return;
    const auto listener = static_cast<UnifiedListenerState*>(serverStream->data)->shared_from_this();
    if (listener->stopping.load() || listener->draining.load() || listener->acceptStopped.load()) {
      return;
    }
    const bool isPipe = listener->udsPath.has_value();
    auto handle = std::make_unique<UnifiedTcpOrPipeHandle>();
    handle->isPipe = isPipe;
    const int initRc = isPipe
        ? uv_pipe_init(listener->loop, &handle->pipe, 0)
        : uv_tcp_init(listener->loop, &handle->tcp);
    if (initRc != 0) return;
    handle->initialized = true;

    if (uv_accept(serverStream, handle->stream()) != 0) {
      closeHandleWithKeepAliveOnLoop(
          listener, handle->handle(),
          std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(handle)), {});
      return;
    }

    ServerProviderEndpoint localEp = listener->endpoint;
    ServerProviderEndpoint peerEp = listener->endpoint;
    if (!isPipe) {
      sockaddr_storage localAddr{};
      sockaddr_storage peerAddr{};
      int localLen = sizeof(localAddr);
      int peerLen = sizeof(peerAddr);
      if (uv_tcp_getsockname(&handle->tcp, reinterpret_cast<sockaddr*>(&localAddr), &localLen) != 0
          || uv_tcp_getpeername(&handle->tcp, reinterpret_cast<sockaddr*>(&peerAddr), &peerLen) != 0) {
        closeHandleWithKeepAliveOnLoop(
            listener, handle->handle(),
            std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(handle)), {});
        return;
      }
      try {
        localEp = endpointFromSockaddr(reinterpret_cast<const sockaddr*>(&localAddr), localLen);
        peerEp = endpointFromSockaddr(reinterpret_cast<const sockaddr*>(&peerAddr), peerLen);
      } catch (...) {
        closeHandleWithKeepAliveOnLoop(
            listener, handle->handle(),
            std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(handle)), {});
        return;
      }
    }

    const bool isHttpCapable = listener->protocol == ServerProviderProtocol::HTTP
        || listener->protocol == ServerProviderProtocol::HTTP2
        || listener->protocol == ServerProviderProtocol::WebSocket;
    bool overLimit = false;
    {
      std::lock_guard lock(listener->mutex);
      if (listener->stopping.load() || listener->draining.load()) {
        closeHandleWithKeepAliveOnLoop(
            listener, handle->handle(),
            std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(handle)), {});
        return;
      }
      if (listener->activeCapacityCountLocked() >= listener->limits.maxSessions) {
        overLimit = true;
      }
    }
    if (overLimit && !isHttpCapable) {
      closeHandleWithKeepAliveOnLoop(
          listener, handle->handle(),
          std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(handle)), {});
      return;
    }

    const auto initialMode = (overLimit || isHttpCapable)
        ? SessionMode::Http1
        : SessionMode::RawStream;
    auto session = std::make_shared<UnifiedSessionState>(initialMode);
    session->listener = listener;
    session->local = std::move(localEp);
    session->peer = std::move(peerEp);
    session->effectiveProtocol = listener->protocol;
    session->overLimitRejectOnly = overLimit;
    session->transport = std::move(handle);
    session->transport->stream()->data = session.get();

    if (listener->tls.terminate) {
      session->tlsEnabled = true;
      session->ssl = SSL_new(listener->tcpSslCtx);
      session->rbio = BIO_new(BIO_s_mem());
      session->wbio = BIO_new(BIO_s_mem());
      if (session->ssl == nullptr || session->rbio == nullptr || session->wbio == nullptr) {
        if (session->ssl != nullptr) SSL_free(session->ssl);
        if (session->rbio != nullptr) BIO_free(session->rbio);
        if (session->wbio != nullptr) BIO_free(session->wbio);
        session->ssl = nullptr;
        session->rbio = nullptr;
        session->wbio = nullptr;
        closeSessionTransportOnLoop(session, false);
        return;
      }
      SSL_set_bio(session->ssl, session->rbio, session->wbio);
      SSL_set_accept_state(session->ssl);
    }

    if (!overLimit) {
      std::lock_guard lock(listener->mutex);
      if (listener->stopping.load() || listener->draining.load()
          || listener->activeCapacityCountLocked() >= listener->limits.maxSessions) {
        closeSessionTransportOnLoop(session, false);
        return;
      }
      listener->reservedSessions.insert(session.get());
      listener->liveSessions.emplace(session.get(), session);
      session->capacityReserved = true;
    } else {
      std::lock_guard lock(listener->mutex);
      if (listener->stopping.load() || listener->draining.load()) {
        closeSessionTransportOnLoop(session, false);
        return;
      }
      listener->rejectingSessions.emplace(session.get(), session);
    }

    if (uv_timer_init(listener->loop, &session->phaseTimer) == 0) {
      session->phaseTimer.data = session.get();
      session->phaseTimerInitialized = true;
    }

    if (session->tlsEnabled) {
      armSessionTimerOnLoop(session, TimeoutPhase::TlsHandshake, listener->limits.acceptTimeoutMs);
    } else if (overLimit) {
      initHttp1SessionOnLoop(session);
    } else if (isHttpCapable) {
      if (listener->protocol != ServerProviderProtocol::HTTP2) {
        initHttp1SessionOnLoop(session);
      } else {
        armSessionTimerOnLoop(session, TimeoutPhase::HttpHeader, listener->limits.headerTimeoutMs);
      }
    } else {
      if (!listener->enqueue(session)) {
        closeSessionTransportOnLoop(session, false);
        return;
      }
    }

    resumeSessionReadOnLoop(session);
    if (!session->transport || !session->transport->readActive) {
      closeSessionTransportOnLoop(session, true);
    }
  } catch (...) {}
}

void onListenerUdpRecv(
    uv_udp_t* handle,
    ssize_t nread,
    const uv_buf_t* buf,
    const sockaddr* addr,
    unsigned) noexcept {
  try {
    std::unique_ptr<char[]> guard(buf != nullptr ? buf->base : nullptr);
    if (nread <= 0 || addr == nullptr || handle == nullptr || handle->data == nullptr) return;
    const auto listener = static_cast<UnifiedListenerState*>(handle->data)->shared_from_this();
    if (listener->stopping.load()) return;
    const int remoteLen = addr->sa_family == AF_INET
        ? static_cast<int>(sizeof(sockaddr_in))
        : static_cast<int>(sizeof(sockaddr_in6));
    handleQuicUdpDatagramOnLoop(
        listener, addr, remoteLen,
        reinterpret_cast<const std::uint8_t*>(guard.get()),
        static_cast<std::size_t>(nread));
  } catch (...) {}
}

#if !defined(_WIN32)
void cleanupStaleUnixSocketIfSafe(std::string_view udsPath) {
  std::error_code ec;
  const auto st = std::filesystem::symlink_status(udsPath, ec);
  if (ec || st.type() == std::filesystem::file_type::not_found) return;
  if (st.type() != std::filesystem::file_type::socket)
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDS 路径非 socket");
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  if (udsPath.size() >= sizeof(addr.sun_path))
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "UDS 路径超长");
  std::memcpy(addr.sun_path, udsPath.data(), udsPath.size());
  // 非阻塞 AF_UNIX connect 探测，零临时 uv_loop_t。
#if defined(SOCK_NONBLOCK) && defined(SOCK_CLOEXEC)
  int fd = ::socket(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
#else
  int fd = ::socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd >= 0) {
    const int d = ::fcntl(fd, F_GETFD, 0), l = ::fcntl(fd, F_GETFL, 0);
    if (d < 0 || l < 0 || ::fcntl(fd, F_SETFD, d | FD_CLOEXEC) < 0 || ::fcntl(fd, F_SETFL, l | O_NONBLOCK) < 0) { ::close(fd); fd = -1; }
  }
#endif
  if (fd < 0) throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "UDS socket 失败");
  struct Guard { int v; ~Guard() noexcept { if (v >= 0) ::close(v); } } g{fd};
  int rc;
  do { rc = ::connect(fd, reinterpret_cast<const sockaddr*>(&addr), sizeof(addr)); } while (rc < 0 && errno == EINTR);
  if (rc < 0 && errno == ECONNREFUSED) { std::filesystem::remove(udsPath, ec); return; }
  if (rc < 0 && errno == ENOENT) return;
  throw NetworkProviderError(OFSN_ERR_BUSY, "UDS 路径被占用");
}
#endif

}  // namespace

void throwLibuvError(int status, const char* operation) {
  switch (status) {
    case UV_ETIMEDOUT: throw NetworkProviderError(OFSN_ERR_TIMEOUT, operation);
    case UV_ECANCELED:
    case UV_EAGAIN:
    case UV_EBUSY: throw NetworkProviderError(OFSN_ERR_BUSY, operation);
    case UV_ENOBUFS:
    case UV_ENOMEM:
    case UV_EMFILE:
    case UV_ENFILE: throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, operation);
    case UV_EINVAL:
    case UV_EAFNOSUPPORT:
    case UV_EADDRNOTAVAIL: throw NetworkProviderError(OFSN_ERR_INVALID_ARG, operation);
    case UV_EACCES:
    case UV_EADDRINUSE:
    case UV_EPERM: throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, operation);
    case UV_EBADF:
    case UV_ENOTSOCK:
    case UV_EPIPE:
    case UV_ECONNRESET:
    case UV_ENOTCONN:
    case UV_ESHUTDOWN: throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, operation);
    default: throw NetworkProviderError(OFSN_ERR_INTERNAL, operation);
  }
}

ServerProviderEndpoint endpointFromSockaddr(const sockaddr* value, int length) {
  std::array<char, INET6_ADDRSTRLEN> text{};
  if (value == nullptr || length <= 0) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native Server endpoint 缺失");
  }
  if (value->sa_family == AF_INET) {
    const auto* ipv4 = reinterpret_cast<const sockaddr_in*>(value);
    if (uv_ip4_name(ipv4, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native Server IPv4 endpoint 格式化失败");
    }
    return {ServerProviderAddressFamily::IPv4, text.data(), std::nullopt, ntohs(ipv4->sin_port)};
  }
  if (value->sa_family == AF_INET6) {
    const auto* ipv6 = reinterpret_cast<const sockaddr_in6*>(value);
    if (uv_ip6_name(ipv6, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native Server IPv6 endpoint 格式化失败");
    }
    const auto scope = ipv6->sin6_scope_id == 0U
        ? std::nullopt : std::optional<std::uint32_t>(ipv6->sin6_scope_id);
    return {ServerProviderAddressFamily::IPv6, text.data(), scope, ntohs(ipv6->sin6_port)};
  }
  throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native Server endpoint address family 非法");
}

void validateServerEndpointScope(const ServerProviderEndpoint& endpoint) {
  if (endpoint.family != ServerProviderAddressFamily::IPv4
      && endpoint.family != ServerProviderAddressFamily::IPv6) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native Server endpoint address family 非法");
  }
  if (endpoint.address.find('%') != std::string::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native Server endpoint 不接受内嵌 scope");
  }
  if (endpoint.family == ServerProviderAddressFamily::IPv4 && endpoint.scopeId) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native Server IPv4 endpoint 不得设置 scopeId");
  }
}

UnifiedListenerState::~UnifiedListenerState() noexcept {
  stopAllNow();
  if (tcpSslCtx != nullptr) {
    SSL_CTX_free(tcpSslCtx);
    tcpSslCtx = nullptr;
  }
  if (quicSslCtx != nullptr) {
    SSL_CTX_free(quicSslCtx);
    quicSslCtx = nullptr;
  }
}

bool UnifiedListenerState::enqueue(const std::shared_ptr<UnifiedSessionState>& session) {
  std::lock_guard lock(mutex);
  if (stopping.load() || draining.load()) return false;
  if (pending.size() >= limits.maxSessions) return false;
  {
    std::lock_guard slock(session->mutex);
    if (session->disposed.load(std::memory_order_acquire)
        || session->transportClosed.load(std::memory_order_acquire)) {
      return false;
    }
    if (session->accepted) {
      session->changed.notify_all();
      return true;
    }
    if (session->queuedInPending) {
      changed.notify_all();
      return true;
    }
    session->queuedInPending = true;
  }
  pending.push_back(session);
  changed.notify_all();
  return true;
}

void UnifiedListenerState::releaseCapacity(UnifiedSessionState* session) noexcept {
  std::shared_ptr<UnifiedSessionState> droppedLive;
  std::shared_ptr<UnifiedSessionState> droppedReject;
  {
    std::lock_guard lock(mutex);
    reservedSessions.erase(session);
    if (const auto it = liveSessions.find(session); it != liveSessions.end()) {
      droppedLive = std::move(it->second);
      liveSessions.erase(it);
    }
    if (const auto it = rejectingSessions.find(session); it != rejectingSessions.end()) {
      droppedReject = std::move(it->second);
      rejectingSessions.erase(it);
    }
    changed.notify_all();
  }
}

void UnifiedListenerState::releaseSseReservation(UnifiedSessionState& session) noexcept {
  std::lock_guard llock(mutex);
  std::lock_guard slock(session.mutex);
  if (session.sseStreamReserved) {
    session.sseStreamReserved = false;
    if (activeSseStreams > 0U) --activeSseStreams;
  }
}

std::shared_ptr<UnifiedSessionState> UnifiedListenerState::dequeue(
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  const auto deadline = makeNetworkOperationDeadline(timeoutMs);
  for (;;) {
    if (waitCancelled(control)) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "Server accept 已取消");
    }
    {
      std::lock_guard lock(mutex);
      if (!pending.empty()) {
        auto session = std::move(pending.front());
        pending.pop_front();
        {
          std::lock_guard slock(session->mutex);
          session->queuedInPending = false;
          session->accepted = true;
          session->tcpListenerOwner = shared_from_this();
          session->changed.notify_all();
        }
        return session;
      }
      if (stopping.load() || draining.load()) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
      }
    }
    if (remainingNetworkOperationTimeoutMs(deadline) == 0U) {
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Server accept 超时");
    }
    std::unique_lock lock(mutex);
    changed.wait_for(lock, std::chrono::milliseconds(1));
  }
}

void UnifiedListenerState::drainAndStop(std::uint32_t timeoutMs) noexcept {
  draining.store(true);
  acceptStopped.store(true);
  {
    std::lock_guard lock(mutex);
    changed.notify_all();
  }
  auto self = shared_from_this();
  if (runtime) {
    try {
      runtime->invokeCleanup([self](uv_loop_t&) {
        if (self->streamListener && self->streamListener->initialized
            && !self->streamListener->closing) {
          self->streamListener->closing = true;
          auto holder = std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(self->streamListener));
          auto* h = holder->handle();
          closeHandleWithKeepAliveOnLoop(self, h, std::move(holder), {});
        }
        std::vector<std::shared_ptr<UnifiedSessionState>> idleKeepAlives;
        {
          std::lock_guard lock(self->mutex);
          for (const auto& [_, s] : self->liveSessions) {
            if (s) {
              std::lock_guard slock(s->mutex);
              if (s->mode == SessionMode::Http1 && !s->responseInFlight && !s->sseActive
                  && !s->accepted && !s->queuedInPending && s->events.empty()
                  && s->requestsOnConnection > 0U && s->timerPhase == TimeoutPhase::KeepAliveIdle) {
                idleKeepAlives.push_back(s);
              }
            }
          }
        }
        for (const auto& s : idleKeepAlives) {
          closeSessionTransportOnLoop(s, true);
        }
        drainIdleH2ConnectionsOnLoop(self);
        drainIdleH3ConnectionsOnLoop(self);
      });
    } catch (...) {}
  }

  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  {
    std::unique_lock lock(mutex);
    (void)changed.wait_until(lock, deadline, [this] {
      return activeCapacityCountLocked() == 0U && inFlightStreams == 0U;
    });
  }
  stopAllNow();
}

void UnifiedListenerState::stopAllNow(bool forceCloseAccepted) noexcept {
  if (stopping.exchange(true)) return;
  draining.store(true);
  acceptStopped.store(true);
  std::vector<std::shared_ptr<UnifiedSessionState>> sessionsToClose;
  {
    std::lock_guard lock(mutex);
    changed.notify_all();
    for (const auto& s : pending) {
      if (s) sessionsToClose.push_back(s);
    }
    pending.clear();
    for (const auto& [_, s] : liveSessions) {
      if (!s) continue;
      if (forceCloseAccepted) {
        sessionsToClose.push_back(s);
      } else {
        std::lock_guard slock(s->mutex);
        if (!s->accepted) sessionsToClose.push_back(s);
      }
    }
    for (const auto& [_, s] : rejectingSessions) {
      if (s) sessionsToClose.push_back(s);
    }
    liveSessions.clear();
    rejectingSessions.clear();
    reservedSessions.clear();
  }
  if (runtime) {
    auto self = weak_from_this().lock();
    try {
      runtime->invokeCleanup([this, self, &sessionsToClose](uv_loop_t&) {
        if (streamListener && streamListener->initialized && !streamListener->closing) {
          streamListener->closing = true;
          auto holder = std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(streamListener));
          auto* h = holder->handle();
          closeHandleWithKeepAliveOnLoop(self, h, std::move(holder), {});
        }
        if (udpListener != nullptr && udpInitialized && !udpClosing) {
          udpClosing = true;
          (void)uv_udp_recv_stop(udpListener);
          auto* udp = udpListener;
          udpListener = nullptr;
          udpInitialized = false;
          closeHandleOnLoop(self, reinterpret_cast<uv_handle_t*>(udp), [udp] { delete udp; });
        }
        for (const auto& s : sessionsToClose) {
          std::lock_guard slock(s->mutex);
          s->disposed.store(true, std::memory_order_release);
          s->changed.notify_all();
        }
        for (const auto& s : sessionsToClose) {
          closeSessionTransportOnLoop(s, false);
        }
        if (self) {
          auto h2Copy = h2Conns;
          for (const auto& c : h2Copy) closeH2ConnectionOnLoop(c);
          h2Conns.clear();
          closeAllH3ConnectionsOnLoop(self);
        }
      });
    } catch (...) {}
    if (!runtime->isLoopThread()) {
      std::unique_lock lock(cleanupMutex);
      cleanupChanged.wait(lock, [this] {
        return pendingLoopHandles == 0U && pendingHookWorkers == 0U;
      });
    }
  }
}

}  // namespace unified_detail

using namespace unified_detail;

struct NetworkServerProviderListener::Impl final {
  explicit Impl(std::shared_ptr<UnifiedListenerState> l) : bridge(std::move(l)) {}
  std::shared_ptr<UnifiedListenerState> bridge;
  std::atomic<bool> disposed{false};
};

NetworkServerProviderListener::NetworkServerProviderListener(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::uintptr_t,
    ServerProviderEndpoint endpoint)
    : provider_(std::move(provider)), impl_(std::make_unique<Impl>(nullptr)), endpoint_(std::move(endpoint)) {
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Unified Server 仅接受受管 listener");
}

NetworkServerProviderListener::NetworkServerProviderListener(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::shared_ptr<NativeServerBridgeListener> bridge,
    ServerProviderEndpoint endpoint)
    : provider_(std::move(provider)),
      impl_(std::make_unique<Impl>(std::static_pointer_cast<UnifiedListenerState>(
          std::shared_ptr<void>(std::move(bridge))))),
      endpoint_(std::move(endpoint)) {
  if (!provider_ || !impl_->bridge) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server Provider 不能为空");
  }
}

NetworkServerProviderListener::~NetworkServerProviderListener() noexcept { dispose(); }

void NetworkServerProviderListener::assertActive() const {
  if (!impl_ || !impl_->bridge || impl_->disposed.load() || !provider_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
}

std::unique_ptr<NetworkServerProviderSession> NetworkServerProviderListener::accept(
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  assertActive();
  auto session = impl_->bridge->dequeue(timeoutMs, control);
  auto local = session->local;
  auto peer = session->peer;
  return std::make_unique<NetworkServerProviderSession>(
      std::static_pointer_cast<NativeServerBridgeSession>(std::shared_ptr<void>(session)),
      std::move(local), std::move(peer), provider_->identity());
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
  assertActive();
  impl_->disposed.store(true);
  impl_->bridge->drainAndStop(timeoutMs);
  if (provider_) provider_->dispose();
}

void NetworkServerProviderListener::dispose() noexcept {
  if (!impl_ || !impl_->bridge || impl_->disposed.exchange(true)) return;
  impl_->bridge->stopAllNow(false);
  if (provider_) provider_->dispose();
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
  if (requested != NetworkProviderMode::Auto && requested != NetworkProviderMode::Native) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native Server 不支持请求的 Provider mode");
  }
  if (backlog == 0U || limits.maxSessions == 0U || maximumFrameBytes == 0U || idleTimeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Native Server limits 非法");
  }
  if (backlog > OFSN_LIMIT_SERVER_MAX_SESSIONS_HARD_MAX
      || limits.maxSessions > OFSN_LIMIT_SERVER_MAX_SESSIONS_HARD_MAX) {
    throw NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "Native Server backlog/maxSessions 超过硬顶 8192");
  }
  // 禁止 backlog 直接覆写突破硬顶或默认夹紧配置。
  limits.maxSessions = (std::min<std::uint32_t>)(limits.maxSessions, backlog);
  limits.maxFrameBytes = maximumFrameBytes;
  limits.idleTimeoutMs = idleTimeoutMs;
  if (udsPath.has_value()) {
    validateUdsPath(*udsPath);
  } else {
    validateServerEndpointScope(endpoint);
  }
  if (protocol == ServerProviderProtocol::HTTP3 && !tls.terminate) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP/3 必须启用 TLS Terminate");
  }

  const NetworkProviderAuthorization authorization{
      {"network.server.listen"}, {NetworkProviderMode::Native}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(
      NetworkUnitId::Server, NetworkPlatform::Native, requested, authorization);
  const NetworkProviderFactory factory;
  auto provider = factory.create(NetworkUnitId::Server, context, decision);
  auto listener = std::make_shared<UnifiedListenerState>(protocol, endpoint, limits, tls, udsPath);
  listener->providerIdentity = provider->identity();

  if (tls.terminate) {
    auto certMat = resolveTLSMaterial(context, tls.certificateRef, OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE);
    auto keyMat = resolveTLSMaterial(context, tls.privateKeyRef, OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY);
    validateTLSCertificatePrivateKeyPair(certMat.bytes(), keyMat.bytes());
    ResolvedTLSMaterial clientTrustMat;
    if (tls.clientTrustRef.has_value()) {
      clientTrustMat = resolveTLSMaterial(
          context, tls.clientTrustRef, OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE);
    }

    if (!tls.alpnProtocols.empty()) {
      listener->configuredAlpn = tls.alpnProtocols;
    } else if (protocol == ServerProviderProtocol::HTTP2) {
      listener->configuredAlpn = {"h2", "http/1.1"};
    } else if (protocol == ServerProviderProtocol::HTTP) {
      listener->configuredAlpn = tls.enableHttp2
          ? std::vector<std::string>{"h2", "http/1.1"}
          : std::vector<std::string>{"http/1.1"};
    } else if (protocol == ServerProviderProtocol::WebSocket) {
      listener->configuredAlpn = {"http/1.1"};
    }

    const bool needTcpTls = protocol != ServerProviderProtocol::HTTP3;
    const bool needQuicTls = protocol == ServerProviderProtocol::HTTP3 || tls.enableHttp3;
    if (needTcpTls) {
      listener->tcpSslCtx = SSL_CTX_new(TLS_method());
      if (listener->tcpSslCtx == nullptr) {
        certMat.clear();
        keyMat.clear();
        clientTrustMat.clear();
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Server SSL_CTX 创建失败");
      }
      configureSslCtxTlsBaseline(listener->tcpSslCtx, tls.requireClientCert);
      configureSslCtxIdentity(listener->tcpSslCtx, certMat.bytes(), keyMat.bytes());
      if (clientTrustMat.explicitMaterial() || tls.requireClientCert) {
        configureSslCtxClientAuth(listener->tcpSslCtx, clientTrustMat.bytes(), tls.requireClientCert);
      }
      if (!listener->configuredAlpn.empty()) {
        SSL_CTX_set_alpn_select_cb(listener->tcpSslCtx, alpnSelectTcpCallback, listener.get());
      }
    }
    if (needQuicTls) {
      listener->quicSslCtx = SSL_CTX_new(TLS_method());
      if (listener->quicSslCtx == nullptr
          || ngtcp2_crypto_boringssl_configure_server_context(listener->quicSslCtx) != 0) {
        certMat.clear();
        keyMat.clear();
        clientTrustMat.clear();
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP/3 QUIC SSL_CTX 创建失败");
      }
      configureSslCtxIdentity(listener->quicSslCtx, certMat.bytes(), keyMat.bytes());
      if (clientTrustMat.explicitMaterial() || tls.requireClientCert) {
        configureSslCtxClientAuth(listener->quicSslCtx, clientTrustMat.bytes(), tls.requireClientCert);
      }
      SSL_CTX_set_alpn_select_cb(listener->quicSslCtx, alpnSelectQuicCallback, listener.get());
      (void)RAND_bytes(listener->retrySecret.data(), static_cast<int>(listener->retrySecret.size()));
    }
    certMat.clear();
    keyMat.clear();
    clientTrustMat.clear();
  }

  listener->runtime = std::make_unique<NetworkNativeRuntime::Lease>(networkNativeRuntime().acquire());
  const bool needStream = protocol != ServerProviderProtocol::HTTP3;
  const bool needQuic = protocol == ServerProviderProtocol::HTTP3 || (tls.terminate && tls.enableHttp3);
  const auto maxBacklog = static_cast<std::uint32_t>((std::numeric_limits<int>::max)());
  const int boundedBacklog = static_cast<int>(backlog < maxBacklog ? backlog : maxBacklog);

  try {
    listener->endpoint = listener->runtime->invoke([&](uv_loop_t& loop) -> ServerProviderEndpoint {
      listener->loop = &loop;
      ServerProviderEndpoint bound = endpoint;

      if (needStream) {
        listener->streamListener = std::make_unique<UnifiedTcpOrPipeHandle>();
        listener->streamListener->isPipe = udsPath.has_value();
        listener->streamListener->stream()->data = listener.get();
        if (udsPath.has_value()) {
          if (const int st = uv_pipe_init(&loop, &listener->streamListener->pipe, 0); st != 0) {
            throwLibuvError(st, "libuv UDS listener 初始化失败");
          }
          listener->streamListener->initialized = true;
#if !defined(_WIN32)
          cleanupStaleUnixSocketIfSafe(*udsPath);
#endif
          if (const int st = uv_pipe_bind2(&listener->streamListener->pipe,
                  udsPath->data(), udsPath->size(), UV_PIPE_NO_TRUNCATE); st != 0) {
            if (st == UV_EADDRINUSE) {
              throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "libuv UDS 路径已被占用");
            }
            throwLibuvError(st, "libuv UDS listener bind 失败");
          }
          if (const int st = uv_listen(listener->streamListener->stream(),
                  boundedBacklog, onListenerStreamConnection); st != 0) {
            if (st == UV_EADDRINUSE) {
              throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "libuv UDS 路径已被占用");
            }
            throwLibuvError(st, "libuv UDS listener listen 失败");
          }
        } else {
          if (const int st = uv_tcp_init(&loop, &listener->streamListener->tcp); st != 0) {
            throwLibuvError(st, "libuv Server listener 初始化失败");
          }
          listener->streamListener->initialized = true;
          sockaddr_storage addr{};
          int st = 0;
          if (endpoint.family == ServerProviderAddressFamily::IPv4) {
            sockaddr_in ipv4{};
            st = uv_ip4_addr(endpoint.address.c_str(), endpoint.port, &ipv4);
            if (st == 0) std::memcpy(&addr, &ipv4, sizeof(ipv4));
          } else {
            sockaddr_in6 ipv6{};
            st = uv_ip6_addr(endpoint.address.c_str(), endpoint.port, &ipv6);
            if (st == 0) {
              ipv6.sin6_scope_id = endpoint.scopeId.value_or(0U);
              std::memcpy(&addr, &ipv6, sizeof(ipv6));
            }
          }
          if (st != 0) throwLibuvError(st, "libuv Server endpoint 非法");
          if ((st = uv_tcp_bind(&listener->streamListener->tcp, reinterpret_cast<const sockaddr*>(&addr), 0U)) != 0) {
            if (st == UV_EADDRINUSE) {
              throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "libuv Server bind 端口已被占用");
            }
            throwLibuvError(st, "libuv Server bind 失败");
          }
          if ((st = uv_listen(listener->streamListener->stream(),
                  boundedBacklog, onListenerStreamConnection)) != 0) {
            if (st == UV_EADDRINUSE) {
              throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "libuv Server listen 端口已被占用");
            }
            throwLibuvError(st, "libuv Server listen 失败");
          }
          sockaddr_storage actual{};
          int actualLen = sizeof(actual);
          if ((st = uv_tcp_getsockname(&listener->streamListener->tcp,
                  reinterpret_cast<sockaddr*>(&actual), &actualLen)) != 0) {
            throwLibuvError(st, "libuv Server endpoint 查询失败");
          }
          bound = endpointFromSockaddr(reinterpret_cast<const sockaddr*>(&actual), actualLen);
        }
      }

      if (needQuic) {
        listener->udpListener = new uv_udp_t{};
        if (const int st = uv_udp_init(&loop, listener->udpListener); st != 0) {
          delete listener->udpListener;
          listener->udpListener = nullptr;
          throwLibuvError(st, "HTTP/3 UDP listener 初始化失败");
        }
        listener->udpInitialized = true;
        listener->udpListener->data = listener.get();

        sockaddr_storage udpAddr{};
        int st = 0;
        const auto& targetIp = needStream ? bound.address : endpoint.address;
        const auto targetPort = needStream ? bound.port : endpoint.port;
        const auto family = needStream ? bound.family : endpoint.family;
        if (family == ServerProviderAddressFamily::IPv4) {
          sockaddr_in ipv4{};
          st = uv_ip4_addr(targetIp.c_str(), targetPort, &ipv4);
          if (st == 0) std::memcpy(&udpAddr, &ipv4, sizeof(ipv4));
        } else {
          sockaddr_in6 ipv6{};
          st = uv_ip6_addr(targetIp.c_str(), targetPort, &ipv6);
          if (st == 0) {
            ipv6.sin6_scope_id = endpoint.scopeId.value_or(0U);
            std::memcpy(&udpAddr, &ipv6, sizeof(ipv6));
          }
        }
        if (st != 0) throwLibuvError(st, "HTTP/3 UDP endpoint 非法");
        if ((st = uv_udp_bind(listener->udpListener, reinterpret_cast<const sockaddr*>(&udpAddr), 0U)) != 0) {
          if (st == UV_EADDRINUSE) {
            throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP/3 UDP bind 端口已被占用");
          }
          throwLibuvError(st, "HTTP/3 UDP bind 失败");
        }
        int actualUdpLen = sizeof(listener->quicLocalAddr);
        if ((st = uv_udp_getsockname(listener->udpListener,
                reinterpret_cast<sockaddr*>(&listener->quicLocalAddr), &actualUdpLen)) != 0) {
          throwLibuvError(st, "HTTP/3 UDP getsockname 失败");
        }
        listener->quicLocalAddrLen = actualUdpLen;
        if (!needStream) {
          bound = endpointFromSockaddr(
              reinterpret_cast<const sockaddr*>(&listener->quicLocalAddr), actualUdpLen);
        }
        if ((st = uv_udp_recv_start(listener->udpListener, onUdpAllocate, onListenerUdpRecv)) != 0) {
          throwLibuvError(st, "HTTP/3 UDP recv_start 失败");
        }
      }

      return bound;
    });
  } catch (...) {
    listener->stopAllNow();
    throw;
  }

  return std::make_unique<NetworkServerProviderListener>(
      std::move(provider),
      std::static_pointer_cast<NativeServerBridgeListener>(std::shared_ptr<void>(listener)),
      listener->endpoint);
}

}  // namespace ofsl::network::pal

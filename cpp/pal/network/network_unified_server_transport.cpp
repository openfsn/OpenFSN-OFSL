// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 统一单事件循环 Network Server 传输与 TLS 调度层：负责 libuv 读写回调、AWS-LC BIO 驱动、计时器与句柄回收。

#include "network_unified_server_internal.hpp"

#include <openssl/ssl.h>

#include <algorithm>
#include <array>
#include <cstring>
#include <utility>

namespace ofsl::network::pal::unified_detail {
namespace {

struct HandleCloseBox final {
  std::shared_ptr<UnifiedListenerState> listener;
  std::shared_ptr<void> keepAlive;
  std::function<void()> afterClose;
};

struct UvWriteBox final {
  uv_write_t req{};
  std::vector<std::uint8_t> buffer;
  uv_buf_t uvBuf{};
  std::shared_ptr<void> ownerKeepAlive;
  std::function<void(int)> onDone;
};

void onAllocateBuffer(uv_handle_t*, std::size_t suggested, uv_buf_t* buf) noexcept {
  try {
    const auto cap = (std::max<std::size_t>)(suggested == 0U ? 4096U : suggested, 4096U);
    auto* mem = new (std::nothrow) char[cap];
    *buf = uv_buf_init(mem, mem != nullptr ? static_cast<unsigned int>(cap) : 0U);
  } catch (...) {
    if (buf != nullptr) *buf = uv_buf_init(nullptr, 0U);
  }
}

void onAnyHandleClosed(uv_handle_t* handle) noexcept {
  try {
    if (handle == nullptr) return;
    auto* box = static_cast<HandleCloseBox*>(handle->data);
    handle->data = nullptr;
    if (box == nullptr) return;
    auto listener = std::move(box->listener);
    auto keep = std::move(box->keepAlive);
    auto fn = std::move(box->afterClose);
    delete box;
    if (fn) {
      try { fn(); } catch (...) {}
    }
    keep.reset();
    if (listener) {
      std::lock_guard lock(listener->cleanupMutex);
      if (listener->pendingLoopHandles != 0U) --listener->pendingLoopHandles;
      listener->cleanupChanged.notify_all();
    }
  } catch (...) {}
}

void onWriteCompleted(uv_write_t* req, int status) noexcept {
  try {
    if (req == nullptr) return;
    std::unique_ptr<UvWriteBox> box(static_cast<UvWriteBox*>(req->data));
    if (!box) return;
    if (box->onDone) {
      try { box->onDone(status); } catch (...) {}
    }
  } catch (...) {}
}

void onSessionPhaseTimer(uv_timer_t* timer) noexcept {
  try {
    if (timer == nullptr) return;
    auto* session = static_cast<UnifiedSessionState*>(timer->data);
    if (session == nullptr) return;
    const auto self = session->shared_from_this();
    TimeoutPhase phase = TimeoutPhase::None;
    {
      std::lock_guard lock(self->mutex);
      if (self->disposed.load(std::memory_order_acquire)
          || self->transportClosed.load(std::memory_order_acquire)) {
        return;
      }
      phase = self->timerPhase;
      self->timerPhase = TimeoutPhase::None;
    }
    if (phase == TimeoutPhase::TlsHandshake || phase == TimeoutPhase::KeepAliveIdle) {
      closeSessionTransportOnLoop(self, true);
      return;
    }
    if (self->mode == SessionMode::Http1) {
      handleHttp1SessionTimeoutOnLoop(self, phase);
      return;
    }
    if (phase == TimeoutPhase::HttpResponseWait || phase == TimeoutPhase::SseIdle) {
      const bool isSse = self->sseActive;
      {
        std::lock_guard lock(self->mutex);
        if (isSse) self->sseFailed = true;
        self->changed.notify_all();
      }
      if (isSse) {
        if (auto listener = self->listener.lock()) {
          listener->releaseSseReservation(*self);
          spawnHookWorker(listener, [] { invokeTestHook(9); });
        }
      }
      shutdownH2OrH3StreamOnLoop(self);
    }
  } catch (...) {}
}

void driveTlsSessionOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept {
  const auto listener = session->listener.lock();
  if (!listener || session->ssl == nullptr) return;
  while (!session->tlsHandshakeDone) {
    const int rc = SSL_do_handshake(session->ssl);
    flushSslWbioOnLoop(session);
    if (rc == 1) {
      session->tlsHandshakeDone = true;
      cancelSessionTimerOnLoop(session);
      const unsigned char* alpnPtr = nullptr;
      unsigned int alpnLen = 0U;
      SSL_get0_alpn_selected(session->ssl, &alpnPtr, &alpnLen);
      const std::string_view alpn(
          alpnPtr != nullptr ? reinterpret_cast<const char*>(alpnPtr) : "", alpnLen);
      const bool useH2 = alpn == "h2"
          && (listener->protocol == ServerProviderProtocol::HTTP2
              || (listener->protocol == ServerProviderProtocol::HTTP && listener->tls.enableHttp2));
      if (useH2 && session->overLimitRejectOnly) {
        closeSessionTransportOnLoop(session, false);
        return;
      }
      if (useH2) {
        std::vector<std::uint8_t> earlyPlain;
        std::array<std::uint8_t, 4096> buf{};
        for (;;) {
          const int n = SSL_read(session->ssl, buf.data(), static_cast<int>(buf.size()));
          if (n <= 0) break;
          earlyPlain.insert(earlyPlain.end(), buf.data(), buf.data() + n);
        }
        startHttp2SessionOnLoop(
            session, earlyPlain.empty() ? nullptr : earlyPlain.data(), earlyPlain.size());
        return;
      }
      if (listener->protocol == ServerProviderProtocol::TCP) {
        session->effectiveProtocol = ServerProviderProtocol::TCP;
        if (!listener->enqueue(session)) {
          closeSessionTransportOnLoop(session, true);
          return;
        }
      } else {
        initHttp1SessionOnLoop(session);
      }
      break;
    }
    const int err = SSL_get_error(session->ssl, rc);
    if (err == SSL_ERROR_WANT_READ || err == SSL_ERROR_WANT_WRITE) return;
    closeSessionTransportOnLoop(session, true);
    return;
  }

  std::array<std::uint8_t, 16384> plainBuf{};
  for (;;) {
    if (session->transportClosed.load(std::memory_order_acquire)
        || session->disposed.load(std::memory_order_acquire)) {
      return;
    }
    const int n = SSL_read(session->ssl, plainBuf.data(), static_cast<int>(plainBuf.size()));
    if (n > 0) {
      if (session->mode == SessionMode::RawStream) {
        std::lock_guard lock(session->mutex);
        std::vector<std::byte> chunk(static_cast<std::size_t>(n));
        std::memcpy(chunk.data(), plainBuf.data(), static_cast<std::size_t>(n));
        session->tcpRxChunks.push_back(std::move(chunk));
        if (session->tcpRxChunks.size() >= kMaximumQueuedTcpReads
            && session->transport && session->transport->readActive) {
          (void)uv_read_stop(session->transport->stream());
          session->transport->readActive = false;
        }
        session->changed.notify_all();
      } else if (session->mode == SessionMode::Http2Stream && session->h2Conn) {
        feedHttp2PlainBytesOnLoop(session->h2Conn, plainBuf.data(), static_cast<std::size_t>(n));
      } else {
        feedHttp1OrWsPlainBytesOnLoop(session, plainBuf.data(), static_cast<std::size_t>(n));
      }
      continue;
    }
    const int err = SSL_get_error(session->ssl, n);
    if (err == SSL_ERROR_WANT_READ || err == SSL_ERROR_WANT_WRITE) break;
    if (session->mode == SessionMode::RawStream && err == SSL_ERROR_ZERO_RETURN) {
      std::lock_guard lock(session->mutex);
      session->eof = true;
      session->changed.notify_all();
      return;
    }
    closeSessionTransportOnLoop(session, true);
    return;
  }
}

void onStreamRead(uv_stream_t* stream, ssize_t nread, const uv_buf_t* buf) noexcept {
  try {
    std::unique_ptr<char[]> bufGuard(buf != nullptr ? buf->base : nullptr);
    if (stream == nullptr || stream->data == nullptr) return;
    const auto session = static_cast<UnifiedSessionState*>(stream->data)->shared_from_this();
    if (session->disposed.load(std::memory_order_acquire)
        || session->transportClosed.load(std::memory_order_acquire)) {
      return;
    }
    const auto listener = session->listener.lock();
    if (!listener) return;

    if (nread > 0) {
      if (session->closedByApp) return;
      const auto* raw = reinterpret_cast<const std::uint8_t*>(bufGuard.get());
      const auto len = static_cast<std::size_t>(nread);
      if (session->tlsEnabled) {
        if (session->rbio == nullptr || BIO_write(session->rbio, raw, static_cast<int>(len)) <= 0) {
          closeSessionTransportOnLoop(session, true);
          return;
        }
        driveTlsSessionOnLoop(session);
        return;
      }
      if (session->mode == SessionMode::RawStream) {
        std::lock_guard lock(session->mutex);
        std::vector<std::byte> chunk(len);
        std::memcpy(chunk.data(), raw, len);
        session->tcpRxChunks.push_back(std::move(chunk));
        if (session->tcpRxChunks.size() >= kMaximumQueuedTcpReads
            && session->transport && session->transport->readActive) {
          (void)uv_read_stop(session->transport->stream());
          session->transport->readActive = false;
        }
        session->changed.notify_all();
        return;
      }
      if (session->mode == SessionMode::Http2Stream && session->h2Conn) {
        feedHttp2PlainBytesOnLoop(session->h2Conn, raw, len);
        return;
      }
      if (listener->protocol == ServerProviderProtocol::HTTP2 && !session->parserInitialized
          && !session->overLimitRejectOnly) {
        static constexpr std::string_view kH2Preface = "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";
        for (std::size_t i = 0; i < len; ++i) {
          session->preUpgradeBytes.push_back(static_cast<std::byte>(raw[i]));
        }
        if (session->preUpgradeBytes.size() < kH2Preface.size()) {
          if (std::memcmp(session->preUpgradeBytes.data(), kH2Preface.data(),
                          session->preUpgradeBytes.size()) == 0) {
            return;
          }
        } else if (std::memcmp(session->preUpgradeBytes.data(), kH2Preface.data(),
                               kH2Preface.size()) == 0) {
          auto bytes = std::move(session->preUpgradeBytes);
          session->preUpgradeBytes.clear();
          cancelSessionTimerOnLoop(session);
          startHttp2SessionOnLoop(
              session, reinterpret_cast<const std::uint8_t*>(bytes.data()), bytes.size());
          return;
        }
        auto bytes = std::move(session->preUpgradeBytes);
        session->preUpgradeBytes.clear();
        initHttp1SessionOnLoop(session);
        feedHttp1OrWsPlainBytesOnLoop(
            session, reinterpret_cast<const std::uint8_t*>(bytes.data()), bytes.size());
        return;
      }
      feedHttp1OrWsPlainBytesOnLoop(session, raw, len);
      return;
    }

    if (nread == 0) return;
    if (session->mode == SessionMode::RawStream && nread == UV_EOF) {
      std::lock_guard lock(session->mutex);
      session->eof = true;
      if (session->transport && session->transport->readActive) {
        (void)uv_read_stop(session->transport->stream());
        session->transport->readActive = false;
      }
      session->changed.notify_all();
      return;
    }
    closeSessionTransportOnLoop(session, true);
  } catch (...) {}
}

}  // namespace

void closeHandleWithKeepAliveOnLoop(
    const std::shared_ptr<UnifiedListenerState>& listener,
    uv_handle_t* handle,
    std::shared_ptr<void> keepAlive,
    std::function<void()> afterClose) noexcept {
  if (handle == nullptr || uv_is_closing(handle)) return;
  if (listener) {
    std::lock_guard lock(listener->cleanupMutex);
    ++listener->pendingLoopHandles;
  }
  handle->data = new HandleCloseBox{listener, std::move(keepAlive), std::move(afterClose)};
  uv_close(handle, onAnyHandleClosed);
}

void closeHandleOnLoop(
    const std::shared_ptr<UnifiedListenerState>& listener,
    uv_handle_t* handle,
    std::function<void()> afterClose) noexcept {
  closeHandleWithKeepAliveOnLoop(listener, handle, {}, std::move(afterClose));
}

void resumeSessionReadOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept {
  if (!session || !session->transport || !session->transport->initialized
      || session->transport->closing || session->transport->readActive
      || session->disposed.load(std::memory_order_acquire)
      || session->transportClosed.load(std::memory_order_acquire)) {
    return;
  }
  if (uv_read_start(session->transport->stream(), onAllocateBuffer, onStreamRead) == 0) {
    session->transport->readActive = true;
  }
}

void writeRawStreamOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    std::vector<std::uint8_t> bytes,
    std::function<void(int)> onDone) {
  if (!session || !session->transport || !session->transport->initialized
      || session->transport->closing
      || session->transportClosed.load(std::memory_order_acquire)) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  if (bytes.empty()) {
    if (onDone) onDone(0);
    return;
  }
  auto* box = new UvWriteBox();
  box->buffer = std::move(bytes);
  box->uvBuf = uv_buf_init(
      reinterpret_cast<char*>(box->buffer.data()),
      static_cast<unsigned int>(box->buffer.size()));
  box->ownerKeepAlive = session;
  box->onDone = std::move(onDone);
  box->req.data = box;
  const int rc = uv_write(&box->req, session->transport->stream(), &box->uvBuf, 1U, onWriteCompleted);
  if (rc != 0) {
    auto cb = std::move(box->onDone);
    delete box;
    if (cb) cb(rc);
  }
}

void flushSslWbioOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept {
  if (!session || !session->tlsEnabled || session->wbio == nullptr) return;
  const int pending = BIO_pending(session->wbio);
  if (pending <= 0) return;
  std::vector<std::uint8_t> out(static_cast<std::size_t>(pending));
  const int readBytes = BIO_read(session->wbio, out.data(), pending);
  if (readBytes <= 0) return;
  out.resize(static_cast<std::size_t>(readBytes));
  writeRawStreamOnLoop(session, std::move(out));
}

void writeSessionEncryptedOrRawOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    std::span<const std::byte> plainBytes,
    std::function<void(int)> onDone) {
  if (!session || !session->transport || !session->transport->initialized
      || session->transport->closing
      || session->transportClosed.load(std::memory_order_acquire)) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  if (!session->tlsEnabled) {
    std::vector<std::uint8_t> raw(plainBytes.size());
    if (!plainBytes.empty()) std::memcpy(raw.data(), plainBytes.data(), plainBytes.size());
    writeRawStreamOnLoop(session, std::move(raw), std::move(onDone));
    return;
  }
  if (session->ssl == nullptr || !session->tlsHandshakeDone) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  std::size_t offset = 0U;
  while (offset < plainBytes.size()) {
    const auto chunk = (std::min<std::size_t>)(plainBytes.size() - offset, 16384U);
    const int n = SSL_write(session->ssl, plainBytes.data() + offset, static_cast<int>(chunk));
    if (n <= 0) {
      flushSslWbioOnLoop(session);
      if (onDone) onDone(UV_ECONNRESET);
      return;
    }
    offset += static_cast<std::size_t>(n);
  }
  const int pending = BIO_pending(session->wbio);
  if (pending <= 0) {
    if (onDone) onDone(0);
    return;
  }
  std::vector<std::uint8_t> out(static_cast<std::size_t>(pending));
  const int readBytes = BIO_read(session->wbio, out.data(), pending);
  if (readBytes <= 0) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  out.resize(static_cast<std::size_t>(readBytes));
  writeRawStreamOnLoop(session, std::move(out), std::move(onDone));
}

void cancelSessionTimerOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept {
  if (!session) return;
  if (session->phaseTimerInitialized && !session->phaseTimerClosing) {
    (void)uv_timer_stop(&session->phaseTimer);
  }
  std::lock_guard lock(session->mutex);
  session->timerPhase = TimeoutPhase::None;
}

void armSessionTimerOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    TimeoutPhase phase,
    std::uint32_t timeoutMs) noexcept {
  if (!session || !session->phaseTimerInitialized || session->phaseTimerClosing
      || session->transportClosed.load(std::memory_order_acquire)
      || session->disposed.load(std::memory_order_acquire)) {
    return;
  }
  {
    std::lock_guard lock(session->mutex);
    session->timerPhase = phase;
  }
  (void)uv_timer_stop(&session->phaseTimer);
  const auto clamped = (std::max<std::uint32_t>)(1U, timeoutMs);
  (void)uv_timer_start(&session->phaseTimer, onSessionPhaseTimer, clamped, 0U);
}

void shutdownSessionTransportOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session) noexcept {
  if (!session || !session->transport || !session->transport->initialized
      || session->transport->closing
      || session->transportClosed.load(std::memory_order_acquire)) {
    return;
  }
  if (session->tlsEnabled && session->ssl != nullptr && session->tlsHandshakeDone
      && !session->tlsShutdownSent) {
    session->tlsShutdownSent = true;
    (void)SSL_shutdown(session->ssl);
    flushSslWbioOnLoop(session);
  }
  struct ShutdownBox final {
    uv_shutdown_t req{};
    std::shared_ptr<UnifiedSessionState> session;
  };
  auto* box = new (std::nothrow) ShutdownBox{};
  if (box == nullptr) {
    closeSessionTransportOnLoop(session, false);
    return;
  }
  box->session = session;
  box->req.data = box;
  const int rc = uv_shutdown(&box->req, session->transport->stream(), [](uv_shutdown_t* req, int) noexcept {
    std::unique_ptr<ShutdownBox> guard(static_cast<ShutdownBox*>(req->data));
  });
  if (rc != 0) {
    delete box;
    closeSessionTransportOnLoop(session, false);
  }
}

void closeSessionTransportOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    bool notifyClosedEvent) noexcept {
  if (!session) return;
  const auto listener = session->listener.lock();
  if (session->phaseTimerInitialized && !session->phaseTimerClosing) {
    session->phaseTimerClosing = true;
    (void)uv_timer_stop(&session->phaseTimer);
    closeHandleWithKeepAliveOnLoop(
        listener, reinterpret_cast<uv_handle_t*>(&session->phaseTimer),
        session, [session] { session->phaseTimerInitialized = false; });
  }
  if (session->transport && session->transport->initialized && !session->transport->closing) {
    session->transport->closing = true;
    if (session->transport->readActive) {
      (void)uv_read_stop(session->transport->stream());
      session->transport->readActive = false;
    }
    auto handleHolder = std::shared_ptr<UnifiedTcpOrPipeHandle>(std::move(session->transport));
    auto* rawHandle = handleHolder->handle();
    closeHandleWithKeepAliveOnLoop(listener, rawHandle, std::move(handleHolder), {});
  }
  bool notifyAdditionalSseReset = false;
  {
    std::lock_guard lock(session->mutex);
    const bool wasClosed = session->transportClosed.exchange(true, std::memory_order_acq_rel);
    const bool isDisposed = session->disposed.load(std::memory_order_acquire);
    session->eof = true;
    notifyAdditionalSseReset = notifyClosedEvent && !wasClosed && !isDisposed
        && session->sseActive && session->sseAdditionalWriteAttempted && !session->sseFailed;
    if (notifyClosedEvent && !wasClosed && !isDisposed
        && (session->mode == SessionMode::Http1 || session->mode == SessionMode::WebSocket)) {
      session->events.push_back({ServerProviderEventKind::Closed});
    }
    session->changed.notify_all();
  }
  if (notifyAdditionalSseReset) {
    notifySseFailureOnLoop(listener, session, true);
  }
  if (listener) {
    if (session->sseStreamReserved) listener->releaseSseReservation(*session);
    listener->releaseCapacity(session.get());
  }
}

}  // namespace ofsl::network::pal::unified_detail

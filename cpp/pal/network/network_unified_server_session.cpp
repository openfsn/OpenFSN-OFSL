// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 统一单事件循环 Network Server 会话层：实现 TCP/UDS/HTTP1/HTTP2/HTTP3/WebSocket 的读取、写入、排空兼容与销毁生命周期。

#include "network_unified_server_internal.hpp"

#include <openssl/ssl.h>

#include <algorithm>
#include <chrono>
#include <cstring>
#include <thread>
#include <utility>

namespace ofsl::network::pal {
namespace unified_detail {

void spawnHookWorker(
    const std::shared_ptr<UnifiedListenerState>& listener,
    std::function<void()> task) noexcept {
  if (!task || gTestHook.load(std::memory_order_acquire) == nullptr) return;
  if (listener) {
    std::lock_guard lock(listener->cleanupMutex);
    ++listener->pendingHookWorkers;
  }
  try {
    std::thread([listener, fn = std::move(task)]() mutable {
      try { fn(); } catch (...) {}
      if (listener) {
        std::lock_guard lock(listener->cleanupMutex);
        if (listener->pendingHookWorkers != 0U) --listener->pendingHookWorkers;
        listener->cleanupChanged.notify_all();
      }
    }).detach();
  } catch (...) {
    if (listener) {
      std::lock_guard lock(listener->cleanupMutex);
      if (listener->pendingHookWorkers != 0U) --listener->pendingHookWorkers;
      listener->cleanupChanged.notify_all();
    }
  }
}

UnifiedSessionState::~UnifiedSessionState() noexcept {
  if (ssl != nullptr) {
    SSL_free(ssl);
    ssl = nullptr;
    rbio = nullptr;
    wbio = nullptr;
  }
}

}  // namespace unified_detail

using namespace unified_detail;

struct NetworkServerProviderSession::Impl final {
  explicit Impl(std::shared_ptr<UnifiedSessionState> s) : bridge(std::move(s)) {}
  [[nodiscard]] std::shared_ptr<UnifiedSessionState> currentBridge() const noexcept {
    std::lock_guard lock(bridgeMutex);
    return bridge;
  }
  [[nodiscard]] std::shared_ptr<UnifiedSessionState> takeBridge() noexcept {
    std::lock_guard lock(bridgeMutex);
    return std::exchange(bridge, nullptr);
  }
  mutable std::mutex bridgeMutex;
  std::shared_ptr<UnifiedSessionState> bridge;
  std::mutex readMutex;
  std::mutex writeMutex;
};

void ServerOperationControl::cancel() noexcept { cancelled_.store(true); }
bool ServerOperationControl::cancelled() const noexcept { return cancelled_.load(); }

NetworkServerProviderSession::NetworkServerProviderSession(
    std::uintptr_t,
    ServerProviderEndpoint local,
    ServerProviderEndpoint peer,
    NetworkProviderIdentity identity)
    : impl_(std::make_unique<Impl>(nullptr)),
      local_(std::move(local)),
      peer_(std::move(peer)),
      identity_(std::move(identity)) {
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Unified Server 仅接受受管 session");
}

NetworkServerProviderSession::NetworkServerProviderSession(
    std::shared_ptr<NativeServerBridgeSession> bridge,
    ServerProviderEndpoint local,
    ServerProviderEndpoint peer,
    NetworkProviderIdentity identity)
    : impl_(std::make_unique<Impl>(std::static_pointer_cast<UnifiedSessionState>(
          std::shared_ptr<void>(std::move(bridge))))),
      local_(std::move(local)),
      peer_(std::move(peer)),
      identity_(std::move(identity)) {}

NetworkServerProviderSession::~NetworkServerProviderSession() noexcept { dispose(); }

void NetworkServerProviderSession::assertActive() const {
  const auto session = impl_ ? impl_->currentBridge() : nullptr;
  if (!session) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  }
  if (session->disposed.load(std::memory_order_acquire)) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  }
}

std::vector<std::byte> NetworkServerProviderSession::readSome(
    std::uint32_t maxBytes,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  assertActive();
  if (maxBytes == 0U) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server read maxBytes 非法");
  auto session = impl_->currentBridge();
  if (!session) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  if (session->mode != SessionMode::RawStream) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "协议 session 不支持原始 readSome");
  }
  std::lock_guard readGuard(impl_->readMutex);
  const auto listener = session->listener.lock();
  if (!listener || !listener->runtime) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
  const auto deadline = makeNetworkOperationDeadline(timeoutMs);
  std::uint64_t expectedGen = 0U;
  {
    std::lock_guard lock(session->mutex);
    if (session->disposed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
    }
    session->pendingOperationCancelled = false;
    session->readOperationActive = true;
    expectedGen = session->generation;
  }
  struct ReadActiveReset final {
    std::shared_ptr<UnifiedSessionState> s;
    ~ReadActiveReset() noexcept {
      if (!s) return;
      std::lock_guard l(s->mutex);
      s->readOperationActive = false;
    }
  } resetGuard{session};

  for (;;) {
    std::unique_lock lock(session->mutex);
    if (session->disposed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
    }
    if (session->pendingOperationCancelled || session->generation != expectedGen) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "Server read 已取消");
    }
    if (waitCancelled(control)) {
      throw NetworkProviderError(OFSN_ERR_BUSY, "Server read 已取消");
    }
    if (!session->tcpRxChunks.empty()) {
      auto& front = session->tcpRxChunks.front();
      const auto count = (std::min<std::size_t>)(front.size(), static_cast<std::size_t>(maxBytes));
      std::vector<std::byte> out(front.begin(), front.begin() + static_cast<std::ptrdiff_t>(count));
      if (count == front.size()) {
        session->tcpRxChunks.pop_front();
      } else {
        front.erase(front.begin(), front.begin() + static_cast<std::ptrdiff_t>(count));
      }
      const bool shouldResume = session->tcpRxChunks.size() < kMaximumQueuedTcpReads;
      lock.unlock();
      if (shouldResume && listener->runtime) {
        try {
          listener->runtime->dispatch([session](uv_loop_t&) {
            resumeSessionReadOnLoop(session);
          });
        } catch (...) {}
      }
      return out;
    }
    if (session->eof || session->transportClosed.load(std::memory_order_acquire)) return {};
    if (remainingNetworkOperationTimeoutMs(deadline) == 0U) {
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Server read 超时");
    }
    session->changed.wait_for(lock, std::chrono::milliseconds(1));
  }
}

void NetworkServerProviderSession::writeAll(
    std::span<const std::byte> data,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  assertActive();
  auto session = impl_->currentBridge();
  if (!session) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  if (session->mode != SessionMode::RawStream) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "协议 session 不支持原始 writeAll");
  }
  if (waitCancelled(control)) throw NetworkProviderError(OFSN_ERR_BUSY, "Server write 已取消");
  std::lock_guard writeGuard(impl_->writeMutex);
  if (data.empty()) return;
  const auto listener = session->listener.lock();
  if (!listener || !listener->runtime) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
  struct WriteWait final {
    std::mutex mutex;
    std::condition_variable cv;
    bool done = false;
    int status = 0;
  };
  auto waiter = std::make_shared<WriteWait>();
  std::vector<std::byte> copyBytes(data.begin(), data.end());
  listener->runtime->dispatch([session, bytes = std::move(copyBytes), waiter](uv_loop_t&) mutable {
    writeSessionEncryptedOrRawOnLoop(session, bytes, [waiter](int st) {
      std::lock_guard lock(waiter->mutex);
      waiter->status = st;
      waiter->done = true;
      waiter->cv.notify_all();
    });
  });
  const auto deadline = makeNetworkOperationDeadline(timeoutMs);
  std::unique_lock lock(waiter->mutex);
  while (!waiter->done) {
    if (waitCancelled(control) || session->disposed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(
          session->disposed.load(std::memory_order_acquire) ? OFSN_ERR_NOT_INITIALIZED : OFSN_ERR_BUSY,
          "Server write 中断");
    }
    if (remainingNetworkOperationTimeoutMs(deadline) == 0U) {
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Server write 超时");
    }
    waiter->cv.wait_for(lock, std::chrono::milliseconds(1));
  }
  if (waiter->status != 0) throwLibuvError(waiter->status, "libuv Server write 失败");
}

ServerProviderProtocolEvent NetworkServerProviderSession::readProtocolEvent(
    std::uint32_t maxBytes,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  assertActive();
  if (maxBytes == 0U) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server read maxBytes 非法");
  auto session = impl_->currentBridge();
  if (!session) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  if (session->mode == SessionMode::RawStream) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "TCP 不产生协议事件");
  }
  const auto listener = session->listener.lock();
  const auto deadline = makeNetworkOperationDeadline(timeoutMs);
  std::unique_lock lock(session->mutex);
  for (;;) {
    if (waitCancelled(control)) throw NetworkProviderError(OFSN_ERR_BUSY, "Server read 已取消");
    if (!session->events.empty()) {
      auto event = std::move(session->events.front());
      session->events.pop_front();
      if (event.data.size() > maxBytes) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Server protocol frame 超过限制");
      }
      if (event.kind == ServerProviderEventKind::HTTPRequest) {
        session->activeRequestId = event.requestId;
      }
      const bool shouldResumeWs = session->mode == SessionMode::WebSocket
          && session->events.size() < kMaximumQueuedWebSocketEvents;
      lock.unlock();
      if (shouldResumeWs && listener && listener->runtime) {
        try {
          listener->runtime->dispatch([session](uv_loop_t&) {
            resumeSessionReadOnLoop(session);
            if (session->mode == SessionMode::WebSocket
                && !session->disposed.load(std::memory_order_acquire)
                && !session->transportClosed.load(std::memory_order_acquire)) {
              feedWebSocketFramesOnLoop(session, nullptr, 0U);
            }
          });
        } catch (...) {}
      }
      return event;
    }
    if (session->disposed.load(std::memory_order_acquire)
        || session->transportClosed.load(std::memory_order_acquire)) {
      return {ServerProviderEventKind::Closed};
    }
    if (remainingNetworkOperationTimeoutMs(deadline) == 0U) {
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Server protocol read 超时");
    }
    session->changed.wait_for(lock, std::chrono::milliseconds(1));
  }
}

void NetworkServerProviderSession::writeHTTPResponse(
    ServerProviderHTTPResponse response,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  if (waitCancelled(control)) throw NetworkProviderError(OFSN_ERR_BUSY, "Server write 已取消");
  assertActive();
  auto session = impl_->currentBridge();
  if (!session) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  if (session->mode != SessionMode::Http1 && session->mode != SessionMode::Http2Stream
      && session->mode != SessionMode::Http3Stream) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP response 与 Server session 不匹配");
  }
  if (response.eventStream && response.data.size() > kMaximumSseEventBytes) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "SSE 事件超过 1 MiB 限制");
  }
  const auto listener = session->listener.lock();
  if (!listener || !listener->runtime) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }

  std::string method;
  bool passiveSseDisconnect = false;
  {
    std::unique_lock llock(listener->mutex);
    std::unique_lock slock(session->mutex);
    if (response.eventStream && session->sseFailed) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP SSE connection 已关闭");
    }
    if (session->disposed.load(std::memory_order_acquire) || session->closedByApp) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP connection 已关闭");
    }
    if (session->transportClosed.load(std::memory_order_acquire)) {
      if (response.eventStream && !response.end && session->sseActive) {
        session->sseFailed = true;
        passiveSseDisconnect = true;
      } else {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP connection 已关闭");
      }
    }
    if (!session->activeRequestId || *session->activeRequestId != response.requestId) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP response requestId 顺序非法");
    }
    if (response.eventStream && !session->sseStreamReserved && !passiveSseDisconnect) {
      if (listener->activeSseStreams >= kMaxConcurrentSseStreams) {
        const auto reqId = response.requestId;
        if (!session->pendingMethods.empty()) {
          method = std::move(session->pendingMethods.front());
          session->pendingMethods.pop_front();
        }
        if (!session->pendingOrigins.empty()) session->pendingOrigins.pop_front();
        session->responseInFlight = false;
        slock.unlock();
        llock.unlock();
        struct RejectSync final {
          std::mutex mutex;
          std::condition_variable cv;
          bool done = false;
        };
        auto rejectSync = std::make_shared<RejectSync>();
        listener->runtime->dispatch([session, reqId, method, rejectSync](uv_loop_t&) {
          auto doneCb = [rejectSync](int) {
            std::lock_guard lock(rejectSync->mutex);
            rejectSync->done = true;
            rejectSync->cv.notify_all();
          };
          ServerProviderHTTPResponse rejectResp{reqId, 503, {}, {}, true, false};
          if (session->mode == SessionMode::Http2Stream) {
            sendHttp2ResponseOnLoop(session, std::move(rejectResp), method, false, 0U, std::move(doneCb));
          } else if (session->mode == SessionMode::Http3Stream) {
            sendHttp3ResponseOnLoop(session, std::move(rejectResp), method, std::move(doneCb));
          } else {
            sendHttp1ResponseOnLoop(session, std::move(rejectResp), method, false, 0U, std::move(doneCb));
          }
        });
        {
          const auto rejectDeadline = makeNetworkOperationDeadline(timeoutMs);
          std::unique_lock rlock(rejectSync->mutex);
          while (!rejectSync->done && !session->disposed.load(std::memory_order_acquire)
                 && remainingNetworkOperationTimeoutMs(rejectDeadline) > 0U) {
            rejectSync->cv.wait_for(rlock, std::chrono::milliseconds(1));
          }
        }
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "SSE 并发连接已达上限 (256)");
      }
      ++listener->activeSseStreams;
      session->sseStreamReserved = true;
    }
    if (response.eventStream) session->sseActive = true;
    if (!session->pendingMethods.empty()) {
      if (response.eventStream) {
        method = session->pendingMethods.front();
        if (response.end) {
          session->pendingMethods.pop_front();
          if (!session->pendingOrigins.empty()) session->pendingOrigins.pop_front();
        }
      } else {
        method = std::move(session->pendingMethods.front());
        session->pendingMethods.pop_front();
        if (!session->pendingOrigins.empty()) session->pendingOrigins.pop_front();
      }
    }
    if (!response.eventStream || response.end) session->responseInFlight = false;
  }

  if (passiveSseDisconnect) {
    invokeTestHook(12);
    listener->releaseSseReservation(*session);
    bool dispatchHook9 = false;
    {
      std::lock_guard slock(session->mutex);
      if (!session->sseHook9Dispatched) {
        session->sseHook9Dispatched = true;
        dispatchHook9 = true;
      }
    }
    if (dispatchHook9) {
      spawnHookWorker(listener, [] { invokeTestHook(9); });
    }
    return;
  }

  struct WriteSync final {
    std::mutex mutex;
    std::condition_variable cv;
    bool done = false;
    int status = 0;
  };
  auto sync = std::make_shared<WriteSync>();
  const bool addAltSvc = listener->tls.terminate && listener->tls.enableHttp3;
  const std::uint16_t altSvcPort = listener->endpoint.port;
  const bool isSse = response.eventStream;
  const bool isTerminalSse = response.eventStream && response.end;

  listener->runtime->dispatch([session, resp = std::move(response), method, addAltSvc, altSvcPort, sync](uv_loop_t&) mutable {
    auto cb = [sync](int st) {
      std::lock_guard lock(sync->mutex);
      sync->status = st;
      sync->done = true;
      sync->cv.notify_all();
    };
    if (session->mode == SessionMode::Http2Stream) {
      sendHttp2ResponseOnLoop(session, std::move(resp), std::move(method), addAltSvc, altSvcPort, std::move(cb));
    } else if (session->mode == SessionMode::Http3Stream) {
      sendHttp3ResponseOnLoop(session, std::move(resp), std::move(method), std::move(cb));
    } else {
      sendHttp1ResponseOnLoop(session, std::move(resp), std::move(method), addAltSvc, altSvcPort, std::move(cb));
    }
  });

  if (!isSse || isTerminalSse) {
    const auto deadline = makeNetworkOperationDeadline(timeoutMs);
    std::unique_lock lock(sync->mutex);
    while (!sync->done) {
      if (waitCancelled(control)) throw NetworkProviderError(OFSN_ERR_BUSY, "Server write 已取消");
      if (session->disposed.load(std::memory_order_acquire)) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP connection 已关闭");
      }
      if (remainingNetworkOperationTimeoutMs(deadline) == 0U) {
        throw NetworkProviderError(OFSN_ERR_TIMEOUT, isTerminalSse ? "等待 SSE 终帧写入超时" : "HTTP write 超时");
      }
      sync->cv.wait_for(lock, std::chrono::milliseconds(1));
    }
    if (sync->status != 0) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP 响应写入失败");
    }
  }
}

void NetworkServerProviderSession::writeWebSocket(
    bool text,
    std::span<const std::byte> data,
    std::uint32_t timeoutMs,
    const ServerOperationControl* control) {
  if (waitCancelled(control)) throw NetworkProviderError(OFSN_ERR_BUSY, "Server write 已取消");
  assertActive();
  auto session = impl_->currentBridge();
  if (!session) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已关闭");
  if (session->mode != SessionMode::WebSocket) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket frame 与 Server session 不匹配");
  }
  const auto listener = session->listener.lock();
  if (!listener || !listener->runtime) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
  struct WriteSync final {
    std::mutex mutex;
    std::condition_variable cv;
    bool done = false;
    int status = 0;
  };
  auto sync = std::make_shared<WriteSync>();
  std::vector<std::byte> payload(data.begin(), data.end());
  listener->runtime->dispatch([session, opcode = std::uint8_t(text ? 1U : 2U), payload = std::move(payload), sync](uv_loop_t&) mutable {
    sendWebSocketFrameOnLoop(session, opcode, std::move(payload), [sync](int st) {
      std::lock_guard lock(sync->mutex);
      sync->status = st;
      sync->done = true;
      sync->cv.notify_all();
    });
  });
  const auto deadline = makeNetworkOperationDeadline(timeoutMs);
  std::unique_lock lock(sync->mutex);
  while (!sync->done) {
    if (waitCancelled(control)) throw NetworkProviderError(OFSN_ERR_BUSY, "WebSocket write 已取消");
    if (session->disposed.load(std::memory_order_acquire)
        || session->transportClosed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已关闭");
    }
    if (remainingNetworkOperationTimeoutMs(deadline) == 0U) {
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "WebSocket write 超时");
    }
    sync->cv.wait_for(lock, std::chrono::milliseconds(1));
  }
  if (sync->status != 0) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket write 失败");
}

void NetworkServerProviderSession::closeWebSocket(std::span<const std::byte> payload) noexcept {
  const auto session = impl_ ? impl_->currentBridge() : nullptr;
  if (!session || session->mode != SessionMode::WebSocket) return;
  const auto listener = session->listener.lock();
  if (!listener || !listener->runtime) return;
  std::vector<std::byte> copy(payload.begin(), payload.end());
  struct CloseSync final {
    std::mutex mutex;
    std::condition_variable cv;
    bool done = false;
  };
  auto sync = std::make_shared<CloseSync>();
  try {
    listener->runtime->dispatch([session, copy = std::move(copy), sync](uv_loop_t&) mutable {
      sendWebSocketFrameOnLoop(session, 8U, std::move(copy), [sync](int) {
        std::lock_guard lock(sync->mutex);
        sync->done = true;
        sync->cv.notify_all();
      });
    });
    std::unique_lock lock(sync->mutex);
    sync->cv.wait_for(lock, std::chrono::milliseconds(500), [&sync] { return sync->done; });
  } catch (...) {}
}

bool NetworkServerProviderSession::ownsProtocolParsing() const noexcept {
  const auto session = impl_ ? impl_->currentBridge() : nullptr;
  return session && session->mode != SessionMode::RawStream;
}

ServerProviderProtocol NetworkServerProviderSession::negotiatedProtocol() const noexcept {
  const auto session = impl_ ? impl_->currentBridge() : nullptr;
  if (!session) return ServerProviderProtocol::TCP;
  return session->effectiveProtocol;
}

ServerProviderSessionInfo NetworkServerProviderSession::info() const {
  assertActive();
  return {local_, peer_, identity_};
}

void NetworkServerProviderSession::interruptPending() noexcept {
  const auto session = impl_ ? impl_->currentBridge() : nullptr;
  if (!session) return;
  std::lock_guard lock(session->mutex);
  if (!session->disposed.load(std::memory_order_acquire)) session->pendingOperationCancelled = true;
  ++session->generation;
  session->changed.notify_all();
}

void NetworkServerProviderSession::releaseKeepAlive() noexcept {
  if (!impl_) return;
  auto session = impl_->takeBridge();
  if (!session) return;
  auto listener = session->tcpListenerOwner ? session->tcpListenerOwner : session->listener.lock();
  session->tcpListenerOwner.reset();
  if (session->mode != SessionMode::Http1) {
    if (session->mode == SessionMode::Http2Stream || session->mode == SessionMode::Http3Stream) {
      std::lock_guard lock(session->mutex);
      session->disposed.store(true, std::memory_order_release);
      session->changed.notify_all();
    }
    return;
  }
  if (!listener) return;
  if (listener->draining.load() || listener->stopping.load()) {
    if (listener->runtime) {
      listener->runtime->dispatch([session](uv_loop_t&) { closeSessionTransportOnLoop(session, false); });
    }
    return;
  }
  std::lock_guard llock(listener->mutex);
  std::lock_guard slock(session->mutex);
  if (session->disposed.load(std::memory_order_acquire)
      || session->transportClosed.load(std::memory_order_acquire)
      || session->closedByApp || session->clientWantsClose) {
    if (listener->runtime) {
      listener->runtime->dispatch([session](uv_loop_t&) { closeSessionTransportOnLoop(session, false); });
    }
    return;
  }
  session->accepted = false;
  if (!session->events.empty() && !listener->stopping.load() && !listener->draining.load()
      && !session->queuedInPending) {
    session->queuedInPending = true;
    listener->pending.push_back(std::move(session));
    listener->changed.notify_all();
  }
}

void NetworkServerProviderSession::shutdownTransport() noexcept {
  const auto session = impl_ ? impl_->currentBridge() : nullptr;
  if (!session) return;
  interruptPending();
  {
    std::lock_guard lock(session->mutex);
    session->closedByApp = true;
    session->changed.notify_all();
  }
  if (const auto listener = session->listener.lock(); listener && listener->runtime) {
    try {
      listener->runtime->invokeCleanup([session](uv_loop_t&) {
        if (session->mode == SessionMode::Http2Stream || session->mode == SessionMode::Http3Stream) {
          shutdownH2OrH3StreamOnLoop(session);
        } else {
          shutdownSessionTransportOnLoop(session);
        }
      });
    } catch (...) {}
  }
}

void NetworkServerProviderSession::dispose() noexcept {
  const auto session = impl_ ? impl_->currentBridge() : nullptr;
  if (!session) return;
  std::shared_ptr<UnifiedListenerState> listener;
  {
    std::lock_guard lock(session->mutex);
    if (session->disposed.exchange(true, std::memory_order_acq_rel)) return;
    listener = session->tcpListenerOwner ? std::move(session->tcpListenerOwner) : session->listener.lock();
    ++session->generation;
    session->changed.notify_all();
  }
  if (listener && listener->runtime) {
    try {
      listener->runtime->invokeCleanup([session](uv_loop_t&) {
        if (session->mode == SessionMode::Http2Stream || session->mode == SessionMode::Http3Stream) {
          shutdownH2OrH3StreamOnLoop(session);
        } else {
          closeSessionTransportOnLoop(session, false);
        }
      });
    } catch (...) {}
    listener->releaseCapacity(session.get());
  }
}

}  // namespace ofsl::network::pal

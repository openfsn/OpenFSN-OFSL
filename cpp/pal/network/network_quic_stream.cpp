// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic PAL 流读写、连接方法与监听器接收/关闭方法实现。

#include "network_quic_internal.hpp"

#include <algorithm>
#include <chrono>
#include <cstring>
#include <utility>

namespace ofsl::network::pal {
namespace {

using namespace quic_detail;

[[nodiscard]] std::uint32_t normalizeWaitMs(std::optional<std::uint32_t> timeoutMs) {
  const auto effective = timeoutMs.value_or(30000U);
  if (effective == 0U) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC timeoutMs=0 不等待");
  }
  return effective;
}

[[nodiscard]] std::chrono::steady_clock::time_point makeDeadline(std::uint32_t timeoutMs) {
  return std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
}

}  // namespace

NetworkQuicStreamProvider::NetworkQuicStreamProvider(
    std::shared_ptr<QuicConnState> connection,
    std::shared_ptr<QuicStreamState> stream)
    : connection_(std::move(connection)), stream_(std::move(stream)) {}

NetworkQuicStreamProvider::~NetworkQuicStreamProvider() noexcept { dispose(); }

QuicStreamReadResult NetworkQuicStreamProvider::read(
    std::uint32_t maxBytes,
    std::optional<std::uint32_t> timeoutMs) {
  if (disposed_ || !connection_ || !stream_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC stream 已释放");
  }
  if (maxBytes == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC stream read maxBytes 必须非零");
  }
  const auto waitMs = normalizeWaitMs(timeoutMs);
  const auto deadline = makeDeadline(waitMs);
  std::vector<std::byte> outBytes;
  bool fin = false;
  std::uint64_t consumedCount = 0U;
  {
    std::unique_lock lock(stream_->mutex);
    for (;;) {
      if (stream_->disposed) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC stream 已释放");
      }
      if (!stream_->rxBuf.empty()) {
        const auto count = (std::min)(stream_->rxBuf.size(), static_cast<std::size_t>(maxBytes));
        outBytes.resize(count);
        for (std::size_t i = 0U; i < count; ++i) {
          outBytes[i] = static_cast<std::byte>(stream_->rxBuf[i]);
        }
        stream_->rxBuf.erase(stream_->rxBuf.begin(), stream_->rxBuf.begin() + static_cast<std::ptrdiff_t>(count));
        fin = stream_->remoteFin && stream_->rxBuf.empty();
        consumedCount = static_cast<std::uint64_t>(count);
        break;
      }
      if (stream_->remoteFin) {
        fin = true;
        break;
      }
      if (stream_->rxClosed) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC stream 或连接已关闭");
      }
      if (stream_->cv.wait_until(lock, deadline) == std::cv_status::timeout) {
        if (stream_->rxBuf.empty() && !stream_->remoteFin && !stream_->rxClosed && !stream_->disposed) {
          throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC stream read 超时");
        }
      }
    }
  }
  if (consumedCount > 0U && connection_) {
    try {
      const auto conn = connection_;
      const auto sid = stream_->streamId;
      conn->runtime.invoke([conn, sid, consumedCount](uv_loop_t&) {
        if (conn->conn != nullptr
            && !conn->closed.load(std::memory_order_acquire)
            && !conn->disposed.load(std::memory_order_acquire)) {
          (void)ngtcp2_conn_extend_max_stream_offset(conn->conn, sid, consumedCount);
          ngtcp2_conn_extend_max_offset(conn->conn, consumedCount);
          flushWritesOnLoop(conn);
        }
      });
    } catch (...) {
    }
  }
  return {std::move(outBytes), fin};
}

void NetworkQuicStreamProvider::unread(std::span<const std::byte> data) noexcept {
  if (data.empty() || !stream_) return;
  try {
    std::lock_guard lock(stream_->mutex);
    const auto* raw = reinterpret_cast<const std::uint8_t*>(data.data());
    stream_->rxBuf.insert(stream_->rxBuf.begin(), raw, raw + data.size());
    stream_->cv.notify_all();
  } catch (...) {
  }
}

std::uint32_t NetworkQuicStreamProvider::write(
    std::span<const std::byte> data,
    bool fin,
    std::optional<std::uint32_t> timeoutMs) {
  if (disposed_ || !connection_ || !stream_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC stream 已释放");
  }
  const auto waitMs = normalizeWaitMs(timeoutMs);
  const auto deadline = makeDeadline(waitMs);
  std::uint64_t targetStreamOffset = 0U;
  {
    std::lock_guard lock(stream_->mutex);
    if (stream_->disposed || stream_->txClosed || stream_->txFinQueued) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC stream 已关闭或已发送 FIN");
    }
    const auto* raw = reinterpret_cast<const std::uint8_t*>(data.data());
    if (!data.empty()) stream_->txBuf.insert(stream_->txBuf.end(), raw, raw + data.size());
    if (fin) stream_->txFinQueued = true;
    targetStreamOffset = stream_->txBaseStreamOffset + static_cast<std::uint64_t>(stream_->txBuf.size());
  }
  const auto conn = connection_;
  conn->runtime.invoke([conn](uv_loop_t&) { flushWritesOnLoop(conn); });

  std::unique_lock lock(stream_->mutex);
  while (!stream_->disposed && !stream_->txClosed) {
    const std::size_t remainingAfterBase = targetStreamOffset > stream_->txBaseStreamOffset
        ? static_cast<std::size_t>(targetStreamOffset - stream_->txBaseStreamOffset) : 0U;
    const bool bytesSent = stream_->txSentOffset >= remainingAfterBase;
    const bool finDone = !fin || stream_->txFinSent;
    if (bytesSent && finDone) {
      return static_cast<std::uint32_t>(data.size());
    }
    if (stream_->cv.wait_until(lock, deadline) == std::cv_status::timeout) {
      const std::size_t rem = targetStreamOffset > stream_->txBaseStreamOffset
          ? static_cast<std::size_t>(targetStreamOffset - stream_->txBaseStreamOffset) : 0U;
      if (stream_->txSentOffset >= rem && (!fin || stream_->txFinSent)) {
        return static_cast<std::uint32_t>(data.size());
      }
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC stream write 超时");
    }
  }
  throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC stream 或连接已关闭");
}

void NetworkQuicStreamProvider::dispose() noexcept {
  if (disposed_) return;
  disposed_ = true;
  if (!stream_) return;
  {
    std::lock_guard lock(stream_->mutex);
    stream_->disposed = true;
    stream_->rxClosed = true;
    stream_->txClosed = true;
    stream_->cv.notify_all();
  }
  if (connection_) {
    try {
      const auto conn = connection_;
      const auto sid = stream_->streamId;
      conn->runtime.invokeCleanup([conn, sid](uv_loop_t&) {
        if (conn->conn != nullptr
            && !conn->closed.load(std::memory_order_acquire)
            && !conn->disposed.load(std::memory_order_acquire)) {
          (void)ngtcp2_conn_shutdown_stream(conn->conn, 0U, sid, 0U);
          flushWritesOnLoop(conn);
        }
      });
    } catch (...) {
    }
  }
}

NetworkQuicConnectionProvider::NetworkQuicConnectionProvider(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::shared_ptr<QuicConnState> state)
    : provider_(std::move(provider)), state_(std::move(state)) {}

NetworkQuicConnectionProvider::~NetworkQuicConnectionProvider() noexcept { dispose(); }

QuicConnectionInfo NetworkQuicConnectionProvider::info() const {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  std::lock_guard lock(state_->mutex);
  if (state_->disposed.load(std::memory_order_acquire)) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  }
  QuicConnectionInfo result;
  result.local = fromSockaddr(reinterpret_cast<const sockaddr*>(&state_->localAddr));
  result.peer = fromSockaddr(reinterpret_cast<const sockaddr*>(&state_->remoteAddr));
  result.alpn = state_->negotiatedAlpn;
  result.addressValidated = state_->addressValidated;
  result.peerAuthenticated = state_->peerAuthenticated;
  result.peerCertSha256Hex = state_->peerCertSha256Hex;
  result.peerSpkiSha256Base64 = state_->peerSpkiSha256Base64;
  result.maxDatagramPayloadBytes = state_->maxDatagramPayloadBytes;
  result.provider = state_->providerIdentity;
  result.state = state_->closed.load(std::memory_order_acquire)
      ? QuicResourceState::Failed : QuicResourceState::Open;
  return result;
}

std::unique_ptr<NetworkQuicStreamProvider> NetworkQuicConnectionProvider::openStream(bool bidirectional) {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  std::shared_ptr<QuicStreamState> stream;
  int rc = 0;
  state_->runtime.invoke([this, bidirectional, &stream, &rc](uv_loop_t&) {
    if (state_->disposed.load(std::memory_order_acquire)
        || state_->closed.load(std::memory_order_acquire)
        || state_->conn == nullptr) {
      rc = NGTCP2_ERR_CLOSING;
      return;
    }
    std::int64_t sid = -1;
    rc = bidirectional
        ? ngtcp2_conn_open_bidi_stream(state_->conn, &sid, nullptr)
        : ngtcp2_conn_open_uni_stream(state_->conn, &sid, nullptr);
    if (rc != 0) return;
    stream = std::make_shared<QuicStreamState>();
    stream->streamId = sid;
    stream->bidirectional = bidirectional;
    stream->localInitiated = true;
    std::lock_guard lock(state_->mutex);
    state_->streams.emplace(sid, stream);
  });
  if (rc == NGTCP2_ERR_STREAM_ID_BLOCKED) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC 并发流数量已达对端上限");
  }
  if (rc != 0 || !stream) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 无法打开新流");
  }
  return std::make_unique<NetworkQuicStreamProvider>(state_, std::move(stream));
}

std::unique_ptr<NetworkQuicStreamProvider> NetworkQuicConnectionProvider::acceptStream(
    std::optional<std::uint32_t> timeoutMs) {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  const auto deadline = makeDeadline(normalizeWaitMs(timeoutMs));
  std::unique_lock lock(state_->mutex);
  for (;;) {
    if (state_->disposed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
    }
    if (!state_->incomingStreams.empty()) {
      auto stream = std::move(state_->incomingStreams.front());
      state_->incomingStreams.pop_front();
      return std::make_unique<NetworkQuicStreamProvider>(state_, std::move(stream));
    }
    if (state_->closed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已关闭");
    }
    if (state_->cv.wait_until(lock, deadline) == std::cv_status::timeout) {
      if (state_->incomingStreams.empty()
          && !state_->closed.load(std::memory_order_acquire)
          && !state_->disposed.load(std::memory_order_acquire)) {
        throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC acceptStream 超时");
      }
    }
  }
}

void NetworkQuicConnectionProvider::sendDatagram(std::span<const std::byte> data) {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  {
    std::lock_guard lock(state_->mutex);
    if (state_->disposed.load(std::memory_order_acquire)
        || state_->closed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 不可用");
    }
    if (state_->maxDatagramPayloadBytes == 0U) {
      throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "对端未协商 RFC 9221 Datagram 支持");
    }
    if (data.size() > state_->maxDatagramPayloadBytes) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC Datagram 长度超过对端允许上限");
    }
    if (state_->txDatagrams.size() >= kMaxQuicQueuedDatagrams) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "QUIC 发送 Datagram 队列已满");
    }
    const auto* raw = reinterpret_cast<const std::uint8_t*>(data.data());
    state_->txDatagrams.emplace_back(raw, raw + data.size());
  }
  state_->runtime.invoke([state = state_](uv_loop_t&) { flushWritesOnLoop(state); });
}

std::vector<std::byte> NetworkQuicConnectionProvider::receiveDatagram(
    std::optional<std::uint32_t> timeoutMs) {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  const auto deadline = makeDeadline(normalizeWaitMs(timeoutMs));
  std::unique_lock lock(state_->mutex);
  for (;;) {
    if (state_->disposed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
    }
    if (!state_->rxDatagrams.empty()) {
      auto front = std::move(state_->rxDatagrams.front());
      state_->rxDatagrams.pop_front();
      state_->rxDatagramBytes -= (std::min)(state_->rxDatagramBytes, front.size());
      std::vector<std::byte> out(front.size());
      if (!front.empty()) std::memcpy(out.data(), front.data(), front.size());
      return out;
    }
    if (state_->closed.load(std::memory_order_acquire)) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已关闭");
    }
    if (state_->cv.wait_until(lock, deadline) == std::cv_status::timeout) {
      if (state_->rxDatagrams.empty()
          && !state_->closed.load(std::memory_order_acquire)
          && !state_->disposed.load(std::memory_order_acquire)) {
        throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC receiveDatagram 超时");
      }
    }
  }
}

void NetworkQuicConnectionProvider::unreadDatagram(std::span<const std::byte> data) noexcept {
  if (!state_) return;
  try {
    std::lock_guard lock(state_->mutex);
    const auto* raw = reinterpret_cast<const std::uint8_t*>(data.data());
    state_->rxDatagrams.emplace_front(raw, raw + data.size());
    state_->rxDatagramBytes += data.size();
    state_->cv.notify_all();
  } catch (...) {
  }
}

void NetworkQuicConnectionProvider::close(
    std::uint64_t appErrorCode,
    std::optional<std::string_view> reason) {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  std::string reasonCopy = reason.has_value() ? std::string(*reason) : std::string{};
  state_->runtime.invokeCleanup([state = state_, appErrorCode, reasonCopy = std::move(reasonCopy)](uv_loop_t&) {
    if (state->conn != nullptr
        && !state->disposed.load(std::memory_order_acquire)
        && !state->closed.load(std::memory_order_acquire)) {
      ngtcp2_ccerr_set_application_error(
          &state->lastError, appErrorCode,
          reasonCopy.empty() ? nullptr : reinterpret_cast<const std::uint8_t*>(reasonCopy.data()),
          reasonCopy.size());
      sendConnectionCloseOnLoop(state);
    }
    failAllConnWaiters(*state, OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已主动关闭");
    unregisterConnFromListenerOnLoop(state);
  });
}

void NetworkQuicConnectionProvider::dispose() noexcept {
  if (!state_) return;
  if (state_->disposed.exchange(true, std::memory_order_acq_rel)) return;
  try {
    state_->runtime.invokeCleanup([state = state_](uv_loop_t&) {
      if (state->conn != nullptr && !state->closed.load(std::memory_order_acquire)) {
        ngtcp2_ccerr_set_application_error(&state->lastError, 0U, nullptr, 0U);
        sendConnectionCloseOnLoop(state);
      }
      unregisterConnFromListenerOnLoop(state);
    });
  } catch (...) {
  }
  failAllConnWaiters(*state_, OFSN_ERR_NOT_INITIALIZED, "QUIC connection 已释放");
  closeConnHandlesAndWait(*state_);
  state_.reset();
  if (provider_) provider_->dispose();
}

NetworkQuicListenerProvider::NetworkQuicListenerProvider(
    std::unique_ptr<NetworkUnitProvider> provider,
    std::shared_ptr<QuicListenerState> state)
    : provider_(std::move(provider)), state_(std::move(state)) {}

NetworkQuicListenerProvider::~NetworkQuicListenerProvider() noexcept { dispose(); }

QuicEndpoint NetworkQuicListenerProvider::localEndpoint() const {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC listener 已释放");
  return fromSockaddr(reinterpret_cast<const sockaddr*>(&state_->localAddr));
}

std::unique_ptr<NetworkQuicConnectionProvider> NetworkQuicListenerProvider::accept(
    const ofsl::runtime::ContextLease& context,
    std::optional<std::uint32_t> timeoutMs) {
  if (!state_) throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC listener 已释放");
  const auto deadline = makeDeadline(normalizeWaitMs(timeoutMs));
  std::shared_ptr<QuicConnState> accepted;
  {
    std::unique_lock lock(state_->mutex);
    for (;;) {
      if (state_->disposed.load(std::memory_order_acquire)) {
        throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "QUIC listener 已释放");
      }
      if (!state_->acceptedQueue.empty()) {
        accepted = std::move(state_->acceptedQueue.front());
        state_->acceptedQueue.pop_front();
        break;
      }
      if (state_->cv.wait_until(lock, deadline) == std::cv_status::timeout) {
        if (state_->acceptedQueue.empty() && !state_->disposed.load(std::memory_order_acquire)) {
          throw NetworkProviderError(OFSN_ERR_TIMEOUT, "QUIC accept 超时");
        }
      }
    }
  }
  (void)context;
  return std::make_unique<NetworkQuicConnectionProvider>(nullptr, std::move(accepted));
}

void NetworkQuicListenerProvider::dispose() noexcept {
  if (!state_) return;
  if (state_->disposed.exchange(true, std::memory_order_acq_rel)) return;
  std::deque<std::shared_ptr<QuicConnState>> queuedConns;
  {
    std::lock_guard lock(state_->mutex);
    queuedConns = std::move(state_->acceptedQueue);
    state_->acceptedQueue.clear();
    state_->cv.notify_all();
  }
  std::vector<std::shared_ptr<QuicConnState>> connsToClose;
  try {
    state_->runtime.invokeCleanup([state = state_, &connsToClose](uv_loop_t&) {
      connsToClose = std::move(state->activeConns);
      state->cidMap.clear();
      state->initialDcidMap.clear();
      for (const auto& c : connsToClose) {
        if (c) beginCloseConnHandlesOnLoop(c);
      }
    });
  } catch (...) {
  }
  closeListenerHandlesAndWait(*state_);
  for (const auto& c : connsToClose) {
    if (c) failAllConnWaiters(*c, OFSN_ERR_NOT_INITIALIZED, "QUIC listener 已关闭");
  }
  for (const auto& c : queuedConns) {
    if (c) {
      c->disposed.store(true, std::memory_order_release);
      failAllConnWaiters(*c, OFSN_ERR_NOT_INITIALIZED, "QUIC listener 已关闭");
      closeConnHandlesAndWait(*c);
    }
  }
  state_.reset();
  if (provider_) provider_->dispose();
}

}  // namespace ofsl::network::pal

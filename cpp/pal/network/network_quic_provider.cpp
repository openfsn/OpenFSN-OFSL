// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic PAL 核心事件循环驱动、ngtcp2 回调桥接与报文收发调度实现。

#include "network_quic_internal.hpp"

#include <openssl/err.h>
#include <openssl/x509.h>

#include <algorithm>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::network::pal {
namespace quic_detail {
namespace {

struct UdpSendRequest final {
  uv_udp_send_t req{};
  std::vector<std::uint8_t> payload;
};

void onUdpSendCompleted(uv_udp_send_t* req, int) noexcept {
  delete static_cast<UdpSendRequest*>(req->data);
}

void onConnUdpClosed(uv_handle_t* handle) noexcept {
  std::unique_ptr<QuicUvHandleBox<uv_udp_t, QuicConnState>> box(
      static_cast<QuicUvHandleBox<uv_udp_t, QuicConnState>*>(handle->data));
  if (!box) return;
  auto state = box->owner.lock();
  if (!state) return;
  std::shared_ptr<QuicConnState> releaseSelf;
  {
    std::lock_guard lock(state->closeMutex);
    if (state->pendingCloseHandles != 0U) --state->pendingCloseHandles;
    if (state->pendingCloseHandles == 0U) {
      releaseSelf = std::move(state->closeSelfKeepAlive);
    }
    state->closeCv.notify_all();
  }
}

void onConnTimerClosed(uv_handle_t* handle) noexcept {
  std::unique_ptr<QuicUvHandleBox<uv_timer_t, QuicConnState>> box(
      static_cast<QuicUvHandleBox<uv_timer_t, QuicConnState>*>(handle->data));
  if (!box) return;
  auto state = box->owner.lock();
  if (!state) return;
  std::shared_ptr<QuicConnState> releaseSelf;
  {
    std::lock_guard lock(state->closeMutex);
    if (state->pendingCloseHandles != 0U) --state->pendingCloseHandles;
    if (state->pendingCloseHandles == 0U) {
      releaseSelf = std::move(state->closeSelfKeepAlive);
    }
    state->closeCv.notify_all();
  }
}

void onListenerUdpClosed(uv_handle_t* handle) noexcept {
  std::unique_ptr<QuicUvHandleBox<uv_udp_t, QuicListenerState>> box(
      static_cast<QuicUvHandleBox<uv_udp_t, QuicListenerState>*>(handle->data));
  if (!box) return;
  auto listener = box->owner.lock();
  if (!listener) return;
  std::shared_ptr<QuicListenerState> releaseSelf;
  {
    std::lock_guard lock(listener->closeMutex);
    if (listener->pendingCloseHandles != 0U) --listener->pendingCloseHandles;
    if (listener->pendingCloseHandles == 0U) {
      releaseSelf = std::move(listener->closeSelfKeepAlive);
    }
    listener->closeCv.notify_all();
  }
}

ngtcp2_conn* getConnFromRef(ngtcp2_crypto_conn_ref* ref) noexcept {
  if (ref == nullptr || ref->user_data == nullptr) return nullptr;
  return static_cast<QuicConnState*>(ref->user_data)->conn;
}

void onRandCb(std::uint8_t* dest, std::size_t destlen, const ngtcp2_rand_ctx*) noexcept {
  if (dest != nullptr && destlen > 0U) {
    (void)RAND_bytes(dest, static_cast<int>(destlen));
  }
}

int onGetNewConnectionId(
    ngtcp2_conn*,
    ngtcp2_cid* cid,
    std::uint8_t* token,
    std::size_t cidlen,
    void* userData) noexcept {
  if (RAND_bytes(cid->data, static_cast<int>(cidlen)) != 1
      || RAND_bytes(token, NGTCP2_STATELESS_RESET_TOKENLEN) != 1) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
  cid->datalen = cidlen;
  auto* state = static_cast<QuicConnState*>(userData);
  if (state != nullptr && state->isServer) {
    try {
      state->registeredCids.push_back(*cid);
      auto self = state->weak_from_this().lock();
      if (self) {
        if (auto listener = state->listenerWeak.lock()) {
          listener->cidMap.insert_or_assign(cidKey(*cid), std::move(self));
        }
      }
    } catch (...) {
      return NGTCP2_ERR_CALLBACK_FAILURE;
    }
  }
  return 0;
}

int onRemoveConnectionId(ngtcp2_conn*, const ngtcp2_cid* cid, void* userData) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state != nullptr && state->isServer && cid != nullptr) {
    if (auto listener = state->listenerWeak.lock()) {
      listener->cidMap.erase(cidKey(*cid));
    }
  }
  return 0;
}

int onHandshakeCompleted(ngtcp2_conn* conn, void* userData) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr || state->ssl == nullptr) return NGTCP2_ERR_CALLBACK_FAILURE;
  try {
    std::string certHex;
    std::string spkiB64;
    bool hasPeerCert = false;
    detail::UniqueX509 peerCert(SSL_get_peer_certificate(state->ssl));
    if (peerCert) {
      hasPeerCert = true;
      (void)extractPeerCertDigests(peerCert.get(), certHex, spkiB64);
    }
    if (!state->isServer) {
      if (!hasPeerCert) {
        std::lock_guard lock(state->mutex);
        state->terminalStatus = OFSN_ERR_PERMISSION_DENIED;
        state->terminalDetail = "QUIC 服务端未提供有效 TLS 证书";
        return NGTCP2_ERR_CALLBACK_FAILURE;
      }
      if (verifyPeerPins(peerCert.get(), state->pinnedCertSha256Hex, state->pinnedSpkiSha256Base64) != OFSN_OK) {
        std::lock_guard lock(state->mutex);
        state->terminalStatus = OFSN_ERR_PERMISSION_DENIED;
        state->terminalDetail = "QUIC 服务端证书 DER/SPKI Pin 校验失败";
        ngtcp2_ccerr_set_application_error(&state->lastError, 0x100U, nullptr, 0U);
        return NGTCP2_ERR_CALLBACK_FAILURE;
      }
    }
    const unsigned char* alpnPtr = nullptr;
    unsigned int alpnLen = 0U;
    SSL_get0_alpn_selected(state->ssl, &alpnPtr, &alpnLen);
    std::string alpn;
    if (alpnPtr != nullptr && alpnLen > 0U) {
      alpn.assign(reinterpret_cast<const char*>(alpnPtr), alpnLen);
    }
    std::uint32_t maxDgramPayload = 0U;
    if (const auto* remoteParams = ngtcp2_conn_get_remote_transport_params(conn);
        remoteParams != nullptr && remoteParams->max_datagram_frame_size > 0U) {
      const auto txUdp = ngtcp2_conn_get_path_max_tx_udp_payload_size(conn);
      const auto cap = txUdp > 64U ? txUdp - 64U : 0U;
      const auto effective = (std::min)(
          static_cast<std::uint64_t>(remoteParams->max_datagram_frame_size),
          static_cast<std::uint64_t>(cap));
      const auto capU32 = static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)());
      maxDgramPayload = static_cast<std::uint32_t>((std::min)(effective, capU32));
    }
    std::shared_ptr<QuicListenerState> listener;
    bool pushToListener = false;
    {
      std::lock_guard lock(state->mutex);
      state->peerAuthenticated = hasPeerCert;
      if (hasPeerCert) {
        state->peerCertSha256Hex = std::move(certHex);
        state->peerSpkiSha256Base64 = std::move(spkiB64);
      }
      state->negotiatedAlpn = std::move(alpn);
      state->maxDatagramPayloadBytes = maxDgramPayload;
      state->addressValidated = true;
      state->handshakeDone = true;
      if (state->isServer) {
        state->handshakeConfirmed = true;
        if (!state->acceptedPushed) {
          state->acceptedPushed = true;
          pushToListener = true;
        }
      }
      state->cv.notify_all();
    }
    if (pushToListener) {
      if (state->initialClientDcid.has_value()) {
        if (auto l = state->listenerWeak.lock()) {
          l->initialDcidMap.erase(cidKey(*state->initialClientDcid));
        }
        state->initialClientDcid.reset();
      }
      listener = state->listenerWeak.lock();
      if (listener) {
        auto self = state->weak_from_this().lock();
        std::lock_guard llock(listener->mutex);
        if (!listener->disposed.load(std::memory_order_acquire) && self) {
          listener->acceptedQueue.push_back(std::move(self));
          listener->cv.notify_one();
        }
      }
    }
    return 0;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

int onHandshakeConfirmed(ngtcp2_conn*, void* userData) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr) return 0;
  std::lock_guard lock(state->mutex);
  state->handshakeConfirmed = true;
  state->addressValidated = true;
  state->cv.notify_all();
  return 0;
}

int onStreamOpen(ngtcp2_conn* conn, std::int64_t streamId, void* userData) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr) return 0;
  const bool localInit = ngtcp2_conn_is_local_stream(conn, streamId) != 0;
  if (localInit) return 0;
  try {
    auto stream = std::make_shared<QuicStreamState>();
    stream->streamId = streamId;
    stream->bidirectional = ngtcp2_is_bidi_stream(streamId) != 0;
    stream->localInitiated = false;
    std::lock_guard lock(state->mutex);
    if (state->streams.try_emplace(streamId, stream).second) {
      state->incomingStreams.push_back(stream);
      state->cv.notify_all();
    }
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
  return 0;
}

int onRecvStreamData(
    ngtcp2_conn* conn,
    std::uint32_t flags,
    std::int64_t streamId,
    std::uint64_t,
    const std::uint8_t* data,
    std::size_t datalen,
    void* userData,
    void*) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr) return 0;
  std::shared_ptr<QuicStreamState> stream;
  {
    std::lock_guard lock(state->mutex);
    const auto it = state->streams.find(streamId);
    if (it == state->streams.end()) {
      stream = std::make_shared<QuicStreamState>();
      stream->streamId = streamId;
      stream->bidirectional = ngtcp2_is_bidi_stream(streamId) != 0;
      stream->localInitiated = ngtcp2_conn_is_local_stream(conn, streamId) != 0;
      state->streams.emplace(streamId, stream);
      if (!stream->localInitiated) {
        state->incomingStreams.push_back(stream);
        state->cv.notify_all();
      }
    } else {
      stream = it->second;
    }
  }
  std::lock_guard slock(stream->mutex);
  if (datalen > 0U && data != nullptr) {
    stream->rxBuf.insert(stream->rxBuf.end(), data, data + datalen);
  }
  if ((flags & NGTCP2_STREAM_DATA_FLAG_FIN) != 0U) {
    stream->remoteFin = true;
  }
  stream->cv.notify_all();
  return 0;
}

int onAckedStreamDataOffset(
    ngtcp2_conn*,
    std::int64_t streamId,
    std::uint64_t offset,
    std::uint64_t datalen,
    void* userData,
    void*) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr || datalen == 0U) return 0;
  std::shared_ptr<QuicStreamState> stream;
  {
    std::lock_guard lock(state->mutex);
    const auto it = state->streams.find(streamId);
    if (it == state->streams.end()) return 0;
    stream = it->second;
  }
  std::lock_guard slock(stream->mutex);
  const auto ackEnd = offset + datalen;
  if (ackEnd > stream->txBaseStreamOffset) {
    const auto consume = static_cast<std::size_t>(
        (std::min)(static_cast<std::uint64_t>(stream->txBuf.size()), ackEnd - stream->txBaseStreamOffset));
    if (consume > 0U) {
      stream->txBuf.erase(stream->txBuf.begin(), stream->txBuf.begin() + static_cast<std::ptrdiff_t>(consume));
      stream->txBaseStreamOffset += consume;
      stream->txSentOffset -= (std::min)(stream->txSentOffset, consume);
    }
  }
  stream->cv.notify_all();
  return 0;
}

int onStreamClose(
    ngtcp2_conn*,
    std::uint32_t,
    std::int64_t streamId,
    std::uint64_t,
    void* userData,
    void*) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr) return 0;
  std::shared_ptr<QuicStreamState> stream;
  {
    std::lock_guard lock(state->mutex);
    const auto it = state->streams.find(streamId);
    if (it == state->streams.end()) return 0;
    stream = it->second;
  }
  std::lock_guard slock(stream->mutex);
  stream->rxClosed = true;
  stream->txClosed = true;
  stream->cv.notify_all();
  return 0;
}

int onExtendMaxLocalStreams(ngtcp2_conn*, std::uint64_t, void* userData) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state != nullptr) {
    std::lock_guard lock(state->mutex);
    state->cv.notify_all();
  }
  return 0;
}

int onExtendMaxStreamData(ngtcp2_conn*, std::int64_t streamId, std::uint64_t, void* userData, void*) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr) return 0;
  std::shared_ptr<QuicStreamState> stream;
  {
    std::lock_guard lock(state->mutex);
    const auto it = state->streams.find(streamId);
    if (it == state->streams.end()) return 0;
    stream = it->second;
  }
  std::lock_guard slock(stream->mutex);
  stream->cv.notify_all();
  return 0;
}

int onRecvDatagram(
    ngtcp2_conn*,
    std::uint32_t,
    const std::uint8_t* data,
    std::size_t datalen,
    void* userData) noexcept {
  auto* state = static_cast<QuicConnState*>(userData);
  if (state == nullptr) return 0;
  try {
    std::vector<std::uint8_t> dgram;
    if (datalen > 0U && data != nullptr) dgram.assign(data, data + datalen);
    std::lock_guard lock(state->mutex);
    if (state->rxDatagrams.size() >= kMaxQuicQueuedDatagrams
        || state->rxDatagramBytes + dgram.size() > kMaxQuicRxDatagramTotalBytes) {
      // RFC 9221 Datagram 为不可靠数据报，超限丢弃新包以防止无界队列 OOM DoS。
      return 0;
    }
    state->rxDatagramBytes += dgram.size();
    state->rxDatagrams.push_back(std::move(dgram));
    state->cv.notify_all();
    return 0;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

void onExpiryTimer(uv_timer_t* timer) noexcept {
  if (timer == nullptr || timer->data == nullptr) return;
  auto* box = static_cast<QuicUvHandleBox<uv_timer_t, QuicConnState>*>(timer->data);
  auto state = box->owner.lock();
  if (!state || state->conn == nullptr) return;
  if (state->disposed.load(std::memory_order_acquire)
      || state->closed.load(std::memory_order_acquire)) {
    return;
  }
  const int rv = ngtcp2_conn_handle_expiry(state->conn, nowNanoseconds());
  if (rv != 0) {
    handleConnReadErrorOnLoop(state, rv);
    return;
  }
  flushWritesOnLoop(state);
}

void scheduleExpiryTimerOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept {
  if (!state || state->timerBox == nullptr || state->conn == nullptr
      || state->disposed.load(std::memory_order_acquire)
      || state->closed.load(std::memory_order_acquire)) {
    return;
  }
  auto* timer = &state->timerBox->handle;
  if (uv_is_closing(reinterpret_cast<uv_handle_t*>(timer))) return;
  const auto expiry = ngtcp2_conn_get_expiry(state->conn);
  if (expiry == (std::numeric_limits<ngtcp2_tstamp>::max)()) {
    (void)uv_timer_stop(timer);
    return;
  }
  const auto now = nowNanoseconds();
  std::uint64_t delayMs = 1U;
  if (expiry > now) {
    delayMs = (std::max)(
        static_cast<std::uint64_t>(1U),
        static_cast<std::uint64_t>((expiry - now + 999999ULL) / 1000000ULL));
  }
  (void)uv_timer_start(timer, onExpiryTimer, delayMs, 0U);
}

}  // namespace

ngtcp2_tstamp nowNanoseconds() noexcept {
  return static_cast<ngtcp2_tstamp>(
      std::chrono::duration_cast<std::chrono::nanoseconds>(
          std::chrono::steady_clock::now().time_since_epoch())
          .count());
}

std::string cidKey(const ngtcp2_cid& cid) {
  return cidKey(cid.data, cid.datalen);
}

std::string cidKey(const std::uint8_t* data, std::size_t len) {
  if (data == nullptr || len == 0U) return {};
  return std::string(reinterpret_cast<const char*>(data), len);
}

void toSockaddr(const QuicEndpoint& endpoint, sockaddr_storage& out, int& outLen) {
  if (endpoint.address.empty() || endpoint.port == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC endpoint 非法");
  }
  std::memset(&out, 0, sizeof(out));
  if (endpoint.family == QuicAddressFamily::IPv4) {
    if (endpoint.scopeId.has_value()) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC IPv4 不允许 scopeId");
    }
    sockaddr_in v4{};
    if (uv_ip4_addr(endpoint.address.c_str(), endpoint.port, &v4) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC IPv4 地址非法");
    }
    std::memcpy(&out, &v4, sizeof(v4));
    outLen = static_cast<int>(sizeof(v4));
    return;
  }
  if (endpoint.family == QuicAddressFamily::IPv6) {
    sockaddr_in6 v6{};
    if (uv_ip6_addr(endpoint.address.c_str(), endpoint.port, &v6) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC IPv6 地址非法");
    }
    v6.sin6_scope_id = endpoint.scopeId.value_or(0U);
    std::memcpy(&out, &v6, sizeof(v6));
    outLen = static_cast<int>(sizeof(v6));
    return;
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "QUIC address family 非法");
}

QuicEndpoint fromSockaddr(const sockaddr* addr) {
  if (addr == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC sockaddr 为空");
  std::array<char, INET6_ADDRSTRLEN> text{};
  if (addr->sa_family == AF_INET) {
    const auto* v4 = reinterpret_cast<const sockaddr_in*>(addr);
    if (uv_ip4_name(v4, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC IPv4 格式化失败");
    }
    return {QuicAddressFamily::IPv4, text.data(), std::nullopt, ntohs(v4->sin_port)};
  }
  if (addr->sa_family == AF_INET6) {
    const auto* v6 = reinterpret_cast<const sockaddr_in6*>(addr);
    if (uv_ip6_name(v6, text.data(), text.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC IPv6 格式化失败");
    }
    const auto scope = v6->sin6_scope_id == 0U ? std::nullopt : std::optional<std::uint32_t>(v6->sin6_scope_id);
    return {QuicAddressFamily::IPv6, text.data(), scope, ntohs(v6->sin6_port)};
  }
  throw NetworkProviderError(OFSN_ERR_INTERNAL, "QUIC 返回未知地址族");
}

ngtcp2_callbacks makeNgtcp2Callbacks(bool isServer) noexcept {
  ngtcp2_callbacks cb{};
  if (isServer) {
    cb.recv_client_initial = ngtcp2_crypto_recv_client_initial_cb;
  } else {
    cb.client_initial = ngtcp2_crypto_client_initial_cb;
    cb.recv_retry = ngtcp2_crypto_recv_retry_cb;
    cb.version_negotiation = ngtcp2_crypto_version_negotiation_cb;
  }
  cb.recv_crypto_data = ngtcp2_crypto_recv_crypto_data_cb;
  cb.handshake_completed = onHandshakeCompleted;
  cb.handshake_confirmed = onHandshakeConfirmed;
  cb.encrypt = ngtcp2_crypto_encrypt_cb;
  cb.decrypt = ngtcp2_crypto_decrypt_cb;
  cb.hp_mask = ngtcp2_crypto_hp_mask_cb;
  cb.recv_stream_data = onRecvStreamData;
  cb.acked_stream_data_offset = onAckedStreamDataOffset;
  cb.stream_open = onStreamOpen;
  cb.stream_close = onStreamClose;
  cb.extend_max_local_streams_bidi = onExtendMaxLocalStreams;
  cb.extend_max_local_streams_uni = onExtendMaxLocalStreams;
  cb.extend_max_stream_data = onExtendMaxStreamData;
  cb.rand = onRandCb;
  cb.get_new_connection_id = onGetNewConnectionId;
  cb.remove_connection_id = onRemoveConnectionId;
  cb.update_key = ngtcp2_crypto_update_key_cb;
  cb.delete_crypto_aead_ctx = ngtcp2_crypto_delete_crypto_aead_ctx_cb;
  cb.delete_crypto_cipher_ctx = ngtcp2_crypto_delete_crypto_cipher_ctx_cb;
  cb.get_path_challenge_data = ngtcp2_crypto_get_path_challenge_data_cb;
  cb.recv_datagram = onRecvDatagram;
  return cb;
}

void sendUdpPacketOnLoop(
    uv_udp_t& udp,
    const sockaddr* remoteAddr,
    std::vector<std::uint8_t> payload) noexcept {
  if (remoteAddr == nullptr || payload.empty()
      || uv_is_closing(reinterpret_cast<uv_handle_t*>(&udp))) {
    return;
  }
  auto* req = new (std::nothrow) UdpSendRequest{};
  if (req == nullptr) return;
  req->payload = std::move(payload);
  req->req.data = req;
  const uv_buf_t buf = uv_buf_init(
      reinterpret_cast<char*>(req->payload.data()),
      static_cast<unsigned int>(req->payload.size()));
  const int rc = uv_udp_send(&req->req, &udp, &buf, 1U, remoteAddr, onUdpSendCompleted);
  if (rc != 0) delete req;
}

void sendPacketForConnOnLoop(
    QuicConnState& state,
    const sockaddr* remoteAddr,
    std::vector<std::uint8_t> payload) noexcept {
  if (state.ownsUdp) {
    if (state.udpBox != nullptr) sendUdpPacketOnLoop(state.udpBox->handle, remoteAddr, std::move(payload));
  } else if (auto listener = state.listenerWeak.lock()) {
    if (listener->udpBox != nullptr) {
      sendUdpPacketOnLoop(listener->udpBox->handle, remoteAddr, std::move(payload));
    }
  }
}

void sendConnectionCloseOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept {
  if (!state || state->conn == nullptr) return;
  if (ngtcp2_conn_in_closing_period(state->conn) || ngtcp2_conn_in_draining_period(state->conn)) {
    return;
  }
  ngtcp2_path_storage ps{};
  ngtcp2_path_storage_zero(&ps);
  ngtcp2_pkt_info pi{};
  std::array<std::uint8_t, NGTCP2_MAX_UDP_PAYLOAD_SIZE> buf{};
  if (state->lastError.type == NGTCP2_CCERR_TYPE_TRANSPORT && state->lastError.error_code == 0U
      && state->lastError.reason == nullptr) {
    ngtcp2_ccerr_default(&state->lastError);
  }
  const auto nwrite = ngtcp2_conn_write_connection_close(
      state->conn, &ps.path, &pi, buf.data(), buf.size(), &state->lastError, nowNanoseconds());
  if (nwrite > 0) {
    sendPacketForConnOnLoop(
        *state,
        ps.path.remote.addr != nullptr ? ps.path.remote.addr : reinterpret_cast<const sockaddr*>(&state->remoteAddr),
        std::vector<std::uint8_t>(buf.data(), buf.data() + static_cast<std::size_t>(nwrite)));
  }
}

void flushWritesOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept {
  if (!state || state->conn == nullptr
      || state->disposed.load(std::memory_order_acquire)
      || state->closed.load(std::memory_order_acquire)) {
    return;
  }
  if (ngtcp2_conn_in_closing_period(state->conn) || ngtcp2_conn_in_draining_period(state->conn)) {
    return;
  }
  const auto maxPkt = (std::max)(
      static_cast<std::size_t>(1200U),
      ngtcp2_conn_get_path_max_tx_udp_payload_size(state->conn));
  std::vector<std::uint8_t> pkt(maxPkt);
  ngtcp2_path_storage ps{};
  ngtcp2_path_storage_zero(&ps);
  ngtcp2_pkt_info pi{};

  // 1. 发送 RFC 9221 Datagram 队列
  for (int guard = 0; guard < 64; ++guard) {
    std::vector<std::uint8_t> frontDgram;
    {
      std::lock_guard lock(state->mutex);
      if (state->txDatagrams.empty()) break;
      frontDgram = state->txDatagrams.front();
    }
    int accepted = 0;
    const ngtcp2_vec vec{
        frontDgram.empty() ? nullptr : frontDgram.data(),
        frontDgram.size()};
    const auto now = nowNanoseconds();
    const auto nwrite = ngtcp2_conn_writev_datagram(
        state->conn, &ps.path, &pi, pkt.data(), pkt.size(), &accepted,
        0U, state->nextDatagramId++, &vec, frontDgram.empty() ? 0U : 1U, now);
    if (accepted != 0) {
      std::lock_guard lock(state->mutex);
      if (!state->txDatagrams.empty()) state->txDatagrams.pop_front();
    }
    if (nwrite > 0) {
      ngtcp2_conn_update_pkt_tx_time(state->conn, now);
      sendPacketForConnOnLoop(
          *state,
          ps.path.remote.addr != nullptr ? ps.path.remote.addr : reinterpret_cast<const sockaddr*>(&state->remoteAddr),
          std::vector<std::uint8_t>(pkt.data(), pkt.data() + static_cast<std::size_t>(nwrite)));
    } else if (nwrite == 0 || accepted == 0) {
      break;
    } else {
      break;
    }
  }

  // 2. 发送可写流分片与 FIN
  std::vector<std::shared_ptr<QuicStreamState>> streamList;
  {
    std::lock_guard lock(state->mutex);
    streamList.reserve(state->streams.size());
    for (const auto& [_, s] : state->streams) streamList.push_back(s);
  }
  for (const auto& stream : streamList) {
    for (int guard = 0; guard < 64; ++guard) {
      std::array<std::uint8_t, 4096> chunk{};
      std::size_t chunkLen = 0U;
      std::uint32_t flags = NGTCP2_WRITE_STREAM_FLAG_NONE;
      {
        std::lock_guard slock(stream->mutex);
        if (stream->txClosed || stream->disposed) break;
        const bool needFin = stream->txFinQueued && !stream->txFinSent;
        if (stream->txSentOffset >= stream->txBuf.size() && !needFin) break;
        const auto available = stream->txBuf.size() - stream->txSentOffset;
        chunkLen = (std::min)(available, chunk.size());
        if (chunkLen > 0U) {
          std::memcpy(chunk.data(), stream->txBuf.data() + stream->txSentOffset, chunkLen);
        }
        if (needFin && chunkLen == available) flags |= NGTCP2_WRITE_STREAM_FLAG_FIN;
      }
      ngtcp2_vec vec{chunkLen > 0U ? chunk.data() : nullptr, chunkLen};
      ngtcp2_ssize pdatalen = -1;
      const auto now = nowNanoseconds();
      const auto nwrite = ngtcp2_conn_writev_stream(
          state->conn, &ps.path, &pi, pkt.data(), pkt.size(), &pdatalen,
          flags, stream->streamId, chunkLen > 0U ? &vec : nullptr, chunkLen > 0U ? 1U : 0U, now);
      if (pdatalen > 0) {
        std::lock_guard slock(stream->mutex);
        stream->txSentOffset += static_cast<std::size_t>(pdatalen);
        if (stream->txFinQueued && !stream->txFinSent
            && (flags & NGTCP2_WRITE_STREAM_FLAG_FIN) != 0U
            && stream->txSentOffset == stream->txBuf.size()) {
          stream->txFinSent = true;
        }
        stream->cv.notify_all();
      } else if (nwrite > 0 && chunkLen == 0U && (flags & NGTCP2_WRITE_STREAM_FLAG_FIN) != 0U) {
        std::lock_guard slock(stream->mutex);
        stream->txFinSent = true;
        stream->cv.notify_all();
      }
      if (nwrite > 0) {
        ngtcp2_conn_update_pkt_tx_time(state->conn, now);
        sendPacketForConnOnLoop(
            *state,
            ps.path.remote.addr != nullptr ? ps.path.remote.addr : reinterpret_cast<const sockaddr*>(&state->remoteAddr),
            std::vector<std::uint8_t>(pkt.data(), pkt.data() + static_cast<std::size_t>(nwrite)));
      } else {
        break;
      }
    }
  }

  // 3. 发送握手/ACK/控制包
  for (int guard = 0; guard < 64; ++guard) {
    const auto now = nowNanoseconds();
    const auto nwrite = ngtcp2_conn_write_pkt(
        state->conn, &ps.path, &pi, pkt.data(), pkt.size(), now);
    if (nwrite > 0) {
      ngtcp2_conn_update_pkt_tx_time(state->conn, now);
      sendPacketForConnOnLoop(
          *state,
          ps.path.remote.addr != nullptr ? ps.path.remote.addr : reinterpret_cast<const sockaddr*>(&state->remoteAddr),
          std::vector<std::uint8_t>(pkt.data(), pkt.data() + static_cast<std::size_t>(nwrite)));
    } else {
      break;
    }
  }

  scheduleExpiryTimerOnLoop(state);
}

void failAllConnWaiters(
    QuicConnState& state,
    ofsn_status_t status,
    std::string_view detail) noexcept {
  std::vector<std::shared_ptr<QuicStreamState>> streamsToWake;
  {
    std::lock_guard lock(state.mutex);
    state.closed.store(true, std::memory_order_release);
    if (state.terminalStatus == OFSN_OK) {
      state.terminalStatus = status;
      state.terminalDetail.assign(detail);
    }
    for (const auto& [_, s] : state.streams) streamsToWake.push_back(s);
    state.cv.notify_all();
  }
  for (const auto& s : streamsToWake) {
    std::lock_guard slock(s->mutex);
    s->rxClosed = true;
    s->txClosed = true;
    s->cv.notify_all();
  }
}

void unregisterConnFromListenerOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept {
  if (!state || !state->isServer) return;
  auto listener = state->listenerWeak.lock();
  if (!listener) return;
  for (const auto& cid : state->registeredCids) {
    listener->cidMap.erase(cidKey(cid));
  }
  state->registeredCids.clear();
  if (state->initialClientDcid.has_value()) {
    listener->initialDcidMap.erase(cidKey(*state->initialClientDcid));
    state->initialClientDcid.reset();
  }
  std::erase(listener->activeConns, state);
}

void handleConnReadErrorOnLoop(
    const std::shared_ptr<QuicConnState>& state,
    int ngtcp2Err) noexcept {
  if (!state || state->conn == nullptr) return;
  if (ngtcp2Err == NGTCP2_ERR_DRAINING || ngtcp2Err == NGTCP2_ERR_CLOSING
      || ngtcp2Err == NGTCP2_ERR_IDLE_CLOSE) {
    ofsn_status_t mapped = OFSN_ERR_NOT_INITIALIZED;
    const auto* peerErr = ngtcp2_conn_get_ccerr(state->conn);
    const bool cryptoAlert = peerErr != nullptr
        && peerErr->type == NGTCP2_CCERR_TYPE_TRANSPORT
        && (peerErr->error_code & NGTCP2_CRYPTO_ERROR) != 0U;
    {
      std::lock_guard lock(state->mutex);
      if (cryptoAlert || !state->handshakeConfirmed) mapped = OFSN_ERR_PERMISSION_DENIED;
      if (ngtcp2Err == NGTCP2_ERR_IDLE_CLOSE && state->handshakeConfirmed) {
        mapped = OFSN_ERR_TIMEOUT;
      }
    }
    failAllConnWaiters(*state, mapped, "QUIC 对端关闭连接");
    unregisterConnFromListenerOnLoop(state);
    beginCloseConnHandlesOnLoop(state);
    return;
  }
  if (ngtcp2Err == NGTCP2_ERR_DROP_CONN) {
    failAllConnWaiters(*state, OFSN_ERR_PERMISSION_DENIED, "QUIC 连接已丢弃");
    unregisterConnFromListenerOnLoop(state);
    beginCloseConnHandlesOnLoop(state);
    return;
  }
  if (ngtcp2Err == NGTCP2_ERR_CRYPTO) {
    ngtcp2_ccerr_set_tls_alert(&state->lastError, ngtcp2_conn_get_tls_alert(state->conn), nullptr, 0U);
    sendConnectionCloseOnLoop(state);
    failAllConnWaiters(*state, OFSN_ERR_PERMISSION_DENIED, "QUIC TLS 1.3 握手认证失败");
    unregisterConnFromListenerOnLoop(state);
    beginCloseConnHandlesOnLoop(state);
    return;
  }
  if (ngtcp2Err == NGTCP2_ERR_CALLBACK_FAILURE) {
    sendConnectionCloseOnLoop(state);
    ofsn_status_t status = OFSN_ERR_PERMISSION_DENIED;
    {
      std::lock_guard lock(state->mutex);
      if (state->terminalStatus != OFSN_OK) status = state->terminalStatus;
    }
    failAllConnWaiters(*state, status, "QUIC 回调校验失败");
    unregisterConnFromListenerOnLoop(state);
    beginCloseConnHandlesOnLoop(state);
    return;
  }
  ngtcp2_ccerr_set_liberr(&state->lastError, ngtcp2Err, nullptr, 0U);
  sendConnectionCloseOnLoop(state);
  failAllConnWaiters(*state, OFSN_ERR_INTERNAL, ngtcp2_strerror(ngtcp2Err));
  unregisterConnFromListenerOnLoop(state);
  beginCloseConnHandlesOnLoop(state);
}

namespace {

void startClosingConnHandlesOnLoopImpl(
    QuicConnState& state,
    const std::shared_ptr<QuicConnState>& keepAlive) noexcept {
  if (state.timerBox != nullptr) {
    auto* box = state.timerBox;
    state.timerBox = nullptr;
    (void)uv_timer_stop(&box->handle);
    if (uv_is_closing(reinterpret_cast<uv_handle_t*>(&box->handle))) {
      // 句柄已处于 closing，等待其 onConnTimerClosed 释放 box。
    } else {
      {
        std::lock_guard lock(state.closeMutex);
        ++state.pendingCloseHandles;
        if (keepAlive) state.closeSelfKeepAlive = keepAlive;
      }
      box->handle.data = box;
      uv_close(reinterpret_cast<uv_handle_t*>(&box->handle), onConnTimerClosed);
    }
  }
  if (state.udpBox != nullptr) {
    auto* box = state.udpBox;
    state.udpBox = nullptr;
    (void)uv_udp_recv_stop(&box->handle);
    if (!uv_is_closing(reinterpret_cast<uv_handle_t*>(&box->handle))) {
      {
        std::lock_guard lock(state.closeMutex);
        ++state.pendingCloseHandles;
        if (keepAlive) state.closeSelfKeepAlive = keepAlive;
      }
      box->handle.data = box;
      uv_close(reinterpret_cast<uv_handle_t*>(&box->handle), onConnUdpClosed);
    }
  }
}

void startClosingListenerHandlesOnLoopImpl(
    QuicListenerState& listener,
    const std::shared_ptr<QuicListenerState>& keepAlive) noexcept {
  if (listener.udpBox == nullptr) return;
  auto* box = listener.udpBox;
  listener.udpBox = nullptr;
  (void)uv_udp_recv_stop(&box->handle);
  if (!uv_is_closing(reinterpret_cast<uv_handle_t*>(&box->handle))) {
    {
      std::lock_guard lock(listener.closeMutex);
      ++listener.pendingCloseHandles;
      if (keepAlive) listener.closeSelfKeepAlive = keepAlive;
    }
    box->handle.data = box;
    uv_close(reinterpret_cast<uv_handle_t*>(&box->handle), onListenerUdpClosed);
  }
}

}  // namespace

void beginCloseConnHandlesOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept {
  if (!state) return;
  startClosingConnHandlesOnLoopImpl(*state, state);
}

void closeConnHandlesAndWait(QuicConnState& state) noexcept {
  if (state.runtime.isLoopThread()) {
    startClosingConnHandlesOnLoopImpl(state, state.weak_from_this().lock());
    return;
  }
  try {
    state.runtime.invokeCleanup([&state](uv_loop_t&) {
      startClosingConnHandlesOnLoopImpl(state, state.weak_from_this().lock());
    });
    std::unique_lock lock(state.closeMutex);
    state.closeCv.wait(lock, [&state] { return state.pendingCloseHandles == 0U; });
  } catch (...) {
    delete state.timerBox;
    state.timerBox = nullptr;
    delete state.udpBox;
    state.udpBox = nullptr;
  }
}

void closeListenerHandlesAndWait(QuicListenerState& listener) noexcept {
  if (listener.runtime.isLoopThread()) {
    startClosingListenerHandlesOnLoopImpl(listener, listener.weak_from_this().lock());
    return;
  }
  try {
    listener.runtime.invokeCleanup([&listener](uv_loop_t&) {
      startClosingListenerHandlesOnLoopImpl(listener, listener.weak_from_this().lock());
    });
    std::unique_lock lock(listener.closeMutex);
    listener.closeCv.wait(lock, [&listener] { return listener.pendingCloseHandles == 0U; });
  } catch (...) {
    delete listener.udpBox;
    listener.udpBox = nullptr;
  }
}

}  // namespace quic_detail

QuicConnState::~QuicConnState() noexcept {
  quic_detail::closeConnHandlesAndWait(*this);
  if (conn != nullptr) {
    ngtcp2_conn_del(conn);
    conn = nullptr;
  }
  if (ssl != nullptr) {
    SSL_free(ssl);
    ssl = nullptr;
  }
  if (ownedSslCtx != nullptr) {
    SSL_CTX_free(ownedSslCtx);
    ownedSslCtx = nullptr;
  }
}

QuicListenerState::~QuicListenerState() noexcept {
  quic_detail::closeListenerHandlesAndWait(*this);
  if (sslCtx != nullptr) {
    SSL_CTX_free(sslCtx);
    sslCtx = nullptr;
  }
}

}  // namespace ofsl::network::pal

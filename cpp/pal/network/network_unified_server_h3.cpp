// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 统一单事件循环 HTTP/3 (ngtcp2 + nghttp3 + AWS-LC QUIC UDP) 同端口多路复用流处理实现。

#include "network_unified_server_internal.hpp"

#include <openssl/rand.h>

#include <algorithm>
#include <array>
#include <cstring>
#include <utility>

namespace ofsl::network::pal::unified_detail {
namespace {

struct H3SseChunk final {
  std::vector<std::uint8_t> data;
  std::size_t submittedOffset = 0U;
  std::size_t ackedOffset = 0U;
};

struct H3StreamState final {
  std::int64_t streamId = -1;
  std::shared_ptr<UnifiedSessionState> session;
  std::string method;
  std::string target;
  std::string authority;
  std::vector<ServerProviderHeader> headers;
  std::vector<std::byte> reqBody;
  std::size_t headerBytes = 0U;
  std::vector<std::byte> respBody;
  std::size_t respOffset = 0U;
  std::deque<H3SseChunk> sseChunks;
  bool sseMode = false;
  bool sseEnded = false;
  bool respSubmitted = false;
  bool inFlightCounted = false;
  bool rejected = false;
};

[[nodiscard]] bool isH3HopByHopHeader(std::string_view lowerName) noexcept {
  return lowerName == "connection" || lowerName == "keep-alive"
      || lowerName == "proxy-connection" || lowerName == "transfer-encoding"
      || lowerName == "upgrade" || lowerName == "content-length";
}

[[nodiscard]] std::vector<nghttp3_nv> buildH3Nva(const std::vector<std::pair<std::string, std::string>>& backed) {
  std::vector<nghttp3_nv> nva;
  nva.reserve(backed.size());
  for (const auto& kv : backed) {
    nva.push_back({const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(kv.first.data())),
                   const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(kv.second.data())),
                   kv.first.size(), kv.second.size(), NGHTTP3_NV_FLAG_NONE});
  }
  return nva;
}

[[nodiscard]] std::string cidKey(const std::uint8_t* data, std::size_t len) {
  return std::string(reinterpret_cast<const char*>(data), len);
}

[[nodiscard]] std::string cidKey(const ngtcp2_cid& cid) {
  return cidKey(cid.data, cid.datalen);
}

void decH3InFlight(const std::shared_ptr<UnifiedListenerState>& listener, bool& counted) noexcept {
  if (!counted || !listener) return;
  counted = false;
  std::lock_guard lock(listener->mutex);
  if (listener->inFlightStreams > 0U) --listener->inFlightStreams;
  listener->changed.notify_all();
}

void incH3InFlight(const std::shared_ptr<UnifiedListenerState>& listener, bool& counted) noexcept {
  if (counted || !listener) return;
  counted = true;
  std::lock_guard lock(listener->mutex);
  ++listener->inFlightStreams;
}

}  // namespace

struct H3ConnState final : std::enable_shared_from_this<H3ConnState> {
  ~H3ConnState() noexcept {
    if (h3Conn != nullptr) {
      nghttp3_conn_del(h3Conn);
      h3Conn = nullptr;
    }
    if (conn != nullptr) {
      ngtcp2_conn_del(conn);
      conn = nullptr;
    }
    if (ssl != nullptr) {
      SSL_free(ssl);
      ssl = nullptr;
    }
  }

  std::weak_ptr<UnifiedListenerState> listenerWeak;
  SSL* ssl = nullptr;
  ngtcp2_conn* conn = nullptr;
  ngtcp2_crypto_conn_ref connRef{};
  nghttp3_conn* h3Conn = nullptr;
  ngtcp2_ccerr lastError{};
  std::vector<ngtcp2_cid> registeredCids;
  std::optional<ngtcp2_cid> initialDcid;
  sockaddr_storage localAddr{};
  int localAddrLen = 0;
  sockaddr_storage remoteAddr{};
  int remoteAddrLen = 0;
  uv_timer_t expiryTimer{};
  bool timerInitialized = false;
  bool timerClosing = false;
  std::unordered_map<std::int64_t, std::shared_ptr<H3StreamState>> streams;
  std::uint32_t requestCount = 0U;
  bool h3Initialized = false;
  bool addressValidated = false;
  bool closed = false;
  bool countedInListener = false;
  std::uint64_t bytesReceived = 0ULL;
  std::uint64_t bytesSent = 0ULL;
};

namespace {

void sendH3UdpPacketOnLoop(uv_udp_t* udp, const sockaddr* dest, std::vector<std::uint8_t> pkt,
    std::function<void()> onSent = {}) noexcept;
void closeH3ConnectionOnLoop(const std::shared_ptr<H3ConnState>& conn) noexcept;
void flushH3WritesOnLoop(const std::shared_ptr<H3ConnState>& conn) noexcept;

void onH3ExpiryTimer(uv_timer_t* timer) noexcept {
  try {
    if (timer == nullptr) return;
    auto* raw = static_cast<H3ConnState*>(timer->data);
    if (raw == nullptr) return;
    const auto conn = raw->shared_from_this();
    if (conn->closed || conn->conn == nullptr) return;
    const int rv = ngtcp2_conn_handle_expiry(conn->conn, nowNanoseconds());
    if (rv != 0) {
      closeH3ConnectionOnLoop(conn);
      return;
    }
    flushH3WritesOnLoop(conn);
  } catch (...) {}
}

void armH3ExpiryTimerOnLoop(const std::shared_ptr<H3ConnState>& conn) noexcept {
  if (!conn || conn->closed || !conn->timerInitialized || conn->timerClosing || conn->conn == nullptr) return;
  const auto expiry = ngtcp2_conn_get_expiry(conn->conn);
  const auto now = nowNanoseconds();
  const auto delayNs = expiry > now ? (expiry - now) : 0ULL;
  const auto delayMs = (std::max<std::uint64_t>)(1ULL, delayNs / 1000000ULL);
  (void)uv_timer_stop(&conn->expiryTimer);
  (void)uv_timer_start(&conn->expiryTimer, onH3ExpiryTimer, delayMs, 0U);
}

int h3OnBeginHeaders(nghttp3_conn*, std::int64_t streamId, void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr) return 0;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP3_ERR_CALLBACK_FAILURE;
    auto st = std::make_shared<H3StreamState>();
    st->streamId = streamId;
    ++conn->requestCount;
    if (conn->requestCount > listener->limits.maxRequestsPerConnection || listener->draining.load()) {
      st->rejected = true;
    }
    conn->streams.insert_or_assign(streamId, std::move(st));
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int h3OnRecvHeader(nghttp3_conn*, std::int64_t streamId, std::int32_t, nghttp3_rcbuf* name,
    nghttp3_rcbuf* value, std::uint8_t, void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr) return 0;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return 0;
    auto& st = *it->second;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP3_ERR_CALLBACK_FAILURE;
    const auto nv = nghttp3_rcbuf_get_buf(name);
    const auto vv = nghttp3_rcbuf_get_buf(value);
    st.headerBytes += nv.len + vv.len;
    if (st.headerBytes > listener->limits.maxHeaderBytes) {
      st.rejected = true;
      return 0;
    }
    const std::string_view k(reinterpret_cast<const char*>(nv.base), nv.len);
    const std::string_view v(reinterpret_cast<const char*>(vv.base), vv.len);
    if (k == ":method") st.method.assign(v);
    else if (k == ":path") st.target.assign(v);
    else if (k == ":authority") st.authority.assign(v);
    else if (!k.starts_with(':')) st.headers.push_back({std::string(k), std::string(v)});
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int h3OnRecvData(nghttp3_conn*, std::int64_t streamId, const std::uint8_t* data, std::size_t len,
    void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr) return 0;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return 0;
    auto& st = *it->second;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP3_ERR_CALLBACK_FAILURE;
    const auto maxBody = (std::min<std::uint64_t>)(listener->limits.maxBodyBytes, listener->limits.maxFrameBytes);
    if (st.reqBody.size() + len > maxBody) {
      st.rejected = true;
      return 0;
    }
    const auto* raw = reinterpret_cast<const std::byte*>(data);
    st.reqBody.insert(st.reqBody.end(), raw, raw + len);
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

void submitH3SimpleError(nghttp3_conn* h3, std::int64_t streamId, const char* statusText) noexcept {
  const std::string st(statusText);
  const std::array<nghttp3_nv, 2> nva{{
      {const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(":status")),
       const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(st.data())),
       7U, st.size(), NGHTTP3_NV_FLAG_NONE},
      {const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>("content-length")),
       const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>("0")),
       14U, 1U, NGHTTP3_NV_FLAG_NONE},
  }};
  (void)nghttp3_conn_submit_response(h3, streamId, nva.data(), nva.size(), nullptr);
}

int h3OnEndStream(nghttp3_conn* h3, std::int64_t streamId, void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr) return 0;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return 0;
    auto& st = *it->second;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP3_ERR_CALLBACK_FAILURE;

    if (st.rejected) {
      if (st.headerBytes > listener->limits.maxHeaderBytes) submitH3SimpleError(h3, st.streamId, "431");
      else if (conn->requestCount > listener->limits.maxRequestsPerConnection) submitH3SimpleError(h3, st.streamId, "400");
      else if (listener->draining.load()) submitH3SimpleError(h3, st.streamId, "503");
      else submitH3SimpleError(h3, st.streamId, "413");
      return 0;
    }

    if (!st.authority.empty()
        && std::none_of(st.headers.begin(), st.headers.end(), [](const ServerProviderHeader& h) {
             return lowerAsciiStr(h.name) == "host";
           })) {
      st.headers.insert(st.headers.begin(), {"host", st.authority});
    }

    auto streamSession = std::make_shared<UnifiedSessionState>(SessionMode::Http3Stream);
    streamSession->listener = listener;
    streamSession->local = listener->endpoint;
    try {
      streamSession->peer = endpointFromSockaddr(
          reinterpret_cast<const sockaddr*>(&conn->remoteAddr), conn->remoteAddrLen);
    } catch (...) {
      streamSession->peer = listener->endpoint;
    }
    streamSession->effectiveProtocol = ServerProviderProtocol::HTTP3;
    streamSession->h3Conn = conn->shared_from_this();
    streamSession->h3StreamId = st.streamId;

    ServerProviderProtocolEvent ev;
    ev.kind = ServerProviderEventKind::HTTPRequest;
    ev.requestId = nextGeneratedRequestId();
    ev.method = st.method;
    ev.target = st.target.empty() ? "/" : st.target;
    ev.headers = std::move(st.headers);
    ev.data = std::move(st.reqBody);

    {
      std::lock_guard slock(streamSession->mutex);
      streamSession->pendingMethods.push_back(ev.method);
      streamSession->events.push_back(std::move(ev));
      streamSession->responseInFlight = true;
    }
    st.session = streamSession;
    incH3InFlight(listener, st.inFlightCounted);
    if (!listener->enqueue(streamSession)) {
      decH3InFlight(listener, st.inFlightCounted);
      submitH3SimpleError(h3, st.streamId, "503");
      st.session.reset();
    }
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int h3OnStreamClose(nghttp3_conn*, std::int64_t streamId, std::uint64_t, void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr) return 0;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return 0;
    auto st = std::move(it->second);
    conn->streams.erase(it);
    const auto listener = conn->listenerWeak.lock();
    decH3InFlight(listener, st->inFlightCounted);
    if (st->session) {
      if (st->session->sseStreamReserved && listener) listener->releaseSseReservation(*st->session);
      std::lock_guard lock(st->session->mutex);
      st->session->transportClosed.store(true, std::memory_order_release);
      if (st->session->sseActive) st->session->sseFailed = true;
      st->session->changed.notify_all();
    }
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int h3OnDeferredConsume(
    nghttp3_conn*, std::int64_t streamId, std::size_t consumed, void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr || conn->conn == nullptr) return 0;
    (void)ngtcp2_conn_extend_max_stream_offset(conn->conn, streamId, consumed);
    ngtcp2_conn_extend_max_offset(conn->conn, consumed);
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int h3OnStopSending(
    nghttp3_conn*, std::int64_t streamId, std::uint64_t appErrCode, void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr || conn->conn == nullptr) return 0;
    (void)ngtcp2_conn_shutdown_stream_read(conn->conn, 0U, streamId, appErrCode);
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int h3OnResetStream(
    nghttp3_conn*, std::int64_t streamId, std::uint64_t appErrCode, void* userData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(userData);
    if (conn == nullptr || conn->conn == nullptr) return 0;
    (void)ngtcp2_conn_shutdown_stream_write(conn->conn, 0U, streamId, appErrCode);
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

nghttp3_ssize h3ReadDataCallback(nghttp3_conn*, std::int64_t streamId, nghttp3_vec* vec,
    std::size_t veccnt, std::uint32_t* pflags, void* connUserData, void*) noexcept {
  try {
    auto* conn = static_cast<H3ConnState*>(connUserData);
    if (conn == nullptr) return NGHTTP3_ERR_CALLBACK_FAILURE;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return NGHTTP3_ERR_CALLBACK_FAILURE;
    auto& st = *it->second;
    if (st.sseMode) {
      std::size_t vecIdx = 0U;
      bool hasUnsubmittedRemaining = false;
      for (auto& chunk : st.sseChunks) {
        if (chunk.submittedOffset < chunk.data.size()) {
          if (vecIdx < veccnt) {
            vec[vecIdx].base = chunk.data.data() + chunk.submittedOffset;
            vec[vecIdx].len = chunk.data.size() - chunk.submittedOffset;
            chunk.submittedOffset = chunk.data.size();
            ++vecIdx;
          } else {
            hasUnsubmittedRemaining = true;
            break;
          }
        }
      }
      if (vecIdx == 0U) {
        if (st.sseEnded && !hasUnsubmittedRemaining) {
          *pflags |= NGHTTP3_DATA_FLAG_EOF;
          return 0;
        }
        return NGHTTP3_ERR_WOULDBLOCK;
      }
      if (!hasUnsubmittedRemaining && st.sseEnded) *pflags |= NGHTTP3_DATA_FLAG_EOF;
      return static_cast<nghttp3_ssize>(vecIdx);
    }
    const auto avail = st.respBody.size() - st.respOffset;
    if (avail == 0U || veccnt == 0U) {
      *pflags |= NGHTTP3_DATA_FLAG_EOF;
      return 0;
    }
    vec[0].base = reinterpret_cast<std::uint8_t*>(st.respBody.data() + st.respOffset);
    vec[0].len = avail;
    st.respOffset += avail;
    *pflags |= NGHTTP3_DATA_FLAG_EOF;
    return 1;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int h3AckedStreamData(nghttp3_conn*, std::int64_t streamId, std::uint64_t datalen,
    void* connUserData, void*) noexcept {
  try {
    auto* c = static_cast<H3ConnState*>(connUserData);
    if (c == nullptr) return 0;
    const auto it = c->streams.find(streamId);
    if (it == c->streams.end() || !it->second->sseMode) return 0;
    auto& chunks = it->second->sseChunks;
    for (std::uint64_t left = datalen; left > 0U && !chunks.empty();) {
      auto& front = chunks.front();
      const auto rem = static_cast<std::uint64_t>(front.data.size() - front.ackedOffset);
      if (left >= rem) {
        left -= rem;
        chunks.pop_front();
      } else {
        front.ackedOffset += static_cast<std::size_t>(left);
        left = 0U;
      }
    }
    return 0;
  } catch (...) {
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
}

int setupH3LayerOnLoop(H3ConnState& state) noexcept {
  if (state.h3Initialized) return 0;
  nghttp3_callbacks cbs{};
  cbs.acked_stream_data = h3AckedStreamData;
  cbs.stream_close = h3OnStreamClose;
  cbs.recv_data = h3OnRecvData;
  cbs.deferred_consume = h3OnDeferredConsume;
  cbs.begin_headers = h3OnBeginHeaders;
  cbs.recv_header = h3OnRecvHeader;
  cbs.end_stream = h3OnEndStream;
  cbs.stop_sending = h3OnStopSending;
  cbs.reset_stream = h3OnResetStream;

  nghttp3_settings settings{};
  nghttp3_settings_default(&settings);
  if (nghttp3_conn_server_new(&state.h3Conn, &cbs, &settings, nullptr, &state) != 0) return -1;
  std::int64_t ctrlId = -1;
  std::int64_t qencId = -1;
  std::int64_t qdecId = -1;
  if (ngtcp2_conn_open_uni_stream(state.conn, &ctrlId, nullptr) != 0
      || ngtcp2_conn_open_uni_stream(state.conn, &qencId, nullptr) != 0
      || ngtcp2_conn_open_uni_stream(state.conn, &qdecId, nullptr) != 0) {
    return -1;
  }
  if (nghttp3_conn_bind_control_stream(state.h3Conn, ctrlId) != 0
      || nghttp3_conn_bind_qpack_streams(state.h3Conn, qencId, qdecId) != 0) {
    return -1;
  }
  state.h3Initialized = true;
  return 0;
}

int quicOnHandshakeCompleted(ngtcp2_conn*, void* userData) noexcept {
  try {
    auto* state = static_cast<H3ConnState*>(userData);
    if (state == nullptr) return NGTCP2_ERR_CALLBACK_FAILURE;
    if (state->initialDcid.has_value()) {
      if (auto l = state->listenerWeak.lock()) {
        l->quicInitialDcidMap.erase(cidKey(*state->initialDcid));
      }
      state->initialDcid.reset();
    }
    state->addressValidated = true;
    return setupH3LayerOnLoop(*state) == 0 ? 0 : NGTCP2_ERR_CALLBACK_FAILURE;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

int quicOnRecvStreamData(ngtcp2_conn* conn, std::uint32_t flags, std::int64_t streamId,
    std::uint64_t, const std::uint8_t* data, std::size_t datalen, void* userData, void*) noexcept {
  try {
    auto* state = static_cast<H3ConnState*>(userData);
    if (state == nullptr || state->h3Conn == nullptr) return 0;
    const int fin = (flags & NGTCP2_STREAM_DATA_FLAG_FIN) != 0U ? 1 : 0;
    const auto nconsumed = nghttp3_conn_read_stream(state->h3Conn, streamId, data, datalen, fin);
    if (nconsumed < 0) {
      ngtcp2_ccerr_set_application_error(
          &state->lastError, nghttp3_err_infer_quic_app_error_code(static_cast<int>(nconsumed)),
          nullptr, 0U);
      return NGTCP2_ERR_CALLBACK_FAILURE;
    }
    if (nconsumed > 0) {
      (void)ngtcp2_conn_extend_max_stream_offset(conn, streamId, static_cast<std::uint64_t>(nconsumed));
      ngtcp2_conn_extend_max_offset(conn, static_cast<std::uint64_t>(nconsumed));
    }
    return 0;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

int quicOnAckedStreamData(ngtcp2_conn*, std::int64_t streamId, std::uint64_t,
    std::uint64_t datalen, void* userData, void*) noexcept {
  try {
    auto* state = static_cast<H3ConnState*>(userData);
    if (state == nullptr || state->h3Conn == nullptr) return 0;
    return nghttp3_conn_add_ack_offset(state->h3Conn, streamId, datalen) == 0 ? 0 : NGTCP2_ERR_CALLBACK_FAILURE;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

int quicOnStreamClose(ngtcp2_conn*, std::uint32_t, std::int64_t streamId,
    std::uint64_t appErrCode, void* userData, void*) noexcept {
  try {
    auto* state = static_cast<H3ConnState*>(userData);
    if (state == nullptr || state->h3Conn == nullptr) return 0;
    (void)nghttp3_conn_close_stream(state->h3Conn, streamId, appErrCode);
    return 0;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

int quicOnStreamReset(
    ngtcp2_conn*,
    std::int64_t streamId,
    std::uint64_t,
    std::uint64_t,
    void* userData,
    void*) noexcept {
  try {
    auto* state = static_cast<H3ConnState*>(userData);
    if (state == nullptr || state->h3Conn == nullptr) return 0;
    (void)nghttp3_conn_shutdown_stream_read(state->h3Conn, streamId);
    return 0;
  } catch (...) {
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
}

[[nodiscard]] bool reserveH3AmplificationBudget(
    H3ConnState& state,
    std::size_t packetBytes) noexcept {
  if (!state.addressValidated) {
    const std::uint64_t maxAllowed =
        state.bytesReceived * OFSN_LIMIT_QUIC_ANTI_AMPLIFICATION_RATIO_DEFAULT;
    if (static_cast<std::uint64_t>(packetBytes) > maxAllowed
        || state.bytesSent > maxAllowed - static_cast<std::uint64_t>(packetBytes)) {
      return false;
    }
  }
  state.bytesSent += static_cast<std::uint64_t>(packetBytes);
  return true;
}

void flushH3WritesOnLoop(const std::shared_ptr<H3ConnState>& state) noexcept {
  if (!state || state->closed || state->conn == nullptr) return;
  const auto listener = state->listenerWeak.lock();
  if (!listener || listener->udpListener == nullptr || listener->udpClosing) return;

  std::array<std::uint8_t, NGTCP2_MAX_UDP_PAYLOAD_SIZE> pkt{};
  const auto ts = nowNanoseconds();
  ngtcp2_path_storage ps{};
  ngtcp2_path_storage_init(&ps, reinterpret_cast<sockaddr*>(&state->localAddr),
                           static_cast<ngtcp2_socklen>(state->localAddrLen),
                           reinterpret_cast<sockaddr*>(&state->remoteAddr),
                           static_cast<ngtcp2_socklen>(state->remoteAddrLen), nullptr);
  ngtcp2_pkt_info pi{};

  for (;;) {
    std::array<nghttp3_vec, 16> h3vecs{};
    std::array<ngtcp2_vec, 16> qvecs{};
    std::int64_t sid = -1;
    int fin = 0;
    nghttp3_ssize sveccnt = 0;
    if (state->h3Conn != nullptr) {
      sveccnt = nghttp3_conn_writev_stream(state->h3Conn, &sid, &fin, h3vecs.data(), h3vecs.size());
      if (sveccnt < 0) {
        closeH3ConnectionOnLoop(state);
        return;
      }
      for (nghttp3_ssize i = 0; i < sveccnt; ++i) {
        qvecs[static_cast<std::size_t>(i)].base = h3vecs[static_cast<std::size_t>(i)].base;
        qvecs[static_cast<std::size_t>(i)].len = h3vecs[static_cast<std::size_t>(i)].len;
      }
    }

    ngtcp2_ssize ndatalen = -1;
    std::uint32_t wflags = sid != -1 ? NGTCP2_WRITE_STREAM_FLAG_MORE : NGTCP2_WRITE_STREAM_FLAG_NONE;
    if (fin != 0) wflags |= NGTCP2_WRITE_STREAM_FLAG_FIN;

    const auto nwrite = ngtcp2_conn_writev_stream(
        state->conn, &ps.path, &pi, pkt.data(), pkt.size(),
        &ndatalen, wflags, sid, qvecs.data(), static_cast<std::size_t>(sveccnt), ts);
    if (nwrite < 0) {
      if (nwrite == NGTCP2_ERR_WRITE_MORE) {
        if (state->h3Conn != nullptr && ndatalen >= 0) {
          (void)nghttp3_conn_add_write_offset(state->h3Conn, sid, static_cast<std::uint64_t>(ndatalen));
        }
        continue;
      }
      if (nwrite == NGTCP2_ERR_STREAM_DATA_BLOCKED || nwrite == NGTCP2_ERR_STREAM_SHUT_WR) break;
      closeH3ConnectionOnLoop(state);
      return;
    }
    if (state->h3Conn != nullptr && sid != -1 && ndatalen >= 0) {
      (void)nghttp3_conn_add_write_offset(state->h3Conn, sid, static_cast<std::uint64_t>(ndatalen));
    }
    if (nwrite == 0) {
      if (sid != -1) {
        const auto tailWrite = ngtcp2_conn_writev_stream(
            state->conn, &ps.path, &pi, pkt.data(), pkt.size(),
            &ndatalen, NGTCP2_WRITE_STREAM_FLAG_NONE, -1, nullptr, 0U, ts);
        if (tailWrite > 0) {
          if (!reserveH3AmplificationBudget(*state, static_cast<std::size_t>(tailWrite))) {
            break;
          }
          sendH3UdpPacketOnLoop(
              listener->udpListener, reinterpret_cast<const sockaddr*>(&state->remoteAddr),
              std::vector<std::uint8_t>(pkt.data(), pkt.data() + static_cast<std::size_t>(tailWrite)));
          ngtcp2_conn_update_pkt_tx_time(state->conn, ts);
        }
      }
      break;
    }
    if (!reserveH3AmplificationBudget(*state, static_cast<std::size_t>(nwrite))) {
      break;
    }
    sendH3UdpPacketOnLoop(
        listener->udpListener, reinterpret_cast<const sockaddr*>(&state->remoteAddr),
        std::vector<std::uint8_t>(pkt.data(), pkt.data() + static_cast<std::size_t>(nwrite)));
    ngtcp2_conn_update_pkt_tx_time(state->conn, ts);
  }
  armH3ExpiryTimerOnLoop(state);
}

void closeH3ConnectionOnLoop(const std::shared_ptr<H3ConnState>& state) noexcept {
  if (!state || state->closed) return;
  state->closed = true;
  const auto listener = state->listenerWeak.lock();
  if (state->timerInitialized && !state->timerClosing) {
    state->timerClosing = true;
    (void)uv_timer_stop(&state->expiryTimer);
    closeHandleOnLoop(listener, reinterpret_cast<uv_handle_t*>(&state->expiryTimer), [state] {
      state->timerInitialized = false;
    });
  }
  auto streamsCopy = std::move(state->streams);
  state->streams.clear();
  for (auto& [_, st] : streamsCopy) {
    if (!st) continue;
    decH3InFlight(listener, st->inFlightCounted);
    if (st->session) {
      if (st->session->sseStreamReserved && listener) listener->releaseSseReservation(*st->session);
      std::lock_guard lock(st->session->mutex);
      st->session->transportClosed.store(true, std::memory_order_release);
      if (st->session->sseActive) st->session->sseFailed = true;
      st->session->changed.notify_all();
    }
  }
  if (listener) {
    for (const auto& cid : state->registeredCids) listener->quicCidMap.erase(cidKey(cid));
    if (state->initialDcid.has_value()) listener->quicInitialDcidMap.erase(cidKey(*state->initialDcid));
    if (state->countedInListener) {
      std::lock_guard lock(listener->mutex);
      state->countedInListener = false;
      if (listener->activeMultiplexedConns > 0U) --listener->activeMultiplexedConns;
      listener->changed.notify_all();
    }
    std::erase_if(listener->h3Conns, [&state](const auto& item) { return item.get() == state.get(); });
  }
}

}  // namespace

#include "network_unified_server_h3_handshake.inc"

void sendHttp3ResponseOnLoop(const std::shared_ptr<UnifiedSessionState>& streamSession,
    ServerProviderHTTPResponse response, std::string method, std::function<void(int)> onDone) noexcept {
  auto conn = streamSession->h3Conn;
  const auto listener = streamSession->listener.lock();
  if (!conn || conn->closed || conn->h3Conn == nullptr || !listener) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  const auto it = conn->streams.find(streamSession->h3StreamId);
  if (it == conn->streams.end()) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  auto st = it->second;

  if (response.eventStream) {
    st->sseMode = true;
    if (!response.data.empty()) {
      H3SseChunk chunk;
      chunk.data.resize(response.data.size());
      std::memcpy(chunk.data.data(), response.data.data(), response.data.size());
      st->sseChunks.push_back(std::move(chunk));
    }
    st->sseEnded = response.end;
    if (!st->respSubmitted) {
      st->respSubmitted = true;
      std::vector<std::pair<std::string, std::string>> backed;
      backed.push_back({":status", "200"});
      backed.push_back({"content-type", "text/event-stream"});
      backed.push_back({"cache-control", "no-cache"});
      for (const auto& h : response.headers) {
        if (!isValidHeaderName(h.name) || !isValidHeaderValue(h.value) || isSseManagedHeader(h.name)) continue;
        backed.push_back({lowerAsciiStr(h.name), h.value});
      }
      auto nva = buildH3Nva(backed);
      nghttp3_data_reader dr{};
      dr.read_data = h3ReadDataCallback;
      (void)nghttp3_conn_submit_response(conn->h3Conn, st->streamId, nva.data(), nva.size(), &dr);
    } else {
      (void)nghttp3_conn_resume_stream(conn->h3Conn, st->streamId);
    }
    flushH3WritesOnLoop(conn);
    if (response.end) listener->releaseSseReservation(*streamSession);
    if (onDone) onDone(0);
    return;
  }

  const bool informational = response.status < 200U;
  const bool headRequest = method == "HEAD";
  const bool successfulConnect = method == "CONNECT" && response.status < 300U;
  const bool bodyAllowed = !headRequest && !informational && response.status != 204U
      && response.status != 304U && !successfulConnect;

  std::vector<std::pair<std::string, std::string>> backed;
  backed.push_back({":status", std::to_string(response.status)});
  for (const auto& h : response.headers) {
    if (!isValidHeaderName(h.name) || !isValidHeaderValue(h.value)) continue;
    auto low = lowerAsciiStr(h.name);
    if (isH3HopByHopHeader(low)) continue;
    backed.push_back({std::move(low), h.value});
  }
  if (bodyAllowed) {
    backed.push_back({"content-length", std::to_string(response.data.size())});
  }
  auto nva = buildH3Nva(backed);

  st->respBody = bodyAllowed ? std::move(response.data) : std::vector<std::byte>{};
  st->respOffset = 0U;
  st->respSubmitted = true;

  nghttp3_data_reader dr{};
  dr.read_data = h3ReadDataCallback;
  const nghttp3_data_reader* drPtr = (bodyAllowed && !st->respBody.empty()) ? &dr : nullptr;
  if (nghttp3_conn_submit_response(conn->h3Conn, st->streamId, nva.data(), nva.size(), drPtr) != 0) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  flushH3WritesOnLoop(conn);
  decH3InFlight(listener, st->inFlightCounted);
  if (listener->draining.load()) {
    bool empty = false;
    {
      std::lock_guard l(listener->mutex);
      empty = listener->inFlightStreams == 0U;
    }
    if (empty) {
      if (conn->h3Conn != nullptr) (void)nghttp3_conn_submit_shutdown_notice(conn->h3Conn);
      flushH3WritesOnLoop(conn);
      closeH3ConnectionOnLoop(conn);
    }
  }
  if (onDone) onDone(0);
}

void shutdownH3StreamOnLoop(const std::shared_ptr<UnifiedSessionState>& streamSession) noexcept {
  if (!streamSession || streamSession->mode != SessionMode::Http3Stream || !streamSession->h3Conn) return;
  auto conn = streamSession->h3Conn;
  const auto listener = streamSession->listener.lock();
  if (!conn->closed && conn->conn != nullptr) {
    const auto it = conn->streams.find(streamSession->h3StreamId);
    if (it != conn->streams.end() && it->second && !it->second->respSubmitted) {
      (void)ngtcp2_conn_shutdown_stream(conn->conn, 0U, streamSession->h3StreamId, 0x10CU);
      flushH3WritesOnLoop(conn);
    }
  }
  if (listener && streamSession->sseStreamReserved) listener->releaseSseReservation(*streamSession);
  std::lock_guard lock(streamSession->mutex);
  streamSession->transportClosed.store(true, std::memory_order_release);
  streamSession->changed.notify_all();
}

void drainIdleH3ConnectionsOnLoop(const std::shared_ptr<UnifiedListenerState>& listener) noexcept {
  if (!listener) return;
  auto list = listener->h3Conns;
  for (const auto& conn : list) {
    if (!conn || conn->closed || !conn->streams.empty()) continue;
    if (conn->h3Conn != nullptr) (void)nghttp3_conn_submit_shutdown_notice(conn->h3Conn);
    flushH3WritesOnLoop(conn);
    closeH3ConnectionOnLoop(conn);
  }
}

}  // namespace ofsl::network::pal::unified_detail

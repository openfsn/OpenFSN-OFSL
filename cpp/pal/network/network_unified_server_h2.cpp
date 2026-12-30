// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 统一单事件循环 HTTP/2 (nghttp2 ALPN "h2" 与 h2c) 多路复用流处理实现。

#include "network_unified_server_internal.hpp"

#include <algorithm>
#include <array>
#include <cstring>
#include <utility>

namespace ofsl::network::pal::unified_detail {
namespace {

struct H2StreamState final {
  std::int32_t streamId = -1;
  std::shared_ptr<UnifiedSessionState> session;
  std::string method;
  std::string target;
  std::string authority;
  std::vector<ServerProviderHeader> headers;
  std::vector<std::byte> reqBody;
  std::size_t headerBytes = 0U;
  std::vector<std::byte> respBody;
  std::size_t respOffset = 0U;
  std::deque<std::uint8_t> sseBuf;
  bool sseMode = false;
  bool sseEnded = false;
  bool respSubmitted = false;
  bool inFlightCounted = false;
  bool rejected = false;
  bool rstSubmitted = false;
};

[[nodiscard]] bool isH2HopByHopHeader(std::string_view lowerName) noexcept {
  return lowerName == "connection" || lowerName == "keep-alive"
      || lowerName == "proxy-connection" || lowerName == "transfer-encoding"
      || lowerName == "upgrade" || lowerName == "content-length";
}

void decH2InFlight(const std::shared_ptr<UnifiedListenerState>& listener, bool& counted) noexcept {
  if (!counted || !listener) return;
  counted = false;
  std::lock_guard lock(listener->mutex);
  if (listener->inFlightStreams > 0U) --listener->inFlightStreams;
  listener->changed.notify_all();
}

void incH2InFlight(const std::shared_ptr<UnifiedListenerState>& listener, bool& counted) noexcept {
  if (counted || !listener) return;
  counted = true;
  std::lock_guard lock(listener->mutex);
  ++listener->inFlightStreams;
}

}  // namespace

struct H2ConnState final : std::enable_shared_from_this<H2ConnState> {
  ~H2ConnState() noexcept {
    if (h2Session != nullptr) {
      nghttp2_session_del(h2Session);
      h2Session = nullptr;
    }
  }

  std::weak_ptr<UnifiedListenerState> listenerWeak;
  std::shared_ptr<UnifiedSessionState> transport;
  nghttp2_session* h2Session = nullptr;
  std::unordered_map<std::int32_t, std::shared_ptr<H2StreamState>> streams;
  uv_timer_t idleTimer{};
  bool idleTimerInitialized = false;
  bool idleTimerClosing = false;
  std::uint32_t idleTimeoutMs = 30000U;
  std::uint32_t requestCount = 0U;
  std::deque<std::uint64_t> rstTimestampsNs;
  std::uint32_t consecutiveContinuations = 0U;
  bool goawayClosing = false;
  bool closed = false;
  bool countedInListener = false;
};

namespace {

void flushH2WritesOnLoop(
    const std::shared_ptr<H2ConnState>& conn,
    std::function<void(int)> onDone = {}) noexcept {
  if (!conn || conn->closed || conn->h2Session == nullptr || !conn->transport) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  std::vector<std::byte> out;
  for (;;) {
    const std::uint8_t* ptr = nullptr;
    const auto n = nghttp2_session_mem_send2(conn->h2Session, &ptr);
    if (n < 0) {
      closeH2ConnectionOnLoop(conn);
      if (onDone) onDone(UV_ECONNRESET);
      return;
    }
    if (n == 0) break;
    const auto* b = reinterpret_cast<const std::byte*>(ptr);
    out.insert(out.end(), b, b + static_cast<std::size_t>(n));
  }
  if (out.empty()) {
    if (onDone) onDone(0);
    return;
  }
  writeSessionEncryptedOrRawOnLoop(conn->transport, out, [conn, onDone](int st) {
    if (st != 0 || conn->goawayClosing) closeH2ConnectionOnLoop(conn);
    if (onDone) onDone(st);
  });
}

void onH2IdleTimer(uv_timer_t* timer) noexcept {
  try {
    if (timer == nullptr) return;
    auto* raw = static_cast<H2ConnState*>(timer->data);
    if (raw == nullptr) return;
    const auto conn = raw->weak_from_this().lock();
    if (!conn || conn->closed || conn->h2Session == nullptr) return;
    (void)nghttp2_submit_goaway(
        conn->h2Session, NGHTTP2_FLAG_NONE,
        nghttp2_session_get_last_proc_stream_id(conn->h2Session),
        NGHTTP2_NO_ERROR, nullptr, 0U);
    flushH2WritesOnLoop(conn, [conn](int) { closeH2ConnectionOnLoop(conn); });
  } catch (...) {}
}

void armH2IdleTimerOnLoop(const std::shared_ptr<H2ConnState>& conn) noexcept {
  if (!conn || conn->closed || !conn->idleTimerInitialized || conn->idleTimerClosing) return;
  (void)uv_timer_stop(&conn->idleTimer);
  const auto clamped = (std::max<std::uint32_t>)(1U, conn->idleTimeoutMs);
  (void)uv_timer_start(&conn->idleTimer, onH2IdleTimer, clamped, 0U);
}

void rejectH2StreamImmediately(
    nghttp2_session* h2,
    H2StreamState& st,
    std::uint32_t errorCode,
    bool sendGoaway) noexcept {
  st.rejected = true;
  if (h2 != nullptr && !st.rstSubmitted) {
    st.rstSubmitted = true;
    (void)nghttp2_submit_rst_stream(h2, NGHTTP2_FLAG_NONE, st.streamId, errorCode);
    if (sendGoaway) {
      (void)nghttp2_submit_goaway(h2, NGHTTP2_FLAG_NONE, st.streamId, errorCode, nullptr, 0U);
    }
  }
}

int h2OnBeginFrame(nghttp2_session* h2, const nghttp2_frame_hd* hd, void* userData) noexcept {
  try {
    auto* conn = static_cast<H2ConnState*>(userData);
    if (conn == nullptr || hd == nullptr) return 0;
    if (hd->type == NGHTTP2_CONTINUATION) {
      constexpr std::uint32_t kMaxConsecutiveContinuations = 8U;
      ++conn->consecutiveContinuations;
      if (conn->consecutiveContinuations > kMaxConsecutiveContinuations) {
        conn->goawayClosing = true;
        (void)nghttp2_submit_goaway(
            h2, NGHTTP2_FLAG_NONE,
            nghttp2_session_get_last_proc_stream_id(h2),
            NGHTTP2_ENHANCE_YOUR_CALM, nullptr, 0U);
        return NGHTTP2_ERR_PAUSE;
      }
    } else {
      conn->consecutiveContinuations = 0U;
    }
    return 0;
  } catch (...) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
}

int h2OnBeginHeaders(nghttp2_session* h2, const nghttp2_frame* frame, void* userData) noexcept {
  try {
    auto* conn = static_cast<H2ConnState*>(userData);
    if (conn == nullptr || frame == nullptr) return NGHTTP2_ERR_CALLBACK_FAILURE;
    if (frame->hd.type != NGHTTP2_HEADERS || frame->headers.cat != NGHTTP2_HCAT_REQUEST) return 0;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP2_ERR_CALLBACK_FAILURE;

    auto st = std::make_shared<H2StreamState>();
    st->streamId = frame->hd.stream_id;
    ++conn->requestCount;
    if (conn->requestCount > listener->limits.maxRequestsPerConnection) {
      rejectH2StreamImmediately(h2, *st, NGHTTP2_ENHANCE_YOUR_CALM, true);
    } else if (listener->draining.load()) {
      rejectH2StreamImmediately(h2, *st, NGHTTP2_REFUSED_STREAM, false);
    }
    conn->streams.insert_or_assign(frame->hd.stream_id, std::move(st));
    return 0;
  } catch (...) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
}

int h2OnHeader(
    nghttp2_session* h2,
    const nghttp2_frame* frame,
    const std::uint8_t* name,
    std::size_t namelen,
    const std::uint8_t* value,
    std::size_t valuelen,
    std::uint8_t,
    void* userData) noexcept {
  try {
    auto* conn = static_cast<H2ConnState*>(userData);
    if (conn == nullptr || frame == nullptr) return 0;
    if (frame->hd.type != NGHTTP2_HEADERS || frame->headers.cat != NGHTTP2_HCAT_REQUEST) return 0;
    const auto it = conn->streams.find(frame->hd.stream_id);
    if (it == conn->streams.end()) return 0;
    auto& st = *it->second;
    if (st.rejected) return 0;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP2_ERR_CALLBACK_FAILURE;
    st.headerBytes += namelen + valuelen;
    if (st.headerBytes > listener->limits.maxHeaderBytes) {
      rejectH2StreamImmediately(h2, st, NGHTTP2_ENHANCE_YOUR_CALM, false);
      return 0;
    }
    const std::string_view k(reinterpret_cast<const char*>(name), namelen);
    const std::string_view v(reinterpret_cast<const char*>(value), valuelen);
    if (k == ":method") st.method.assign(v);
    else if (k == ":path") st.target.assign(v);
    else if (k == ":authority") st.authority.assign(v);
    else if (!k.starts_with(':')) st.headers.push_back({std::string(k), std::string(v)});
    return 0;
  } catch (...) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
}

int h2OnDataChunkRecv(
    nghttp2_session* h2,
    std::uint8_t,
    std::int32_t streamId,
    const std::uint8_t* data,
    std::size_t len,
    void* userData) noexcept {
  try {
    auto* conn = static_cast<H2ConnState*>(userData);
    if (conn == nullptr) return 0;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return 0;
    auto& st = *it->second;
    if (st.rejected) return 0;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP2_ERR_CALLBACK_FAILURE;
    const auto maxBody = (std::min<std::uint64_t>)(listener->limits.maxBodyBytes, listener->limits.maxFrameBytes);
    if (st.reqBody.size() + len > maxBody) {
      rejectH2StreamImmediately(h2, st, NGHTTP2_ENHANCE_YOUR_CALM, false);
      return 0;
    }
    const auto* raw = reinterpret_cast<const std::byte*>(data);
    st.reqBody.insert(st.reqBody.end(), raw, raw + len);
    return 0;
  } catch (...) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
}

void submitH2SimpleError(nghttp2_session* h2, std::int32_t streamId, const char* statusText) noexcept {
  const std::string st(statusText);
  const std::array<nghttp2_nv, 2> nva{{
      {const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(":status")),
       const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(st.data())),
       7U, st.size(), NGHTTP2_NV_FLAG_NONE},
      {const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>("content-length")),
       const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>("0")),
       14U, 1U, NGHTTP2_NV_FLAG_NONE},
  }};
  (void)nghttp2_submit_response2(h2, streamId, nva.data(), nva.size(), nullptr);
}

int h2OnFrameRecv(nghttp2_session* h2, const nghttp2_frame* frame, void* userData) noexcept {
  try {
    auto* conn = static_cast<H2ConnState*>(userData);
    if (conn == nullptr || frame == nullptr) return 0;
    armH2IdleTimerOnLoop(conn->shared_from_this());
    if (frame->hd.type == NGHTTP2_RST_STREAM) {
      const auto nowNs = nowNanoseconds();
      constexpr std::uint64_t kWindowNs =
          static_cast<std::uint64_t>(OFSN_LIMIT_H2_MAX_RST_PER_WINDOW_WINDOW_MS) * 1000000ULL;
      while (!conn->rstTimestampsNs.empty()
             && (nowNs - conn->rstTimestampsNs.front()) > kWindowNs) {
        conn->rstTimestampsNs.pop_front();
      }
      conn->rstTimestampsNs.push_back(nowNs);
      if (conn->rstTimestampsNs.size() > OFSN_LIMIT_H2_MAX_RST_PER_WINDOW_DEFAULT) {
        conn->goawayClosing = true;
        (void)nghttp2_submit_goaway(
            h2, NGHTTP2_FLAG_NONE,
            nghttp2_session_get_last_proc_stream_id(h2),
            NGHTTP2_ENHANCE_YOUR_CALM, nullptr, 0U);
        return NGHTTP2_ERR_PAUSE;
      }
      return 0;
    }
    if ((frame->hd.type != NGHTTP2_HEADERS && frame->hd.type != NGHTTP2_DATA)
        || (frame->hd.flags & NGHTTP2_FLAG_END_STREAM) == 0U) {
      return 0;
    }
    const auto it = conn->streams.find(frame->hd.stream_id);
    if (it == conn->streams.end()) return 0;
    auto& st = *it->second;
    const auto listener = conn->listenerWeak.lock();
    if (!listener) return NGHTTP2_ERR_CALLBACK_FAILURE;

    if (st.rejected) {
      return 0;
    }

    if (!st.authority.empty()
        && std::none_of(st.headers.begin(), st.headers.end(), [](const ServerProviderHeader& h) {
             return lowerAsciiStr(h.name) == "host";
           })) {
      st.headers.insert(st.headers.begin(), {"host", st.authority});
    }

    auto streamSession = std::make_shared<UnifiedSessionState>(SessionMode::Http2Stream);
    streamSession->listener = listener;
    streamSession->local = conn->transport->local;
    streamSession->peer = conn->transport->peer;
    streamSession->effectiveProtocol = ServerProviderProtocol::HTTP2;
    streamSession->h2Conn = conn->shared_from_this();
    streamSession->h2StreamId = st.streamId;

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
    incH2InFlight(listener, st.inFlightCounted);
    if (!listener->enqueue(streamSession)) {
      decH2InFlight(listener, st.inFlightCounted);
      submitH2SimpleError(h2, st.streamId, "503");
      st.session.reset();
    }
    return 0;
  } catch (...) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
}

int h2OnStreamClose(
    nghttp2_session*,
    std::int32_t streamId,
    std::uint32_t,
    void* userData) noexcept {
  try {
    auto* conn = static_cast<H2ConnState*>(userData);
    if (conn == nullptr) return 0;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return 0;
    auto st = std::move(it->second);
    conn->streams.erase(it);
    const auto listener = conn->listenerWeak.lock();
    decH2InFlight(listener, st->inFlightCounted);
    if (st->session) {
      if (st->session->sseStreamReserved && listener) listener->releaseSseReservation(*st->session);
      std::lock_guard lock(st->session->mutex);
      st->session->transportClosed.store(true, std::memory_order_release);
      if (st->session->sseActive) st->session->sseFailed = true;
      st->session->changed.notify_all();
    }
    return 0;
  } catch (...) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
}

nghttp2_ssize h2DataReadCallback(
    nghttp2_session*,
    std::int32_t streamId,
    std::uint8_t* buf,
    std::size_t length,
    std::uint32_t* dataFlags,
    nghttp2_data_source* source,
    void*) noexcept {
  try {
    auto* conn = static_cast<H2ConnState*>(source->ptr);
    if (conn == nullptr) return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
    const auto it = conn->streams.find(streamId);
    if (it == conn->streams.end()) return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
    auto& st = *it->second;
    if (st.sseMode) {
      if (st.sseBuf.empty()) {
        if (st.sseEnded) {
          *dataFlags |= NGHTTP2_DATA_FLAG_EOF;
          return 0;
        }
        return NGHTTP2_ERR_DEFERRED;
      }
      const auto count = (std::min<std::size_t>)(length, st.sseBuf.size());
      for (std::size_t i = 0U; i < count; ++i) buf[i] = st.sseBuf[i];
      st.sseBuf.erase(st.sseBuf.begin(), st.sseBuf.begin() + static_cast<std::ptrdiff_t>(count));
      if (st.sseBuf.empty() && st.sseEnded) *dataFlags |= NGHTTP2_DATA_FLAG_EOF;
      return static_cast<nghttp2_ssize>(count);
    }
    const auto avail = st.respBody.size() - st.respOffset;
    const auto count = (std::min<std::size_t>)(length, avail);
    if (count > 0U) {
      std::memcpy(buf, st.respBody.data() + st.respOffset, count);
      st.respOffset += count;
    }
    if (st.respOffset == st.respBody.size()) {
      *dataFlags |= NGHTTP2_DATA_FLAG_EOF;
    }
    return static_cast<nghttp2_ssize>(count);
  } catch (...) {
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
}

}  // namespace

void startHttp2SessionOnLoop(
    const std::shared_ptr<UnifiedSessionState>& transportSession,
    const std::uint8_t* initialPlain,
    std::size_t initialLen) noexcept {
  const auto listener = transportSession->listener.lock();
  if (!listener) return;
  auto conn = std::make_shared<H2ConnState>();
  conn->listenerWeak = listener;
  conn->transport = transportSession;

  nghttp2_session_callbacks* cbs = nullptr;
  if (nghttp2_session_callbacks_new(&cbs) != 0) {
    closeSessionTransportOnLoop(transportSession, false);
    return;
  }
  nghttp2_session_callbacks_set_on_begin_frame_callback(cbs, h2OnBeginFrame);
  nghttp2_session_callbacks_set_on_begin_headers_callback(cbs, h2OnBeginHeaders);
  nghttp2_session_callbacks_set_on_header_callback(cbs, h2OnHeader);
  nghttp2_session_callbacks_set_on_data_chunk_recv_callback(cbs, h2OnDataChunkRecv);
  nghttp2_session_callbacks_set_on_frame_recv_callback(cbs, h2OnFrameRecv);
  nghttp2_session_callbacks_set_on_stream_close_callback(cbs, h2OnStreamClose);
  nghttp2_option* h2Option = nullptr;
  if (nghttp2_option_new(&h2Option) != 0) {
    nghttp2_session_callbacks_del(cbs);
    closeSessionTransportOnLoop(transportSession, false);
    return;
  }
  // FIX-09：nghttp2 内建单请求连续 CONTINUATION 帧上限强制锁定为 8，超限返回 NGHTTP2_ERR_TOO_MANY_CONTINUATIONS。
  nghttp2_option_set_max_continuations(h2Option, 8U);
  const int rc = nghttp2_session_server_new2(&conn->h2Session, cbs, conn.get(), h2Option);
  nghttp2_option_del(h2Option);
  nghttp2_session_callbacks_del(cbs);
  if (rc != 0) {
    closeSessionTransportOnLoop(transportSession, false);
    return;
  }
  const std::array<nghttp2_settings_entry, 2> iv{{
      {NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS, 128U},
      {NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE, 256U * 1024U},
  }};
  (void)nghttp2_submit_settings(conn->h2Session, NGHTTP2_FLAG_NONE, iv.data(), iv.size());

  {
    std::lock_guard lock(listener->mutex);
    if (transportSession->capacityReserved) {
      listener->reservedSessions.erase(transportSession.get());
      transportSession->capacityReserved = false;
    }
    ++listener->activeMultiplexedConns;
    conn->countedInListener = true;
    listener->h2Conns.push_back(conn);
  }
  {
    std::lock_guard slock(transportSession->mutex);
    transportSession->mode = SessionMode::Http2Stream;
    transportSession->effectiveProtocol = ServerProviderProtocol::HTTP2;
    transportSession->h2Conn = conn;
  }

  conn->idleTimeoutMs = listener->limits.keepAliveTimeoutMs > 0U
      ? listener->limits.keepAliveTimeoutMs
      : listener->limits.idleTimeoutMs;
  if (listener->loop != nullptr && uv_timer_init(listener->loop, &conn->idleTimer) == 0) {
    conn->idleTimer.data = conn.get();
    conn->idleTimerInitialized = true;
    armH2IdleTimerOnLoop(conn);
  }
  flushH2WritesOnLoop(conn);
  if (initialPlain != nullptr && initialLen > 0U) {
    feedHttp2PlainBytesOnLoop(conn, initialPlain, initialLen);
  }
}

void feedHttp2PlainBytesOnLoop(
    const std::shared_ptr<H2ConnState>& conn,
    const std::uint8_t* data,
    std::size_t len) noexcept {
  if (!conn || conn->closed || conn->goawayClosing || conn->h2Session == nullptr) return;
  const auto rv = nghttp2_session_mem_recv2(conn->h2Session, data, len);
  if (rv < 0) {
    if (rv == NGHTTP2_ERR_TOO_MANY_CONTINUATIONS) {
      if (!conn->goawayClosing) {
        conn->goawayClosing = true;
        (void)nghttp2_submit_goaway(
            conn->h2Session, NGHTTP2_FLAG_NONE,
            nghttp2_session_get_last_proc_stream_id(conn->h2Session),
            NGHTTP2_ENHANCE_YOUR_CALM, nullptr, 0U);
      }
      flushH2WritesOnLoop(conn);
      return;
    }
    if (conn->goawayClosing) {
      flushH2WritesOnLoop(conn);
      return;
    }
    closeH2ConnectionOnLoop(conn);
    return;
  }
  armH2IdleTimerOnLoop(conn);
  flushH2WritesOnLoop(conn);
}

void closeH2ConnectionOnLoop(const std::shared_ptr<H2ConnState>& conn) noexcept {
  if (!conn || conn->closed) return;
  conn->closed = true;
  const auto listener = conn->listenerWeak.lock();
  if (conn->idleTimerInitialized && !conn->idleTimerClosing) {
    conn->idleTimerClosing = true;
    (void)uv_timer_stop(&conn->idleTimer);
    closeHandleWithKeepAliveOnLoop(
        listener, reinterpret_cast<uv_handle_t*>(&conn->idleTimer),
        conn, [conn] { conn->idleTimerInitialized = false; });
  }
  auto streamsCopy = std::move(conn->streams);
  conn->streams.clear();
  for (auto& [_, st] : streamsCopy) {
    if (!st) continue;
    decH2InFlight(listener, st->inFlightCounted);
    if (st->session) {
      if (st->session->sseStreamReserved && listener) listener->releaseSseReservation(*st->session);
      std::lock_guard lock(st->session->mutex);
      st->session->transportClosed.store(true, std::memory_order_release);
      if (st->session->sseActive) st->session->sseFailed = true;
      st->session->changed.notify_all();
    }
  }
  if (conn->transport) {
    conn->transport->h2Conn.reset();
    closeSessionTransportOnLoop(conn->transport, false);
    conn->transport.reset();
  }
  if (listener) {
    if (conn->countedInListener) {
      std::lock_guard lock(listener->mutex);
      conn->countedInListener = false;
      if (listener->activeMultiplexedConns > 0U) --listener->activeMultiplexedConns;
      listener->changed.notify_all();
    }
    std::erase_if(listener->h2Conns, [&conn](const auto& item) { return item.get() == conn.get(); });
  }
}

void sendHttp2ResponseOnLoop(
    const std::shared_ptr<UnifiedSessionState>& streamSession,
    ServerProviderHTTPResponse response,
    std::string method,
    bool addAltSvc,
    std::uint16_t altSvcPort,
    std::function<void(int)> onDone) noexcept {
  auto conn = streamSession->h2Conn;
  const auto listener = streamSession->listener.lock();
  if (!conn || conn->closed || conn->h2Session == nullptr || !listener) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  const auto it = conn->streams.find(streamSession->h2StreamId);
  if (it == conn->streams.end()) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  auto st = it->second;

  if (response.eventStream) {
    st->sseMode = true;
    const auto* raw = reinterpret_cast<const std::uint8_t*>(response.data.data());
    st->sseBuf.insert(st->sseBuf.end(), raw, raw + response.data.size());
    st->sseEnded = response.end;
    if (!st->respSubmitted) {
      st->respSubmitted = true;
      std::vector<std::pair<std::string, std::string>> backed;
      backed.push_back({":status", "200"});
      backed.push_back({"content-type", "text/event-stream"});
      backed.push_back({"cache-control", "no-cache"});
      if (addAltSvc && altSvcPort != 0U) {
        backed.push_back({"alt-svc", "h3=\":" + std::to_string(altSvcPort) + "\"; ma=86400"});
      }
      for (const auto& h : response.headers) {
        if (!isValidHeaderName(h.name) || !isValidHeaderValue(h.value) || isSseManagedHeader(h.name)) continue;
        backed.push_back({lowerAsciiStr(h.name), h.value});
      }
      std::vector<nghttp2_nv> nva;
      nva.reserve(backed.size());
      for (const auto& kv : backed) {
        nva.push_back({const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(kv.first.data())),
                       const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(kv.second.data())),
                       kv.first.size(), kv.second.size(), NGHTTP2_NV_FLAG_NONE});
      }
      nghttp2_data_provider2 prd{};
      prd.source.ptr = conn.get();
      prd.read_callback = h2DataReadCallback;
      (void)nghttp2_submit_response2(conn->h2Session, st->streamId, nva.data(), nva.size(), &prd);
    } else {
      (void)nghttp2_session_resume_data(conn->h2Session, st->streamId);
    }
    flushH2WritesOnLoop(conn, [listener, st, end = response.end, onDone](int code) {
      if (end && listener) listener->releaseSseReservation(*st->session);
      if (onDone) onDone(code);
    });
    return;
  }

  const bool informational = response.status < 200U;
  const bool headRequest = method == "HEAD";
  const bool successfulConnect = method == "CONNECT" && response.status < 300U;
  const bool bodyAllowed = !headRequest && !informational && response.status != 204U
      && response.status != 304U && !successfulConnect;

  std::vector<std::pair<std::string, std::string>> backed;
  backed.push_back({":status", std::to_string(response.status)});
  bool hasAltSvc = false;
  for (const auto& h : response.headers) {
    if (!isValidHeaderName(h.name) || !isValidHeaderValue(h.value)) continue;
    auto low = lowerAsciiStr(h.name);
    if (isH2HopByHopHeader(low)) continue;
    if (low == "alt-svc") hasAltSvc = true;
    backed.push_back({std::move(low), h.value});
  }
  if (addAltSvc && !hasAltSvc && altSvcPort != 0U) {
    backed.push_back({"alt-svc", "h3=\":" + std::to_string(altSvcPort) + "\"; ma=86400"});
  }
  if (bodyAllowed) {
    backed.push_back({"content-length", std::to_string(response.data.size())});
  }
  std::vector<nghttp2_nv> nva;
  nva.reserve(backed.size());
  for (const auto& kv : backed) {
    nva.push_back({const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(kv.first.data())),
                   const_cast<std::uint8_t*>(reinterpret_cast<const std::uint8_t*>(kv.second.data())),
                   kv.first.size(), kv.second.size(), NGHTTP2_NV_FLAG_NONE});
  }

  st->respBody = bodyAllowed ? std::move(response.data) : std::vector<std::byte>{};
  st->respOffset = 0U;
  st->respSubmitted = true;

  nghttp2_data_provider2 prd{};
  prd.source.ptr = conn.get();
  prd.read_callback = h2DataReadCallback;
  const nghttp2_data_provider2* prdPtr = (bodyAllowed && !st->respBody.empty()) ? &prd : nullptr;
  if (nghttp2_submit_response2(conn->h2Session, st->streamId, nva.data(), nva.size(), prdPtr) != 0) {
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  flushH2WritesOnLoop(conn, [conn, listener, st, onDone](int code) {
    decH2InFlight(listener, st->inFlightCounted);
    if (listener && listener->draining.load()) {
      bool empty = false;
      {
        std::lock_guard l(listener->mutex);
        empty = listener->inFlightStreams == 0U;
      }
      if (empty && conn->h2Session != nullptr && !conn->closed) {
        (void)nghttp2_submit_goaway(
            conn->h2Session, NGHTTP2_FLAG_NONE, st->streamId, NGHTTP2_NO_ERROR, nullptr, 0U);
        flushH2WritesOnLoop(conn, [conn](int) { closeH2ConnectionOnLoop(conn); });
      }
    }
    if (onDone) onDone(code);
  });
}

void shutdownH2OrH3StreamOnLoop(const std::shared_ptr<UnifiedSessionState>& streamSession) noexcept {
  if (!streamSession) return;
  const auto listener = streamSession->listener.lock();
  if (streamSession->mode == SessionMode::Http2Stream && streamSession->h2Conn) {
    auto conn = streamSession->h2Conn;
    if (!conn->closed && conn->h2Session != nullptr) {
      const auto it = conn->streams.find(streamSession->h2StreamId);
      if (it != conn->streams.end() && it->second && !it->second->respSubmitted) {
        (void)nghttp2_submit_rst_stream(
            conn->h2Session, NGHTTP2_FLAG_NONE, streamSession->h2StreamId, NGHTTP2_CANCEL);
        armH2IdleTimerOnLoop(conn);
  flushH2WritesOnLoop(conn);
      }
    }
    if (listener && streamSession->sseStreamReserved) listener->releaseSseReservation(*streamSession);
    std::lock_guard lock(streamSession->mutex);
    streamSession->transportClosed.store(true, std::memory_order_release);
    streamSession->changed.notify_all();
    return;
  }
  if (streamSession->mode == SessionMode::Http3Stream && streamSession->h3Conn) {
    shutdownH3StreamOnLoop(streamSession);
  }
}

void drainIdleH2ConnectionsOnLoop(const std::shared_ptr<UnifiedListenerState>& listener) noexcept {
  if (!listener) return;
  auto list = listener->h2Conns;
  for (const auto& conn : list) {
    if (!conn || conn->closed || !conn->streams.empty()) continue;
    if (conn->h2Session != nullptr) {
      (void)nghttp2_submit_goaway(conn->h2Session, NGHTTP2_FLAG_NONE, 0, NGHTTP2_NO_ERROR, nullptr, 0U);
      flushH2WritesOnLoop(conn, [conn](int) { closeH2ConnectionOnLoop(conn); });
    } else {
      closeH2ConnectionOnLoop(conn);
    }
  }
}

}  // namespace ofsl::network::pal::unified_detail

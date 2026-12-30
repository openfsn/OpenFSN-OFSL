// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 统一单事件循环 HTTP/1.1 (llhttp)、SSE 推送与 WebSocket (RFC 6455 + AWS-LC) 协议引擎。

#include "network_unified_server_internal.hpp"

#include <openssl/base64.h>

#include <algorithm>
#include <array>
#include <bit>
#include <cctype>
#include <chrono>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::network::pal::unified_detail {
namespace {

[[nodiscard]] bool headerContainsToken(std::string_view headerValue, std::string_view token) noexcept;
[[nodiscard]] std::string computeWebSocketAccept(std::string_view key);
[[nodiscard]] bool isAllowedWebSocketHandshakeOrigin(
    const UnifiedListenerState& listener,
    const UnifiedSessionState& session,
    const std::string* originHeader) noexcept;

[[nodiscard]] bool isAllowedCorsOrigin(std::string_view origin) noexcept {
  if (origin.empty()) return false;
  std::string_view rest = origin;
  if (rest.starts_with("http://")) rest.remove_prefix(7U);
  else if (rest.starts_with("https://")) rest.remove_prefix(8U);
  else return false;
  if (rest.empty() || rest.find_first_of("\r\n\0\t @/?#\\", 0U, 10U) != std::string_view::npos) {
    return false;
  }
  std::string_view host = rest;
  if (rest.front() == '[') {
    const auto close = rest.find(']');
    if (close == std::string_view::npos) return false;
    host = rest.substr(0U, close + 1U);
    rest.remove_prefix(close + 1U);
    if (!rest.empty()) {
      if (rest.front() != ':' || rest.size() == 1U) return false;
      rest.remove_prefix(1U);
      for (const char ch : rest) {
        if (ch < '0' || ch > '9') return false;
      }
    }
  } else {
    const auto colon = rest.find(':');
    if (colon != std::string_view::npos) {
      host = rest.substr(0U, colon);
      const auto port = rest.substr(colon + 1U);
      if (port.empty()) return false;
      for (const char ch : port) {
        if (ch < '0' || ch > '9') return false;
      }
    }
  }
  return host == "localhost" || host == "127.0.0.1" || host == "[::1]";
}

[[nodiscard]] const std::string* findHeaderValue(
    const std::vector<ServerProviderHeader>& headers,
    std::string_view lowerName) noexcept {
  for (const auto& h : headers) {
    if (lowerAsciiStr(h.name) == lowerName) return &h.value;
  }
  return nullptr;
}

[[nodiscard]] std::string encodeChunkedSsePiece(std::span<const std::byte> data, bool appendTerminalZeroChunk) {
  std::string out;
  if (!data.empty()) {
    char hexBuf[32]{};
    const int n = std::snprintf(hexBuf, sizeof(hexBuf), "%zx\r\n", data.size());
    if (n > 0) out.append(hexBuf, static_cast<std::size_t>(n));
    out.append(reinterpret_cast<const char*>(data.data()), data.size());
    out += "\r\n";
  }
  if (appendTerminalZeroChunk) {
    out += "0\r\n\r\n";
  }
  return out;
}

void flushPendingHeaderField(UnifiedSessionState& session) {
  if (!session.currentHeaderField.empty()) {
    if (lowerAsciiStr(session.currentHeaderField) == "origin") {
      session.lastOriginHeader = session.currentHeaderValue;
    }
    session.buildingRequest.headers.push_back(
        {std::move(session.currentHeaderField), std::move(session.currentHeaderValue)});
    session.currentHeaderField.clear();
    session.currentHeaderValue.clear();
  }
  session.parsingHeaderField = false;
}

int llhttpOnMessageBegin(llhttp_t* p) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    const auto listener = session->listener.lock();
    if (!listener) return -1;
    session->buildingRequest = {};
    session->buildingRequest.kind = ServerProviderEventKind::HTTPRequest;
    session->buildingRequest.requestId = nextGeneratedRequestId();
    session->currentHeaderField.clear();
    session->currentHeaderValue.clear();
    session->parsingHeaderField = false;
    session->accumulatedHeaderBytes = 0U;
    session->accumulatedBodyBytes = 0U;
    session->httpBodyDeadlineMs = 0ULL;
    session->headersCompleted = false;
    session->requestOverflowed = false;
    session->lastOriginHeader.clear();
    armSessionTimerOnLoop(
        session->shared_from_this(), TimeoutPhase::HttpHeader, listener->limits.headerTimeoutMs);
    return 0;
  } catch (...) {
    return -1;
  }
}

int llhttpOnMethod(llhttp_t* p, const char* at, std::size_t len) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    session->buildingRequest.method.append(at, len);
    return 0;
  } catch (...) {
    return -1;
  }
}

int llhttpOnUrl(llhttp_t* p, const char* at, std::size_t len) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    const auto listener = session->listener.lock();
    if (!listener) return -1;
    session->accumulatedHeaderBytes += len;
    if (session->accumulatedHeaderBytes > listener->limits.maxHeaderBytes) {
      session->requestOverflowed = true;
      return HPE_USER;
    }
    session->buildingRequest.target.append(at, len);
    return 0;
  } catch (...) {
    return -1;
  }
}

int llhttpOnHeaderField(llhttp_t* p, const char* at, std::size_t len) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    const auto listener = session->listener.lock();
    if (!listener) return -1;
    session->accumulatedHeaderBytes += len;
    if (session->accumulatedHeaderBytes > listener->limits.maxHeaderBytes) {
      session->requestOverflowed = true;
      return HPE_USER;
    }
    if (!session->parsingHeaderField) {
      flushPendingHeaderField(*session);
      if (session->buildingRequest.headers.size() >= OFSN_LIMIT_HTTP_MAX_HEADER_COUNT_DEFAULT) {
        session->requestOverflowed = true;
        return HPE_USER;
      }
      session->parsingHeaderField = true;
    }
    session->currentHeaderField.append(at, len);
    return 0;
  } catch (...) {
    return -1;
  }
}

int llhttpOnHeaderValue(llhttp_t* p, const char* at, std::size_t len) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    const auto listener = session->listener.lock();
    if (!listener) return -1;
    session->accumulatedHeaderBytes += len;
    if (session->accumulatedHeaderBytes > listener->limits.maxHeaderBytes) {
      session->requestOverflowed = true;
      return HPE_USER;
    }
    session->parsingHeaderField = false;
    session->currentHeaderValue.append(at, len);
    return 0;
  } catch (...) {
    return -1;
  }
}

int llhttpOnHeadersComplete(llhttp_t* p) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    const auto self = session->shared_from_this();
    const auto listener = self->listener.lock();
    if (!listener) return -1;
    flushPendingHeaderField(*self);
    if (self->buildingRequest.headers.size() > OFSN_LIMIT_HTTP_MAX_HEADER_COUNT_DEFAULT) {
      sendSimpleHttpErrorAndCloseOnLoop(
          self, 431, "Request Header Fields Too Large", self->lastOriginHeader);
      return HPE_USER;
    }
    if (self->buildingRequest.method.empty()) {
      self->buildingRequest.method = llhttp_method_name(static_cast<llhttp_method_t>(p->method));
    }

    if (self->overLimitRejectOnly) {
      sendSimpleHttpErrorAndCloseOnLoop(self, 503, "Service Unavailable", self->lastOriginHeader);
      return HPE_USER;
    }

    ++self->requestsOnConnection;
    if (self->requestsOnConnection > listener->limits.maxRequestsPerConnection) {
      sendSimpleHttpErrorAndCloseOnLoop(self, 400, "Bad Request", self->lastOriginHeader);
      return HPE_USER;
    }

    self->clientWantsClose = (llhttp_should_keep_alive(p) == 0);
    if (p->upgrade != 0U) {
      const auto* upg = findHeaderValue(self->buildingRequest.headers, "upgrade");
      const auto* conn = findHeaderValue(self->buildingRequest.headers, "connection");
      const auto* wsKey = findHeaderValue(self->buildingRequest.headers, "sec-websocket-key");
      const auto* wsVer = findHeaderValue(self->buildingRequest.headers, "sec-websocket-version");
      const bool allowWs = (listener->protocol == ServerProviderProtocol::WebSocket
                            || listener->protocol == ServerProviderProtocol::HTTP)
          && upg != nullptr && lowerAsciiStr(*upg) == "websocket"
          && conn != nullptr && headerContainsToken(*conn, "upgrade")
          && self->buildingRequest.method == "GET"
          && wsKey != nullptr && !wsKey->empty()
          && wsVer != nullptr && *wsVer == "13";
      if (allowWs) {
        const auto* originHeader = findHeaderValue(self->buildingRequest.headers, "origin");
        if (!isAllowedWebSocketHandshakeOrigin(*listener, *self, originHeader)) {
          sendSimpleHttpErrorAndCloseOnLoop(self, 403, "Forbidden", self->lastOriginHeader);
          return HPE_USER;
        }
        cancelSessionTimerOnLoop(self);
        const std::string reply = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
            "Connection: Upgrade\r\nSec-WebSocket-Accept: " + computeWebSocketAccept(*wsKey) + "\r\n\r\n";
        self->mode = SessionMode::WebSocket;
        self->effectiveProtocol = ServerProviderProtocol::WebSocket;
        const auto bytes = std::span<const std::byte>(
            reinterpret_cast<const std::byte*>(reply.data()), reply.size());
        writeSessionEncryptedOrRawOnLoop(self, bytes);
        if (!listener->enqueue(self)) {
          closeSessionTransportOnLoop(self, true);
          return HPE_USER;
        }
        return 2;
      }
      const auto* h2Settings = findHeaderValue(self->buildingRequest.headers, "http2-settings");
      const bool allowH2c = listener->protocol == ServerProviderProtocol::HTTP2
          && !self->tlsEnabled
          && upg != nullptr && lowerAsciiStr(*upg) == "h2c"
          && conn != nullptr && headerContainsToken(*conn, "upgrade")
          && h2Settings != nullptr && !h2Settings->empty();
      if (allowH2c) {
        cancelSessionTimerOnLoop(self);
        self->mode = SessionMode::Http2Stream;
        self->effectiveProtocol = ServerProviderProtocol::HTTP2;
        const std::string reply = "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n";
        const auto bytes = std::span<const std::byte>(
            reinterpret_cast<const std::byte*>(reply.data()), reply.size());
        writeSessionEncryptedOrRawOnLoop(self, bytes);
        return 2;
      }
      sendSimpleHttpErrorAndCloseOnLoop(self, 400, "Bad Request", self->lastOriginHeader);
      return HPE_USER;
    }

    if (listener->protocol == ServerProviderProtocol::WebSocket) {
      sendSimpleHttpErrorAndCloseOnLoop(self, 400, "Bad Request", self->lastOriginHeader);
      return HPE_USER;
    }

    const auto maxBody = (std::min<std::uint64_t>)(listener->limits.maxBodyBytes, listener->limits.maxFrameBytes);
    if ((p->flags & F_CONTENT_LENGTH) != 0U && p->content_length > maxBody) {
      sendSimpleHttpErrorAndCloseOnLoop(self, 413, "Payload Too Large", self->lastOriginHeader);
      return HPE_USER;
    }

    self->headersCompleted = true;
    const auto clampedBodyTimeoutMs = (std::max<std::uint32_t>)(1U, listener->limits.bodyTimeoutMs);
    self->httpBodyDeadlineMs = listener->loop != nullptr
        ? (uv_now(listener->loop) + clampedBodyTimeoutMs)
        : 0ULL;
    armSessionTimerOnLoop(self, TimeoutPhase::HttpBody, clampedBodyTimeoutMs);
    return 0;
  } catch (...) {
    return -1;
  }
}

int llhttpOnBody(llhttp_t* p, const char* at, std::size_t len) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    const auto self = session->shared_from_this();
    const auto listener = self->listener.lock();
    if (!listener) return -1;
    // 请求体阶段坚持总截止时间预算，严禁按 chunk 重置计时器，防止 Slowloris body 持续慢发绕过超时。
    if (listener->loop != nullptr && self->httpBodyDeadlineMs != 0ULL
        && uv_now(listener->loop) >= self->httpBodyDeadlineMs) {
      self->requestOverflowed = true;
      closeSessionTransportOnLoop(self, true);
      return HPE_USER;
    }
    const auto maxBody = (std::min<std::uint64_t>)(listener->limits.maxBodyBytes, listener->limits.maxFrameBytes);
    if (self->accumulatedBodyBytes + len > maxBody) {
      self->requestOverflowed = true;
      sendSimpleHttpErrorAndCloseOnLoop(self, 413, "Payload Too Large", self->lastOriginHeader);
      return HPE_USER;
    }
    self->accumulatedBodyBytes += len;
    const auto* raw = reinterpret_cast<const std::byte*>(at);
    self->buildingRequest.data.insert(self->buildingRequest.data.end(), raw, raw + len);
    return 0;
  } catch (...) {
    return -1;
  }
}

int llhttpOnMessageComplete(llhttp_t* p) noexcept {
  try {
    auto* session = static_cast<UnifiedSessionState*>(p->data);
    if (session == nullptr) return -1;
    const auto self = session->shared_from_this();
    const auto listener = self->listener.lock();
    if (!listener) return -1;
    cancelSessionTimerOnLoop(self);
    if (self->mode != SessionMode::Http1) {
      // llhttp 在 on_headers_complete 返回 2 时仍会触发一次 on_message_complete，升级流不得再入队 HTTP 请求。
      self->buildingRequest = {};
      return 0;
    }

    if (listener->draining.load() || listener->stopping.load()) {
      sendSimpleHttpErrorAndCloseOnLoop(self, 503, "Service Unavailable", self->lastOriginHeader);
      return HPE_USER;
    }

    {
      std::lock_guard lock(self->mutex);
      if (self->disposed.load(std::memory_order_acquire)
          || self->transportClosed.load(std::memory_order_acquire)) {
        return HPE_USER;
      }
      self->pendingMethods.push_back(self->buildingRequest.method);
      self->pendingOrigins.push_back(self->lastOriginHeader);
      self->events.push_back(std::move(self->buildingRequest));
      self->responseInFlight = true;
      self->changed.notify_all();
    }
    self->buildingRequest = {};
    const auto waitTimeout = (std::min<std::uint32_t>)(listener->limits.idleTimeoutMs, kWorkerResponseTimeoutMs);
    armSessionTimerOnLoop(self, TimeoutPhase::HttpResponseWait, waitTimeout);
    if (!listener->enqueue(self)) {
      sendSimpleHttpErrorAndCloseOnLoop(self, 503, "Service Unavailable", self->lastOriginHeader);
      return HPE_USER;
    }
    return 0;
  } catch (...) {
    return -1;
  }
}

}  // namespace

#include "network_unified_server_ws_frames.inc"

void initHttp1SessionOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept {
  const auto listener = session->listener.lock();
  if (!listener) return;
  llhttp_settings_init(&session->parserSettings);
  session->parserSettings.on_message_begin = llhttpOnMessageBegin;
  session->parserSettings.on_method = llhttpOnMethod;
  session->parserSettings.on_url = llhttpOnUrl;
  session->parserSettings.on_header_field = llhttpOnHeaderField;
  session->parserSettings.on_header_value = llhttpOnHeaderValue;
  session->parserSettings.on_headers_complete = llhttpOnHeadersComplete;
  session->parserSettings.on_body = llhttpOnBody;
  session->parserSettings.on_message_complete = llhttpOnMessageComplete;
  llhttp_init(&session->parser, HTTP_REQUEST, &session->parserSettings);
  session->parser.data = session.get();
  session->parserInitialized = true;
  const auto hdrTimeout = session->overLimitRejectOnly
      ? (std::min<std::uint32_t>)(listener->limits.headerTimeoutMs, 2000U)
      : listener->limits.headerTimeoutMs;
  armSessionTimerOnLoop(session, TimeoutPhase::HttpHeader, hdrTimeout);
}

void feedHttp1OrWsPlainBytesOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    const std::uint8_t* data,
    std::size_t len) noexcept {
  if (!session || session->disposed.load(std::memory_order_acquire)
      || session->transportClosed.load(std::memory_order_acquire)) {
    return;
  }
  if (session->mode == SessionMode::WebSocket) {
    feedWebSocketFramesOnLoop(session, data, len);
    return;
  }
  if (!session->parserInitialized) initHttp1SessionOnLoop(session);
  const auto err = llhttp_execute(
      &session->parser, reinterpret_cast<const char*>(data), len);
  if (err == HPE_OK) return;
  if (err == HPE_PAUSED_UPGRADE) {
    const char* errPos = llhttp_get_error_pos(&session->parser);
    const char* base = reinterpret_cast<const char*>(data);
    std::size_t consumed = len;
    if (errPos != nullptr && errPos >= base && errPos <= base + len) {
      consumed = static_cast<std::size_t>(errPos - base);
    }
    const auto* rest = data + consumed;
    const auto restLen = len - consumed;
    if (session->mode == SessionMode::WebSocket) {
      llhttp_resume_after_upgrade(&session->parser);
      if (restLen > 0U) feedWebSocketFramesOnLoop(session, rest, restLen);
      return;
    }
    startHttp2SessionOnLoop(session, rest, restLen);
    return;
  }
  if (err == HPE_USER) {
    if (session->errorResponsePending) return;
    if (session->requestOverflowed) {
      const auto listener = session->listener.lock();
      if (listener && (session->accumulatedHeaderBytes > listener->limits.maxHeaderBytes
                       || session->buildingRequest.headers.size() >= OFSN_LIMIT_HTTP_MAX_HEADER_COUNT_DEFAULT)) {
        sendSimpleHttpErrorAndCloseOnLoop(
            session, 431, "Request Header Fields Too Large", session->lastOriginHeader);
        return;
      }
    }
    closeSessionTransportOnLoop(session, true);
    return;
  }
  sendSimpleHttpErrorAndCloseOnLoop(session, 400, "Bad Request", session->lastOriginHeader);
}

void notifySseFailureOnLoop(
    const std::shared_ptr<UnifiedListenerState>& listener,
    const std::shared_ptr<UnifiedSessionState>& session,
    bool fireHook12) noexcept {
  if (fireHook12) invokeTestHook(12);
  bool spawn9 = false;
  {
    std::lock_guard lock(session->mutex);
    session->sseFailed = true;
    if (!session->sseHook9Dispatched) {
      session->sseHook9Dispatched = true;
      spawn9 = true;
    }
    session->changed.notify_all();
  }
  if (listener) {
    if (session->sseStreamReserved) listener->releaseSseReservation(*session);
    if (spawn9) spawnHookWorker(listener, [] { invokeTestHook(9); });
  }
}

void handleHttp1SessionTimeoutOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    TimeoutPhase phase) noexcept {
  if (phase == TimeoutPhase::HttpHeader || phase == TimeoutPhase::HttpBody) {
    closeSessionTransportOnLoop(session, true);
    return;
  }
  if (phase == TimeoutPhase::HttpResponseWait) {
    std::string origin;
    {
      std::lock_guard lock(session->mutex);
      if (!session->pendingOrigins.empty()) {
        origin = std::move(session->pendingOrigins.front());
        session->pendingOrigins.pop_front();
      }
      if (!session->pendingMethods.empty()) session->pendingMethods.pop_front();
      session->responseInFlight = false;
      session->changed.notify_all();
    }
    sendSimpleHttpErrorAndCloseOnLoop(session, 504, "Gateway Timeout", origin);
    return;
  }
  if (phase == TimeoutPhase::SseIdle) {
    notifySseFailureOnLoop(session->listener.lock(), session, false);
    closeSessionTransportOnLoop(session, true);
  }
}

void sendHttp1ResponseOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    ServerProviderHTTPResponse response,
    std::string method,
    bool addAltSvc,
    std::uint16_t altSvcPort,
    std::function<void(int)> onDone) noexcept {
  const auto listener = session->listener.lock();
  const bool closed = session->transportClosed.load(std::memory_order_acquire);
  const bool isDisposed = session->disposed.load(std::memory_order_acquire);
  if (!listener || closed || isDisposed) {
    if (listener && response.eventStream && !response.end && closed && !isDisposed) {
      notifySseFailureOnLoop(listener, session, true);
    }
    if (onDone) onDone(UV_ECONNRESET);
    return;
  }
  if (response.eventStream) {
    const bool headOrConnect = method == "HEAD" || method == "CONNECT";
    if (headOrConnect) {
      closeSessionTransportOnLoop(session, true);
      if (onDone) onDone(UV_ECONNRESET);
      return;
    }
    std::string wire;
    if (!session->sseHeadersSent) {
      session->sseHeadersSent = true;
      wire += "HTTP/1.1 200 OK\r\n";
      for (const auto& h : response.headers) {
        if (!isValidHeaderName(h.name) || !isValidHeaderValue(h.value) || isSseManagedHeader(h.name)) {
          continue;
        }
        wire += h.name + ": " + h.value + "\r\n";
      }
      wire += "Content-Type: text/event-stream\r\nCache-Control: no-cache\r\nTransfer-Encoding: chunked\r\n";
      if (addAltSvc && altSvcPort != 0U) {
        wire += "Alt-Svc: h3=\":" + std::to_string(altSvcPort) + "\"; ma=86400\r\n";
      }
      wire += "\r\n";
    } else if (!response.end) {
      std::lock_guard lock(session->mutex);
      session->sseAdditionalWriteAttempted = true;
    }
    wire += encodeChunkedSsePiece(response.data, response.end);
    const auto waitTimeout = (std::min<std::uint32_t>)(listener->limits.idleTimeoutMs, kWorkerResponseTimeoutMs);
    if (!response.end) {
      armSessionTimerOnLoop(session, TimeoutPhase::SseIdle, waitTimeout);
    } else {
      cancelSessionTimerOnLoop(session);
    }
    const auto span = std::span<const std::byte>(
        reinterpret_cast<const std::byte*>(wire.data()), wire.size());
    writeSessionEncryptedOrRawOnLoop(session, span, [session, listener, end = response.end, onDone](int st) {
      if (st != 0) {
        notifySseFailureOnLoop(listener, session, true);
        closeSessionTransportOnLoop(session, true);
        if (onDone) onDone(st);
        return;
      }
      if (end) {
        listener->releaseSseReservation(*session);
        if (gTestHook.load(std::memory_order_acquire) != nullptr) {
          spawnHookWorker(listener, [session, listener, onDone] {
            invokeTestHook(10);
            if (onDone) onDone(0);
            if (listener->runtime) {
              try {
                listener->runtime->dispatch([session](uv_loop_t&) {
                  closeSessionTransportOnLoop(session, false);
                });
              } catch (...) {}
            }
          });
          return;
        }
        closeSessionTransportOnLoop(session, false);
      }
      if (onDone) onDone(0);
    });
    return;
  }

  cancelSessionTimerOnLoop(session);
  const bool informational = response.status < 200U;
  const bool headRequest = method == "HEAD";
  const bool successfulConnect = method == "CONNECT" && response.status < 300U;
  const bool bodyAllowed = !headRequest && !informational && response.status != 204U
      && response.status != 304U && !successfulConnect;
  const bool contentLengthAllowed = !informational && response.status != 204U && !successfulConnect;
  const bool forceClose = session->clientWantsClose || listener->draining.load() || listener->stopping.load();

  std::string wire = "HTTP/1.1 " + std::to_string(response.status) + " OK\r\n";
  bool hasAltSvc = false;
  for (const auto& h : response.headers) {
    if (!isValidHeaderName(h.name) || !isValidHeaderValue(h.value) || headerNameIsFraming(h.name)) continue;
    if (lowerAsciiStr(h.name) == "alt-svc") hasAltSvc = true;
    wire += h.name + ": " + h.value + "\r\n";
  }
  if (addAltSvc && !hasAltSvc && altSvcPort != 0U) {
    wire += "Alt-Svc: h3=\":" + std::to_string(altSvcPort) + "\"; ma=86400\r\n";
  }
  if (forceClose) wire += "Connection: close\r\n";
  if (contentLengthAllowed) {
    wire += "Content-Length: " + std::to_string(response.data.size()) + "\r\n";
  }
  wire += "\r\n";
  if (bodyAllowed && !response.data.empty()) {
    wire.append(reinterpret_cast<const char*>(response.data.data()), response.data.size());
  }
  const auto span = std::span<const std::byte>(
      reinterpret_cast<const std::byte*>(wire.data()), wire.size());
  writeSessionEncryptedOrRawOnLoop(session, span, [session, listener, forceClose, onDone](int st) {
    if (st != 0 || forceClose) {
      closeSessionTransportOnLoop(session, false);
    } else {
      armSessionTimerOnLoop(session, TimeoutPhase::KeepAliveIdle, listener->limits.keepAliveTimeoutMs);
    }
    if (onDone) onDone(st);
  });
}

std::string lowerAsciiStr(std::string_view value) {
  std::string out(value);
  for (auto& ch : out) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  return out;
}

bool headerNameIsFraming(std::string_view name) noexcept {
  const auto low = lowerAsciiStr(name);
  return low == "content-length" || low == "transfer-encoding";
}

bool isSseManagedHeader(std::string_view name) noexcept {
  const auto low = lowerAsciiStr(name);
  return low == "content-length" || low == "transfer-encoding"
      || low == "content-type" || low == "cache-control" || low == "connection";
}

bool isValidHeaderName(std::string_view name) noexcept {
  if (name.empty()) return false;
  constexpr std::string_view kPunctuation = "!#$%&'*+-.^_`|~";
  return std::all_of(name.begin(), name.end(), [&](unsigned char ch) {
    return std::isalnum(ch) != 0 || kPunctuation.find(static_cast<char>(ch)) != std::string_view::npos;
  });
}

bool isValidHeaderValue(std::string_view value) noexcept {
  return value.find_first_of("\r\n\0", 0U, 3U) == std::string_view::npos;
}

std::string nextGeneratedRequestId() {
  static std::atomic<std::uint64_t> counter{1U};
  return std::to_string(counter.fetch_add(1U, std::memory_order_relaxed));
}

std::uint64_t nowNanoseconds() noexcept {
  return static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::nanoseconds>(
          std::chrono::steady_clock::now().time_since_epoch())
          .count());
}

std::string buildCorsHeadersText(std::string_view origin) {
  if (!isAllowedCorsOrigin(origin)) {
    return {};
  }
  std::string out;
  out += "Access-Control-Allow-Origin: ";
  out += origin;
  out += "\r\nVary: Origin\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
         "Access-Control-Allow-Headers: Content-Type, X-OFSL-Chat-Client\r\n";
  return out;
}

std::string buildAltSvcHeaderValue(const UnifiedListenerState& listener) {
  if (!listener.tls.terminate || !listener.tls.enableHttp3 || listener.endpoint.port == 0U) {
    return {};
  }
  return "h3=\":" + std::to_string(listener.endpoint.port) + "\"; ma=86400";
}

void sendSimpleHttpErrorAndCloseOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    int status,
    std::string_view reason,
    std::string_view origin) {
  session->errorResponsePending = true;
  std::string text = "HTTP/1.1 " + std::to_string(status) + " " + std::string(reason) + "\r\n";
  text += buildCorsHeadersText(origin);
  text += "Content-Length: 0\r\nConnection: close\r\n\r\n";
  const auto bytes = std::span<const std::byte>(
      reinterpret_cast<const std::byte*>(text.data()), text.size());
  writeSessionEncryptedOrRawOnLoop(session, bytes, [session](int) {
    closeSessionTransportOnLoop(session, true);
  });
}

}  // namespace ofsl::network::pal::unified_detail

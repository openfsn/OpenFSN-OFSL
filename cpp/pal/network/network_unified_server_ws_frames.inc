// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// 统一单事件循环 WebSocket (RFC 6455) 握手校验与帧解析/发送实现（由 network_unified_server_http1_ws.cpp 拆分）。

namespace {

constexpr std::string_view kWsGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

[[nodiscard]] bool headerContainsToken(std::string_view headerValue, std::string_view token) noexcept {
  std::size_t off = 0U;
  while (off <= headerValue.size()) {
    const auto comma = headerValue.find(',', off);
    auto part = headerValue.substr(off, comma == std::string_view::npos ? std::string_view::npos : comma - off);
    while (!part.empty() && (part.front() == ' ' || part.front() == '\t')) part.remove_prefix(1U);
    while (!part.empty() && (part.back() == ' ' || part.back() == '\t')) part.remove_suffix(1U);
    if (lowerAsciiStr(part) == token) return true;
    if (comma == std::string_view::npos) break;
    off = comma + 1U;
  }
  return false;
}

[[nodiscard]] std::array<std::uint8_t, 20> computeRfc6455AcceptDigest(std::string_view input) {
  std::vector<std::uint8_t> message;
  message.reserve(input.size() + 72U);
  for (const unsigned char ch : input) message.push_back(ch);
  const auto bitLength = static_cast<std::uint64_t>(message.size()) * 8ULL;
  message.push_back(0x80U);
  while ((message.size() % 64U) != 56U) message.push_back(0U);
  for (int shift = 56; shift >= 0; shift -= 8) {
    message.push_back(static_cast<std::uint8_t>((bitLength >> shift) & 0xffU));
  }
  std::uint32_t h0 = 0x67452301U;
  std::uint32_t h1 = 0xefcdab89U;
  std::uint32_t h2 = 0x98badcfeU;
  std::uint32_t h3 = 0x10325476U;
  std::uint32_t h4 = 0xc3d2e1f0U;
  for (std::size_t chunk = 0U; chunk < message.size(); chunk += 64U) {
    std::array<std::uint32_t, 80> words{};
    for (std::size_t i = 0U; i < 16U; ++i) {
      const auto pos = chunk + i * 4U;
      words[i] = (static_cast<std::uint32_t>(message[pos]) << 24U)
          | (static_cast<std::uint32_t>(message[pos + 1U]) << 16U)
          | (static_cast<std::uint32_t>(message[pos + 2U]) << 8U)
          | static_cast<std::uint32_t>(message[pos + 3U]);
    }
    for (std::size_t i = 16U; i < words.size(); ++i) {
      words[i] = std::rotl(words[i - 3U] ^ words[i - 8U] ^ words[i - 14U] ^ words[i - 16U], 1);
    }
    auto a = h0;
    auto b = h1;
    auto c = h2;
    auto d = h3;
    auto e = h4;
    for (std::size_t i = 0U; i < words.size(); ++i) {
      const std::uint32_t f = i < 20U ? (b & c) | ((~b) & d)
          : i < 40U ? b ^ c ^ d
          : i < 60U ? (b & c) | (b & d) | (c & d)
          : b ^ c ^ d;
      const std::uint32_t k = i < 20U ? 0x5a827999U
          : i < 40U ? 0x6ed9eba1U
          : i < 60U ? 0x8f1bbcdcU
          : 0xca62c1d6U;
      const auto tmp = std::rotl(a, 5) + f + e + k + words[i];
      e = d;
      d = c;
      c = std::rotl(b, 30);
      b = a;
      a = tmp;
    }
    h0 += a;
    h1 += b;
    h2 += c;
    h3 += d;
    h4 += e;
  }
  const std::array<std::uint32_t, 5> vals{h0, h1, h2, h3, h4};
  std::array<std::uint8_t, 20> digest{};
  for (std::size_t i = 0U; i < vals.size(); ++i) {
    digest[i * 4U] = static_cast<std::uint8_t>(vals[i] >> 24U);
    digest[i * 4U + 1U] = static_cast<std::uint8_t>(vals[i] >> 16U);
    digest[i * 4U + 2U] = static_cast<std::uint8_t>(vals[i] >> 8U);
    digest[i * 4U + 3U] = static_cast<std::uint8_t>(vals[i]);
  }
  return digest;
}

[[nodiscard]] std::string computeWebSocketAccept(std::string_view key) {
  std::string combined;
  combined.reserve(key.size() + kWsGuid.size());
  combined += key;
  combined += kWsGuid;
  const auto digest = computeRfc6455AcceptDigest(combined);
  std::array<std::uint8_t, 64> encoded{};
  const auto outLen = EVP_EncodeBlock(encoded.data(), digest.data(), digest.size());
  return std::string(reinterpret_cast<const char*>(encoded.data()), outLen);
}

[[nodiscard]] std::string stripIpv6BracketsLower(std::string_view host) {
  if (host.size() >= 2U && host.front() == '[' && host.back() == ']') {
    host.remove_prefix(1U);
    host.remove_suffix(1U);
  }
  return lowerAsciiStr(host);
}

[[nodiscard]] bool parseOriginUrl(
    std::string_view origin,
    std::string* outScheme,
    std::string* outBareHost,
    std::string* outEffectivePort) {
  if (origin.empty() || origin.size() > 1024U) return false;
  std::string scheme;
  std::string_view rest = origin;
  if (rest.size() >= 7U && lowerAsciiStr(rest.substr(0U, 7U)) == "http://") {
    scheme = "http";
    rest.remove_prefix(7U);
  } else if (rest.size() >= 8U && lowerAsciiStr(rest.substr(0U, 8U)) == "https://") {
    scheme = "https";
    rest.remove_prefix(8U);
  } else {
    return false;
  }
  if (rest.empty()) return false;
  for (const unsigned char ch : rest) {
    if (ch <= 0x20U || ch == 0x7fU || ch == '@' || ch == '/' || ch == '?' || ch == '#' || ch == '\\') {
      return false;
    }
  }
  std::string_view hostPart = rest;
  std::string_view portPart;
  if (rest.front() == '[') {
    const auto close = rest.find(']');
    if (close == std::string_view::npos || close == 1U) return false;
    hostPart = rest.substr(1U, close - 1U);
    const auto after = rest.substr(close + 1U);
    if (!after.empty()) {
      if (after.front() != ':' || after.size() == 1U) return false;
      portPart = after.substr(1U);
    }
  } else {
    const auto colon = rest.find(':');
    if (colon != std::string_view::npos) {
      hostPart = rest.substr(0U, colon);
      portPart = rest.substr(colon + 1U);
      if (portPart.empty()) return false;
    }
  }
  if (hostPart.empty()) return false;
  if (!portPart.empty()) {
    std::uint32_t portVal = 0U;
    for (const char ch : portPart) {
      if (ch < '0' || ch > '9') return false;
      portVal = portVal * 10U + static_cast<std::uint32_t>(ch - '0');
      if (portVal > 65535U) return false;
    }
    if (portVal == 0U) return false;
    *outEffectivePort = std::to_string(portVal);
  } else {
    *outEffectivePort = (scheme == "https") ? "443" : "80";
  }
  *outScheme = std::move(scheme);
  *outBareHost = lowerAsciiStr(hostPart);
  return true;
}

[[nodiscard]] bool isAllowedWebSocketHandshakeOrigin(
    const UnifiedListenerState& listener,
    const UnifiedSessionState& session,
    const std::string* originHeader) noexcept {
  try {
    if (originHeader == nullptr || originHeader->empty()) {
      return !listener.limits.requireOrigin;
    }
    std::string scheme;
    std::string bareHost;
    std::string port;
    if (!parseOriginUrl(*originHeader, &scheme, &bareHost, &port)) {
      return false;
    }
    if (!listener.limits.allowedOrigins.empty()) {
      for (const auto& allowed : listener.limits.allowedOrigins) {
        std::string aScheme;
        std::string aHost;
        std::string aPort;
        if (parseOriginUrl(allowed, &aScheme, &aHost, &aPort)
            && scheme == aScheme && bareHost == aHost && port == aPort) {
          return true;
        }
      }
      return false;
    }
    // 默认仅允许匹配当前监听主机。
    const auto listenerHost = stripIpv6BracketsLower(listener.endpoint.address);
    const auto localHost = stripIpv6BracketsLower(session.local.address);
    if (!listenerHost.empty() && listenerHost != "0.0.0.0" && listenerHost != "::") {
      return bareHost == listenerHost;
    }
    if (!localHost.empty()) {
      return bareHost == localHost;
    }
    return false;
  } catch (...) {
    return false;
  }
}

[[nodiscard]] bool isValidUtf8Bytes(std::span<const std::byte> input) noexcept {
  std::size_t i = 0U;
  while (i < input.size()) {
    const auto b = std::to_integer<std::uint8_t>(input[i]);
    if (b <= 0x7fU) { ++i; continue; }
    std::size_t need = 0U;
    std::uint32_t cp = 0U;
    if (b >= 0xc2U && b <= 0xdfU) { need = 1U; cp = b & 0x1fU; }
    else if (b >= 0xe0U && b <= 0xefU) { need = 2U; cp = b & 0x0fU; }
    else if (b >= 0xf0U && b <= 0xf4U) { need = 3U; cp = b & 0x07U; }
    else return false;
    if (i + need >= input.size()) return false;
    for (std::size_t k = 1U; k <= need; ++k) {
      const auto nb = std::to_integer<std::uint8_t>(input[i + k]);
      if ((nb & 0xc0U) != 0x80U) return false;
      cp = (cp << 6U) | (nb & 0x3fU);
    }
    if ((need == 2U && cp < 0x800U) || (need == 3U && cp < 0x10000U)
        || (cp >= 0xd800U && cp <= 0xdfffU) || cp > 0x10ffffU) {
      return false;
    }
    i += need + 1U;
  }
  return true;
}

[[nodiscard]] std::vector<std::byte> encodeWebSocketWireFrame(
    std::uint8_t opcode,
    std::span<const std::byte> payload) {
  std::vector<std::byte> frame;
  frame.reserve(payload.size() + 10U);
  frame.push_back(static_cast<std::byte>(0x80U | (opcode & 0x0fU)));
  if (payload.size() < 126U) {
    frame.push_back(static_cast<std::byte>(payload.size()));
  } else if (payload.size() <= 0xffffU) {
    frame.push_back(static_cast<std::byte>(126U));
    frame.push_back(static_cast<std::byte>((payload.size() >> 8U) & 0xffU));
    frame.push_back(static_cast<std::byte>(payload.size() & 0xffU));
  } else {
    frame.push_back(static_cast<std::byte>(127U));
    const auto len64 = static_cast<std::uint64_t>(payload.size());
    for (int shift = 56; shift >= 0; shift -= 8) {
      frame.push_back(static_cast<std::byte>((len64 >> shift) & 0xffU));
    }
  }
  frame.insert(frame.end(), payload.begin(), payload.end());
  return frame;
}

}  // namespace

void feedWebSocketFramesOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    const std::uint8_t* data,
    std::size_t len) noexcept {
  try {
    if (!session) return;
    const auto listener = session->listener.lock();
    if (!listener) return;
    if (len > 0U && data != nullptr) {
      session->wsRxBuf.insert(session->wsRxBuf.end(), data, data + len);
    }
    while (session->wsRxBuf.size() >= 2U) {
      if (session->disposed.load(std::memory_order_acquire)
          || session->transportClosed.load(std::memory_order_acquire)) {
        return;
      }
      const auto b0 = session->wsRxBuf[0];
      const auto b1 = session->wsRxBuf[1];
      if ((b0 & 0x70U) != 0U || (b1 & 0x80U) == 0U) {
        closeSessionTransportOnLoop(session, true);
        return;
      }
      const bool fin = (b0 & 0x80U) != 0U;
      const auto opcode = static_cast<std::uint8_t>(b0 & 0x0fU);
      if (opcode != 0U && opcode != 1U && opcode != 2U
          && opcode != 8U && opcode != 9U && opcode != 10U) {
        closeSessionTransportOnLoop(session, true);
        return;
      }
      std::size_t offset = 2U;
      std::uint64_t payloadLen = b1 & 0x7fU;
      if (payloadLen == 126U) {
        if (session->wsRxBuf.size() < 4U) return;
        payloadLen = (static_cast<std::uint64_t>(session->wsRxBuf[2]) << 8U) | session->wsRxBuf[3];
        offset = 4U;
      } else if (payloadLen == 127U) {
        if (session->wsRxBuf.size() < 10U) return;
        payloadLen = 0ULL;
        for (std::size_t k = 0U; k < 8U; ++k) {
          payloadLen = (payloadLen << 8U) | session->wsRxBuf[2U + k];
        }
        if ((payloadLen >> 63U) != 0ULL) {
          closeSessionTransportOnLoop(session, true);
          return;
        }
        offset = 10U;
      }
      if ((opcode >= 8U && (!fin || payloadLen > 125U))
          || payloadLen > listener->limits.maxFrameBytes) {
        closeSessionTransportOnLoop(session, true);
        return;
      }
      const auto totalNeeded = offset + 4U + static_cast<std::size_t>(payloadLen);
      if (session->wsRxBuf.size() < totalNeeded) return;

      // 队列满时先对 libuv 读流施加背压并保留 wsRxBuf 帧字节，绝不静默丢帧。
      if (opcode < 8U && fin) {
        std::lock_guard lock(session->mutex);
        if (session->disposed.load(std::memory_order_acquire)) return;
        if (session->events.size() >= kMaximumQueuedWebSocketEvents) {
          if (session->transport && session->transport->readActive) {
            (void)uv_read_stop(session->transport->stream());
            session->transport->readActive = false;
          }
          return;
        }
      }

      std::array<std::uint8_t, 4> mask{
          session->wsRxBuf[offset], session->wsRxBuf[offset + 1U],
          session->wsRxBuf[offset + 2U], session->wsRxBuf[offset + 3U]};
      std::vector<std::byte> payload(static_cast<std::size_t>(payloadLen));
      for (std::size_t k = 0U; k < payload.size(); ++k) {
        payload[k] = static_cast<std::byte>(session->wsRxBuf[offset + 4U + k] ^ mask[k & 3U]);
      }
      session->wsRxBuf.erase(session->wsRxBuf.begin(), session->wsRxBuf.begin() + static_cast<std::ptrdiff_t>(totalNeeded));

      if (opcode == 9U) {
        const auto pong = encodeWebSocketWireFrame(10U, payload);
        writeSessionEncryptedOrRawOnLoop(session, pong);
        continue;
      }
      if (opcode == 10U) continue;
      if (opcode == 8U) {
        closeSessionTransportOnLoop(session, true);
        return;
      }
      if (opcode == 0U) {
        if (!session->wsFragOpcode.has_value()) {
          closeSessionTransportOnLoop(session, true);
          return;
        }
        ++session->wsFragFrameCount;
      } else {
        if (session->wsFragOpcode.has_value()) {
          closeSessionTransportOnLoop(session, true);
          return;
        }
        session->wsFragOpcode = opcode;
        session->wsFragFrameCount = 1U;
      }
      if (session->wsFragFrameCount > OFSN_LIMIT_WS_MAX_FRAGMENT_FRAMES_DEFAULT
          || session->wsFragBuffer.size() + payload.size() > listener->limits.maxFrameBytes) {
        const std::array<std::byte, 2> tooBigClose{
            static_cast<std::byte>(0x03U), static_cast<std::byte>(0xf1U)};  // 1009 Message Too Big
        const auto closeFrame = encodeWebSocketWireFrame(8U, tooBigClose);
        writeSessionEncryptedOrRawOnLoop(session, closeFrame, [session](int) {
          closeSessionTransportOnLoop(session, true);
        });
        return;
      }
      session->wsFragBuffer.insert(session->wsFragBuffer.end(), payload.begin(), payload.end());
      if (!fin) continue;

      const auto msgOpcode = *session->wsFragOpcode;
      session->wsFragOpcode.reset();
      session->wsFragFrameCount = 0U;
      auto completePayload = std::move(session->wsFragBuffer);
      session->wsFragBuffer.clear();
      if (msgOpcode == 1U && !isValidUtf8Bytes(completePayload)) {
        closeSessionTransportOnLoop(session, true);
        return;
      }
      bool pauseAfterPush = false;
      {
        std::lock_guard lock(session->mutex);
        if (session->disposed.load(std::memory_order_acquire)) return;
        ServerProviderProtocolEvent ev;
        ev.kind = msgOpcode == 1U ? ServerProviderEventKind::WebSocketText : ServerProviderEventKind::WebSocketBinary;
        ev.data = std::move(completePayload);
        session->events.push_back(std::move(ev));
        pauseAfterPush = session->events.size() >= kMaximumQueuedWebSocketEvents;
        session->changed.notify_all();
      }
      if (pauseAfterPush && session->transport && session->transport->readActive) {
        (void)uv_read_stop(session->transport->stream());
        session->transport->readActive = false;
      }
    }
  } catch (...) {
    closeSessionTransportOnLoop(session, true);
  }
}

void initWebSocketSessionOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept {
  session->mode = SessionMode::WebSocket;
  session->effectiveProtocol = ServerProviderProtocol::WebSocket;
  cancelSessionTimerOnLoop(session);
}

void sendWebSocketFrameOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    std::uint8_t opcode,
    std::vector<std::byte> payload,
    std::function<void(int)> onDone) noexcept {
  const auto encoded = encodeWebSocketWireFrame(opcode, payload);
  writeSessionEncryptedOrRawOnLoop(session, encoded, std::move(onDone));
}

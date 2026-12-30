// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 非 migration 路径保留的旧版 HTTP/WebSocket wire 解析辅助（仅 !OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION 时启用）。

void NetworkSessionCore::initializeWebSocket(
    network::pal::NetworkOperationDeadline deadline,
    const network::pal::ServerOperationControl* control) {
  constexpr std::size_t maximumHandshakeBytes = 16384U;
  std::size_t boundary = std::string::npos;
  while (boundary == std::string::npos) {
    const auto chunk = provider_->readSome(
        4096U, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    if (chunk.empty()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket handshake 已关闭");
    }
    inputBuffer_.insert(inputBuffer_.end(), chunk.begin(), chunk.end());
    if (inputBuffer_.size() > maximumHandshakeBytes) {
      throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket handshake 过大");
    }
    boundary = textOf(inputBuffer_).find("\r\n\r\n");
  }
  const auto head = parseHTTPHead(textOf(std::span<const std::byte>(inputBuffer_.data(), boundary)));
  std::istringstream requestLine(head.firstLine);
  std::string method;
  std::string target;
  std::string version;
  requestLine >> method >> target >> version;
  const auto upgrade = headerValue(head.headers, "upgrade");
  const auto connection = headerValue(head.headers, "connection");
  const auto key = headerValue(head.headers, "sec-websocket-key");
  const auto webSocketVersion = headerValue(head.headers, "sec-websocket-version");
  if (method != "GET" || target.empty() || version != "HTTP/1.1" || !upgrade
      || lowerAscii(*upgrade) != "websocket" || !connection
      || !containsToken(*connection, "upgrade") || !key || !webSocketVersion
      || *webSocketVersion != "13") {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket handshake 非法");
  }
  const auto digest = sha1(*key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
  const auto response = std::string("HTTP/1.1 101 Switching Protocols\r\n")
      + "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
      + base64(digest) + "\r\n\r\n";
  provider_->writeAll(
      bytesOf(response), network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
  inputBuffer_.erase(inputBuffer_.begin(),
                     inputBuffer_.begin() + static_cast<std::ptrdiff_t>(boundary + 4U));
  webSocketHandshakeComplete_ = true;
}

NetworkServerFrameWire NetworkSessionCore::readHTTP(
    NetworkServerReadOptions options,
    network::pal::NetworkOperationDeadline deadline,
    const network::pal::ServerOperationControl* control) {
  std::size_t boundary = textOf(inputBuffer_).find("\r\n\r\n");
  while (boundary == std::string::npos) {
    const auto chunk = provider_->readSome(
        4096U, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    if (chunk.empty()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP peer 已关闭");
    }
    inputBuffer_.insert(inputBuffer_.end(), chunk.begin(), chunk.end());
    if (inputBuffer_.size() > maximumFrameBytes_ + 16384U) {
      throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP request 过大");
    }
    boundary = textOf(inputBuffer_).find("\r\n\r\n");
  }
  const auto head = parseHTTPHead(textOf(std::span<const std::byte>(inputBuffer_.data(), boundary)));
  std::istringstream requestLine(head.firstLine);
  std::string method;
  std::string target;
  std::string version;
  requestLine >> method >> target >> version;
  if (!isToken(method) || target.empty() || version != "HTTP/1.1") {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP request line 非法");
  }
  if (headerValue(head.headers, "transfer-encoding")) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "HTTP chunked request 未启用");
  }
  std::uint64_t contentLength = 0;
  if (const auto value = headerValue(head.headers, "content-length")) {
    try {
      contentLength = std::stoull(*value);
    } catch (...) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP Content-Length 非法");
    }
  }
  if (contentLength > options.maxBytes || contentLength > maximumFrameBytes_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP body 超过限制");
  }
  const auto bodyStart = boundary + 4U;
  const auto required = bodyStart + static_cast<std::size_t>(contentLength);
  while (inputBuffer_.size() < required) {
    const auto remaining = required - inputBuffer_.size();
    const auto chunk = provider_->readSome(
        static_cast<std::uint32_t>(std::min<std::size_t>(remaining, 4096U)),
        network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    if (chunk.empty()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP body 提前关闭");
    }
    inputBuffer_.insert(inputBuffer_.end(), chunk.begin(), chunk.end());
  }
  NetworkBytesWire body(inputBuffer_.begin() + static_cast<std::ptrdiff_t>(bodyStart),
                        inputBuffer_.begin() + static_cast<std::ptrdiff_t>(required));
  inputBuffer_.erase(inputBuffer_.begin(),
                     inputBuffer_.begin() + static_cast<std::ptrdiff_t>(required));
  const auto requestId = std::to_string(++requestSequence_);
  pendingHttpRequests_.push_back(requestId);
  return NetworkHTTPRequestFrameWire{
      requestId, std::move(method), std::move(target), head.headers, std::move(body), true};
}

NetworkServerFrameWire NetworkSessionCore::readWebSocket(
    NetworkServerReadOptions options,
    network::pal::NetworkOperationDeadline deadline,
    const network::pal::ServerOperationControl* control) {
  if (!webSocketHandshakeComplete_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket handshake 未完成");
  }
  const auto readExact = [&](std::size_t count) {
    while (inputBuffer_.size() < count) {
      const auto remaining = count - inputBuffer_.size();
      const auto chunk = provider_->readSome(
          static_cast<std::uint32_t>(std::min<std::size_t>(remaining, 4096U)),
          network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
      if (chunk.empty()) {
        throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket peer 已关闭");
      }
      inputBuffer_.insert(inputBuffer_.end(), chunk.begin(), chunk.end());
    }
    std::vector<std::byte> output(inputBuffer_.begin(),
                                  inputBuffer_.begin() + static_cast<std::ptrdiff_t>(count));
    inputBuffer_.erase(inputBuffer_.begin(),
                       inputBuffer_.begin() + static_cast<std::ptrdiff_t>(count));
    return output;
  };
  std::optional<std::uint8_t> messageOpcode;
  NetworkBytesWire message;
  for (;;) {
    const auto head = readExact(2U);
    const auto first = std::to_integer<std::uint8_t>(head[0]);
    const auto second = std::to_integer<std::uint8_t>(head[1]);
    if ((first & 0x70U) != 0U || (second & 0x80U) == 0U) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket client frame 非法");
    }
    const auto opcode = static_cast<std::uint8_t>(first & 0x0fU);
    if (opcode != 0U && opcode != 1U && opcode != 2U
        && opcode != 8U && opcode != 9U && opcode != 10U) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket opcode 非法");
    }
    std::uint64_t length = second & 0x7fU;
    if (length == 126U) {
      const auto wide = readExact(2U);
      length = (static_cast<std::uint64_t>(std::to_integer<std::uint8_t>(wide[0])) << 8U)
          | std::to_integer<std::uint8_t>(wide[1]);
    } else if (length == 127U) {
      const auto wide = readExact(8U);
      length = 0;
      for (const auto value : wide) length = (length << 8U) | std::to_integer<std::uint8_t>(value);
    }
    const bool final = (first & 0x80U) != 0U;
    if ((opcode >= 8U && (!final || length > 125U))
        || length > options.maxBytes || length > maximumFrameBytes_) {
      throw network::pal::NetworkProviderError(
          length > options.maxBytes || length > maximumFrameBytes_
              ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INVALID_ARG,
          "WebSocket frame 非法");
    }
    const auto mask = readExact(4U);
    auto payload = readExact(static_cast<std::size_t>(length));
    for (std::size_t index = 0; index < payload.size(); ++index) {
      payload[index] ^= mask[index % mask.size()];
    }
    if (opcode == 9U) {
      const auto pong = webSocketFrame(10U, payload);
      provider_->writeAll(
          pong, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
      continue;
    }
    if (opcode == 10U) continue;
    if (opcode == 8U) {
      state_.store(NetworkSessionStateWire::Closed);
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "WebSocket peer 已 close");
    }
    if (opcode == 0U) {
      if (!messageOpcode) {
        throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket continuation 非法");
      }
    } else {
      if (messageOpcode) {
        throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket fragmentation 非法");
      }
      messageOpcode = opcode;
    }
    if (message.size() + payload.size() > options.maxBytes
        || message.size() + payload.size() > maximumFrameBytes_) {
      throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket message 超过限制");
    }
    message.insert(message.end(), payload.begin(), payload.end());
    if (!final) continue;
    if (*messageOpcode == 1U) {
      if (!isValidUtf8(message)) {
        throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket text UTF-8 非法");
      }
      return NetworkWebSocketFrameWire{
          NetworkTextMessageWire{textOf(message)}};
    }
    return NetworkWebSocketFrameWire{NetworkBinaryMessageWire{std::move(message)}};
  }
}

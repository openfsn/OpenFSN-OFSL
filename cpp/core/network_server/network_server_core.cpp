// @aiep ofsl-network-v2-5-server-gateway-plan#feature/network-server-local
#include "network_server_core.h"
#include "../../pal/network/network_native_runtime.hpp"

#include <algorithm>
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
#include <array>
#include <bit>
#include <sstream>
#endif
#include <cctype>
#include <limits>
#include <span>
#include <string_view>
#include <unordered_set>
#include <utility>

namespace ofsl::network_server {
namespace {

class ActivityGuard final {
public:
  explicit ActivityGuard(std::atomic_flag& flag) : flag_(flag) {
    if (flag_.test_and_set()) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_BUSY, "Server 同方向 operation 正在执行");
    }
  }
  ~ActivityGuard() noexcept { flag_.clear(); }

private:
  std::atomic_flag& flag_;
};

[[nodiscard]] std::string lowerAscii(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](unsigned char character) {
    return static_cast<char>(std::tolower(character));
  });
  return value;
}

#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
[[nodiscard]] std::string trimAscii(std::string value) {
  const auto first = value.find_first_not_of(" \t");
  if (first == std::string::npos) return {};
  const auto last = value.find_last_not_of(" \t");
  return value.substr(first, last - first + 1U);
}

[[nodiscard]] bool containsToken(std::string value, std::string_view expected) {
  std::size_t offset = 0;
  while (offset <= value.size()) {
    const auto comma = value.find(',', offset);
    const auto token = trimAscii(value.substr(
        offset, comma == std::string::npos ? std::string::npos : comma - offset));
    if (lowerAscii(token) == expected) return true;
    if (comma == std::string::npos) break;
    offset = comma + 1U;
  }
  return false;
}

#endif

[[nodiscard]] bool isToken(std::string_view value) {
  if (value.empty()) return false;
  constexpr std::string_view punctuation = "!#$%&'*+-.^_`|~";
  return std::all_of(value.begin(), value.end(), [&](unsigned char character) {
    return std::isalnum(character) != 0
        || punctuation.find(static_cast<char>(character)) != std::string_view::npos;
  });
}

void validateHeaders(const NetworkHeadersWire& headers) {
  for (const auto& header : headers.entries) {
    if (!isToken(header.name) || header.value.find_first_of("\r\n") != std::string::npos) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_INVALID_ARG, "Server header 非法");
    }
  }
}

[[nodiscard]] bool isValidUtf8(std::span<const std::byte> input) {
  std::size_t index = 0;
  while (index < input.size()) {
    const auto first = std::to_integer<std::uint8_t>(input[index]);
    if (first <= 0x7fU) {
      ++index;
      continue;
    }
    std::size_t count = 0;
    std::uint32_t value = 0;
    if (first >= 0xc2U && first <= 0xdfU) {
      count = 1;
      value = first & 0x1fU;
    } else if (first >= 0xe0U && first <= 0xefU) {
      count = 2;
      value = first & 0x0fU;
    } else if (first >= 0xf0U && first <= 0xf4U) {
      count = 3;
      value = first & 0x07U;
    } else {
      return false;
    }
    if (index + count >= input.size()) return false;
    for (std::size_t offset = 1; offset <= count; ++offset) {
      const auto next = std::to_integer<std::uint8_t>(input[index + offset]);
      if ((next & 0xc0U) != 0x80U) return false;
      value = (value << 6U) | (next & 0x3fU);
    }
    if ((count == 2U && value < 0x800U)
        || (count == 3U && value < 0x10000U)
        || (value >= 0xd800U && value <= 0xdfffU)
        || value > 0x10ffffU) return false;
    index += count + 1U;
  }
  return true;
}

[[nodiscard]] bool isValidUtf8(std::string_view input) {
  return isValidUtf8(std::span<const std::byte>(
      reinterpret_cast<const std::byte*>(input.data()), input.size()));
}

[[nodiscard]] IPEndpointWire endpointWire(
    const network::pal::ServerProviderEndpoint& endpoint) {
  return {{endpoint.family == network::pal::ServerProviderAddressFamily::IPv4
               ? IPFamilyWire::IPv4 : IPFamilyWire::IPv6,
           endpoint.address, endpoint.scopeId},
          endpoint.port};
}

[[nodiscard]] network::pal::ServerProviderEndpoint providerEndpoint(
    const IPEndpointWire& endpoint) {
  return {endpoint.address.family == IPFamilyWire::IPv4
              ? network::pal::ServerProviderAddressFamily::IPv4
              : network::pal::ServerProviderAddressFamily::IPv6,
          endpoint.address.value, endpoint.address.scopeId, endpoint.port};
}

[[nodiscard]] network::pal::ServerProviderProtocol providerProtocol(
    NetworkServerProtocolWire protocol) {
  switch (protocol) {
    case NetworkServerProtocolWire::TCP: return network::pal::ServerProviderProtocol::TCP;
    case NetworkServerProtocolWire::HTTP: return network::pal::ServerProviderProtocol::HTTP;
    case NetworkServerProtocolWire::WebSocket: return network::pal::ServerProviderProtocol::WebSocket;
    case NetworkServerProtocolWire::HTTP2: return network::pal::ServerProviderProtocol::HTTP2;
    case NetworkServerProtocolWire::HTTP3: return network::pal::ServerProviderProtocol::HTTP3;
    case NetworkServerProtocolWire::UDS: return network::pal::ServerProviderProtocol::UDS;
  }
  return network::pal::ServerProviderProtocol::TCP;
}

[[nodiscard]] NetworkServerProtocolWire wireProtocol(
    network::pal::ServerProviderProtocol protocol) noexcept {
  switch (protocol) {
    case network::pal::ServerProviderProtocol::TCP: return NetworkServerProtocolWire::TCP;
    case network::pal::ServerProviderProtocol::HTTP: return NetworkServerProtocolWire::HTTP;
    case network::pal::ServerProviderProtocol::WebSocket: return NetworkServerProtocolWire::WebSocket;
    case network::pal::ServerProviderProtocol::HTTP2: return NetworkServerProtocolWire::HTTP2;
    case network::pal::ServerProviderProtocol::HTTP3: return NetworkServerProtocolWire::HTTP3;
    case network::pal::ServerProviderProtocol::UDS: return NetworkServerProtocolWire::UDS;
  }
  return NetworkServerProtocolWire::TCP;
}

[[nodiscard]] bool isHttpFamilyProtocol(NetworkServerProtocolWire protocol) noexcept {
  return protocol == NetworkServerProtocolWire::HTTP
      || protocol == NetworkServerProtocolWire::HTTP2
      || protocol == NetworkServerProtocolWire::HTTP3;
}

[[nodiscard]] std::span<const std::byte> bytesOf(std::string_view value) {
  return {reinterpret_cast<const std::byte*>(value.data()), value.size()};
}

void appendText(std::vector<std::byte>& target, std::string_view value) {
  target.insert(target.end(), reinterpret_cast<const std::byte*>(value.data()),
                reinterpret_cast<const std::byte*>(value.data() + value.size()));
}

[[nodiscard]] std::string textOf(std::span<const std::byte> value) {
  return {reinterpret_cast<const char*>(value.data()), value.size()};
}

void validateCloseCode(std::uint16_t code) {
  const bool standard = code >= 1000U && code <= 1014U
      && code != 1004U && code != 1005U && code != 1006U;
  const bool application = code >= 3000U && code <= 4999U;
  if (!standard && !application) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket close code 非法");
  }
}

#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
[[nodiscard]] std::array<std::uint8_t, 20> sha1(std::string_view input) {
  std::vector<std::uint8_t> message;
  message.reserve(input.size() + 72U);
  for (const unsigned char character : input) message.push_back(character);
  const auto bitLength = static_cast<std::uint64_t>(message.size()) * 8U;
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
  for (std::size_t chunk = 0; chunk < message.size(); chunk += 64U) {
    std::array<std::uint32_t, 80> words{};
    for (std::size_t index = 0; index < 16U; ++index) {
      const auto position = chunk + index * 4U;
      words[index] = (static_cast<std::uint32_t>(message[position]) << 24U)
          | (static_cast<std::uint32_t>(message[position + 1U]) << 16U)
          | (static_cast<std::uint32_t>(message[position + 2U]) << 8U)
          | static_cast<std::uint32_t>(message[position + 3U]);
    }
    for (std::size_t index = 16U; index < words.size(); ++index) {
      words[index] = std::rotl(words[index - 3U] ^ words[index - 8U]
          ^ words[index - 14U] ^ words[index - 16U], 1);
    }
    auto a = h0;
    auto b = h1;
    auto c = h2;
    auto d = h3;
    auto e = h4;
    for (std::size_t index = 0; index < words.size(); ++index) {
      std::uint32_t f = 0;
      std::uint32_t k = 0;
      if (index < 20U) {
        f = (b & c) | ((~b) & d);
        k = 0x5a827999U;
      } else if (index < 40U) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1U;
      } else if (index < 60U) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdcU;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6U;
      }
      const auto temporary = std::rotl(a, 5) + f + e + k + words[index];
      e = d;
      d = c;
      c = std::rotl(b, 30);
      b = a;
      a = temporary;
    }
    h0 += a;
    h1 += b;
    h2 += c;
    h3 += d;
    h4 += e;
  }
  const std::array<std::uint32_t, 5> values{h0, h1, h2, h3, h4};
  std::array<std::uint8_t, 20> digest{};
  for (std::size_t index = 0; index < values.size(); ++index) {
    digest[index * 4U] = static_cast<std::uint8_t>(values[index] >> 24U);
    digest[index * 4U + 1U] = static_cast<std::uint8_t>(values[index] >> 16U);
    digest[index * 4U + 2U] = static_cast<std::uint8_t>(values[index] >> 8U);
    digest[index * 4U + 3U] = static_cast<std::uint8_t>(values[index]);
  }
  return digest;
}

[[nodiscard]] std::string base64(std::span<const std::uint8_t> input) {
  constexpr std::string_view alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string output;
  for (std::size_t offset = 0; offset < input.size(); offset += 3U) {
    const auto remaining = input.size() - offset;
    const auto value = (static_cast<std::uint32_t>(input[offset]) << 16U)
        | (remaining > 1U ? static_cast<std::uint32_t>(input[offset + 1U]) << 8U : 0U)
        | (remaining > 2U ? static_cast<std::uint32_t>(input[offset + 2U]) : 0U);
    output.push_back(alphabet[(value >> 18U) & 0x3fU]);
    output.push_back(alphabet[(value >> 12U) & 0x3fU]);
    output.push_back(remaining > 1U ? alphabet[(value >> 6U) & 0x3fU] : '=');
    output.push_back(remaining > 2U ? alphabet[value & 0x3fU] : '=');
  }
  return output;
}

struct ParsedHTTPHead final {
  std::string firstLine;
  NetworkHeadersWire headers;
};

[[nodiscard]] ParsedHTTPHead parseHTTPHead(std::string head) {
  std::istringstream lines(head);
  ParsedHTTPHead parsed;
  if (!std::getline(lines, parsed.firstLine)) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP head 非法");
  }
  if (!parsed.firstLine.empty() && parsed.firstLine.back() == '\r') parsed.firstLine.pop_back();
  for (std::string line; std::getline(lines, line);) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    const auto colon = line.find(':');
    if (colon == std::string::npos) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP header 非法");
    }
    parsed.headers.entries.push_back(
        {trimAscii(line.substr(0, colon)), trimAscii(line.substr(colon + 1U))});
  }
  validateHeaders(parsed.headers);
  return parsed;
}

[[nodiscard]] std::optional<std::string> headerValue(
    const NetworkHeadersWire& headers,
    std::string_view name) {
  for (const auto& header : headers.entries) {
    if (lowerAscii(header.name) == name) return header.value;
  }
  return std::nullopt;
}

[[nodiscard]] std::vector<std::byte> webSocketFrame(
    std::uint8_t opcode,
    std::span<const std::byte> payload) {
  std::vector<std::byte> frame;
  frame.push_back(static_cast<std::byte>(0x80U | opcode));
  if (payload.size() < 126U) {
    frame.push_back(static_cast<std::byte>(payload.size()));
  } else if (payload.size() <= 65535U) {
    frame.push_back(static_cast<std::byte>(126U));
    frame.push_back(static_cast<std::byte>((payload.size() >> 8U) & 0xffU));
    frame.push_back(static_cast<std::byte>(payload.size() & 0xffU));
  } else {
    frame.push_back(static_cast<std::byte>(127U));
    const auto length = static_cast<std::uint64_t>(payload.size());
    for (int shift = 56; shift >= 0; shift -= 8) {
      frame.push_back(static_cast<std::byte>((length >> shift) & 0xffU));
    }
  }
  frame.insert(frame.end(), payload.begin(), payload.end());
  return frame;
}

#endif

[[nodiscard]] bool containsHeader(const NetworkHeadersWire& headers, std::string_view name) {
  return std::any_of(headers.entries.begin(), headers.entries.end(), [&](const auto& header) {
    return lowerAscii(header.name) == name;
  });
}

}  // namespace

NetworkListenerCore::NetworkListenerCore(
    std::unique_ptr<network::pal::NetworkServerProviderListener> provider,
    NetworkServerProtocolWire protocol,
    NetworkServerPlacementWire requestedPlacement,
    NetworkServerLimits limits)
    : provider_(std::move(provider)),
      protocol_(protocol),
      requestedPlacement_(requestedPlacement),
      limits_(limits),
      activeSessions_(std::make_shared<std::atomic<std::uint32_t>>(0U)) {
  if (!provider_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server Provider 不能为空");
  }
}

NetworkListenerCore::~NetworkListenerCore() noexcept { dispose(); }

void NetworkListenerCore::assertListening() const {
  if (state_.load() != NetworkListenerStateWire::Listening || draining_.load()) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 不可用");
  }
}

std::unique_ptr<NetworkSessionCore> NetworkListenerCore::accept(
    const ofsn_context_t*,
    NetworkOperationOptionsWire options,
    const network::pal::ServerOperationControl* control) {
  assertListening();
  if (options.provider != network::pal::NetworkProviderMode::Auto
      && options.provider != provider_->identity().mode) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_SUPPORTED, "Server listener 不支持切换 Provider");
  }
  if (activeSessions_->load() >= limits_.maxSessions) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_RESOURCE_EXHAUSTED, "Server session limit 已达到");
  }
  ActivityGuard guard(acceptActive_);
  const auto deadline = network::pal::makeNetworkOperationDeadline(options.timeoutMs);
  auto providerSession = provider_->accept(
      network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
  if (state_.load() != NetworkListenerStateWire::Listening) {
    providerSession->dispose();
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
  (void)activeSessions_->fetch_add(1U);
  auto session = std::make_unique<NetworkSessionCore>(
      std::move(providerSession), protocol_, limits_.maxFrameBytes, activeSessions_);
  try {
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
    if (protocol_ == NetworkServerProtocolWire::WebSocket && !session->ownsProtocolParsing()) {
      session->initializeWebSocket(deadline, control);
    }
#endif
    return session;
  } catch (...) {
    session->dispose();
    throw;
  }
}

NetworkListenerInfo NetworkListenerCore::info(const ofsn_context_t*) const {
  if (state_.load() != NetworkListenerStateWire::Listening) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 不可用");
  }
  return {protocol_, endpointWire(provider_->endpoint()), requestedPlacement_,
          NetworkServerPlacementWire::Local, provider_->identity(), state_.load()};
}

void NetworkListenerCore::drain(const ofsn_context_t*, std::optional<std::uint32_t> timeoutMs) {
  assertListening();
  if (draining_.exchange(true)) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 正在排空或已释放");
  }
  try {
    provider_->drain(timeoutMs.value_or(30000U));
  } catch (...) {
    state_.store(NetworkListenerStateWire::Disposed);
    if (provider_) provider_->dispose();
    throw;
  }
  state_.store(NetworkListenerStateWire::Disposed);
  if (provider_) provider_->dispose();
}

void NetworkListenerCore::dispose() noexcept {
  const auto previous = state_.exchange(NetworkListenerStateWire::Disposed);
  if (previous == NetworkListenerStateWire::Disposed) return;
  if (provider_) provider_->dispose();
}

NetworkSessionCore::NetworkSessionCore(
    std::unique_ptr<network::pal::NetworkServerProviderSession> provider,
    NetworkServerProtocolWire protocol,
    std::uint64_t maximumFrameBytes,
    std::shared_ptr<std::atomic<std::uint32_t>> activeSessions)
    : provider_(std::move(provider)),
      protocol_(protocol),
      maximumFrameBytes_(maximumFrameBytes),
      activeSessions_(std::move(activeSessions)) {
  if (!provider_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session Provider 不能为空");
  }
}

NetworkSessionCore::~NetworkSessionCore() noexcept { dispose(); }

bool NetworkSessionCore::ownsProtocolParsing() const noexcept {
  return provider_ && provider_->ownsProtocolParsing();
}

void NetworkSessionCore::assertOpen() const {
  if (state_.load() != NetworkSessionStateWire::Open) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 不可用");
  }
}

void NetworkSessionCore::validateBoundProvider(
    network::pal::NetworkProviderMode requested) const {
  if (requested == network::pal::NetworkProviderMode::Auto) return;
  if (requested != provider_->info().provider.mode) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_SUPPORTED, "Server session 不支持切换 Provider");
  }
}

NetworkServerFrameWire NetworkSessionCore::read(
    const ofsn_context_t*,
    NetworkServerReadOptions options,
    const network::pal::ServerOperationControl* control) {
  assertOpen();
  if (options.maxBytes == 0U || options.maxBytes > maximumFrameBytes_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server read maxBytes 非法");
  }
  ActivityGuard guard(readActive_);
  const auto deadline = network::pal::makeNetworkOperationDeadline(options.timeoutMs);
  if (provider_->ownsProtocolParsing()) {
    const auto event = provider_->readProtocolEvent(
        options.maxBytes, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    if (event.kind == network::pal::ServerProviderEventKind::Closed) {
      state_.store(NetworkSessionStateWire::Closed);
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server protocol connection 已关闭");
    }
    if (isHttpFamilyProtocol(protocol_)) {
      if (event.kind == network::pal::ServerProviderEventKind::HTTPRequest) {
        NetworkHeadersWire headers;
        headers.entries.reserve(event.headers.size());
        for (const auto& header : event.headers) headers.entries.push_back({header.name, header.value});
        pendingHttpRequests_.push_back(event.requestId);
        return NetworkHTTPRequestFrameWire{
            event.requestId, std::move(event.method), std::move(event.target), std::move(headers),
            std::move(event.data), true};
      }
      if (event.kind == network::pal::ServerProviderEventKind::WebSocketText) {
        if (!isValidUtf8(event.data)) {
          throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket text UTF-8 非法");
        }
        return NetworkWebSocketFrameWire{NetworkTextMessageWire{textOf(event.data)}};
      }
      if (event.kind == network::pal::ServerProviderEventKind::WebSocketBinary) {
        return NetworkWebSocketFrameWire{NetworkBinaryMessageWire{std::move(event.data)}};
      }
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Provider HTTP event 非法");
    }
    if (event.kind == network::pal::ServerProviderEventKind::WebSocketText) {
      if (!isValidUtf8(event.data)) {
        throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket text UTF-8 非法");
      }
      return NetworkWebSocketFrameWire{NetworkTextMessageWire{textOf(event.data)}};
    }
    if (event.kind == network::pal::ServerProviderEventKind::WebSocketBinary) {
      return NetworkWebSocketFrameWire{NetworkBinaryMessageWire{std::move(event.data)}};
    }
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Provider WebSocket event 非法");
  }
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  if (protocol_ == NetworkServerProtocolWire::HTTP) return readHTTP(options, deadline, control);
  if (protocol_ == NetworkServerProtocolWire::WebSocket) return readWebSocket(options, deadline, control);
#endif
  const auto data = provider_->readSome(
      options.maxBytes, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
  return NetworkTCPFrameWire{data, data.empty()};
}

void NetworkSessionCore::write(
    const ofsn_context_t*,
    const NetworkServerFrameWire& frame,
    NetworkOperationOptionsWire options,
    const network::pal::ServerOperationControl* control) {
  assertOpen();
  validateBoundProvider(options.provider);
  ActivityGuard guard(writeActive_);
  const auto deadline = network::pal::makeNetworkOperationDeadline(options.timeoutMs);
  if (protocol_ == NetworkServerProtocolWire::TCP || protocol_ == NetworkServerProtocolWire::UDS) {
    const auto* tcp = std::get_if<NetworkTCPFrameWire>(&frame);
    if (tcp == nullptr) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server frame 与 TCP 不匹配");
    }
    if (tcp->data.size() > maximumFrameBytes_) {
      throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Server frame 超过限制");
    }
    provider_->writeAll(
        tcp->data, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    if (tcp->end) provider_->shutdownTransport();
    return;
  }
  if (isHttpFamilyProtocol(protocol_)) {
    if (const auto* response = std::get_if<NetworkHTTPResponseFrameWire>(&frame)) {
      writeHTTP(*response, deadline, control);
      return;
    }
    if (provider_->ownsProtocolParsing()
        && provider_->negotiatedProtocol() == network::pal::ServerProviderProtocol::WebSocket) {
      if (const auto* webSocket = std::get_if<NetworkWebSocketFrameWire>(&frame)) {
        writeWebSocket(*webSocket, deadline, control);
        return;
      }
    }
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server frame 与 HTTP 方向不匹配");
  }
  const auto* webSocket = std::get_if<NetworkWebSocketFrameWire>(&frame);
  if (webSocket == nullptr) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server frame 与 WebSocket 不匹配");
  }
  writeWebSocket(*webSocket, deadline, control);
}

NetworkSessionInfo NetworkSessionCore::info(const ofsn_context_t*) const {
  if (state_.load() == NetworkSessionStateWire::Disposed) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 已释放");
  }
  const auto providerInfo = provider_->info();
  const auto effectiveProtocol = provider_->ownsProtocolParsing()
      ? wireProtocol(provider_->negotiatedProtocol())
      : protocol_;
  return {effectiveProtocol, endpointWire(providerInfo.peer), endpointWire(providerInfo.local),
          NetworkServerPlacementWire::Local, providerInfo.provider, state_.load()};
}

void NetworkSessionCore::close(
    const ofsn_context_t*,
    std::optional<std::uint16_t> code,
    std::string reason) {
  if (state_.load() == NetworkSessionStateWire::Closed) return;
  assertOpen();
  const bool isWebSocket = protocol_ == NetworkServerProtocolWire::WebSocket
      || (provider_->ownsProtocolParsing()
          && provider_->negotiatedProtocol() == network::pal::ServerProviderProtocol::WebSocket);
  if (!isWebSocket && (code || !reason.empty())) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "TCP/HTTP close 不接受协议字段");
  }
  if (isWebSocket) {
    if (!code && !reason.empty()) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket close reason 缺少 code");
    }
    if (code) validateCloseCode(*code);
    if (reason.size() > 123U || !isValidUtf8(reason)) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket close reason 非法");
    }
  }
  auto expectedState = NetworkSessionStateWire::Open;
  if (!state_.compare_exchange_strong(expectedState, NetworkSessionStateWire::Closing)) {
    if (expectedState == NetworkSessionStateWire::Closed) return;
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server session 不可关闭");
  }
  provider_->interruptPending();
  if (isWebSocket) {
    std::vector<std::byte> payload;
    if (code) {
      payload.push_back(static_cast<std::byte>((*code >> 8U) & 0xffU));
      payload.push_back(static_cast<std::byte>(*code & 0xffU));
      appendText(payload, reason);
    }
    if (provider_->ownsProtocolParsing()) provider_->closeWebSocket(payload);
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
    else provider_->writeAll(webSocketFrame(8U, payload), 30000U);
#endif
  }
  provider_->shutdownTransport();
  expectedState = NetworkSessionStateWire::Closing;
  (void)state_.compare_exchange_strong(expectedState, NetworkSessionStateWire::Closed);
}

void NetworkSessionCore::dispose() noexcept {
  const auto previous = state_.exchange(NetworkSessionStateWire::Disposed);
  if (previous == NetworkSessionStateWire::Disposed) return;
  if (provider_) provider_->dispose();
  releaseSessionCount();
}

void NetworkSessionCore::releaseSessionCount() noexcept {
  bool expected = false;
  if (activeSessions_ && countReleased_.compare_exchange_strong(expected, true)) {
    (void)activeSessions_->fetch_sub(1U);
  }
}

#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
#include "network_server_legacy_wire.inc"
#endif

void NetworkSessionCore::writeHTTP(
    const NetworkHTTPResponseFrameWire& frame,
    network::pal::NetworkOperationDeadline deadline,
    const network::pal::ServerOperationControl* control) {
  if (pendingHttpRequests_.empty() || pendingHttpRequests_.front() != frame.requestId) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP response requestId 顺序非法");
  }
  if (frame.status < 100U || frame.status > 599U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP response status 非法");
  }
  if (!frame.end && !frame.eventStream) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "HTTP streaming response 未启用");
  }
  if (frame.data.size() > maximumFrameBytes_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP response 超过限制");
  }
  validateHeaders(frame.headers);
  if (!provider_->ownsProtocolParsing() && containsHeader(frame.headers, "content-length")) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP Content-Length 由 Core 管理");
  }
  if (provider_->ownsProtocolParsing()) {
    std::vector<network::pal::ServerProviderHeader> headers;
    headers.reserve(frame.headers.entries.size());
    for (const auto& header : frame.headers.entries) headers.push_back({header.name, header.value});
    provider_->writeHTTPResponse(
        {frame.requestId, frame.status, std::move(headers), frame.data, frame.end, frame.eventStream},
        network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    if (frame.end) pendingHttpRequests_.pop_front();
    return;
  }
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  std::ostringstream response;
  response << "HTTP/1.1 " << frame.status << " OK\r\n";
  for (const auto& header : frame.headers.entries) {
    response << header.name << ": " << header.value << "\r\n";
  }
  response << "Content-Length: " << frame.data.size() << "\r\n\r\n";
  auto bytes = std::vector<std::byte>{};
  appendText(bytes, response.str());
  bytes.insert(bytes.end(), frame.data.begin(), frame.data.end());
  provider_->writeAll(
      bytes, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
  pendingHttpRequests_.pop_front();
#else
  throw network::pal::NetworkProviderError(
      OFSN_ERR_NOT_SUPPORTED, "Native HTTP Server Provider 未接管协议解析");
#endif
}

void NetworkSessionCore::writeWebSocket(
    const NetworkWebSocketFrameWire& frame,
    network::pal::NetworkOperationDeadline deadline,
    const network::pal::ServerOperationControl* control) {
  std::uint8_t opcode = 2U;
  std::span<const std::byte> payload;
  if (const auto* text = std::get_if<NetworkTextMessageWire>(&frame.message)) {
    if (!isValidUtf8(text->text)) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket text UTF-8 非法");
    }
    opcode = 1U;
    payload = bytesOf(text->text);
  } else {
    payload = std::get<NetworkBinaryMessageWire>(frame.message).data;
  }
  if (payload.size() > maximumFrameBytes_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket message 超过限制");
  }
  if (provider_->ownsProtocolParsing()) {
    provider_->writeWebSocket(opcode == 1U, payload,
                               network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    return;
  }
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  const auto encoded = webSocketFrame(opcode, payload);
  provider_->writeAll(
      encoded, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
#else
  throw network::pal::NetworkProviderError(
      OFSN_ERR_NOT_SUPPORTED, "Native WebSocket Server Provider 未接管协议解析");
#endif
}

#include "network_server_listen.inc"

void NetworkSessionCore::releaseKeepAlive() noexcept {
  const auto previous = state_.exchange(NetworkSessionStateWire::Closed);
  if (previous == NetworkSessionStateWire::Disposed) return;
  if (provider_) provider_->releaseKeepAlive();
  releaseSessionCount();
}

}  // namespace ofsl::network_server

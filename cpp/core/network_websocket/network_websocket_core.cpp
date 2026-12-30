// @aiep ofsl-network-v2-4-websocket-plan#feature/network-websocket-providers
#include "network_websocket_core.h"
#include "../../pal/network/network_native_runtime.hpp"
#include "../../pal/network/network_operation_deadline.hpp"

#include <algorithm>
#include <array>
#include <limits>
#include <span>
#include <string_view>
#include <unordered_set>
#include <utility>

namespace ofsl::network_websocket {
namespace {
#include "network_websocket_frame_helpers.inc"
void requirePermission(const ofsn_context_t* context, std::string_view permission) {
  if (context == nullptr) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_PERMISSION_DENIED, "WebSocket context 不能为空");
  }
  std::int32_t allowed = 0;
  const auto status = ofsn_context_has_permission(
      context, permission.data(), static_cast<std::uint64_t>(permission.size()), &allowed);
  if (status != OFSN_OK) {
    throw network::pal::NetworkProviderError(status, "WebSocket 权限查询失败");
  }
  if (allowed == 0) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_PERMISSION_DENIED, "WebSocket operation 未授权");
  }
}

class ActivityGuard final {
public:
  explicit ActivityGuard(std::atomic_flag& active) : active_(active) {
    if (active_.test_and_set()) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_BUSY, "WebSocket 同方向 operation 正在执行");
    }
  }
  ~ActivityGuard() noexcept { active_.clear(); }

private:
  std::atomic_flag& active_;
};

[[nodiscard]] bool isValidUtf8(std::span<const std::byte> input) {
  std::size_t index = 0;
  while (index < input.size()) {
    const auto first = std::to_integer<std::uint8_t>(input[index]);
    if (first <= 0x7fU) {
      ++index;
      continue;
    }
    std::size_t continuationCount = 0;
    std::uint32_t value = 0;
    if (first >= 0xc2U && first <= 0xdfU) {
      continuationCount = 1;
      value = first & 0x1fU;
    } else if (first >= 0xe0U && first <= 0xefU) {
      continuationCount = 2;
      value = first & 0x0fU;
    } else if (first >= 0xf0U && first <= 0xf4U) {
      continuationCount = 3;
      value = first & 0x07U;
    } else {
      return false;
    }
    if (index + continuationCount >= input.size()) return false;
    for (std::size_t offset = 1; offset <= continuationCount; ++offset) {
      const auto next = std::to_integer<std::uint8_t>(input[index + offset]);
      if ((next & 0xc0U) != 0x80U) return false;
      value = (value << 6U) | (next & 0x3fU);
    }
    if ((continuationCount == 2U && value < 0x800U)
        || (continuationCount == 3U && value < 0x10000U)
        || (value >= 0xd800U && value <= 0xdfffU)
        || value > 0x10ffffU) {
      return false;
    }
    index += continuationCount + 1U;
  }
  return true;
}

[[nodiscard]] bool isValidUtf8(std::string_view input) {
  return isValidUtf8(std::span<const std::byte>(
      reinterpret_cast<const std::byte*>(input.data()), input.size()));
}

[[nodiscard]] bool isToken(std::string_view value) {
  if (value.empty()) return false;
  constexpr std::string_view punctuation = "!#$%&'*+-.^_`|~";
  return std::all_of(value.begin(), value.end(), [&](unsigned char character) {
    return (character >= '0' && character <= '9')
        || (character >= 'A' && character <= 'Z')
        || (character >= 'a' && character <= 'z')
        || punctuation.find(static_cast<char>(character)) != std::string_view::npos;
  });
}

[[nodiscard]] std::string lowerAscii(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](unsigned char character) {
    if (character >= 'A' && character <= 'Z') return static_cast<char>(character + ('a' - 'A'));
    return static_cast<char>(character);
  });
  return value;
}

void validateCloseCode(std::uint16_t code) {
  const bool standard = code >= 1000U && code <= 1014U
      && code != 1004U && code != 1005U && code != 1006U;
  const bool application = code >= 3000U && code <= 4999U;
  if (!standard && !application) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket close code 非法");
  }
}

void validateClose(std::optional<std::uint16_t> code, std::string_view reason) {
  if (!code && !reason.empty()) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket close reason 缺少 code");
  }
  if (code) validateCloseCode(*code);
  if (reason.size() > 123U || !isValidUtf8(reason)) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket close reason 非法");
  }
}

[[nodiscard]] std::vector<std::byte> closePayload(
    std::optional<std::uint16_t> code,
    std::string_view reason) {
  if (!code) return {};
  std::vector<std::byte> payload;
  payload.reserve(2U + reason.size());
  payload.push_back(static_cast<std::byte>((*code >> 8U) & 0xffU));
  payload.push_back(static_cast<std::byte>(*code & 0xffU));
  payload.insert(payload.end(), reinterpret_cast<const std::byte*>(reason.data()),
                 reinterpret_cast<const std::byte*>(reason.data() + reason.size()));
  return payload;
}

void validatePeerClosePayload(std::span<const std::byte> payload) {
  if (payload.empty()) return;
  if (payload.size() == 1U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket peer close 非法");
  }
  const auto code = static_cast<std::uint16_t>(
      (std::to_integer<std::uint16_t>(payload[0]) << 8U)
      | std::to_integer<std::uint16_t>(payload[1]));
  validateCloseCode(code);
  if (!isValidUtf8(payload.subspan(2U))) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket peer close 非法");
  }
}

[[nodiscard]] bool preservesOpenState(ofsn_status_t status) {
  return status == OFSN_ERR_BUSY || status == OFSN_ERR_TIMEOUT
      || status == OFSN_ERR_PERMISSION_DENIED || status == OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace

WebSocketConnectionCore::WebSocketConnectionCore(
    std::unique_ptr<network::pal::NetworkWebSocketProvider> provider,
    std::uint64_t maximumMessageBytes)
    : provider_(std::move(provider)), maximumMessageBytes_(maximumMessageBytes) {
  if (!provider_) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "WebSocket Provider 不能为空");
  }
}

WebSocketConnectionCore::~WebSocketConnectionCore() noexcept { dispose(); }

void WebSocketConnectionCore::assertOpen() const {
  if (state_.load() != WebSocketConnectionStateWire::Open) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 不可用");
  }
}

void WebSocketConnectionCore::validateBoundProvider(
    network::pal::NetworkProviderMode requested) const {
  if (requested == network::pal::NetworkProviderMode::Auto) return;
  if (requested != provider_->identity().mode) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_SUPPORTED, "WebSocket resource 不支持切换 Provider");
  }
}

NetworkMessageWire WebSocketConnectionCore::read(
    const ofsn_context_t* context,
    WebSocketReadOptions options,
    const network::pal::WebSocketOperationControl* control) {
  requirePermission(context, "network.websocket.read");
  assertOpen();
  if (options.maxMessageBytes == 0U) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "WebSocket maxMessageBytes 非法");
  }
  ActivityGuard guard(readActive_);
  const auto limit = std::min(maximumMessageBytes_, options.maxMessageBytes);
  std::optional<network::pal::WebSocketFrameOpcode> messageOpcode;
  NetworkBytesWire message;
  const auto deadline = network::pal::makeNetworkOperationDeadline(options.timeoutMs);
  try {
    for (;;) {
      const auto remaining = message.size() >= limit ? 0U : limit - message.size();
      const auto frame = provider_->readFrame(std::max<std::uint64_t>(remaining, 125U),
                                              network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
      if (frame.opcode == network::pal::WebSocketFrameOpcode::Ping) {
        provider_->sendFrame(network::pal::WebSocketFrameOpcode::Pong, true,
                             frame.payload, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
        continue;
      }
      if (frame.opcode == network::pal::WebSocketFrameOpcode::Pong) continue;
      if (frame.opcode == network::pal::WebSocketFrameOpcode::Close) {
        validatePeerClosePayload(frame.payload);
        provider_->sendFrame(network::pal::WebSocketFrameOpcode::Close, true,
                             frame.payload, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
        state_.store(WebSocketConnectionStateWire::Closed);
        throw network::pal::NetworkProviderError(
            OFSN_ERR_NOT_INITIALIZED, "WebSocket peer 已完成 close");
      }
      if (frame.opcode == network::pal::WebSocketFrameOpcode::Continuation) {
        if (!messageOpcode) {
          throw network::pal::NetworkProviderError(
              OFSN_ERR_INVALID_ARG, "WebSocket continuation 非法");
        }
      } else {
        if (messageOpcode) {
          throw network::pal::NetworkProviderError(
              OFSN_ERR_INVALID_ARG, "WebSocket fragmentation 非法");
        }
        messageOpcode = frame.opcode;
      }
      if (frame.payload.size() > limit - std::min<std::uint64_t>(limit, message.size())) {
        throw network::pal::NetworkProviderError(
            OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket message 超过限制");
      }
      message.insert(message.end(), frame.payload.begin(), frame.payload.end());
      if (!frame.final) continue;
      if (*messageOpcode == network::pal::WebSocketFrameOpcode::Text) {
        if (!isValidUtf8(message)) {
          throw network::pal::NetworkProviderError(
              OFSN_ERR_INVALID_ARG, "WebSocket text UTF-8 非法");
        }
        return NetworkTextMessageWire{std::string(
            reinterpret_cast<const char*>(message.data()), message.size())};
      }
      if (*messageOpcode == network::pal::WebSocketFrameOpcode::Binary) {
        return NetworkBinaryMessageWire{std::move(message)};
      }
      throw network::pal::NetworkProviderError(
          OFSN_ERR_INVALID_ARG, "WebSocket message opcode 非法");
    }
  } catch (const network::pal::NetworkProviderError& error) {
    const auto state = state_.load();
    if (state == WebSocketConnectionStateWire::Open && !preservesOpenState(error.status())) {
      state_.store(WebSocketConnectionStateWire::Failed);
    }
    throw;
  }
}

void WebSocketConnectionCore::write(
    const ofsn_context_t* context,
    const NetworkMessageWire& message,
    NetworkOperationOptionsWire options,
    const network::pal::WebSocketOperationControl* control) {
  requirePermission(context, "network.websocket.write");
  assertOpen();
  validateBoundProvider(options.provider);
  ActivityGuard guard(writeActive_);
  network::pal::WebSocketFrameOpcode opcode = network::pal::WebSocketFrameOpcode::Binary;
  std::span<const std::byte> payload;
  if (const auto* text = std::get_if<NetworkTextMessageWire>(&message)) {
    if (!isValidUtf8(text->text)) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_INVALID_ARG, "WebSocket text UTF-8 非法");
    }
    opcode = network::pal::WebSocketFrameOpcode::Text;
    payload = std::span<const std::byte>(
        reinterpret_cast<const std::byte*>(text->text.data()), text->text.size());
  } else {
    payload = std::get<NetworkBinaryMessageWire>(message).data;
  }
  if (payload.size() > maximumMessageBytes_) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_RESOURCE_EXHAUSTED, "WebSocket message 超过限制");
  }
  try {
    provider_->sendFrame(opcode, true, payload, options.timeoutMs, control);
  } catch (const network::pal::NetworkProviderError& error) {
    if (state_.load() == WebSocketConnectionStateWire::Open
        && !preservesOpenState(error.status())) {
      state_.store(WebSocketConnectionStateWire::Failed);
    }
    throw;
  }
}

WebSocketConnectionInfo WebSocketConnectionCore::info(
    const ofsn_context_t* context) const {
  requirePermission(context, "network.websocket.read");
  const auto state = state_.load();
  if (state == WebSocketConnectionStateWire::Disposed) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "WebSocket connection 已释放");
  }
  return {provider_->url(), provider_->identity(), provider_->subprotocol(), state};
}

void WebSocketConnectionCore::close(
    const ofsn_context_t* context,
    std::optional<std::uint16_t> code,
    std::string reason,
    const network::pal::WebSocketOperationControl* control) {
  requirePermission(context, "network.websocket.close");
  validateClose(code, reason);
  const auto current = state_.load();
  if (current == WebSocketConnectionStateWire::Closed) return;
  if (current != WebSocketConnectionStateWire::Open) {
    throw network::pal::NetworkProviderError(
        current == WebSocketConnectionStateWire::Closing ? OFSN_ERR_BUSY : OFSN_ERR_NOT_INITIALIZED,
        "WebSocket connection 不可关闭");
  }
  auto expected = WebSocketConnectionStateWire::Open;
  if (!state_.compare_exchange_strong(expected, WebSocketConnectionStateWire::Closing)) {
    throw network::pal::NetworkProviderError(OFSN_ERR_BUSY, "WebSocket close 正在执行");
  }
  provider_->interruptPending();
  constexpr std::uint32_t timeoutMs = 30000;
  const auto deadline = network::pal::makeNetworkOperationDeadline(timeoutMs);
  try {
    const auto payload = closePayload(code, reason);
    provider_->sendFrame(network::pal::WebSocketFrameOpcode::Close, true,
                         payload, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
    for (;;) {
      const auto frame = provider_->readFrame(
          125U, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
      if (frame.opcode == network::pal::WebSocketFrameOpcode::Ping) {
        provider_->sendFrame(network::pal::WebSocketFrameOpcode::Pong, true,
                             frame.payload, network::pal::remainingNetworkOperationTimeoutMs(deadline), control);
        continue;
      }
      if (frame.opcode == network::pal::WebSocketFrameOpcode::Pong) continue;
      if (frame.opcode != network::pal::WebSocketFrameOpcode::Close) {
        throw network::pal::NetworkProviderError(
            OFSN_ERR_INVALID_ARG, "WebSocket close handshake 非法");
      }
      validatePeerClosePayload(frame.payload);
      state_.store(WebSocketConnectionStateWire::Closed);
      return;
    }
  } catch (...) {
    if (state_.load() != WebSocketConnectionStateWire::Disposed) {
      state_.store(WebSocketConnectionStateWire::Failed);
    }
    throw;
  }
}

void WebSocketConnectionCore::dispose() noexcept {
  const auto previous = state_.exchange(WebSocketConnectionStateWire::Disposed);
  if (previous == WebSocketConnectionStateWire::Disposed) return;
  if (provider_) provider_->dispose();
}

WebSocketConnectOptions WebSocketCore::normalizeOptions(
    WebSocketConnectOptions options) const {
  if (options.maxMessageBytes == 0U
      || options.maxMessageBytes > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw network::pal::NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "WebSocket maxMessageBytes 非法");
  }
  static const std::unordered_set<std::string> restrictedHeaders{
      "host", "upgrade", "connection", "sec-websocket-key", "sec-websocket-version",
      "sec-websocket-protocol", "sec-websocket-extensions"};
  for (const auto& header : options.headers.entries) {
    if (!isToken(header.name) || header.value.find_first_of("\r\n") != std::string::npos
        || restrictedHeaders.contains(lowerAscii(header.name))) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_INVALID_ARG, "WebSocket handshake header 非法");
    }
  }
  std::unordered_set<std::string> protocols;
  for (const auto& protocol : options.subprotocols) {
    if (!isToken(protocol) || !protocols.insert(protocol).second) {
      throw network::pal::NetworkProviderError(
          OFSN_ERR_INVALID_ARG, "WebSocket subprotocol 非法");
    }
  }
  if (options.trustRef.has_value() && options.trustRef->empty()) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket trustRef 不能为空");
  } normalizeWebSocketV217Options(options);
  return options;
}

std::unique_ptr<WebSocketConnectionCore> WebSocketCore::connect(
    const ofsn_context_t* context,
    std::string url,
    WebSocketConnectOptions options,
    const network::pal::WebSocketOperationControl* control) const {
  network::pal::requireNetworkRuntimeIdentity();
  requirePermission(context, "network.websocket.connect");
  if (url.empty() || url.size() > 8192U || url.find_first_of("\r\n") != std::string::npos) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INVALID_ARG, "WebSocket URL 非法");
  }
  options = normalizeOptions(std::move(options));
  network::pal::WebSocketProviderConnectOptions providerOptions;
  providerOptions.timeoutMs = options.timeoutMs;
  providerOptions.subprotocols = options.subprotocols;
  providerOptions.trustRef = options.trustRef; forwardWebSocketV217Options(options, providerOptions);
  network::pal::enforceSsrfPolicyForContext(context, providerOptions.rejectPrivateIp);
  providerOptions.headers.reserve(options.headers.entries.size());
  for (const auto& header : options.headers.entries) {
    providerOptions.headers.push_back({header.name, header.value});
  }
  auto provider = network::pal::connectNativeWebSocket(
      context, options.provider, url, providerOptions, control);
  return std::make_unique<WebSocketConnectionCore>(
      std::move(provider), options.maxMessageBytes);
}

}  // namespace ofsl::network_websocket

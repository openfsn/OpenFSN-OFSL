// @aiep ofsl-network-v2-4-websocket-plan#feature/network-websocket-providers
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_WEBSOCKET_NETWORK_WEBSOCKET_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_WEBSOCKET_NETWORK_WEBSOCKET_CORE_H_

// WebSocket Core 统一 frame、message 与连接状态语义。

#include "../../pal/network/network_websocket_provider.hpp"
#include "../../c_api/ofsn_network_websocket.h"
#include "../../runtime/ofsn_context.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

namespace ofsl::network_websocket {

struct NetworkHeaderWire final {
  std::string name;
  std::string value;
};

struct NetworkHeadersWire final {
  std::vector<NetworkHeaderWire> entries;
};

struct NetworkOperationOptionsWire {
  std::uint32_t timeoutMs = 30000;
  network::pal::NetworkProviderMode provider = network::pal::NetworkProviderMode::Auto;
};

using NetworkProviderIdentityWire = network::pal::NetworkProviderIdentity;
using NetworkBytesWire = std::vector<std::byte>;

struct NetworkTextMessageWire final {
  std::string text;
};

struct NetworkBinaryMessageWire final {
  NetworkBytesWire data;
};

using NetworkMessageWire = std::variant<NetworkTextMessageWire, NetworkBinaryMessageWire>;

struct WebSocketConnectOptions final : NetworkOperationOptionsWire {
  NetworkHeadersWire headers;
  std::vector<std::string> subprotocols;
  std::uint64_t maxMessageBytes = 16777216;
  std::optional<std::string> trustRef; std::optional<std::string> clientCertificateRef; std::optional<std::string> clientPrivateKeyRef; std::optional<std::string> pinnedCertSha256Hex; std::optional<std::string> pinnedSpkiSha256Base64; std::optional<std::string> connectAddress; std::optional<std::string> sniHostname; std::optional<bool> rejectPrivateIp;
};

struct WebSocketReadOptions final {
  std::uint32_t timeoutMs = 30000;
  std::uint64_t maxMessageBytes = 16777216;
};

enum class WebSocketConnectionStateWire : std::int32_t {
  Open = 1,
  Closing = 2,
  Closed = 3,
  Disposed = 4,
  Failed = 5,
};

struct WebSocketConnectionInfo final {
  std::string url;
  NetworkProviderIdentityWire provider;
  std::optional<std::string> subprotocol;
  WebSocketConnectionStateWire state = WebSocketConnectionStateWire::Open;
};

class WebSocketConnectionCore final {
public:
  WebSocketConnectionCore(std::unique_ptr<network::pal::NetworkWebSocketProvider> provider,
                          std::uint64_t maximumMessageBytes);
  WebSocketConnectionCore(const WebSocketConnectionCore&) = delete;
  WebSocketConnectionCore& operator=(const WebSocketConnectionCore&) = delete;
  ~WebSocketConnectionCore() noexcept;

  [[nodiscard]] NetworkMessageWire read(
      const ofsn_context_t* context,
      WebSocketReadOptions options = {},
      const network::pal::WebSocketOperationControl* control = nullptr);
  void write(const ofsn_context_t* context,
             const NetworkMessageWire& message,
             NetworkOperationOptionsWire options = {},
             const network::pal::WebSocketOperationControl* control = nullptr);
  [[nodiscard]] WebSocketConnectionInfo info(const ofsn_context_t* context) const;
  void close(const ofsn_context_t* context,
             std::optional<std::uint16_t> code = std::nullopt,
             std::string reason = {},
             const network::pal::WebSocketOperationControl* control = nullptr);
  void dispose() noexcept;

private:
  void assertOpen() const;
  void validateBoundProvider(network::pal::NetworkProviderMode requested) const;

  std::unique_ptr<network::pal::NetworkWebSocketProvider> provider_;
  std::uint64_t maximumMessageBytes_ = 16777216;
  std::atomic<WebSocketConnectionStateWire> state_{WebSocketConnectionStateWire::Open};
  std::atomic_flag readActive_ = ATOMIC_FLAG_INIT;
  std::atomic_flag writeActive_ = ATOMIC_FLAG_INIT;
};

class WebSocketCore final {
public:
  [[nodiscard]] WebSocketConnectOptions normalizeOptions(WebSocketConnectOptions options) const;
  [[nodiscard]] std::unique_ptr<WebSocketConnectionCore> connect(
      const ofsn_context_t* context,
      std::string url,
      WebSocketConnectOptions options = {},
      const network::pal::WebSocketOperationControl* control = nullptr) const;
};

ofsn_status_t connect(
    const ofsn_context_t* auth, const char* url, std::uint64_t urlLength,
    const std::uint8_t* options, std::uint64_t optionsLength,
    ofsn_websocket_connection_t** outHandle) noexcept;
ofsn_status_t read(
    const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
    const std::uint8_t* options, std::uint64_t optionsLength,
    std::uint8_t* outFrameInfo, std::uint64_t outFrameInfoCapacity,
    std::uint64_t* outFrameInfoLength, std::uint8_t* outPayload,
    std::uint64_t outPayloadCapacity, std::uint64_t* outPayloadLength) noexcept;
ofsn_status_t write(
    const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
    const std::uint8_t* messageInfo, std::uint64_t messageInfoLength,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* options, std::uint64_t optionsLength) noexcept;
ofsn_status_t info(
    const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
    std::uint8_t* outBuffer, std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t close(
    const ofsn_context_t* auth, ofsn_websocket_connection_t* connection,
    const std::uint8_t* code, std::uint64_t codeLength,
    const std::uint8_t* reason, std::uint64_t reasonLength) noexcept;
ofsn_status_t dispose(ofsn_websocket_connection_t* connection) noexcept;

}  // namespace ofsl::network_websocket

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_WEBSOCKET_NETWORK_WEBSOCKET_CORE_H_

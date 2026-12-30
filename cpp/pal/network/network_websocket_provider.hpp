#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_WEBSOCKET_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_WEBSOCKET_PROVIDER_HPP_

// WebSocket Provider 负责宿主握手、frame I/O 与可中断生命周期。

#include "network_provider.hpp"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <vector>

namespace ofsl::network::pal {

#ifndef _WIN32
class NetworkTLSSocket;
#endif

struct WebSocketProviderHeader final {
  std::string name;
  std::string value;
};

struct WebSocketProviderConnectOptions final {
  std::uint32_t timeoutMs = 30000;
  std::vector<WebSocketProviderHeader> headers;
  std::vector<std::string> subprotocols;
  std::optional<std::string> trustRef;
  std::optional<std::string> clientCertificateRef;
  std::optional<std::string> clientPrivateKeyRef;
  std::optional<std::string> pinnedCertSha256Hex;
  std::optional<std::string> pinnedSpkiSha256Base64;
  std::optional<std::string> connectAddress;
  std::optional<std::string> sniHostname;
  bool rejectPrivateIp = true;
};

enum class WebSocketFrameOpcode : std::uint8_t {
  Continuation = 0,
  Text = 1,
  Binary = 2,
  Close = 8,
  Ping = 9,
  Pong = 10,
};

struct WebSocketProviderFrame final {
  WebSocketFrameOpcode opcode = WebSocketFrameOpcode::Continuation;
  bool final = true;
  std::vector<std::byte> payload;
};

class WebSocketOperationControl final {
public:
  void cancel() noexcept;
  [[nodiscard]] bool cancelled() const noexcept;

private:
  std::atomic<bool> cancelled_{false};
};

class NetworkWebSocketProvider final {
public:
  NetworkWebSocketProvider(std::unique_ptr<NetworkUnitProvider> provider,
                           std::uintptr_t nativeSocket,
                           std::string url,
                           std::optional<std::string> subprotocol,
                           std::vector<std::byte> pendingInput
#ifndef _WIN32
                           , std::unique_ptr<NetworkTLSSocket> tls = nullptr
#endif
                           );
  NetworkWebSocketProvider(std::unique_ptr<NetworkUnitProvider> provider,
                           std::unique_ptr<void, void (*)(void*)> implementation,
                           std::string url,
                           std::optional<std::string> subprotocol);
  NetworkWebSocketProvider(const NetworkWebSocketProvider&) = delete;
  NetworkWebSocketProvider& operator=(const NetworkWebSocketProvider&) = delete;
  ~NetworkWebSocketProvider() noexcept;

  [[nodiscard]] WebSocketProviderFrame readFrame(
      std::uint64_t maxPayloadBytes,
      std::uint32_t timeoutMs,
      const WebSocketOperationControl* control = nullptr);
  void sendFrame(WebSocketFrameOpcode opcode,
                 bool final,
                 std::span<const std::byte> payload,
                 std::uint32_t timeoutMs,
                 const WebSocketOperationControl* control = nullptr);
  [[nodiscard]] NetworkProviderIdentity identity() const;
  [[nodiscard]] const std::string& url() const noexcept;
  [[nodiscard]] const std::optional<std::string>& subprotocol() const noexcept;
  void interruptPending() noexcept;
  void dispose() noexcept;

private:
  struct Impl;
  void assertActive() const;

  std::unique_ptr<NetworkUnitProvider> provider_;
  std::unique_ptr<Impl> impl_;
  std::string url_;
  std::optional<std::string> subprotocol_;
};

[[nodiscard]] std::unique_ptr<NetworkWebSocketProvider> connectNativeWebSocket(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const std::string& url,
    const WebSocketProviderConnectOptions& options,
    const WebSocketOperationControl* control = nullptr);

}  // namespace ofsl::network::pal

namespace openfsn::network::pal {
using NetworkWebSocketProvider = ::ofsl::network::pal::NetworkWebSocketProvider;
using WebSocketFrameOpcode = ::ofsl::network::pal::WebSocketFrameOpcode;
using WebSocketOperationControl = ::ofsl::network::pal::WebSocketOperationControl;
using WebSocketProviderConnectOptions = ::ofsl::network::pal::WebSocketProviderConnectOptions;
using WebSocketProviderFrame = ::ofsl::network::pal::WebSocketProviderFrame;
using WebSocketProviderHeader = ::ofsl::network::pal::WebSocketProviderHeader;
using ::ofsl::network::pal::connectNativeWebSocket;
}  // namespace openfsn::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_WEBSOCKET_PROVIDER_HPP_

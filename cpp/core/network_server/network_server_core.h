// @aiep ofsl-network-v2-5-server-gateway-plan#feature/network-server-local
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_SERVER_NETWORK_SERVER_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_SERVER_NETWORK_SERVER_CORE_H_

// Network Server Core 保持协议状态机与宿主监听实现分离。

#include "../../pal/network/network_server_provider.hpp"
#include "../../pal/network/network_operation_deadline.hpp"
#include "../../c_api/ofsn_network_server.h"
#include "../../runtime/ofsn_context.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

namespace ofsl::network_server {

enum class IPFamilyWire : std::int32_t {
  IPv4 = 1,
  IPv6 = 2,
};

struct IPAddressWire final {
  IPFamilyWire family = IPFamilyWire::IPv4;
  std::string value;
  std::optional<std::uint32_t> scopeId;
};

struct IPEndpointWire final {
  IPAddressWire address;
  std::uint16_t port = 0;
};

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

enum class NetworkServerProtocolWire : std::int32_t {
  TCP = 1,
  HTTP = 2,
  WebSocket = 3,
  HTTP2 = 4,
  HTTP3 = 5,
  UDS = 6,
};

enum class NetworkServerPlacementWire : std::int32_t {
  Local = 1,
  Gateway = 2,
  Auto = 3,
};

enum class ServerTLSModeWire : std::int32_t {
  Disabled = 1,
  Terminate = 2,
};

enum class NetworkListenerStateWire : std::int32_t {
  Listening = 1,
  Disposed = 2,
  Failed = 3,
};

enum class NetworkSessionStateWire : std::int32_t {
  Open = 1,
  Closing = 2,
  Closed = 3,
  Disposed = 4,
  Failed = 5,
};

struct ServerTLSOptions final {
  ServerTLSModeWire mode = ServerTLSModeWire::Disabled;
  std::optional<std::string> certificateRef;
  std::optional<std::string> privateKeyRef;
  std::optional<std::string> clientTrustRef;
  bool requireClientCert = false;
  std::vector<std::string> alpnProtocols;
  bool enableHttp2 = false;
  bool enableHttp3 = false;
};

struct NetworkServerLimits final {
  std::uint32_t maxSessions = 1024;
  std::uint64_t maxFrameBytes = 16777216;
  std::uint32_t idleTimeoutMs = 300000;
  std::uint32_t acceptTimeoutMs = 30000;
  std::optional<std::uint32_t> headerTimeoutMs;
  std::optional<std::uint32_t> bodyTimeoutMs;
  std::optional<std::uint32_t> keepAliveTimeoutMs;
  std::optional<std::uint32_t> maxRequestsPerConnection;
  std::optional<std::uint32_t> maxHeaderBytes;
  std::optional<std::uint64_t> maxBodyBytes;
  std::vector<std::string> allowedOrigins;
  bool requireOrigin = false;
};

struct NetworkListenOptions final {
  NetworkServerProtocolWire protocol = NetworkServerProtocolWire::TCP;
  IPEndpointWire endpoint;
  NetworkServerPlacementWire placement = NetworkServerPlacementWire::Auto;
  ServerTLSOptions tls;
  network::pal::NetworkProviderMode provider = network::pal::NetworkProviderMode::Auto;
  NetworkServerLimits limits;
  std::optional<std::string> udsPath;
};

struct NetworkListenerInfo final {
  NetworkServerProtocolWire protocol = NetworkServerProtocolWire::TCP;
  IPEndpointWire endpoint;
  NetworkServerPlacementWire requestedPlacement = NetworkServerPlacementWire::Auto;
  NetworkServerPlacementWire actualPlacement = NetworkServerPlacementWire::Local;
  NetworkProviderIdentityWire provider;
  NetworkListenerStateWire state = NetworkListenerStateWire::Listening;
};

struct NetworkServerReadOptions final {
  std::uint32_t maxBytes = 0;
  std::uint32_t timeoutMs = 30000;
};

struct NetworkSessionInfo final {
  NetworkServerProtocolWire protocol = NetworkServerProtocolWire::TCP;
  IPEndpointWire peer;
  IPEndpointWire local;
  NetworkServerPlacementWire placement = NetworkServerPlacementWire::Local;
  NetworkProviderIdentityWire provider;
  NetworkSessionStateWire state = NetworkSessionStateWire::Open;
};

struct NetworkTCPFrameWire final {
  NetworkBytesWire data;
  bool end = false;
};

struct NetworkHTTPRequestFrameWire final {
  std::string requestId;
  std::string method;
  std::string target;
  NetworkHeadersWire headers;
  NetworkBytesWire data;
  bool end = true; bool eventStream = false;
};

struct NetworkHTTPResponseFrameWire final {
  std::string requestId;
  std::uint16_t status = 200;
  NetworkHeadersWire headers;
  NetworkBytesWire data;
  bool end = true; bool eventStream = false;
};

struct NetworkWebSocketFrameWire final {
  NetworkMessageWire message;
};

using NetworkServerFrameWire = std::variant<NetworkTCPFrameWire,
                                            NetworkHTTPRequestFrameWire,
                                            NetworkHTTPResponseFrameWire,
                                            NetworkWebSocketFrameWire>;

class NetworkSessionCore;

class NetworkListenerCore final {
public:
  NetworkListenerCore(std::unique_ptr<network::pal::NetworkServerProviderListener> provider,
                      NetworkServerProtocolWire protocol,
                      NetworkServerPlacementWire requestedPlacement,
                      NetworkServerLimits limits);
  NetworkListenerCore(const NetworkListenerCore&) = delete;
  NetworkListenerCore& operator=(const NetworkListenerCore&) = delete;
  ~NetworkListenerCore() noexcept;

  [[nodiscard]] std::unique_ptr<NetworkSessionCore> accept(
      const ofsn_context_t* context,
      NetworkOperationOptionsWire options = {},
      const network::pal::ServerOperationControl* control = nullptr);
  [[nodiscard]] NetworkListenerInfo info(const ofsn_context_t* context) const;
  void drain(const ofsn_context_t* context, std::optional<std::uint32_t> timeoutMs);
  void dispose() noexcept; void releaseKeepAlive() noexcept;

private:
  void assertListening() const;

  std::unique_ptr<network::pal::NetworkServerProviderListener> provider_;
  NetworkServerProtocolWire protocol_;
  NetworkServerPlacementWire requestedPlacement_;
  NetworkServerLimits limits_;
  std::shared_ptr<std::atomic<std::uint32_t>> activeSessions_;
  std::atomic<NetworkListenerStateWire> state_{NetworkListenerStateWire::Listening};
  std::atomic<bool> draining_{false};
  std::atomic_flag acceptActive_ = ATOMIC_FLAG_INIT;
};

class NetworkSessionCore final {
public:
  NetworkSessionCore(std::unique_ptr<network::pal::NetworkServerProviderSession> provider,
                     NetworkServerProtocolWire protocol,
                     std::uint64_t maximumFrameBytes,
                     std::shared_ptr<std::atomic<std::uint32_t>> activeSessions);
  NetworkSessionCore(const NetworkSessionCore&) = delete;
  NetworkSessionCore& operator=(const NetworkSessionCore&) = delete;
  ~NetworkSessionCore() noexcept;

  [[nodiscard]] NetworkServerFrameWire read(
      const ofsn_context_t* context,
      NetworkServerReadOptions options,
      const network::pal::ServerOperationControl* control = nullptr);
  void write(const ofsn_context_t* context,
             const NetworkServerFrameWire& frame,
             NetworkOperationOptionsWire options = {},
             const network::pal::ServerOperationControl* control = nullptr);
  [[nodiscard]] NetworkSessionInfo info(const ofsn_context_t* context) const;
  void close(const ofsn_context_t* context,
             std::optional<std::uint16_t> code = std::nullopt,
             std::string reason = {});
  void dispose() noexcept; void releaseKeepAlive() noexcept;

  [[nodiscard]] bool ownsProtocolParsing() const noexcept;

#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  void initializeWebSocket(network::pal::NetworkOperationDeadline deadline,
                           const network::pal::ServerOperationControl* control);
#endif

private:
  void assertOpen() const;
  void validateBoundProvider(network::pal::NetworkProviderMode requested) const;
  void writeHTTP(const NetworkHTTPResponseFrameWire& frame,
                 network::pal::NetworkOperationDeadline deadline,
                 const network::pal::ServerOperationControl* control);
  void writeWebSocket(const NetworkWebSocketFrameWire& frame,
                      network::pal::NetworkOperationDeadline deadline,
                      const network::pal::ServerOperationControl* control);
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  [[nodiscard]] NetworkServerFrameWire readHTTP(
      NetworkServerReadOptions options,
      network::pal::NetworkOperationDeadline deadline,
      const network::pal::ServerOperationControl* control);
  [[nodiscard]] NetworkServerFrameWire readWebSocket(
      NetworkServerReadOptions options,
      network::pal::NetworkOperationDeadline deadline,
      const network::pal::ServerOperationControl* control);
#endif
  void releaseSessionCount() noexcept;

  std::unique_ptr<network::pal::NetworkServerProviderSession> provider_;
  NetworkServerProtocolWire protocol_;
  std::uint64_t maximumFrameBytes_;
  std::shared_ptr<std::atomic<std::uint32_t>> activeSessions_;
  std::atomic<bool> countReleased_{false};
  std::atomic<NetworkSessionStateWire> state_{NetworkSessionStateWire::Open};
  std::atomic_flag readActive_ = ATOMIC_FLAG_INIT;
  std::atomic_flag writeActive_ = ATOMIC_FLAG_INIT;
  std::deque<std::string> pendingHttpRequests_;
#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  std::vector<std::byte> inputBuffer_;
  std::uint64_t requestSequence_ = 0;
  bool webSocketHandshakeComplete_ = false;
#endif
};

class ServerCore final {
public:
  [[nodiscard]] NetworkListenOptions normalizeOptions(NetworkListenOptions options) const;
  [[nodiscard]] std::unique_ptr<NetworkListenerCore> listen(
      const ofsn_context_t* context,
      NetworkListenOptions options) const;
};

ofsn_status_t listen(
    const ofsn_context_t* auth, const std::uint8_t* options,
    std::uint64_t optionsLength, ofsn_server_listener_t** outHandle) noexcept;
ofsn_status_t accept(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* options, std::uint64_t optionsLength,
    ofsn_server_session_t** outHandle) noexcept;
ofsn_status_t listenerInfo(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    std::uint8_t* outBuffer, std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t read(
    const ofsn_context_t* auth, ofsn_server_session_t* session,
    const std::uint8_t* options, std::uint64_t optionsLength,
    std::uint8_t* outFrameInfo, std::uint64_t outFrameInfoCapacity,
    std::uint64_t* outFrameInfoLength, std::uint8_t* outPayload,
    std::uint64_t outPayloadCapacity, std::uint64_t* outPayloadLength) noexcept;
ofsn_status_t write(
    const ofsn_context_t* auth, ofsn_server_session_t* session,
    const std::uint8_t* frameInfo, std::uint64_t frameInfoLength,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* options, std::uint64_t optionsLength) noexcept;
ofsn_status_t sessionInfo(
    const ofsn_context_t* auth, ofsn_server_session_t* session,
    std::uint8_t* outBuffer, std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept;
ofsn_status_t close(
    const ofsn_context_t* auth, ofsn_server_session_t* session,
    const std::uint8_t* code, std::uint64_t codeLength,
    const std::uint8_t* reason, std::uint64_t reasonLength) noexcept;
ofsn_status_t listenerDispose(ofsn_server_listener_t* listener) noexcept;
ofsn_status_t sessionDispose(ofsn_server_session_t* session) noexcept;

// 可信宿主按监听器注册只读字节或受控静态托管根目录，公开请求只携带逻辑配置名与 URL 路径。
struct StaticResource final {
  NetworkHeaderWire key;
  NetworkBytesWire bytes;
};
ofsn_status_t registerStaticResource(ofsn_server_listener_t* listener, StaticResource resource) noexcept;
ofsn_status_t registerStaticProfileRoot(
    ofsn_server_listener_t* listener, const char* profileId, const char* rootDirectory) noexcept;
ofsn_status_t nextRequest(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* options, std::uint64_t optionsLength,
    std::uint8_t* outRequestInfo, std::uint64_t outRequestInfoCapacity,
    std::uint64_t* outRequestInfoLength, std::uint8_t* outPayload,
    std::uint64_t outPayloadCapacity, std::uint64_t* outPayloadLength) noexcept;
ofsn_status_t respond(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* response, std::uint64_t responseLength,
    const std::uint8_t* options, std::uint64_t optionsLength) noexcept;
ofsn_status_t serveStaticProfile(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* request, std::uint64_t requestLength) noexcept;
ofsn_status_t sendSseEvent(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* event, std::uint64_t eventLength,
    const std::uint8_t* options, std::uint64_t optionsLength) noexcept;
ofsn_status_t drain(
    const ofsn_context_t* context, ofsn_server_listener_t* listener,
    const std::uint8_t* timeout_ms, std::uint64_t timeout_ms_len) noexcept;

}  // namespace ofsl::network_server

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_SERVER_NETWORK_SERVER_CORE_H_

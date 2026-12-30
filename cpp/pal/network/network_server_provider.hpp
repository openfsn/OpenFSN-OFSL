// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_SERVER_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_SERVER_PROVIDER_HPP_

// Server Provider 封装本机 listener/session I/O，不承载业务路由。

#include "network_provider.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <vector>

namespace ofsl::network::pal {

enum class ServerProviderAddressFamily {
  IPv4,
  IPv6,
};

struct ServerProviderEndpoint final {
  ServerProviderAddressFamily family = ServerProviderAddressFamily::IPv4;
  std::string address;
  std::optional<std::uint32_t> scopeId;
  std::uint16_t port = 0;
};

struct ServerProviderSessionInfo final {
  ServerProviderEndpoint local;
  ServerProviderEndpoint peer;
  NetworkProviderIdentity provider;
};

// 协议解析属于统一单事件循环 Native Provider；Core 只消费已经规范化的事件。
enum class ServerProviderProtocol {
  TCP,
  HTTP,
  WebSocket,
  HTTP2,
  HTTP3,
  UDS,
};

enum class ServerProviderEventKind {
  HTTPRequest,
  WebSocketText,
  WebSocketBinary,
  Closed,
};

struct ServerProviderHeader final {
  std::string name;
  std::string value;
};

struct ServerProviderProtocolEvent final {
  ServerProviderEventKind kind = ServerProviderEventKind::Closed;
  std::string requestId;
  std::string method;
  std::string target;
  std::vector<ServerProviderHeader> headers;
  std::vector<std::byte> data;
};

struct ServerProviderHTTPResponse final {
  std::string requestId;
  std::uint16_t status = 200;
  std::vector<ServerProviderHeader> headers;
  std::vector<std::byte> data;
  bool end = true;
  bool eventStream = false;
};

struct NativeServerBridgeSession;
struct NativeServerBridgeListener;

class ServerOperationControl final {
public:
  void cancel() noexcept;
  [[nodiscard]] bool cancelled() const noexcept;

private:
  std::atomic<bool> cancelled_{false};
};

class NetworkServerProviderSession final {
public:
  NetworkServerProviderSession(std::uintptr_t nativeSocket,
                               ServerProviderEndpoint local,
                               ServerProviderEndpoint peer,
                               NetworkProviderIdentity identity);
  NetworkServerProviderSession(std::shared_ptr<NativeServerBridgeSession> bridge,
                               ServerProviderEndpoint local,
                               ServerProviderEndpoint peer,
                               NetworkProviderIdentity identity);
  NetworkServerProviderSession(const NetworkServerProviderSession&) = delete;
  NetworkServerProviderSession& operator=(const NetworkServerProviderSession&) = delete;
  ~NetworkServerProviderSession() noexcept;

  [[nodiscard]] std::vector<std::byte> readSome(
      std::uint32_t maxBytes,
      std::uint32_t timeoutMs,
      const ServerOperationControl* control = nullptr);
  void writeAll(std::span<const std::byte> data,
                std::uint32_t timeoutMs,
                const ServerOperationControl* control = nullptr);
  [[nodiscard]] bool ownsProtocolParsing() const noexcept;
  [[nodiscard]] ServerProviderProtocolEvent readProtocolEvent(
      std::uint32_t maxBytes,
      std::uint32_t timeoutMs,
      const ServerOperationControl* control = nullptr);
  void writeHTTPResponse(ServerProviderHTTPResponse response,
                         std::uint32_t timeoutMs,
                         const ServerOperationControl* control = nullptr);
  void writeWebSocket(bool text,
                      std::span<const std::byte> data,
                      std::uint32_t timeoutMs,
                      const ServerOperationControl* control = nullptr);
  void closeWebSocket(std::span<const std::byte> payload) noexcept;
  [[nodiscard]] ServerProviderSessionInfo info() const;
  void interruptPending() noexcept;
  void releaseKeepAlive() noexcept;
  void shutdownTransport() noexcept;
  [[nodiscard]] ServerProviderProtocol negotiatedProtocol() const noexcept;
  void dispose() noexcept;

private:
  struct Impl;
  void assertActive() const;

  std::unique_ptr<Impl> impl_;
  ServerProviderEndpoint local_;
  ServerProviderEndpoint peer_;
  NetworkProviderIdentity identity_;
};

class NetworkServerProviderListener final {
public:
  NetworkServerProviderListener(std::unique_ptr<NetworkUnitProvider> provider,
                                std::uintptr_t nativeSocket,
                                ServerProviderEndpoint endpoint);
  NetworkServerProviderListener(std::unique_ptr<NetworkUnitProvider> provider,
                                std::shared_ptr<NativeServerBridgeListener> bridge,
                                ServerProviderEndpoint endpoint);
  NetworkServerProviderListener(const NetworkServerProviderListener&) = delete;
  NetworkServerProviderListener& operator=(const NetworkServerProviderListener&) = delete;
  ~NetworkServerProviderListener() noexcept;

  [[nodiscard]] std::unique_ptr<NetworkServerProviderSession> accept(
      std::uint32_t timeoutMs,
      const ServerOperationControl* control = nullptr);
  [[nodiscard]] ServerProviderEndpoint endpoint() const;
  [[nodiscard]] NetworkProviderIdentity identity() const;
  void drain(std::uint32_t timeoutMs);
  void dispose() noexcept;

private:
  struct Impl;
  void assertActive() const;

  std::unique_ptr<NetworkUnitProvider> provider_;
  std::unique_ptr<Impl> impl_;
  ServerProviderEndpoint endpoint_;
};

struct ServerProviderTLSOptions final {
  bool terminate = false;
  std::optional<std::string> certificateRef;
  std::optional<std::string> privateKeyRef;
  std::optional<std::string> clientTrustRef;
  bool requireClientCert = false;
  std::vector<std::string> alpnProtocols;
  bool enableHttp2 = false;
  bool enableHttp3 = false;
};

struct ServerProviderLimits final {
  std::uint32_t maxSessions = static_cast<std::uint32_t>(OFSN_LIMIT_SERVER_MAX_SESSIONS_DEFAULT);
  std::uint64_t maxFrameBytes = 16777216ULL;
  std::uint32_t idleTimeoutMs = 300000U;
  std::uint32_t acceptTimeoutMs = 30000U;
  std::uint32_t headerTimeoutMs = 15000U;
  std::uint32_t bodyTimeoutMs = 30000U;
  std::uint32_t keepAliveTimeoutMs = 60000U;
  std::uint32_t maxRequestsPerConnection = 1000U;
  std::uint32_t maxHeaderBytes = 65536U;
  std::uint64_t maxBodyBytes = 16777216ULL;
  std::vector<std::string> allowedOrigins;
  bool requireOrigin = false;
  bool enableQuicRetry = true;
};

struct ServerProviderStaticAsset final {
  std::vector<std::byte> bytes;
};

// 宿主静态托管根目录注册接口：只接受可信宿主根目录，公开面只传递逻辑 profileId 与相对路径。
void registerHostStaticProfileRoot(std::string profileId, std::string rootDirectory);
void unregisterHostStaticProfileRoot(std::string_view profileId) noexcept;
[[nodiscard]] std::string canonicalizeHostStaticProfileRoot(std::string_view rootDirectory);
[[nodiscard]] ServerProviderStaticAsset readStaticProfileAssetFromRoot(
    std::string_view canonicalRoot,
    std::string_view requestPath,
    std::size_t maxBytes);
[[nodiscard]] ServerProviderStaticAsset readHostStaticProfileAsset(
    std::string_view profileId,
    std::string_view requestPath,
    std::size_t maxBytes);

[[nodiscard]] std::unique_ptr<NetworkServerProviderListener> listenNativeServer(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested,
    const ServerProviderEndpoint& endpoint,
    std::uint32_t backlog,
    ServerProviderProtocol protocol = ServerProviderProtocol::TCP,
    std::uint64_t maximumFrameBytes = 16777216U,
    std::uint32_t idleTimeoutMs = 300000U,
    ServerProviderTLSOptions tls = {},
    std::optional<std::string> udsPath = std::nullopt,
    ServerProviderLimits limits = {});

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_SERVER_PROVIDER_HPP_

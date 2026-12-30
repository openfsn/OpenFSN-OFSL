// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_UNIFIED_SERVER_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_UNIFIED_SERVER_INTERNAL_HPP_

// 统一单事件循环 Network Server PAL 内部数据结构、状态机、计时器与跨文件协同声明。

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#ifdef X509_NAME
#undef X509_NAME
#endif
#ifdef X509_CERT_PAIR
#undef X509_CERT_PAIR
#endif
#ifdef PKCS7_SIGNER_INFO
#undef PKCS7_SIGNER_INFO
#endif
#ifdef PKCS7_ISSUER_AND_SERIAL
#undef PKCS7_ISSUER_AND_SERIAL
#endif
#ifdef OCSP_REQUEST
#undef OCSP_REQUEST
#endif
#ifdef OCSP_RESPONSE
#undef OCSP_RESPONSE
#endif
#endif

#include "network_server_provider.hpp"
#include "network_native_runtime.hpp"
#include "network_operation_deadline.hpp"
#include "network_tls_helpers.hpp"
#include "network_tls_material.hpp"
#include "network_unified_server_test_access.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <llhttp.h>
#include <nghttp2/nghttp2.h>
#include <nghttp3/nghttp3.h>
#include <ngtcp2/ngtcp2.h>
#include <ngtcp2/ngtcp2_crypto.h>
#include <ngtcp2/ngtcp2_crypto_boringssl.h>
#include <openssl/ssl.h>
#include <uv.h>

#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace ofsl::network::pal::unified_detail {

inline constexpr std::uint32_t kWorkerResponseTimeoutMs = 30000U;
inline constexpr std::uint32_t kMaxConcurrentSseStreams = 256U;
inline constexpr std::size_t kMaximumSseEventBytes = 1024U * 1024U;
inline constexpr std::size_t kMaximumQueuedWebSocketEvents = 64U;
inline constexpr std::size_t kMaximumQueuedTcpReads = 64U;
inline constexpr std::size_t kQuicServerScidLen = 16U;

struct UnifiedListenerState;
struct UnifiedSessionState;
struct H2ConnState;
struct H3ConnState;

inline std::atomic<NativeUnifiedServerTestHook> gTestHook{nullptr};

inline void invokeTestHook(int phase) noexcept {
  const auto hook = gTestHook.load(std::memory_order_acquire);
  if (hook != nullptr) hook(phase);
}

[[nodiscard]] inline bool waitCancelled(const ServerOperationControl* control) noexcept {
  return control != nullptr && control->cancelled();
}

[[nodiscard]] std::string lowerAsciiStr(std::string_view value);
[[nodiscard]] bool headerNameIsFraming(std::string_view name) noexcept;
[[nodiscard]] bool isSseManagedHeader(std::string_view name) noexcept;
[[nodiscard]] bool isValidHeaderName(std::string_view name) noexcept;
[[nodiscard]] bool isValidHeaderValue(std::string_view value) noexcept;
[[nodiscard]] std::string nextGeneratedRequestId();
[[nodiscard]] std::uint64_t nowNanoseconds() noexcept;

[[noreturn]] void throwLibuvError(int status, const char* operation);
[[nodiscard]] ServerProviderEndpoint endpointFromSockaddr(const sockaddr* value, int length);
void validateServerEndpointScope(const ServerProviderEndpoint& endpoint);

struct UnifiedTcpOrPipeHandle final {
  bool isPipe = false;
  union {
    uv_tcp_t tcp;
    uv_pipe_t pipe;
  };
  bool initialized = false;
  bool closing = false;
  bool readActive = false;

  UnifiedTcpOrPipeHandle() noexcept { tcp = {}; }
  uv_stream_t* stream() noexcept {
    return isPipe ? reinterpret_cast<uv_stream_t*>(&pipe) : reinterpret_cast<uv_stream_t*>(&tcp);
  }
  uv_handle_t* handle() noexcept {
    return isPipe ? reinterpret_cast<uv_handle_t*>(&pipe) : reinterpret_cast<uv_handle_t*>(&tcp);
  }
};

enum class SessionMode {
  RawStream,
  Http1,
  WebSocket,
  Http2Stream,
  Http3Stream,
};

enum class StreamTransportKind {
  None,
  RawTcpOrPipe,
  Http2Conn,
  Http3Conn,
};

enum class TimeoutPhase {
  None,
  TlsHandshake,
  HttpHeader,
  HttpBody,
  HttpResponseWait,
  SseIdle,
  KeepAliveIdle,
};

// 单个连接/流桥接会话：TCP、UDS、HTTP/1.1、WebSocket 与 H2/H3 流交付面共用此对象。
struct UnifiedSessionState final : std::enable_shared_from_this<UnifiedSessionState> {
  explicit UnifiedSessionState(SessionMode m) : mode(m) {}
  ~UnifiedSessionState() noexcept;

  SessionMode mode;
  std::weak_ptr<UnifiedListenerState> listener;
  std::shared_ptr<UnifiedListenerState> tcpListenerOwner;
  ServerProviderEndpoint local;
  ServerProviderEndpoint peer;
  ServerProviderProtocol effectiveProtocol = ServerProviderProtocol::TCP;

  // 底层 libuv 流与可选 TLS 生物对（RawStream/Http1/WebSocket 自持；H2/H3 由父连接持有）。
  std::unique_ptr<UnifiedTcpOrPipeHandle> transport;
  bool overLimitRejectOnly = false;
  SSL* ssl = nullptr;
  BIO* rbio = nullptr;
  BIO* wbio = nullptr;
  bool tlsEnabled = false;
  bool tlsHandshakeDone = false;
  bool tlsShutdownSent = false;

  // HTTP/1.1 llhttp 解析上下文与缓冲。
  llhttp_t parser{};
  llhttp_settings_t parserSettings{};
  bool parserInitialized = false;
  std::string currentHeaderField;
  std::string currentHeaderValue;
  bool parsingHeaderField = false;
  std::size_t accumulatedHeaderBytes = 0U;
  std::uint64_t accumulatedBodyBytes = 0U;
  std::uint64_t httpBodyDeadlineMs = 0ULL;
  std::uint32_t requestsOnConnection = 0U;
  ServerProviderProtocolEvent buildingRequest{};
  bool headersCompleted = false;
  bool requestOverflowed = false;
  bool errorResponsePending = false;
  std::string lastOriginHeader;
  bool clientWantsClose = false;
  std::string pendingMethod;
  std::deque<std::string> pendingMethods;
  std::string pendingOrigin;
  std::deque<std::string> pendingOrigins;

  // WebSocket 帧解析上下文。
  std::vector<std::uint8_t> wsRxBuf;
  std::optional<std::uint8_t> wsFragOpcode;
  std::vector<std::byte> wsFragBuffer;
  std::size_t wsFragFrameCount = 0U;

  // HTTP/2 与 HTTP/3 多路复用父连接与流编号（仅 Http2Stream / Http3Stream 模式非空）。
  std::shared_ptr<H2ConnState> h2Conn;
  std::int32_t h2StreamId = -1;
  std::shared_ptr<H3ConnState> h3Conn;
  std::int64_t h3StreamId = -1;

  // 协议阶段预算定时器（只由 libuv loop 线程操作与关闭）。
  uv_timer_t phaseTimer{};
  bool phaseTimerInitialized = false;
  bool phaseTimerClosing = false;
  TimeoutPhase timerPhase = TimeoutPhase::None;

  // 跨线程同步状态（loop 线程与 Core 消费线程共享）。
  std::mutex mutex;
  std::condition_variable changed;
  std::deque<ServerProviderProtocolEvent> events;
  std::deque<std::vector<std::byte>> tcpRxChunks;
  bool eof = false;
  bool tcpReadOverflow = false;
  bool readOperationActive = false;
  bool pendingOperationCancelled = false;
  bool accepted = false;
  bool queuedInPending = false;
  bool capacityReserved = false;
  std::atomic<bool> disposed{false};
  bool closedByApp = false;
  std::atomic<bool> transportClosed{false};
  std::uint64_t generation = 0U;

  // HTTP/SSE 响应状态。
  std::optional<std::string> activeRequestId;
  bool responseInFlight = false;
  bool sseActive = false;
  bool sseHeadersSent = false;
  bool sseStreamReserved = false;
  bool sseTerminalDone = false;
  bool sseFailed = false;
  bool sseHook9Dispatched = false;
  bool sseAdditionalWriteAttempted = false;
  std::size_t sseChunkPending = 0U;
  std::vector<std::byte> preUpgradeBytes;
};

struct UnifiedListenerState final : std::enable_shared_from_this<UnifiedListenerState> {
  UnifiedListenerState(
      ServerProviderProtocol proto,
      ServerProviderEndpoint bound,
      ServerProviderLimits lim,
      ServerProviderTLSOptions tlsOpts,
      std::optional<std::string> uds)
      : protocol(proto),
        endpoint(std::move(bound)),
        limits(lim),
        tls(std::move(tlsOpts)),
        udsPath(std::move(uds)) {}

  ~UnifiedListenerState() noexcept;

  ServerProviderProtocol protocol;
  ServerProviderEndpoint endpoint;
  ServerProviderLimits limits;
  ServerProviderTLSOptions tls;
  std::optional<std::string> udsPath;
  NetworkProviderIdentity providerIdentity{};

  std::unique_ptr<NetworkNativeRuntime::Lease> runtime;
  uv_loop_t* loop = nullptr;

  // 主监听句柄：TCP 或 UDS Pipe，以及同端口可选 UDP（HTTP/3）。
  std::unique_ptr<UnifiedTcpOrPipeHandle> streamListener;
  uv_udp_t* udpListener = nullptr;
  bool udpInitialized = false;
  bool udpClosing = false;

  // TLS 上下文（在 listen 阶段已从内存材料配置完毕并立即清零材料副本）。
  SSL_CTX* tcpSslCtx = nullptr;
  SSL_CTX* quicSslCtx = nullptr;
  std::vector<std::string> configuredAlpn;
  std::array<std::uint8_t, 32> retrySecret{};
  sockaddr_storage quicLocalAddr{};
  int quicLocalAddrLen = 0;

  // H3 活跃连接索引（只由 libuv loop 线程访问）。
  std::unordered_map<std::string, std::shared_ptr<H3ConnState>> quicCidMap;
  std::unordered_map<std::string, std::shared_ptr<H3ConnState>> quicInitialDcidMap;
  std::vector<std::shared_ptr<H3ConnState>> h3Conns;
  std::vector<std::shared_ptr<H2ConnState>> h2Conns;

  std::atomic<bool> stopping{false};
  std::atomic<bool> draining{false};
  std::atomic<bool> acceptStopped{false};

  std::mutex mutex;
  std::condition_variable changed;
  std::deque<std::shared_ptr<UnifiedSessionState>> pending;
  std::unordered_set<UnifiedSessionState*> reservedSessions;
  std::unordered_map<UnifiedSessionState*, std::shared_ptr<UnifiedSessionState>> liveSessions;
  std::unordered_map<UnifiedSessionState*, std::shared_ptr<UnifiedSessionState>> rejectingSessions;
  std::size_t activeMultiplexedConns = 0U;
  std::size_t inFlightStreams = 0U;
  std::uint32_t activeSseStreams = 0U;

  // 正在关闭的异步句柄计数与 test hook 线程等待保护。
  std::mutex cleanupMutex;
  std::condition_variable cleanupChanged;
  std::size_t pendingLoopHandles = 0U;
  std::size_t pendingHookWorkers = 0U;

  [[nodiscard]] std::size_t activeCapacityCountLocked() const noexcept {
    return reservedSessions.size() + activeMultiplexedConns;
  }

  [[nodiscard]] bool enqueue(const std::shared_ptr<UnifiedSessionState>& session);
  void releaseCapacity(UnifiedSessionState* session) noexcept;
  void releaseSseReservation(UnifiedSessionState& session) noexcept;
  [[nodiscard]] std::shared_ptr<UnifiedSessionState> dequeue(
      std::uint32_t timeoutMs,
      const ServerOperationControl* control);
  void drainAndStop(std::uint32_t timeoutMs) noexcept;
  void stopAllNow(bool forceCloseAccepted = true) noexcept;
};

// 从 unified_server_provider.cpp / unified_server_session.cpp 提供的共享传输与资源工具。
void closeHandleWithKeepAliveOnLoop(
    const std::shared_ptr<UnifiedListenerState>& listener,
    uv_handle_t* handle,
    std::shared_ptr<void> keepAlive,
    std::function<void()> afterClose = {}) noexcept;
void closeHandleOnLoop(
    const std::shared_ptr<UnifiedListenerState>& listener,
    uv_handle_t* handle,
    std::function<void()> afterClose) noexcept;
void resumeSessionReadOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept;
void writeRawStreamOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    std::vector<std::uint8_t> bytes,
    std::function<void(int)> onDone = {});
void writeSessionEncryptedOrRawOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    std::span<const std::byte> plainBytes,
    std::function<void(int)> onDone = {});
void flushSslWbioOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept;
void closeSessionTransportOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    bool notifyClosedEvent = true) noexcept;
void shutdownSessionTransportOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session) noexcept;
void armSessionTimerOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    TimeoutPhase phase,
    std::uint32_t timeoutMs) noexcept;
void cancelSessionTimerOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept;
void spawnHookWorker(
    const std::shared_ptr<UnifiedListenerState>& listener,
    std::function<void()> task) noexcept;
[[nodiscard]] std::string buildCorsHeadersText(std::string_view origin);
[[nodiscard]] std::string buildAltSvcHeaderValue(const UnifiedListenerState& listener);
void sendSimpleHttpErrorAndCloseOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    int status,
    std::string_view reason,
    std::string_view origin);

// HTTP/1.1 + WebSocket 模块（network_unified_server_http1_ws.cpp）。
void initHttp1SessionOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept;
void initWebSocketSessionOnLoop(const std::shared_ptr<UnifiedSessionState>& session) noexcept;
void feedWebSocketFramesOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    const std::uint8_t* data,
    std::size_t len) noexcept;
void feedHttp1OrWsPlainBytesOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    const std::uint8_t* data,
    std::size_t len) noexcept;
void sendHttp1ResponseOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    ServerProviderHTTPResponse response,
    std::string method,
    bool addAltSvc,
    std::uint16_t altSvcPort,
    std::function<void(int)> onDone) noexcept;
void sendWebSocketFrameOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    std::uint8_t opcode,
    std::vector<std::byte> payload,
    std::function<void(int)> onDone) noexcept;
void handleHttp1SessionTimeoutOnLoop(
    const std::shared_ptr<UnifiedSessionState>& session,
    TimeoutPhase phase) noexcept;
void notifySseFailureOnLoop(
    const std::shared_ptr<UnifiedListenerState>& listener,
    const std::shared_ptr<UnifiedSessionState>& session,
    bool fireHook12) noexcept;

// HTTP/2 模块（network_unified_server_h2.cpp）。
void startHttp2SessionOnLoop(
    const std::shared_ptr<UnifiedSessionState>& transportSession,
    const std::uint8_t* initialPlain,
    std::size_t initialLen) noexcept;
void feedHttp2PlainBytesOnLoop(
    const std::shared_ptr<H2ConnState>& conn,
    const std::uint8_t* data,
    std::size_t len) noexcept;
void closeH2ConnectionOnLoop(const std::shared_ptr<H2ConnState>& conn) noexcept;
void drainIdleH2ConnectionsOnLoop(const std::shared_ptr<UnifiedListenerState>& listener) noexcept;
void sendHttp2ResponseOnLoop(
    const std::shared_ptr<UnifiedSessionState>& streamSession,
    ServerProviderHTTPResponse response,
    std::string method,
    bool addAltSvc,
    std::uint16_t altSvcPort,
    std::function<void(int)> onDone) noexcept;

// HTTP/3 模块（network_unified_server_h3.cpp）。
void handleQuicUdpDatagramOnLoop(
    const std::shared_ptr<UnifiedListenerState>& listener,
    const sockaddr* remoteAddr,
    int remoteLen,
    const std::uint8_t* data,
    std::size_t len) noexcept;
void closeAllH3ConnectionsOnLoop(const std::shared_ptr<UnifiedListenerState>& listener) noexcept;
void drainIdleH3ConnectionsOnLoop(const std::shared_ptr<UnifiedListenerState>& listener) noexcept;
void sendHttp3ResponseOnLoop(
    const std::shared_ptr<UnifiedSessionState>& streamSession,
    ServerProviderHTTPResponse response,
    std::string method,
    std::function<void(int)> onDone) noexcept;
void shutdownH3StreamOnLoop(const std::shared_ptr<UnifiedSessionState>& streamSession) noexcept;
void shutdownH2OrH3StreamOnLoop(const std::shared_ptr<UnifiedSessionState>& streamSession) noexcept;

}  // namespace ofsl::network::pal::unified_detail

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_UNIFIED_SERVER_INTERNAL_HPP_

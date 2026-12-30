// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_QUIC_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_QUIC_INTERNAL_HPP_

// network_quic PAL 内部共享状态、ngtcp2/libuv/AWS-LC 协同结构与辅助声明。

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#endif

#include "network_quic_provider.hpp"
#include "network_native_runtime.hpp"
#include "network_tls_helpers.hpp"
#include "network_tls_material.hpp"

#include <ngtcp2/ngtcp2.h>
#include <ngtcp2/ngtcp2_crypto.h>
#include <ngtcp2/ngtcp2_crypto_boringssl.h>
#include <openssl/rand.h>
#include <openssl/ssl.h>
#include <uv.h>

#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::network::pal {

template <typename HandleT, typename OwnerT>
struct QuicUvHandleBox final {
  HandleT handle{};
  std::weak_ptr<OwnerT> owner;
};

struct QuicStreamState final {
  std::int64_t streamId = -1;
  bool bidirectional = true;
  bool localInitiated = true;
  std::mutex mutex;
  std::condition_variable cv;
  std::deque<std::uint8_t> rxBuf;
  bool remoteFin = false;
  bool rxClosed = false;
  std::vector<std::uint8_t> txBuf;
  std::size_t txSentOffset = 0;
  std::uint64_t txBaseStreamOffset = 0;
  bool txFinQueued = false;
  bool txFinSent = false;
  bool txClosed = false;
  bool disposed = false;
};

struct QuicConnState final : std::enable_shared_from_this<QuicConnState> {
  QuicConnState() : runtime(networkNativeRuntime().acquire()) {}
  ~QuicConnState() noexcept;

  NetworkNativeRuntime::Lease runtime;
  uv_loop_t* loop = nullptr;
  bool isServer = false;
  bool ownsUdp = false;
  QuicUvHandleBox<uv_udp_t, QuicConnState>* udpBox = nullptr;
  QuicUvHandleBox<uv_timer_t, QuicConnState>* timerBox = nullptr;
  std::weak_ptr<QuicListenerState> listenerWeak;
  std::shared_ptr<const std::vector<std::string>> listenerAlpnRef;

  SSL_CTX* ownedSslCtx = nullptr;
  SSL* ssl = nullptr;
  ngtcp2_conn* conn = nullptr;
  ngtcp2_crypto_conn_ref connRef{};
  ngtcp2_ccerr lastError{};
  std::vector<ngtcp2_cid> registeredCids;
  std::optional<ngtcp2_cid> initialClientDcid;
  std::vector<std::uint8_t> alpnWire;

  sockaddr_storage localAddr{};
  int localAddrLen = 0;
  sockaddr_storage remoteAddr{};
  int remoteAddrLen = 0;

  std::optional<std::string> pinnedCertSha256Hex;
  std::optional<std::string> pinnedSpkiSha256Base64;
  bool addressValidated = false;
  bool peerAuthenticated = false;
  std::optional<std::string> peerCertSha256Hex;
  std::optional<std::string> peerSpkiSha256Base64;
  std::string negotiatedAlpn;
  std::uint32_t maxDatagramPayloadBytes = 0;
  std::uint64_t nextDatagramId = 1;
  NetworkProviderIdentity providerIdentity{};

  mutable std::mutex mutex;
  std::condition_variable cv;
  bool handshakeDone = false;
  bool handshakeConfirmed = false;
  bool acceptedPushed = false;
  std::atomic<bool> closed{false};
  std::atomic<bool> disposed{false};
  ofsn_status_t terminalStatus = OFSN_OK;
  std::string terminalDetail;
  std::map<std::int64_t, std::shared_ptr<QuicStreamState>> streams;
  std::deque<std::shared_ptr<QuicStreamState>> incomingStreams;
  std::deque<std::vector<std::uint8_t>> rxDatagrams;
  std::size_t rxDatagramBytes = 0;
  std::deque<std::vector<std::uint8_t>> txDatagrams;

  std::mutex closeMutex;
  std::condition_variable closeCv;
  std::uint32_t pendingCloseHandles = 0;
  std::shared_ptr<QuicConnState> closeSelfKeepAlive;
};

struct QuicListenerState final : std::enable_shared_from_this<QuicListenerState> {
  QuicListenerState() : runtime(networkNativeRuntime().acquire()) {}
  ~QuicListenerState() noexcept;

  NetworkNativeRuntime::Lease runtime;
  uv_loop_t* loop = nullptr;
  QuicUvHandleBox<uv_udp_t, QuicListenerState>* udpBox = nullptr;
  SSL_CTX* sslCtx = nullptr;
  std::shared_ptr<const std::vector<std::string>> alpnProtocols;
  bool enableAddressValidation = false;
  std::uint32_t idleTimeoutMs = 30000;
  std::uint32_t maxConnections = 1024;
  std::uint32_t maxDatagramFrameSize = 1200;
  std::array<std::uint8_t, 32> retrySecret{};
  sockaddr_storage localAddr{};
  int localAddrLen = 0;
  NetworkProviderIdentity providerIdentity{};

  std::map<std::string, std::shared_ptr<QuicConnState>> cidMap;
  std::map<std::string, std::shared_ptr<QuicConnState>> initialDcidMap;
  std::vector<std::shared_ptr<QuicConnState>> activeConns;

  mutable std::mutex mutex;
  std::condition_variable cv;
  std::deque<std::shared_ptr<QuicConnState>> acceptedQueue;
  std::atomic<bool> disposed{false};

  std::mutex closeMutex;
  std::condition_variable closeCv;
  std::uint32_t pendingCloseHandles = 0;
  std::shared_ptr<QuicListenerState> closeSelfKeepAlive;
};

namespace quic_detail {

inline constexpr std::size_t kQuicServerScidLen = 18U;
inline constexpr std::size_t kMaxQuicQueuedDatagrams = 256U;
inline constexpr std::size_t kMaxQuicRxDatagramTotalBytes = 1024U * 1024U;

[[nodiscard]] ngtcp2_tstamp nowNanoseconds() noexcept;
[[nodiscard]] std::string cidKey(const ngtcp2_cid& cid);
[[nodiscard]] std::string cidKey(const std::uint8_t* data, std::size_t len);
void toSockaddr(const QuicEndpoint& endpoint, sockaddr_storage& out, int& outLen);
[[nodiscard]] QuicEndpoint fromSockaddr(const sockaddr* addr);
[[nodiscard]] ngtcp2_callbacks makeNgtcp2Callbacks(bool isServer) noexcept;

void sendUdpPacketOnLoop(
    uv_udp_t& udp,
    const sockaddr* remoteAddr,
    std::vector<std::uint8_t> payload) noexcept;

void sendPacketForConnOnLoop(
    QuicConnState& state,
    const sockaddr* remoteAddr,
    std::vector<std::uint8_t> payload) noexcept;

void flushWritesOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept;
void handleConnReadErrorOnLoop(
    const std::shared_ptr<QuicConnState>& state,
    int ngtcp2Err) noexcept;
void sendConnectionCloseOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept;
void beginCloseConnHandlesOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept;
void closeConnHandlesAndWait(QuicConnState& state) noexcept;
void closeListenerHandlesAndWait(QuicListenerState& listener) noexcept;
void failAllConnWaiters(
    QuicConnState& state,
    ofsn_status_t status,
    std::string_view detail) noexcept;
void unregisterConnFromListenerOnLoop(const std::shared_ptr<QuicConnState>& state) noexcept;

}  // namespace quic_detail

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_QUIC_INTERNAL_HPP_

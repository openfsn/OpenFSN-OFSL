// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_TLS_NETWORK_TLS_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_TLS_NETWORK_TLS_INTERNAL_HPP_

// network_tls 内部共享契约：SSRF/IP 解析、平台 socket 传输与会话表声明。

#include "network_tls_core.h"

#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_security_limits.h"

#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <mutex>

#if !defined(__EMSCRIPTEN__)
#include "../../pal/network/network_tls_socket.hpp"
namespace ofsl::network::pal {
#ifndef OPENFSN_OFSL_NETWORK_TLS_SESSION_INFO_SNAPSHOT_DEFINED_
#define OPENFSN_OFSL_NETWORK_TLS_SESSION_INFO_SNAPSHOT_DEFINED_
struct NetworkTLSSessionInfoSnapshot final {
  char protocolVersion[64]{};
  char cipherSuite[128]{};
  char negotiatedAlpn[256]{};
  char peerCertSha256Hex[65]{};
};
#endif
[[nodiscard]] std::unique_ptr<NetworkTLSSocket> connectNetworkTlsSocketWithPinList(
    NetworkTLSRawTransport transport,
    const NetworkTLSClientOptions& options,
    const char* const* pinnedSha256Items,
    std::size_t pinnedSha256Count,
    std::uint32_t timeoutMs,
    NetworkTLSSessionInfoSnapshot* outSessionInfo,
    NetworkTLSOperationCheck operationCheck = nullptr,
    void* operationContext = nullptr);
}  // namespace ofsl::network::pal
#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <netinet/in.h>
#include <sys/socket.h>
#endif
#endif

namespace ofsl::network_tls {

ofsn_status_t generatedCanonicalDecodeTlsConnectOptions(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    TlsConnectOptions* output) noexcept;

ofsn_status_t generatedCanonicalEncodeTlsSessionInfo(
    const TlsSessionInfo& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t generatedCanonicalDecodeValidateRedirectTargetBlockedCidrs(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>* output) noexcept;

namespace detail {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

inline constexpr std::uint32_t kDefaultTimeoutMs = 30000U;
inline constexpr std::uint32_t kHardMaxTimeoutMs = 300000U;
inline constexpr std::uint64_t kMaxTlsIoBytes = OFSN_LIMIT_HTTP_MAX_BODY_BYTES_HARD_MAX;
inline constexpr std::size_t kMaxStartTlsBannerBytes = 8192U;
inline constexpr std::size_t kMaxBlockedCidrs = 4096U;
inline constexpr std::size_t kMaxPinnedEntries = 32U;
inline constexpr std::size_t kMaxAlpnEntries = 16U;
inline constexpr std::size_t kMaxCaBundleBytes = 1024U * 1024U;
inline constexpr std::size_t kMaxSessions = static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT);

struct ParsedIp final {
  std::uint32_t version = 0U;
  std::array<std::uint8_t, 16> bytes{};
};

struct ParsedCidr final {
  ParsedIp ip{};
  std::uint32_t prefixLength = 0U;
};

[[nodiscard]] char toLowerAscii(char ch) noexcept;
[[nodiscard]] int hexVal(char ch) noexcept;
[[nodiscard]] bool parseStrictIpv4(const char* text, std::size_t len, std::uint8_t out[4]) noexcept;
[[nodiscard]] bool parseStrictIpv6(const char* text, std::size_t len, std::uint8_t out[16]) noexcept;
[[nodiscard]] bool parseStrictIp(const char* text, std::size_t len, ParsedIp* out) noexcept;
[[nodiscard]] bool parseStrictCidrRule(const char* text, std::size_t len, ParsedCidr* out) noexcept;
[[nodiscard]] bool isPrivateOrReservedIpParsed(const ParsedIp& ip) noexcept;
[[nodiscard]] bool matchesBlockedCidrs(const ParsedIp& ip, const ValueStorage<ParsedCidr>& rules) noexcept;
[[nodiscard]] bool isWhatwgIpv4NumericLiteral(const char* host, std::size_t len) noexcept;
[[nodiscard]] bool isValidDnsHostnameLocal(const char* host, std::size_t len) noexcept;
[[nodiscard]] bool isLocalOrMetadataHostname(const char* host, std::size_t len) noexcept;
[[nodiscard]] bool parseBlockedCidrList(
    const ValueStorage<TextStorage>& rawRules,
    ValueStorage<ParsedCidr>* out) noexcept;

#if !defined(__EMSCRIPTEN__)

#if defined(_WIN32)
using NativeSocket = SOCKET;
inline constexpr NativeSocket kInvalidNativeSocket = INVALID_SOCKET;
#else
using NativeSocket = int;
inline constexpr NativeSocket kInvalidNativeSocket = -1;
#endif

struct SocketTransportState final {
  NativeSocket sock = kInvalidNativeSocket;
  std::atomic<bool> timedOut{false};
  std::atomic<bool> ioFailed{false};
};

struct TlsSessionRecord final {
  std::mutex ioMutex;
  std::unique_ptr<SocketTransportState> transportState;
  std::unique_ptr<ofsl::network::pal::NetworkTLSSocket> tlsSocket;
  TlsConnectOptions savedOptions;
  TextStorage peerIp;
  TextStorage negotiatedProtocolVersion;
  TextStorage negotiatedCipherSuite;
  TextStorage peerCertSha256Hex;
  TextStorage negotiatedAlpn;
  ByteStorage plaintextPending;
  bool tlsActive = false;
  bool startTlsUpgraded = false;
  bool closed = false;

  void closeResources() noexcept;
  ~TlsSessionRecord() noexcept;
};

void ensureWinsockInitialized() noexcept;
void closeNativeSocket(NativeSocket s) noexcept;
[[nodiscard]] bool setSocketNonBlocking(NativeSocket s) noexcept;
[[nodiscard]] int pollSocket(NativeSocket s, short events, int timeoutMs) noexcept;
[[nodiscard]] bool lastErrorWouldBlock() noexcept;
[[nodiscard]] bool sockaddrToParsedIp(const sockaddr* sa, ParsedIp* out, TextStorage* outText);

[[nodiscard]] std::size_t rawTransportReadSomeBytes(
    SocketTransportState* st,
    std::byte* outputData,
    std::size_t outputSize,
    std::uint32_t timeoutMs,
    ofsl::network::pal::NetworkTLSOperationCheck check,
    void* opCtx);

void rawTransportWriteAllBytes(
    SocketTransportState* st,
    const std::byte* inputData,
    std::size_t inputSize,
    std::uint32_t timeoutMs,
    ofsl::network::pal::NetworkTLSOperationCheck check,
    void* opCtx);

[[nodiscard]] ofsn_status_t connectPinnedAddress(
    const sockaddr* sa,
    int saLen,
    std::uint32_t timeoutMs,
    NativeSocket* outSocket) noexcept;

[[nodiscard]] bool normalizeHexPin64(const TextStorage& pin, TextStorage* outLower);
[[nodiscard]] bool isValidBase64Pin44(const TextStorage& pin) noexcept;

[[nodiscard]] std::shared_ptr<TlsSessionRecord> lookupSession(ofsn_tls_session_t* handle) noexcept;
[[nodiscard]] ofsn_status_t insertSession(
    std::shared_ptr<TlsSessionRecord> record,
    ofsn_tls_session_t** outHandle);
[[nodiscard]] std::shared_ptr<TlsSessionRecord> removeSession(ofsn_tls_session_t* handle) noexcept;
void drainAllSessions(ValueStorage<std::shared_ptr<TlsSessionRecord>>* outSessions);
[[nodiscard]] std::shared_ptr<TlsSessionRecord> popNextSession() noexcept;

[[nodiscard]] ofsn_status_t performAwsLcHandshake(
    TlsSessionRecord& rec,
    const TextStorage& overrideServerName,
    std::uint32_t timeoutMs) noexcept;
[[nodiscard]] TlsSessionInfo buildSessionInfo(const TlsSessionRecord& rec);
[[nodiscard]] ofsn_status_t readStartTlsBanner(
    TlsSessionRecord& rec,
    const TextStorage& expectedPrefix,
    std::uint32_t timeoutMs) noexcept;

#endif  // !defined(__EMSCRIPTEN__)

}  // namespace detail
}  // namespace ofsl::network_tls

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_TLS_NETWORK_TLS_INTERNAL_HPP_

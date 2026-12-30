// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_HELPERS_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_HELPERS_HPP_

// AWS-LC 公共纯内存 TLS、mTLS、双 Pin、SSRF 拦截与 libcurl 回调辅助层。

#include "network_provider.hpp"
#include "network_tls_socket.hpp"

#ifdef _WIN32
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
#else
#include <sys/socket.h>
#endif

#include <openssl/ssl.h>
#include <openssl/x509.h>
#include <curl/curl.h>

#include <atomic>
#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network::pal {

// 判断字符串形式 IP 是否属于私网、环回、链路本地、保留或非 2000::/3 的 IPv6 地址（解析失败 fail-closed）。
[[nodiscard]] bool isPrivateOrReservedIp(const std::string& ip);

// 判断 sockaddr（IPv4/IPv6）是否属于私网、环回、保留或非 2000::/3 地址。
[[nodiscard]] bool isPrivateOrReservedSockaddr(const sockaddr* addr);

// 判断主机文本是否为合法 DNS 主机名（RFC 1035/1123，拒绝含 @、:、/、?、#、\、空白或控制字符）。
[[nodiscard]] bool isValidDnsHostname(std::string_view host) noexcept;

// 剥离 IPv6 字面量方括号与 %zoneId 后缀。
[[nodiscard]] std::string stripBracketsAndZone(std::string_view input);

// 判断主机文本是否为 IP 字面量（含带方括号的 IPv6）。
[[nodiscard]] bool isIpLiteralHost(std::string_view host);

// 从对端叶证书提取 DER SHA-256（小写 64 字符 hex）与 SPKI SHA-256（44 字符 Base64）。
[[nodiscard]] bool extractPeerCertDigests(
    const X509* cert,
    std::string& outCertSha256Hex,
    std::string& outSpkiSha256Base64);

// 使用 CRYPTO_memcmp 恒定时间核验叶证书 DER / SPKI 双 Pin；任一不匹配返回 OFSN_ERR_PERMISSION_DENIED。
[[nodiscard]] ofsn_status_t verifyPeerPins(
    const X509* cert,
    const std::optional<std::string>& pinnedCertSha256Hex,
    const std::optional<std::string>& pinnedSpkiSha256Base64) noexcept;

// 使用 CRYPTO_memcmp 恒定时间核验完整 Pin 集合（每项支持 64 字符 DER SHA-256 Hex 或 44 字符 SPKI SHA-256 Base64），命中任一即通过。
[[nodiscard]] ofsn_status_t verifyPeerPinList(
    const X509* cert,
    const std::vector<std::string>& pinnedSha256List) noexcept;

#if !defined(__EMSCRIPTEN__)
#ifndef OPENFSN_OFSL_NETWORK_TLS_SESSION_INFO_SNAPSHOT_DEFINED_
#define OPENFSN_OFSL_NETWORK_TLS_SESSION_INFO_SNAPSHOT_DEFINED_
// AWS-LC 握手后真实协商会话元数据（协议版本、密码套件、ALPN 与对端叶证书 SHA-256 指纹）。
struct NetworkTLSSessionInfoSnapshot final {
  char protocolVersion[64]{};
  char cipherSuite[128]{};
  char negotiatedAlpn[256]{};
  char peerCertSha256Hex[65]{};
};
#endif

// 执行 AWS-LC TLS 客户端连接：常时间核验完整 Pin 集合（命中任一即通过）并回填真实协商会话信息。
[[nodiscard]] std::unique_ptr<NetworkTLSSocket> connectNetworkTlsSocketWithPinList(
    NetworkTLSRawTransport transport,
    const NetworkTLSClientOptions& options,
    const char* const* pinnedSha256Items,
    std::size_t pinnedSha256Count,
    std::uint32_t timeoutMs,
    NetworkTLSSessionInfoSnapshot* outSessionInfo,
    NetworkTLSOperationCheck operationCheck = nullptr,
    void* operationContext = nullptr);
#endif

// 规范化并校验 64 字符 SHA-256 Hex Pin（不合法返回 std::nullopt）。
[[nodiscard]] std::optional<std::string> normalizeSha256HexPin(std::string_view pin);

// 校验 SPKI SHA-256 Base64 Pin 合法性（长度与 Base64 字母表校验）。
[[nodiscard]] bool isValidSha256Base64Pin(std::string_view pin) noexcept;

// 配置 TLS 基线：最低 TLS 1.2（优先 TLS 1.3）及按需开启对端证书校验。
void configureSslCtxTlsBaseline(SSL_CTX* ctx, bool verifyPeer);

// 将宿主默认信任库（Windows 系统 ROOT + 默认路径 / POSIX 默认路径）加载到 AWS-LC SSL_CTX。
void loadDefaultTrustStoreIntoCtx(SSL_CTX* ctx);

// 用纯内存信任束替换 SSL_CTX 的 X509_STORE（不改系统信任库）。
void configureSslCtxTrustBundle(SSL_CTX* ctx, std::span<const std::uint8_t> trustBytes);

// 在纯内存中加载证书链与私钥，执行 SSL_CTX_check_private_key 并清零私钥临时缓冲。
void configureSslCtxIdentity(
    SSL_CTX* ctx,
    std::span<const std::uint8_t> certBytes,
    std::span<const std::uint8_t> keyBytes);

// 配置服务端 mTLS 客户端证书校验（可选 clientTrustBytes 与 requireClientCert）。
void configureSslCtxClientAuth(
    SSL_CTX* ctx,
    std::span<const std::uint8_t> clientTrustBytes,
    bool requireClientCert);

// 将 ALPN 协议列表编码为 TLS 线格式（1 字节长度前缀串联）；非法协议抛出 OFSN_ERR_INVALID_ARG。
[[nodiscard]] std::vector<std::uint8_t> encodeAlpnWireList(
    const std::vector<std::string>& protocols);

// 统一校验单条 UDS 路径合法性（非空、无 NUL 字节，长度不超过 sockaddr_un 上限）。
void validateUdsPath(std::string_view path);

// 校验目标 URL + connectAddress/sniHostname 重写结果，供 HTTP/WebSocket 与 libcurl 协同使用。
struct CurlResolvedRoute final {
  std::string effectiveUrl;
  std::string connectToEntry;
  std::optional<std::string> preservedHostHeader;
};

[[nodiscard]] CurlResolvedRoute buildCurlRouteWithSniAndConnectAddress(
    std::string_view rawUrl,
    const std::optional<std::string>& connectAddress,
    const std::optional<std::string>& sniHostname);

// 在请求尚未发起 socket connect 前（如 HTTP open），先对字面量 IP 或 connectAddress 执行 SSRF fail-closed 拦截。
void enforceLiteralUrlSsrfPolicy(
    std::string_view rawUrl,
    const std::optional<std::string>& connectAddress,
    bool rejectPrivateIp);

// libcurl HTTPS/WSS/HTTP3 的 TLS/mTLS/Pinning/SSRF 共享上下文。
struct CurlTlsAndSsrfBinding final {
  std::vector<std::uint8_t> trustBytes;
  std::vector<std::uint8_t> clientCertBytes;
  std::vector<std::uint8_t> clientKeyBytes;
  std::optional<std::string> pinnedCertSha256Hex;
  std::optional<std::string> pinnedSpkiSha256Base64;
  std::optional<std::string> verifyHostnameOverride;
  bool isTls = false;
  bool rejectPrivateIp = true;
  std::atomic<bool> ssrfBlocked{false};
  std::atomic<bool> pinRejected{false};
  std::atomic<bool> peerVerifyFailed{false};
  std::atomic<bool> tlsConfigInvalid{false};

  ~CurlTlsAndSsrfBinding() noexcept;
  void cleanseSecrets() noexcept;
};

// libcurl CURLOPT_SSL_CTX_FUNCTION 回调：配置纯内存 AWS-LC 信任库、mTLS 与链+Pin 同步校验。
CURLcode curlAwsLcSslCtxCallback(CURL* curl, void* sslctx, void* userp) noexcept;

// libcurl CURLOPT_OPENSOCKETFUNCTION 回调：真实 connect 前执行 SSRF 私网 IP 阻断。
curl_socket_t curlSsrfGuardOpenSocketCallback(
    void* clientp,
    curlsocktype purpose,
    struct curl_sockaddr* addr) noexcept;

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_HELPERS_HPP_

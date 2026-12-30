// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
#include "network_tls_helpers.hpp"
#include "network_tls_material.hpp"
#include "network_tls_socket.hpp"
#include "../../runtime/ofsn_authority_internal.hpp"

#include <openssl/bio.h>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/sha.h>
#include <openssl/ssl.h>
#include <openssl/x509.h>
#include <openssl/x509v3.h>

#ifdef _WIN32
#include <wincrypt.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <unistd.h>
#endif

#include <algorithm>
#include <array>
#include <chrono>
#include <cstring>
#include <limits>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace ofsl::network::pal {
namespace {

[[nodiscard]] bool isPrivateOrReservedIpv4HostOrder(std::uint32_t addr) noexcept {
  const auto o0 = (addr >> 24U) & 0xffU;
  const auto o1 = (addr >> 16U) & 0xffU;
  const auto o2 = (addr >> 8U) & 0xffU;
  return o0 == 0U || o0 == 10U || o0 == 127U || o0 >= 224U
      || (o0 == 100U && o1 >= 64U && o1 <= 127U)
      || (o0 == 169U && o1 == 254U)
      || (o0 == 172U && o1 >= 16U && o1 <= 31U)
      || (o0 == 192U && o1 == 168U)
      || (o0 == 192U && o1 == 0U && (o2 == 0U || o2 == 2U))
      || (o0 == 198U && (o1 == 18U || o1 == 19U))
      || (o0 == 198U && o1 == 51U && o2 == 100U)
      || (o0 == 203U && o1 == 0U && o2 == 113U);
}

[[nodiscard]] bool isPrivateOrReservedIpv6Bytes(const std::uint8_t* b) noexcept {
  // 拦截 IPv4-mapped IPv6（::ffff:a.b.c.d）、NAT64（64:ff9b::/96）、2001::/23、2001:db8::/32、6to4（2002::/16）、3fff::/20 与非 2000::/3。
  if (b[0] == 0U && b[1] == 0U && b[2] == 0U && b[3] == 0U && b[4] == 0U && b[5] == 0U
      && b[6] == 0U && b[7] == 0U && b[8] == 0U && b[9] == 0U && b[10] == 0xffU && b[11] == 0xffU) {
    return true;
  }
  if (b[0] == 0x00U && b[1] == 0x64U && b[2] == 0xffU && b[3] == 0x9bU) return true;
  if (b[0] == 0x20U && b[1] == 0x01U && (b[2] & 0xFEU) == 0x00U) return true;
  if (b[0] == 0x20U && b[1] == 0x01U && b[2] == 0x0dU && b[3] == 0xb8U) return true;
  if (b[0] == 0x20U && b[1] == 0x02U) return true;
  if (b[0] == 0x3fU && b[1] == 0xffU && (b[2] & 0xF0U) == 0x00U) return true;
  return (b[0] & 0xE0U) != 0x20U;
}

[[nodiscard]] int verifyCurlStoreAndPinsCallback(X509_STORE_CTX* storeCtx, void* arg) noexcept {
  auto* binding = static_cast<CurlTlsAndSsrfBinding*>(arg);
  const int chainOk = X509_verify_cert(storeCtx);
  if (chainOk != 1) {
    if (binding != nullptr) binding->peerVerifyFailed.store(true, std::memory_order_release);
    return 0;
  }
  if (binding == nullptr) return 1;
  X509* leaf = X509_STORE_CTX_get0_cert(storeCtx);
  if (binding->verifyHostnameOverride.has_value()) {
    const auto& host = *binding->verifyHostnameOverride;
    const int match = isIpLiteralHost(host)
        ? X509_check_ip_asc(leaf, stripBracketsAndZone(host).c_str(), 0U)
        : X509_check_host(leaf, host.c_str(), host.size(), 0U, nullptr);
    if (match != 1) {
      binding->peerVerifyFailed.store(true, std::memory_order_release);
      return 0;
    }
  }
  if (verifyPeerPins(leaf, binding->pinnedCertSha256Hex, binding->pinnedSpkiSha256Base64) != OFSN_OK) {
    binding->pinRejected.store(true, std::memory_order_release);
    return 0;
  }
  return 1;
}

[[nodiscard]] std::string lowerAsciiCopy(std::string_view value) {
  std::string out(value);
  for (char& ch : out) {
    if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
  }
  return out;
}

}  // namespace

bool isPrivateOrReservedIp(const std::string& ip) {
  const auto normalized = stripBracketsAndZone(ip);
  if (normalized.empty()) return true;
  in_addr addr4{};
  if (inet_pton(AF_INET, normalized.c_str(), &addr4) == 1) {
    return isPrivateOrReservedIpv4HostOrder(ntohl(addr4.s_addr));
  }
  in6_addr addr6{};
  if (inet_pton(AF_INET6, normalized.c_str(), &addr6) == 1) {
    return isPrivateOrReservedIpv6Bytes(addr6.s6_addr);
  }
  return true;
}

bool isPrivateOrReservedSockaddr(const sockaddr* addr) {
  if (addr == nullptr) return true;
  if (addr->sa_family == AF_INET) {
    const auto* v4 = reinterpret_cast<const sockaddr_in*>(addr);
    return isPrivateOrReservedIpv4HostOrder(ntohl(v4->sin_addr.s_addr));
  }
  if (addr->sa_family == AF_INET6) {
    const auto* v6 = reinterpret_cast<const sockaddr_in6*>(addr);
    return isPrivateOrReservedIpv6Bytes(v6->sin6_addr.s6_addr);
  }
  if (addr->sa_family == AF_UNIX) {
    return false;
  }
  return true;
}

std::string stripBracketsAndZone(std::string_view input) {
  auto trimmed = input;
  if (trimmed.size() >= 2U && trimmed.front() == '[' && trimmed.back() == ']') {
    trimmed.remove_prefix(1U);
    trimmed.remove_suffix(1U);
  }
  if (const auto zone = trimmed.find('%'); zone != std::string_view::npos) {
    trimmed = trimmed.substr(0U, zone);
  }
  return std::string(trimmed);
}

bool isValidDnsHostname(std::string_view host) noexcept {
  if (host.empty() || host.size() > 253U) return false;
  if (host.front() == '.' || host.back() == '.') return false;
  std::size_t labelLen = 0U;
  char prev = '\0';
  for (std::size_t i = 0U; i < host.size(); ++i) {
    const char ch = host[i];
    if (ch == '.') {
      if (labelLen == 0U || prev == '-') return false;
      labelLen = 0U;
      prev = ch;
      continue;
    }
    const bool isAlnum = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
        || (ch >= '0' && ch <= '9');
    if (!isAlnum && ch != '-') return false;
    if (labelLen == 0U && ch == '-') return false;
    ++labelLen;
    if (labelLen > 63U) return false;
    prev = ch;
  }
  return labelLen > 0U && prev != '-';
}

bool isIpLiteralHost(std::string_view host) {
  if (host.empty()) return false;
  for (const unsigned char ch : host) {
    if (ch <= 0x20U || ch >= 0x7fU || ch == '@' || ch == '/' || ch == '?' || ch == '#' || ch == '\\') {
      return false;
    }
  }
  const auto normalized = stripBracketsAndZone(host);
  if (normalized.empty()) return false;
  in_addr addr4{};
  in6_addr addr6{};
  return inet_pton(AF_INET, normalized.c_str(), &addr4) == 1
      || inet_pton(AF_INET6, normalized.c_str(), &addr6) == 1;
}

std::optional<std::string> normalizeSha256HexPin(std::string_view pin) {
  if (pin.size() != 64U) return std::nullopt;
  std::string out;
  out.reserve(64U);
  for (const char ch : pin) {
    if (ch >= '0' && ch <= '9') {
      out.push_back(ch);
    } else if (ch >= 'a' && ch <= 'f') {
      out.push_back(ch);
    } else if (ch >= 'A' && ch <= 'F') {
      out.push_back(static_cast<char>(ch - 'A' + 'a'));
    } else {
      return std::nullopt;
    }
  }
  return out;
}

bool isValidSha256Base64Pin(std::string_view pin) noexcept {
  if (pin.size() != 44U || pin[43] != '=') return false;
  for (std::size_t i = 0; i < 43U; ++i) {
    const char ch = pin[i];
    const bool ok = (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')
        || (ch >= '0' && ch <= '9') || ch == '+' || ch == '/';
    if (!ok) return false;
  }
  return true;
}

bool extractPeerCertDigests(
    const X509* cert,
    std::string& outCertSha256Hex,
    std::string& outSpkiSha256Base64) {
  outCertSha256Hex.clear();
  outSpkiSha256Base64.clear();
  if (cert == nullptr) return false;

  unsigned char* certDer = nullptr;
  const int certDerLen = i2d_X509(const_cast<X509*>(cert), &certDer);
  if (certDerLen <= 0 || certDer == nullptr) {
    if (certDer != nullptr) OPENSSL_free(certDer);
    return false;
  }
  std::array<unsigned char, SHA256_DIGEST_LENGTH> certHash{};
  SHA256(certDer, static_cast<std::size_t>(certDerLen), certHash.data());
  OPENSSL_free(certDer);

  constexpr char kHex[] = "0123456789abcdef";
  outCertSha256Hex.reserve(64U);
  for (const unsigned char b : certHash) {
    outCertSha256Hex.push_back(kHex[b >> 4U]);
    outCertSha256Hex.push_back(kHex[b & 0x0fU]);
  }

  X509_PUBKEY* pubkey = X509_get_X509_PUBKEY(const_cast<X509*>(cert));
  if (pubkey == nullptr) return false;
  unsigned char* spkiDer = nullptr;
  const int spkiDerLen = i2d_X509_PUBKEY(pubkey, &spkiDer);
  if (spkiDerLen <= 0 || spkiDer == nullptr) {
    if (spkiDer != nullptr) OPENSSL_free(spkiDer);
    return false;
  }
  std::array<unsigned char, SHA256_DIGEST_LENGTH> spkiHash{};
  SHA256(spkiDer, static_cast<std::size_t>(spkiDerLen), spkiHash.data());
  OPENSSL_free(spkiDer);

  std::array<unsigned char, 48> b64{};
  const int b64Len = EVP_EncodeBlock(b64.data(), spkiHash.data(), SHA256_DIGEST_LENGTH);
  if (b64Len <= 0) return false;
  outSpkiSha256Base64.assign(reinterpret_cast<const char*>(b64.data()), static_cast<std::size_t>(b64Len));
  return true;
}

ofsn_status_t verifyPeerPins(
    const X509* cert,
    const std::optional<std::string>& pinnedCertSha256Hex,
    const std::optional<std::string>& pinnedSpkiSha256Base64) noexcept {
  if (!pinnedCertSha256Hex.has_value() && !pinnedSpkiSha256Base64.has_value()) {
    return OFSN_OK;
  }
  if (cert == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  std::string actualCertHex;
  std::string actualSpkiBase64;
  try {
    if (!extractPeerCertDigests(cert, actualCertHex, actualSpkiBase64)) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (pinnedCertSha256Hex.has_value()) {
      const auto normalized = normalizeSha256HexPin(*pinnedCertSha256Hex);
      if (!normalized.has_value() || normalized->size() != actualCertHex.size()
          || CRYPTO_memcmp(normalized->data(), actualCertHex.data(), actualCertHex.size()) != 0) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
    }
    if (pinnedSpkiSha256Base64.has_value()) {
      if (!isValidSha256Base64Pin(*pinnedSpkiSha256Base64)
          || pinnedSpkiSha256Base64->size() != actualSpkiBase64.size()
          || CRYPTO_memcmp(pinnedSpkiSha256Base64->data(), actualSpkiBase64.data(), actualSpkiBase64.size()) != 0) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
    }
  } catch (...) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  return OFSN_OK;
}

ofsn_status_t verifyPeerPinList(
    const X509* cert,
    const std::vector<std::string>& pinnedSha256List) noexcept {
  if (pinnedSha256List.empty()) return OFSN_OK;
  if (cert == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  std::string actualHex, actualB64;
  try {
    if (!extractPeerCertDigests(cert, actualHex, actualB64)) return OFSN_ERR_PERMISSION_DENIED;
    bool matched = false;
    for (const auto& pin : pinnedSha256List) {
      if (const auto h = normalizeSha256HexPin(pin); h.has_value()) {
        matched = matched || (h->size() == actualHex.size() && CRYPTO_memcmp(h->data(), actualHex.data(), actualHex.size()) == 0);
      } else if (isValidSha256Base64Pin(pin)) {
        matched = matched || (pin.size() == actualB64.size() && CRYPTO_memcmp(pin.data(), actualB64.data(), actualB64.size()) == 0);
      } else {
        return OFSN_ERR_INVALID_ARG;
      }
    }
    return matched ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  } catch (...) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
}

void configureSslCtxTlsBaseline(SSL_CTX* ctx, bool verifyPeer) {
  if (ctx == nullptr) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "SSL_CTX 不能为空");
  }
  if (SSL_CTX_set_min_proto_version(ctx, TLS1_2_VERSION) != 1
      || SSL_CTX_set_max_proto_version(ctx, TLS1_3_VERSION) != 1) {
    ERR_clear_error();
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "AWS-LC TLS 协议版本配置失败");
  }
  if (verifyPeer) {
    SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER, nullptr);
  }
}

void loadDefaultTrustStoreIntoCtx(SSL_CTX* ctx) {
  if (ctx == nullptr) return;
  (void)SSL_CTX_set_default_verify_paths(ctx);
#ifdef _WIN32
  X509_STORE* store = SSL_CTX_get_cert_store(ctx);
  if (store == nullptr) return;
  HCERTSTORE systemStore = CertOpenSystemStoreW(0, L"ROOT");
  if (systemStore == nullptr) return;
  for (PCCERT_CONTEXT certCtx = CertEnumCertificatesInStore(systemStore, nullptr);
       certCtx != nullptr;
       certCtx = CertEnumCertificatesInStore(systemStore, certCtx)) {
    const unsigned char* encoded = certCtx->pbCertEncoded;
    detail::UniqueX509 x509(d2i_X509(nullptr, &encoded, static_cast<long>(certCtx->cbCertEncoded)));
    if (x509) {
      (void)X509_STORE_add_cert(store, x509.get());
    }
  }
  ERR_clear_error();
  (void)CertCloseStore(systemStore, 0);
#endif
}

void configureSslCtxTrustBundle(SSL_CTX* ctx, std::span<const std::uint8_t> trustBytes) {
  if (ctx == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "SSL_CTX 不能为空");
  auto certs = detail::parseMemoryX509Certificates(trustBytes);
  X509_STORE* store = X509_STORE_new();
  if (store == nullptr) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "AWS-LC X509_STORE 分配失败");
  }
  for (const auto& cert : certs) {
    if (X509_STORE_add_cert(store, cert.get()) != 1) {
      X509_STORE_free(store);
      ERR_clear_error();
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS trustRef 证书写入信任库失败");
    }
  }
  SSL_CTX_set_cert_store(ctx, store);
}

void configureSslCtxIdentity(
    SSL_CTX* ctx,
    std::span<const std::uint8_t> certBytes,
    std::span<const std::uint8_t> keyBytes) {
  if (ctx == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "SSL_CTX 不能为空");
  std::vector<std::uint8_t> keyCopy(keyBytes.begin(), keyBytes.end());
  detail::CleanseVectorGuard keyGuard(keyCopy);

  auto certs = detail::parseMemoryX509Certificates(certBytes);
  const auto key = detail::parseMemoryPrivateKey(keyCopy);

  if (SSL_CTX_use_certificate(ctx, certs.front().get()) != 1) {
    ERR_clear_error();
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "AWS-LC 加载证书失败");
  }
  for (std::size_t i = 1U; i < certs.size(); ++i) {
    if (SSL_CTX_add1_chain_cert(ctx, certs[i].get()) != 1) {
      ERR_clear_error();
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "AWS-LC 加载中间证书链失败");
    }
  }
  if (SSL_CTX_use_PrivateKey(ctx, key.get()) != 1
      || SSL_CTX_check_private_key(ctx) != 1) {
    ERR_clear_error();
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS 证书与私钥配对或加载失败");
  }
}

void configureSslCtxClientAuth(
    SSL_CTX* ctx,
    std::span<const std::uint8_t> clientTrustBytes,
    bool requireClientCert) {
  if (ctx == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "SSL_CTX 不能为空");
  if (!clientTrustBytes.empty()) {
    configureSslCtxTrustBundle(ctx, clientTrustBytes);
    const int mode = requireClientCert
        ? (SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT)
        : SSL_VERIFY_PEER;
    SSL_CTX_set_verify(ctx, mode, nullptr);
  } else if (requireClientCert) {
    loadDefaultTrustStoreIntoCtx(ctx);
    SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT, nullptr);
  } else {
    SSL_CTX_set_verify(ctx, SSL_VERIFY_NONE, nullptr);
  }
}

std::vector<std::uint8_t> encodeAlpnWireList(const std::vector<std::string>& protocols) {
  std::vector<std::uint8_t> wire;
  for (const auto& proto : protocols) {
    if (proto.empty() || proto.size() > 255U || proto.find('\0') != std::string::npos) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "ALPN 协议名非法");
    }
    wire.push_back(static_cast<std::uint8_t>(proto.size()));
    wire.insert(wire.end(), proto.begin(), proto.end());
  }
  return wire;
}

void validateUdsPath(std::string_view path) {
  if (path.empty() || path.find('\0') != std::string_view::npos || path.size() > 107U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Unix Domain Socket 路径为空或超长");
  }
}

namespace {

struct ParsedUrlAuthority final {
  std::string scheme;
  std::size_t authStart = 0U;
  std::string_view userInfo;
  std::string_view hostPort;
  std::string origHost;
  std::string origPort;
  std::string_view rest;
};

[[nodiscard]] ParsedUrlAuthority parseUrlAuthority(std::string_view rawUrl) {
  const auto schemeEnd = rawUrl.find("://");
  if (schemeEnd == std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "请求 URL 缺少 scheme");
  }
  ParsedUrlAuthority parsed;
  parsed.scheme = lowerAsciiCopy(rawUrl.substr(0U, schemeEnd));
  parsed.authStart = schemeEnd + 3U;
  const auto authEnd = rawUrl.find_first_of("/?#", parsed.authStart);
  const auto authority = rawUrl.substr(
      parsed.authStart, authEnd == std::string_view::npos ? std::string_view::npos : authEnd - parsed.authStart);
  parsed.rest = authEnd == std::string_view::npos ? std::string_view{} : rawUrl.substr(authEnd);

  const auto atPos = authority.rfind('@');
  parsed.userInfo = atPos == std::string_view::npos ? std::string_view{} : authority.substr(0U, atPos + 1U);
  parsed.hostPort = atPos == std::string_view::npos ? authority : authority.substr(atPos + 1U);
  if (parsed.hostPort.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "请求 URL host 为空");
  }
  if (parsed.hostPort.front() == '[') {
    const auto closeBracket = parsed.hostPort.find(']');
    if (closeBracket == std::string_view::npos) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "请求 URL IPv6 主机缺少右括号");
    }
    parsed.origHost = std::string(parsed.hostPort.substr(0U, closeBracket + 1U));
    if (closeBracket + 1U < parsed.hostPort.size()) {
      if (parsed.hostPort[closeBracket + 1U] != ':') {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "请求 URL 端口分隔符非法");
      }
      parsed.origPort = std::string(parsed.hostPort.substr(closeBracket + 2U));
    }
  } else {
    const auto colon = parsed.hostPort.rfind(':');
    if (colon != std::string_view::npos) {
      parsed.origHost = std::string(parsed.hostPort.substr(0U, colon));
      parsed.origPort = std::string(parsed.hostPort.substr(colon + 1U));
    } else {
      parsed.origHost = std::string(parsed.hostPort);
    }
  }
  return parsed;
}

}  // namespace

void enforceLiteralUrlSsrfPolicy(
    std::string_view rawUrl,
    const std::optional<std::string>& connectAddress,
    bool rejectPrivateIp) {
  if (!rejectPrivateIp) return;
  std::string targetHost;
  if (connectAddress.has_value()) {
    targetHost = *connectAddress;
  } else {
    if (rawUrl.find("://") == std::string_view::npos) return;
    targetHost = parseUrlAuthority(rawUrl).origHost;
  }
  if (isIpLiteralHost(targetHost) && isPrivateOrReservedIp(targetHost)) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "SSRF 防护拦截私网或保留 IP 连接");
  }
}

CurlResolvedRoute buildCurlRouteWithSniAndConnectAddress(
    std::string_view rawUrl,
    const std::optional<std::string>& connectAddress,
    const std::optional<std::string>& sniHostname) {
  if (connectAddress.has_value()) {
    if (!isIpLiteralHost(*connectAddress) && !isValidDnsHostname(*connectAddress)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "connectAddress 必须为合法 IP 字面量或受限 DNS 主机名");
    }
  }
  if (sniHostname.has_value()) {
    if (!isValidDnsHostname(*sniHostname)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "sniHostname 必须为合法 DNS 主机名");
    }
  }
  if (!connectAddress.has_value() && !sniHostname.has_value()) {
    return {std::string(rawUrl), {}, std::nullopt};
  }
  const auto parsed = parseUrlAuthority(rawUrl);
  const std::string effectivePort = parsed.origPort.empty()
      ? ((parsed.scheme == "https" || parsed.scheme == "wss") ? "443" : "80")
      : parsed.origPort;
  const std::string effectiveUrlHost = sniHostname.has_value() ? *sniHostname : parsed.origHost;
  const std::string targetConnectHost = connectAddress.has_value()
      ? (connectAddress->find(':') != std::string::npos && connectAddress->front() != '['
             ? "[" + *connectAddress + "]" : *connectAddress)
      : parsed.origHost;

  CurlResolvedRoute route;
  route.effectiveUrl = std::string(rawUrl.substr(0U, parsed.authStart))
      + std::string(parsed.userInfo) + effectiveUrlHost
      + (parsed.origPort.empty() ? std::string{} : (":" + parsed.origPort))
      + std::string(parsed.rest);
  if (sniHostname.has_value() || connectAddress.has_value()) {
    route.connectToEntry = effectiveUrlHost + ":" + effectivePort + ":"
        + targetConnectHost + ":" + effectivePort;
  }
  if (sniHostname.has_value() && lowerAsciiCopy(effectiveUrlHost) != lowerAsciiCopy(parsed.origHost)) {
    route.preservedHostHeader = std::string(parsed.hostPort);
  }
  return route;
}

CurlTlsAndSsrfBinding::~CurlTlsAndSsrfBinding() noexcept { cleanseSecrets(); }

void CurlTlsAndSsrfBinding::cleanseSecrets() noexcept {
  if (!clientKeyBytes.empty()) {
    OPENSSL_cleanse(clientKeyBytes.data(), clientKeyBytes.size());
    clientKeyBytes.clear();
    clientKeyBytes.shrink_to_fit();
  }
}

CURLcode curlAwsLcSslCtxCallback(CURL*, void* sslctx, void* userp) noexcept {
  auto* ctx = static_cast<SSL_CTX*>(sslctx);
  auto* binding = static_cast<CurlTlsAndSsrfBinding*>(userp);
  if (ctx == nullptr || binding == nullptr) return CURLE_ABORTED_BY_CALLBACK;
  try {
    configureSslCtxTlsBaseline(ctx, true);
    if (!binding->trustBytes.empty()) {
      configureSslCtxTrustBundle(ctx, binding->trustBytes);
    } else {
      loadDefaultTrustStoreIntoCtx(ctx);
    }
    if (!binding->clientCertBytes.empty() || !binding->clientKeyBytes.empty()) {
      configureSslCtxIdentity(ctx, binding->clientCertBytes, binding->clientKeyBytes);
    }
    SSL_CTX_set_cert_verify_callback(ctx, &verifyCurlStoreAndPinsCallback, binding);
    return CURLE_OK;
  } catch (const NetworkProviderError& err) {
    if (err.status() == OFSN_ERR_INVALID_ARG) {
      binding->tlsConfigInvalid.store(true, std::memory_order_release);
    }
    return CURLE_SSL_CERTPROBLEM;
  } catch (...) {
    return CURLE_ABORTED_BY_CALLBACK;
  }
}

curl_socket_t curlSsrfGuardOpenSocketCallback(
    void* clientp,
    curlsocktype purpose,
    struct curl_sockaddr* addr) noexcept {
  auto* binding = static_cast<CurlTlsAndSsrfBinding*>(clientp);
  if (addr == nullptr) return CURL_SOCKET_BAD;
  if (binding != nullptr && binding->rejectPrivateIp && purpose == CURLSOCKTYPE_IPCXN) {
    if (isPrivateOrReservedSockaddr(&addr->addr)) {
      binding->ssrfBlocked.store(true, std::memory_order_release);
      return CURL_SOCKET_BAD;
    }
  }
  const auto sock = ::socket(addr->family, addr->socktype, addr->protocol);
#ifdef _WIN32
  return sock == INVALID_SOCKET ? CURL_SOCKET_BAD : static_cast<curl_socket_t>(sock);
#else
  return sock < 0 ? CURL_SOCKET_BAD : static_cast<curl_socket_t>(sock);
#endif
}

#if !defined(__EMSCRIPTEN__)

struct NetworkTLSSocket::Impl final {
  SSL_CTX* ctx = nullptr;
  SSL* ssl = nullptr;
  BIO* rbio = nullptr;
  BIO* wbio = nullptr;
  NetworkTLSRawTransport transport{};
  std::string negotiatedAlpn;
  std::vector<std::uint8_t> alpnWire;

  ~Impl() noexcept {
    if (ssl != nullptr) {
      SSL_free(ssl);
      ssl = nullptr;
    }
    if (ctx != nullptr) {
      SSL_CTX_free(ctx);
      ctx = nullptr;
    }
  }
};

namespace {

struct TlsConnectContextHook final {
  const std::vector<std::string>* pinnedList = nullptr;
  NetworkTLSSessionInfoSnapshot* outSessionInfo = nullptr;
};

thread_local TlsConnectContextHook* g_tlsConnectHook = nullptr;

template <std::size_t N>
void copyTruncatedCString(char (&dst)[N], const char* src) noexcept {
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  const std::size_t len = std::min(std::strlen(src), N - 1U);
  if (len > 0U) std::memcpy(dst, src, len);
  dst[len] = '\0';
}

[[nodiscard]] std::uint32_t remainingBudgetMs(
    std::chrono::steady_clock::time_point deadline) {
  const auto now = std::chrono::steady_clock::now();
  if (now >= deadline) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "TLS 操作超时");
  }
  const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now).count();
  return static_cast<std::uint32_t>(std::max<std::int64_t>(1, ms));
}

void flushPendingBioToTransport(
    NetworkTLSSocket::Impl& impl,
    std::chrono::steady_clock::time_point deadline,
    NetworkTLSOperationCheck check,
    void* opCtx) {
  std::array<std::uint8_t, 16384> chunk{};
  for (;;) {
    if (check != nullptr) check(opCtx);
    const int pending = BIO_pending(impl.wbio);
    if (pending <= 0) break;
    const int readCount = BIO_read(impl.wbio, chunk.data(), static_cast<int>(chunk.size()));
    if (readCount <= 0) break;
    impl.transport.writeAll(
        impl.transport.context,
        std::span<const std::byte>(reinterpret_cast<const std::byte*>(chunk.data()), static_cast<std::size_t>(readCount)),
        remainingBudgetMs(deadline),
        check,
        opCtx);
  }
}

void feedTransportToBio(
    NetworkTLSSocket::Impl& impl,
    std::chrono::steady_clock::time_point deadline,
    NetworkTLSOperationCheck check,
    void* opCtx) {
  if (check != nullptr) check(opCtx);
  std::array<std::byte, 16384> chunk{};
  const auto n = impl.transport.readSome(
      impl.transport.context, chunk, remainingBudgetMs(deadline), check, opCtx);
  if (n == 0U) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "对端在 TLS 会话期间关闭连接");
  }
  const int written = BIO_write(impl.rbio, chunk.data(), static_cast<int>(n));
  if (written <= 0 || static_cast<std::size_t>(written) != n) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "AWS-LC rbio 写入失败");
  }
}

}  // namespace

NetworkTLSSocket::NetworkTLSSocket(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
NetworkTLSSocket::~NetworkTLSSocket() noexcept = default;

std::unique_ptr<NetworkTLSSocket> NetworkTLSSocket::connect(
    NetworkTLSRawTransport transport,
    const NetworkTLSClientOptions& options,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck operationCheck,
    void* operationContext) {
  if (transport.readSome == nullptr || transport.writeAll == nullptr) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS 传输回调不能为空");
  }
  auto impl = std::make_unique<Impl>();
  impl->transport = transport;
  impl->ctx = SSL_CTX_new(TLS_client_method());
  if (impl->ctx == nullptr) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "AWS-LC SSL_CTX 创建失败");
  }
  configureSslCtxTlsBaseline(impl->ctx, true);
  if (!options.trustBytes.empty()) {
    configureSslCtxTrustBundle(impl->ctx, options.trustBytes);
  } else {
    loadDefaultTrustStoreIntoCtx(impl->ctx);
  }
  if (!options.clientCertBytes.empty() || !options.clientKeyBytes.empty()) {
    configureSslCtxIdentity(impl->ctx, options.clientCertBytes, options.clientKeyBytes);
  }
  if (!options.alpnProtocols.empty()) {
    impl->alpnWire = encodeAlpnWireList(options.alpnProtocols);
    if (SSL_CTX_set_alpn_protos(impl->ctx, impl->alpnWire.data(), impl->alpnWire.size()) != 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "AWS-LC 客户端 ALPN 配置失败");
    }
  }
  impl->ssl = SSL_new(impl->ctx);
  if (impl->ssl == nullptr) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "AWS-LC SSL 创建失败");
  }
  impl->rbio = BIO_new(BIO_s_mem());
  impl->wbio = BIO_new(BIO_s_mem());
  if (impl->rbio == nullptr || impl->wbio == nullptr) {
    if (impl->rbio != nullptr) BIO_free(impl->rbio);
    if (impl->wbio != nullptr) BIO_free(impl->wbio);
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "AWS-LC BIO 创建失败");
  }
  SSL_set_bio(impl->ssl, impl->rbio, impl->wbio);
  SSL_set_connect_state(impl->ssl);

  const auto verifyTarget = options.sniHostname.empty() ? options.peerHost : options.sniHostname;
  const auto cleanTarget = stripBracketsAndZone(verifyTarget);
  if (cleanTarget.empty()) {
    throw NetworkProviderError(
        OFSN_ERR_INVALID_ARG, "TLS 握手缺少目标主机名或 IP（UDS+TLS 必须提供 sniHostname）");
  }
  if (!isIpLiteralHost(cleanTarget)) {
    if (!isValidDnsHostname(cleanTarget)) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS 目标主机名格式非法");
    }
    if (SSL_set_tlsext_host_name(impl->ssl, cleanTarget.c_str()) != 1) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "AWS-LC SNI 设置失败");
    }
    if (SSL_set1_host(impl->ssl, cleanTarget.c_str()) != 1) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "AWS-LC 主机名校验配置失败");
    }
  } else {
    X509_VERIFY_PARAM* param = SSL_get0_param(impl->ssl);
    if (param == nullptr || X509_VERIFY_PARAM_set1_ip_asc(param, cleanTarget.c_str()) != 1) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "AWS-LC IP 校验配置失败");
    }
  }

  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  for (;;) {
    if (operationCheck != nullptr) operationCheck(operationContext);
    ERR_clear_error();
    const int rc = SSL_do_handshake(impl->ssl);
    flushPendingBioToTransport(*impl, deadline, operationCheck, operationContext);
    if (rc == 1) break;
    const int err = SSL_get_error(impl->ssl, rc);
    if (err == SSL_ERROR_WANT_READ) {
      feedTransportToBio(*impl, deadline, operationCheck, operationContext);
      continue;
    }
    if (err == SSL_ERROR_WANT_WRITE) {
      continue;
    }
    const long verifyRes = SSL_get_verify_result(impl->ssl);
    if (verifyRes != X509_V_OK) {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TLS 证书链或主机名校验失败");
    }
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "AWS-LC TLS 握手失败");
  }

  if (SSL_get_verify_result(impl->ssl) != X509_V_OK) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TLS 证书校验未通过");
  }
  detail::UniqueX509 peerCert(SSL_get_peer_certificate(impl->ssl));
  if (!peerCert) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "服务端未提供 TLS 证书");
  }
  if (verifyPeerPins(peerCert.get(), options.pinnedCertSha256Hex, options.pinnedSpkiSha256Base64) != OFSN_OK) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "TLS 证书 Pin 校验不匹配");
  }
  if (g_tlsConnectHook != nullptr && g_tlsConnectHook->pinnedList != nullptr && !g_tlsConnectHook->pinnedList->empty()) {
    const ofsn_status_t st = verifyPeerPinList(peerCert.get(), *g_tlsConnectHook->pinnedList);
    if (st != OFSN_OK) {
      throw NetworkProviderError(
          st == OFSN_ERR_INVALID_ARG ? OFSN_ERR_INVALID_ARG : OFSN_ERR_PERMISSION_DENIED,
          "TLS 证书 Pin 列表校验失败");
    }
  }
  const unsigned char* alpnPtr = nullptr;
  unsigned int alpnLen = 0U;
  SSL_get0_alpn_selected(impl->ssl, &alpnPtr, &alpnLen);
  if (alpnPtr != nullptr && alpnLen > 0U) {
    impl->negotiatedAlpn.assign(reinterpret_cast<const char*>(alpnPtr), alpnLen);
  }
  if (g_tlsConnectHook != nullptr && g_tlsConnectHook->outSessionInfo != nullptr) {
    auto& snap = *g_tlsConnectHook->outSessionInfo;
    snap = NetworkTLSSessionInfoSnapshot{};
    copyTruncatedCString(snap.protocolVersion, SSL_get_version(impl->ssl));
    copyTruncatedCString(snap.cipherSuite, SSL_get_cipher_name(impl->ssl));
    copyTruncatedCString(snap.negotiatedAlpn, impl->negotiatedAlpn.c_str());
    std::string certHex, spkiB64;
    if (extractPeerCertDigests(peerCert.get(), certHex, spkiB64)) {
      copyTruncatedCString(snap.peerCertSha256Hex, certHex.c_str());
    }
  }
  return std::unique_ptr<NetworkTLSSocket>(new NetworkTLSSocket(std::move(impl)));
}

std::unique_ptr<NetworkTLSSocket> connectNetworkTlsSocketWithPinList(
    NetworkTLSRawTransport transport,
    const NetworkTLSClientOptions& options,
    const char* const* pinnedSha256Items,
    std::size_t pinnedSha256Count,
    std::uint32_t timeoutMs,
    NetworkTLSSessionInfoSnapshot* outSessionInfo,
    NetworkTLSOperationCheck operationCheck,
    void* operationContext) {
  std::vector<std::string> pins;
  if (pinnedSha256Count > 0U) {
    if (pinnedSha256Items == nullptr) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Pin 列表为空");
    pins.reserve(pinnedSha256Count);
    for (std::size_t i = 0; i < pinnedSha256Count; ++i) {
      if (pinnedSha256Items[i] == nullptr) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Pin 条目为空");
      pins.emplace_back(pinnedSha256Items[i]);
    }
  }
  TlsConnectContextHook hook{&pins, outSessionInfo};
  struct HookGuard final {
    TlsConnectContextHook* prev;
    ~HookGuard() noexcept { g_tlsConnectHook = prev; }
  } guard{g_tlsConnectHook};
  g_tlsConnectHook = &hook;
  return NetworkTLSSocket::connect(transport, options, timeoutMs, operationCheck, operationContext);
}

std::size_t NetworkTLSSocket::read(
    std::span<std::byte> output,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck operationCheck,
    void* operationContext) {
  if (output.empty()) return 0U;
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  for (;;) {
    if (operationCheck != nullptr) operationCheck(operationContext);
    ERR_clear_error();
    const int rc = SSL_read(impl_->ssl, output.data(), static_cast<int>(output.size()));
    flushPendingBioToTransport(*impl_, deadline, operationCheck, operationContext);
    if (rc > 0) return static_cast<std::size_t>(rc);
    const int err = SSL_get_error(impl_->ssl, rc);
    if (err == SSL_ERROR_ZERO_RETURN) return 0U;
    if (err == SSL_ERROR_WANT_READ) {
      feedTransportToBio(*impl_, deadline, operationCheck, operationContext);
      continue;
    }
    if (err == SSL_ERROR_WANT_WRITE) continue;
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "AWS-LC TLS 读取失败");
  }
}

void NetworkTLSSocket::writeAll(
    std::span<const std::byte> input,
    std::uint32_t timeoutMs,
    NetworkTLSOperationCheck operationCheck,
    void* operationContext) {
  std::size_t offset = 0U;
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  while (offset < input.size()) {
    if (operationCheck != nullptr) operationCheck(operationContext);
    ERR_clear_error();
    const int rc = SSL_write(
        impl_->ssl,
        input.data() + offset,
        static_cast<int>(input.size() - offset));
    flushPendingBioToTransport(*impl_, deadline, operationCheck, operationContext);
    if (rc > 0) {
      offset += static_cast<std::size_t>(rc);
      continue;
    }
    const int err = SSL_get_error(impl_->ssl, rc);
    if (err == SSL_ERROR_WANT_READ) {
      feedTransportToBio(*impl_, deadline, operationCheck, operationContext);
      continue;
    }
    if (err == SSL_ERROR_WANT_WRITE) continue;
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "AWS-LC TLS 写入失败");
  }
}

void NetworkTLSSocket::closeNotify() noexcept {
  if (!impl_ || impl_->ssl == nullptr) return;
  (void)SSL_shutdown(impl_->ssl);
  std::array<std::uint8_t, 4096> chunk{};
  for (;;) {
    const int pending = BIO_pending(impl_->wbio);
    if (pending <= 0) break;
    const int readCount = BIO_read(impl_->wbio, chunk.data(), static_cast<int>(chunk.size()));
    if (readCount <= 0) break;
    try {
      impl_->transport.writeAll(
          impl_->transport.context,
          std::span<const std::byte>(reinterpret_cast<const std::byte*>(chunk.data()), static_cast<std::size_t>(readCount)),
          250U,
          nullptr,
          nullptr);
    } catch (...) {
      break;
    }
  }
}

const std::string& NetworkTLSSocket::negotiatedAlpn() const noexcept {
  return impl_->negotiatedAlpn;
}

#endif

}  // namespace ofsl::network::pal

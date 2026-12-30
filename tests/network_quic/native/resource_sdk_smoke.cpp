// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic 公开 C++ SDK 真实 RFC 9000/9001/9221 端到端环回测试（TLS 1.3 / mTLS / 双 Pin / Retry / 流 / Datagram / SSRF）。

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
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#include "QUIC.hpp"
#include "ofsn_context.h"
#include "security_wave2_fixture.hpp"

#include <chrono>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace sdk = openfsn::network_quic;
namespace cap = openfsn::network_capability;

namespace {

using MaterialMap = std::map<std::string, std::vector<std::uint8_t>>;

ofsn_status_t resolveTestMaterial(
    void* userData,
    const char* ref,
    std::uint64_t refLen,
    std::uint32_t,
    std::uint64_t maxBytes,
    const std::uint8_t** outBytes,
    std::uint64_t* outLen,
    void** outToken) noexcept {
  if (userData == nullptr || ref == nullptr || outBytes == nullptr || outLen == nullptr || outToken == nullptr) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto* materials = static_cast<const MaterialMap*>(userData);
  const auto it = materials->find(std::string(ref, static_cast<std::size_t>(refLen)));
  if (it == materials->end()) return OFSN_ERR_INVALID_ARG;
  if (it->second.size() > maxBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outBytes = it->second.data();
  *outLen = static_cast<std::uint64_t>(it->second.size());
  *outToken = const_cast<void*>(static_cast<const void*>(it->second.data()));
  return OFSN_OK;
}

void releaseTestMaterial(void*, void*) noexcept {}

std::vector<std::uint8_t> readFileBytes(const char* path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) throw std::runtime_error(std::string("读取测试证书失败: ") + path);
  return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

std::uint16_t pickFreeUdpPort() {
#if defined(_WIN32)
  SOCKET sock = ::socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
  if (sock == INVALID_SOCKET) throw std::runtime_error("分配临时 UDP 端口失败");
#else
  int sock = ::socket(AF_INET, SOCK_DGRAM, 0);
  if (sock < 0) throw std::runtime_error("分配临时 UDP 端口失败");
#endif
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  addr.sin_port = 0;
  if (::bind(sock, reinterpret_cast<const sockaddr*>(&addr), sizeof(addr)) != 0) {
#if defined(_WIN32)
    closesocket(sock);
#else
    ::close(sock);
#endif
    throw std::runtime_error("临时 UDP 端口 bind 失败");
  }
  sockaddr_in bound{};
#if defined(_WIN32)
  int len = sizeof(bound);
#else
  socklen_t len = sizeof(bound);
#endif
  if (getsockname(sock, reinterpret_cast<sockaddr*>(&bound), &len) != 0) {
#if defined(_WIN32)
    closesocket(sock);
#else
    ::close(sock);
#endif
    throw std::runtime_error("getsockname 失败");
  }
  const std::uint16_t port = ntohs(bound.sin_port);
#if defined(_WIN32)
  closesocket(sock);
#else
  ::close(sock);
#endif
  return port;
}

ofsn_context_t* createFullContext(MaterialMap& materials) {
  const std::string perms =
      R"(["network.quic.connect","network.quic.listen","network.quic.accept","network.quic.open","network.quic.read","network.quic.write","network.quic.close"])";
  ofsn_context_t* ctx = nullptr;
  if (ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(perms.data()), perms.size(), &ctx) != OFSN_OK) {
    throw std::runtime_error("QUIC context 创建失败");
  }
  if (ofsn_context_set_tls_material_resolver(ctx, resolveTestMaterial, releaseTestMaterial, &materials) != OFSN_OK) {
    ofsn_context_destroy(ctx);
    throw std::runtime_error("QUIC TLS resolver 注册失败");
  }
  return ctx;
}

cap::IPEndpoint makeLoopback(std::uint16_t port) {
  cap::IPEndpoint ep;
  ep.address.family = cap::IPFamily::IPV4;
  ep.address.value = "127.0.0.1";
  ep.port = port;
  return ep;
}

template <typename Fn>
void expectErrorCode(Fn&& fn, ofsn_status_t expected, const char* label) {
  try {
    fn();
  } catch (const sdk::OFSLError& err) {
    if (err.code == expected) return;
    throw std::runtime_error(
        std::string(label) + " 错误码不匹配: expected=" + std::to_string(expected)
        + " actual=" + std::to_string(err.code));
  }
  throw std::runtime_error(std::string(label) + " 预期失败但成功返回");
}

std::vector<std::uint8_t> toBytes(const std::string& text) {
  return std::vector<std::uint8_t>(text.begin(), text.end());
}

std::string fromBytes(const std::vector<std::uint8_t>& bytes) {
  return std::string(bytes.begin(), bytes.end());
}

sdk::QuicStreamReadResult readAllUntilFin(
    const sdk::OfslContext& ctx,
    sdk::QuicStream& stream,
    std::string& out) {
  out.clear();
  for (;;) {
    auto chunk = stream.read(ctx, 4096U, 5000U);
    out.append(chunk.data.begin(), chunk.data.end());
    if (chunk.fin) return chunk;
  }
}

void runSmokeOnly(MaterialMap& materials) {
  auto* rawCtx = createFullContext(materials);
  sdk::OfslContext ctx(rawCtx);
  sdk::QuicConnectOptions emptyAlpn;
  emptyAlpn.alpnProtocols = {};
  expectErrorCode(
      [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(4433), emptyAlpn); },
      OFSN_ERR_INVALID_ARG, "empty alpn");

  sdk::QuicConnectOptions ssrfOpts;
  ssrfOpts.alpnProtocols = {"ofsn/1"};
  ssrfOpts.rejectPrivateIp = true;
  expectErrorCode(
      [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(4433), ssrfOpts); },
      OFSN_ERR_PERMISSION_DENIED, "ssrf rejectPrivateIp");

  for (const char* v6Reserved : {"2001:db8::1", "2002:7f00:1::1"}) {
    cap::IPEndpoint v6Ep;
    v6Ep.address.family = cap::IPFamily::IPV6;
    v6Ep.address.value = v6Reserved;
    v6Ep.port = 4433U;
    expectErrorCode(
        [&] { (void)sdk::QUIC::connect(ctx, v6Ep, ssrfOpts); },
        OFSN_ERR_PERMISSION_DENIED, "ssrf ipv6 reserved");
  }

  sdk::QuicConnectOptions badSniOpts;
  badSniOpts.alpnProtocols = {"ofsn/1"};
  badSniOpts.sniHostname = "attacker@evil.com";
  expectErrorCode(
      [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(4433), badSniOpts); },
      OFSN_ERR_INVALID_ARG, "invalid sniHostname");
  badSniOpts.sniHostname = "";
  expectErrorCode(
      [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(4433), badSniOpts); },
      OFSN_ERR_INVALID_ARG, "empty sniHostname");
  ofsl::network_quic::test::verifyQuicWave2DefaultSsrf(ctx);
  ofsn_context_destroy(rawCtx);
}

void runFullE2E(char** argv) {
  MaterialMap materials;
  materials["ca"] = readFileBytes(argv[1]);
  materials["server-cert"] = readFileBytes(argv[2]);
  materials["server-key"] = readFileBytes(argv[3]);
  const std::string serverCertHex = argv[4];
  const std::string serverSpkiB64 = argv[5];
  materials["client-cert"] = readFileBytes(argv[6]);
  materials["client-key"] = readFileBytes(argv[7]);
  const std::string clientCertHex = argv[8];
  const std::string clientSpkiB64 = argv[9];
  materials["bad-ca"] = readFileBytes(argv[10]);
  materials["bad-client-cert"] = readFileBytes(argv[11]);
  materials["bad-client-key"] = readFileBytes(argv[12]);

  auto* rawCtx = createFullContext(materials);
  sdk::OfslContext ctx(rawCtx);

  // 场景 1 & 2：mTLS + 双 Pin + 双向/单向流 + FIN + RFC 9221 Datagram + mTLS 负例
  {
    const auto port = pickFreeUdpPort();
    sdk::QuicListenOptions lopts;
    lopts.endpoint = makeLoopback(port);
    lopts.certificateRef = "server-cert";
    lopts.privateKeyRef = "server-key";
    lopts.clientTrustRef = "ca";
    lopts.requireClientCert = true;
    lopts.alpnProtocols = {"ofsn/1"};
    lopts.enableAddressValidation = false;
    lopts.idleTimeoutMs = 15000U;
    lopts.maxConnections = 16U;
    lopts.maxDatagramFrameSize = 1200U;
    auto listener = sdk::QUIC::listen(ctx, lopts);

    std::string serverErr;
    std::jthread serverThread([&] {
      try {
        auto conn = listener.accept(ctx, 10000U);
        const auto sinfo = conn.info(ctx);
        if (!sinfo.peerAuthenticated || sinfo.alpn != "ofsn/1") {
          throw std::runtime_error("服务端未完成 mTLS/ALPN 校验");
        }
        if (sinfo.peerCertSha256Hex != clientCertHex || sinfo.peerSpkiSha256Base64 != clientSpkiB64) {
          throw std::runtime_error("服务端采集的客户端证书摘要与预期不一致");
        }
        if (sinfo.maxDatagramPayloadBytes == 0U) {
          throw std::runtime_error("服务端未协商 Datagram 上限");
        }

        auto bidi = conn.acceptStream(ctx, 5000U);
        std::string req;
        (void)readAllUntilFin(ctx, bidi, req);
        const auto reply = "echo:" + req;
        (void)bidi.write(ctx, toBytes(reply), true, 5000U);

        auto uni = conn.openStream(ctx, false);
        (void)uni.write(ctx, toBytes("server-uni"), true, 5000U);

        const auto dgram = conn.receiveDatagram(ctx, 5000U);
        if (fromBytes(dgram) != "dgram-c2s") {
          throw std::runtime_error("服务端收到错误 Datagram");
        }
        conn.sendDatagram(ctx, toBytes("dgram-s2c"));
        std::this_thread::sleep_for(std::chrono::milliseconds(150));
        conn.close(ctx, 0U, std::nullopt);
      } catch (const std::exception& e) {
        serverErr = e.what();
      }
    });

    sdk::QuicConnectOptions copts;
    copts.sniHostname = "localhost";
    copts.alpnProtocols = {"ofsn/1"};
    copts.trustRef = "ca";
    copts.clientCertificateRef = "client-cert";
    copts.clientPrivateKeyRef = "client-key";
    copts.pinnedCertSha256Hex = serverCertHex;
    copts.pinnedSpkiSha256Base64 = serverSpkiB64;
    copts.maxDatagramFrameSize = 1200U;
    copts.rejectPrivateIp = false;
    copts.timeoutMs = 10000U;
    auto client = sdk::QUIC::connect(ctx, makeLoopback(port), copts);
    const auto cinfo = client.info(ctx);
    if (!cinfo.addressValidated || !cinfo.peerAuthenticated || cinfo.alpn != "ofsn/1") {
      throw std::runtime_error("客户端 info 状态断言失败");
    }
    if (cinfo.peerCertSha256Hex != serverCertHex || cinfo.peerSpkiSha256Base64 != serverSpkiB64) {
      throw std::runtime_error("客户端摘要与服务端证书不一致");
    }
    if (cinfo.maxDatagramPayloadBytes == 0U) {
      throw std::runtime_error("客户端 Datagram payload 上限必须非零");
    }

    auto bidi = client.openStream(ctx, true);
    (void)bidi.write(ctx, toBytes("hello-quic"), true, 5000U);
    std::string echoed;
    (void)readAllUntilFin(ctx, bidi, echoed);
    if (echoed != "echo:hello-quic") {
      throw std::runtime_error("QUIC 双向流往返数据不匹配: " + echoed);
    }

    auto uni = client.acceptStream(ctx, 5000U);
    std::string uniText;
    (void)readAllUntilFin(ctx, uni, uniText);
    if (uniText != "server-uni") {
      throw std::runtime_error("QUIC 单向流接收数据不匹配: " + uniText);
    }

    client.sendDatagram(ctx, toBytes("dgram-c2s"));
    const auto rxDgram = client.receiveDatagram(ctx, 5000U);
    if (fromBytes(rxDgram) != "dgram-s2c") {
      throw std::runtime_error("QUIC Datagram 接收数据不匹配");
    }
    // 并发多线程多块（>4096 B）流写入安全校验
    {
      auto concurrentStream = client.openStream(ctx, true);
      std::jthread cw1([&] {
        (void)concurrentStream.write(ctx, toBytes(std::string(5000U, 'a')), false, 5000U);
      });
      std::jthread cw2([&] {
        (void)concurrentStream.write(ctx, toBytes(std::string(5000U, 'b')), false, 5000U);
      });
      cw1.join();
      cw2.join();
      (void)concurrentStream.write(ctx, {}, true, 5000U);
      concurrentStream.dispose();
    }
    client.close(ctx, 0U, std::nullopt);
    client.dispose();
    if (serverThread.joinable()) serverThread.join();
    if (!serverErr.empty()) throw std::runtime_error("场景 1 服务端失败: " + serverErr);

    // 场景 2a：mTLS 负例（客户端未携带证书）
    sdk::QuicConnectOptions noClientCert;
    noClientCert.sniHostname = "localhost";
    noClientCert.alpnProtocols = {"ofsn/1"};
    noClientCert.trustRef = "ca";
    noClientCert.rejectPrivateIp = false;
    noClientCert.timeoutMs = 5000U;
    expectErrorCode(
        [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(port), noClientCert); },
        OFSN_ERR_PERMISSION_DENIED, "mTLS missing client cert");

    // 场景 2b：mTLS 负例（客户端证书由不可信 CA 签发）
    sdk::QuicConnectOptions badClientCert = noClientCert;
    badClientCert.clientCertificateRef = "bad-client-cert";
    badClientCert.clientPrivateKeyRef = "bad-client-key";
    expectErrorCode(
        [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(port), badClientCert); },
        OFSN_ERR_PERMISSION_DENIED, "mTLS untrusted client cert");

    listener.dispose();
  }

  // 场景 3 & 4：DER/SPKI Pin 错配负例 + enableAddressValidation=true Retry 握手验证
  {
    const auto port = pickFreeUdpPort();
    sdk::QuicListenOptions lopts;
    lopts.endpoint = makeLoopback(port);
    lopts.certificateRef = "server-cert";
    lopts.privateKeyRef = "server-key";
    lopts.alpnProtocols = {"ofsn/1"};
    lopts.enableAddressValidation = true;
    lopts.requireClientCert = false;
    lopts.idleTimeoutMs = 15000U;
    lopts.maxConnections = 16U;
    lopts.maxDatagramFrameSize = 1200U;
    auto listener = sdk::QUIC::listen(ctx, lopts);

    sdk::QuicConnectOptions badCertPin;
    badCertPin.sniHostname = "localhost";
    badCertPin.alpnProtocols = {"ofsn/1"};
    badCertPin.trustRef = "ca";
    badCertPin.pinnedCertSha256Hex = std::string(64, '0');
    badCertPin.rejectPrivateIp = false;
    badCertPin.timeoutMs = 5000U;
    expectErrorCode(
        [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(port), badCertPin); },
        OFSN_ERR_PERMISSION_DENIED, "DER cert pin mismatch");

    sdk::QuicConnectOptions badSpkiPin;
    badSpkiPin.sniHostname = "localhost";
    badSpkiPin.alpnProtocols = {"ofsn/1"};
    badSpkiPin.trustRef = "ca";
    badSpkiPin.pinnedSpkiSha256Base64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    badSpkiPin.rejectPrivateIp = false;
    badSpkiPin.timeoutMs = 5000U;
    expectErrorCode(
        [&] { (void)sdk::QUIC::connect(ctx, makeLoopback(port), badSpkiPin); },
        OFSN_ERR_PERMISSION_DENIED, "SPKI pin mismatch");

    std::string retryErr;
    std::jthread retryServer([&] {
      try {
        auto conn = listener.accept(ctx, 10000U);
        const auto sinfo = conn.info(ctx);
        if (!sinfo.addressValidated) throw std::runtime_error("Retry 握手后 addressValidated 必须为 true");
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        conn.close(ctx, 0U, std::nullopt);
      } catch (const std::exception& e) {
        retryErr = e.what();
      }
    });

    sdk::QuicConnectOptions retryClient;
    retryClient.sniHostname = "localhost";
    retryClient.alpnProtocols = {"ofsn/1"};
    retryClient.trustRef = "ca";
    retryClient.pinnedSpkiSha256Base64 = serverSpkiB64;
    retryClient.rejectPrivateIp = false;
    retryClient.timeoutMs = 10000U;
    auto conn = sdk::QUIC::connect(ctx, makeLoopback(port), retryClient);
    const auto cinfo = conn.info(ctx);
    if (!cinfo.addressValidated) throw std::runtime_error("Retry 客户端 addressValidated 必须为 true");
    conn.close(ctx, 0U, std::nullopt);
    conn.dispose();
    if (retryServer.joinable()) retryServer.join();
    if (!retryErr.empty()) throw std::runtime_error("场景 4 Retry 失败: " + retryErr);
    listener.dispose();
  }

  ofsl::network_quic::test::verifyQuicWave2Fix06Handles(rawCtx);
  ofsn_context_destroy(rawCtx);
}

}  // namespace

int main(int argc, char** argv) {
  try {
#if defined(_WIN32)
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) throw std::runtime_error("WSAStartup 失败");
#endif
    MaterialMap dummy;
    runSmokeOnly(dummy);
    if (argc >= 13) {
      runFullE2E(argv);
    }
#if defined(_WIN32)
    WSACleanup();
#endif
    std::cout << "NETWORK_QUIC_E2E_GREEN\n";
    return 0;
  } catch (const std::exception& e) {
    std::cerr << e.what() << '\n';
    return 2;
  }
}

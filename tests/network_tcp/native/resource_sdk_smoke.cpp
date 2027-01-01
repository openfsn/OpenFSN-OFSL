#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#endif

#include "ofsn_network_tcp.h"
#include "ofsn_context.h"
#include "TCP.hpp"

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#if !defined(_WIN32)
int main() {
  std::cout << "NETWORK_TCP_C_ABI_SMOKE_SKIPPED_UNSUPPORTED_HOST\n";
  return 0;
}
#else

template <typename Operation, typename Poll>
ofsn_status_t waitTcpOperation(Operation* operation, Poll poll, ofsn_network_tcp_operation_state_t* outState) {
  ofsn_network_tcp_operation_state_t state = OFSN_NETWORK_TCP_OPERATION_PENDING;
  for (;;) {
    const auto status = poll(operation, &state);
    if (status != OFSN_OK) {
      if (outState != nullptr) *outState = state;
      return status;
    }
    if (state != OFSN_NETWORK_TCP_OPERATION_PENDING) {
      if (outState != nullptr) *outState = state;
      return OFSN_OK;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
}

ofsn_context_t* makeContext(const char* json) {
  ofsn_context_t* context = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(json), std::strlen(json), &context) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return context;
}

using TcpMaterialMap = std::map<std::string, std::vector<std::uint8_t>>;

ofsn_status_t resolveTcpTestMaterial(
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
  const auto* mapPtr = static_cast<const TcpMaterialMap*>(userData);
  const auto it = mapPtr->find(std::string(ref, static_cast<std::size_t>(refLen)));
  if (it == mapPtr->end()) return OFSN_ERR_INVALID_ARG;
  if (it->second.size() > maxBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outBytes = it->second.data();
  *outLen = static_cast<std::uint64_t>(it->second.size());
  *outToken = const_cast<void*>(static_cast<const void*>(it->second.data()));
  return OFSN_OK;
}

void releaseTcpTestMaterial(void*, void*) noexcept {}

std::vector<std::uint8_t> readTcpFileBytes(const char* path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) throw std::runtime_error(std::string("读取测试证书失败: ") + path);
  return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

int runTlsSsrfUdsMode(int argc, char** argv) {
  if (argc < 9) throw std::runtime_error("--tls-ssrf-uds 参数不足");
  const auto tlsPort = static_cast<std::uint16_t>(std::stoul(argv[2]));
  const std::string udsPath = argv[3];
  TcpMaterialMap materials;
  materials["ca"] = readTcpFileBytes(argv[4]);
  materials["client-cert"] = readTcpFileBytes(argv[5]);
  materials["client-key"] = readTcpFileBytes(argv[6]);
  const std::string serverCertHex = argv[7];
  const std::string serverSpkiB64 = argv[8];

  auto* rawCtx = makeContext(R"(["network.tcp.connect","network.tcp.read","network.tcp.write"])");
  if (ofsn_context_set_tls_material_resolver(
          rawCtx, resolveTcpTestMaterial, releaseTcpTestMaterial, &materials) != OFSN_OK) {
    ofsn_context_destroy(rawCtx);
    throw std::runtime_error("TCP TLS resolver 注册失败");
  }
  const openfsn::OfslContext ctx(rawCtx);
  const openfsn::network_capability::IPEndpoint ep{
      {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, tlsPort};

  // 1. SSRF 防护拦截 127.0.0.1
  {
    openfsn::network_tcp::TCPConnectOptions opts;
    opts.rejectPrivateIp = true;
    opts.timeoutMs = 2000U;
    const auto res = openfsn::network_tcp::TCP::connect(ctx, ep, opts);
    if (res.ok() || res.code() != OFSN_ERR_PERMISSION_DENIED) {
      throw std::runtime_error("TCP SSRF rejectPrivateIp 未拦截");
    }
  }

  // 2. AWS-LC TLS + mTLS + 双 Pin 正例往返
  {
    openfsn::network_tcp::TCPConnectOptions opts;
    opts.enableTls = true;
    opts.sniHostname = openfsn::String("localhost");
    opts.trustRef = openfsn::String("ca");
    opts.clientCertificateRef = openfsn::String("client-cert");
    opts.clientPrivateKeyRef = openfsn::String("client-key");
    opts.pinnedCertSha256Hex = openfsn::String(serverCertHex.data(), serverCertHex.size());
    opts.pinnedSpkiSha256Base64 = openfsn::String(serverSpkiB64.data(), serverSpkiB64.size());
    opts.alpnProtocols = openfsn::Array<openfsn::String>{"ofsl/tcp"};
    opts.rejectPrivateIp = false;
    opts.timeoutMs = 5000U;
    auto connRes = openfsn::network_tcp::TCP::connect(ctx, ep, opts);
    if (!connRes.ok()) throw std::runtime_error("TCP TLS connect 失败");
    auto sock = std::move(connRes.value());
    const openfsn::StringView req("ping-tls");
    if (!sock.write(ctx, openfsn::ByteSpan(req), openfsn::nullopt).ok()) {
      throw std::runtime_error("TCP TLS write 失败");
    }
    const auto replyRes = sock.read(ctx, 64U, openfsn::nullopt);
    if (!replyRes.ok() || std::string(replyRes.value().begin(), replyRes.value().end()) != "pong-tls") {
      throw std::runtime_error("TCP TLS 往返载荷不匹配");
    }
    sock.dispose();
  }

  // 3. SPKI Pin 错配负例（必须 fail-closed 拒绝）
  {
    openfsn::network_tcp::TCPConnectOptions opts;
    opts.enableTls = true;
    opts.sniHostname = openfsn::String("localhost");
    opts.trustRef = openfsn::String("ca");
    opts.clientCertificateRef = openfsn::String("client-cert");
    opts.clientPrivateKeyRef = openfsn::String("client-key");
    opts.alpnProtocols = openfsn::Array<openfsn::String>{"ofsl/tcp"};
    opts.pinnedSpkiSha256Base64 = openfsn::String("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
    opts.rejectPrivateIp = false;
    opts.timeoutMs = 5000U;
    const auto res = openfsn::network_tcp::TCP::connect(ctx, ep, opts);
    if (res.ok() || res.code() != OFSN_ERR_PERMISSION_DENIED) {
      throw std::runtime_error("TCP SPKI Pin 错配未拒绝");
    }
  }

  // 4. UDS / Windows Named Pipe 往返
  {
    openfsn::network_tcp::TCPConnectOptions opts;
    opts.udsPath = openfsn::String(udsPath.data(), udsPath.size());
    opts.timeoutMs = 5000U;
    const openfsn::network_capability::IPEndpoint dummy{
        {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 1};
    auto connRes = openfsn::network_tcp::TCP::connect(ctx, dummy, opts);
    if (!connRes.ok()) throw std::runtime_error("TCP UDS connect 失败");
    auto sock = std::move(connRes.value());
    const openfsn::StringView req("ping-uds");
    if (!sock.write(ctx, openfsn::ByteSpan(req), openfsn::nullopt).ok()) {
      throw std::runtime_error("TCP UDS write 失败");
    }
    const auto replyRes = sock.read(ctx, 64U, openfsn::nullopt);
    if (!replyRes.ok() || std::string(replyRes.value().begin(), replyRes.value().end()) != "pong-uds") {
      throw std::runtime_error("TCP UDS 往返载荷不匹配");
    }
    sock.dispose();
  }

  // 5. UDS + enableTls 缺省 sniHostname 必须 fail-closed 拒绝，IPv6 2001:db8::/32 与 2002::/16 必须被 SSRF 拦截
  {
    openfsn::network_tcp::TCPConnectOptions udsNoSni;
    udsNoSni.udsPath = openfsn::String(udsPath.data(), udsPath.size());
    udsNoSni.enableTls = true;
    udsNoSni.trustRef = openfsn::String("ca");
    udsNoSni.timeoutMs = 2000U;
    const openfsn::network_capability::IPEndpoint dummy{
        {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 1};
    const auto res = openfsn::network_tcp::TCP::connect(ctx, dummy, udsNoSni);
    if (res.ok() || res.code() != OFSN_ERR_INVALID_ARG) {
      throw std::runtime_error("TCP UDS+TLS 缺少 sniHostname 未拒绝");
    }
  }
  for (const char* v6Reserved : {"2001:db8::1", "2002:7f00:1::1"}) {
    openfsn::network_tcp::TCPConnectOptions ssrfV6;
    ssrfV6.rejectPrivateIp = true;
    ssrfV6.timeoutMs = 2000U;
    const openfsn::network_capability::IPEndpoint v6Ep{
        {openfsn::network_capability::IPFamily::IPV6, v6Reserved, openfsn::nullopt}, 443U};
    const auto res = openfsn::network_tcp::TCP::connect(ctx, v6Ep, ssrfV6);
    if (res.ok() || res.code() != OFSN_ERR_PERMISSION_DENIED) {
      throw std::runtime_error(std::string("TCP IPv6 SSRF 未拦截: ") + v6Reserved);
    }
  }

  ofsn_context_destroy(rawCtx);
  std::cout << "NETWORK_TCP_TLS_UDS_SSRF_GREEN\n";
  return 0;
}

int main(int argc, char** argv) {
  try {
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) return 10;
    if (argc >= 2 && std::string(argv[1]) == "--tls-ssrf-uds") {
      const int code = runTlsSsrfUdsMode(argc, argv);
      WSACleanup();
      return code;
    }
    SOCKET listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listener == INVALID_SOCKET) return 11;
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = 0;
    if (bind(listener, reinterpret_cast<const sockaddr*>(&address), sizeof(address)) != 0 || listen(listener, 1) != 0) return 12;
    int addressLength = sizeof(address);
    if (getsockname(listener, reinterpret_cast<sockaddr*>(&address), &addressLength) != 0) return 13;
    const auto port = ntohs(address.sin_port);
    std::atomic<int> accepts{0};
    std::atomic<int> requests{0};
    std::jthread server([&] {
      SOCKET client = accept(listener, nullptr, nullptr);
      if (client == INVALID_SOCKET) return;
      ++accepts;
      std::array<char, 4> input{};
      int received = 0;
      while (received < 4) {
        const int count = recv(client, input.data() + received, 4 - received, 0);
        if (count <= 0) break;
        received += count;
      }
      if (received == 4 && std::memcmp(input.data(), "ping", 4) == 0) {
        ++requests;
        send(client, "pong", 4, 0);
      }
      shutdown(client, SD_SEND);
      closesocket(client);
    });

    auto* denied = makeContext("[]");
    auto* allowed = makeContext("[\"network.tcp.connect\",\"network.tcp.read\",\"network.tcp.write\"]");
    const std::string endpoint = "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":" + std::to_string(port) + "}";
    const std::string connectOptions = "{\"keepAliveMs\":null,\"noDelay\":true,\"provider\":null,\"rejectPrivateIp\":false,\"timeoutMs\":1000}";
    const std::string operationOptions = "{\"provider\":null,\"timeoutMs\":1000}";

    ofsn_tcp_connect_operation_t* connectOperation = nullptr;
    if (ofsn_tcp_connect(denied,
        reinterpret_cast<const std::uint8_t*>(endpoint.data()), endpoint.size(),
        reinterpret_cast<const std::uint8_t*>(connectOptions.data()), connectOptions.size(),
        &connectOperation) != OFSN_ERR_PERMISSION_DENIED || connectOperation != nullptr) return 20;
    if (ofsn_tcp_connect(allowed,
        reinterpret_cast<const std::uint8_t*>(endpoint.data()), endpoint.size(),
        reinterpret_cast<const std::uint8_t*>(connectOptions.data()), connectOptions.size(),
        &connectOperation) != OFSN_OK || connectOperation == nullptr) return 21;
    ofsn_network_tcp_operation_state_t state{};
    if (waitTcpOperation(connectOperation, ofsn_tcp_connect_operation_poll, &state) != OFSN_OK
        || state != OFSN_NETWORK_TCP_OPERATION_READY) return 22;
    ofsn_tcp_socket_t* socket = nullptr;
    if (ofsn_tcp_connect_operation_take_socket(connectOperation, &socket) != OFSN_OK || socket == nullptr) return 23;
    if (ofsn_tcp_connect_operation_take_socket(connectOperation, &socket) != OFSN_ERR_BUSY) return 24;
    if (ofsn_tcp_connect_operation_destroy(connectOperation) != OFSN_OK) return 25;

    ofsn_tcp_socket_write_operation_t* writeOperation = nullptr;
    if (ofsn_tcp_socket_write(allowed, socket,
        reinterpret_cast<const std::uint8_t*>("ping"), 4,
        reinterpret_cast<const std::uint8_t*>(operationOptions.data()), operationOptions.size(),
        &writeOperation) != OFSN_OK || writeOperation == nullptr) return 30;
    if (waitTcpOperation(writeOperation, ofsn_tcp_socket_write_operation_poll, &state) != OFSN_OK
        || state != OFSN_NETWORK_TCP_OPERATION_READY) return 30;
    std::uint64_t written = 0;
    if (ofsn_tcp_socket_write_operation_take_scalar(writeOperation, &written) != OFSN_OK || written != 4) return 31;
    if (ofsn_tcp_socket_write_operation_destroy(writeOperation) != OFSN_OK) return 32;

    ofsn_tcp_socket_read_operation_t* readOperation = nullptr;
    if (ofsn_tcp_socket_read(allowed, socket, 4,
        reinterpret_cast<const std::uint8_t*>(operationOptions.data()), operationOptions.size(),
        &readOperation) != OFSN_OK || readOperation == nullptr) return 40;
    if (waitTcpOperation(readOperation, ofsn_tcp_socket_read_operation_poll, &state) != OFSN_OK
        || state != OFSN_NETWORK_TCP_OPERATION_READY) return 40;
    std::uint64_t outputLength = 0;
    if (ofsn_tcp_socket_read_operation_take_bytes(readOperation, nullptr, 0, &outputLength) != OFSN_OK || outputLength != 4) return 41;
    std::array<std::uint8_t, 4> output{};
    if (ofsn_tcp_socket_read_operation_take_bytes(readOperation, output.data(), output.size(), &outputLength) != OFSN_OK
        || std::memcmp(output.data(), "pong", 4) != 0) return 42;
    if (ofsn_tcp_socket_read_operation_destroy(readOperation) != OFSN_OK) return 43;

    outputLength = 0;
    if (ofsn_tcp_socket_info(allowed, socket, nullptr, 0, &outputLength) != OFSN_OK || outputLength == 0) return 49;
    std::array<std::uint8_t, 4096> info{};
    const auto infoStatus = ofsn_tcp_socket_info(allowed, socket, info.data(), info.size(), &outputLength);
    if (infoStatus != OFSN_OK || outputLength == 0) return 50;
    if (std::string(reinterpret_cast<const char*>(info.data()), outputLength).find("base64") != std::string::npos) return 51;
    if (ofsn_tcp_socket_destroy(socket) != OFSN_OK) return 52;

    server.join();
    if (accepts.load() != 1 || requests.load() != 1) return 60;
    closesocket(listener);

    SOCKET sdkListener = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (sdkListener == INVALID_SOCKET) return 70;
    sockaddr_in sdkAddress{};
    sdkAddress.sin_family = AF_INET;
    sdkAddress.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    sdkAddress.sin_port = 0;
    if (bind(sdkListener, reinterpret_cast<const sockaddr*>(&sdkAddress), sizeof(sdkAddress)) != 0
        || listen(sdkListener, 1) != 0) return 71;
    addressLength = sizeof(sdkAddress);
    if (getsockname(sdkListener, reinterpret_cast<sockaddr*>(&sdkAddress), &addressLength) != 0) return 72;
    const auto sdkPort = ntohs(sdkAddress.sin_port);
    std::atomic<int> sdkAccepts{0};
    std::jthread sdkServer([&] {
      SOCKET client = accept(sdkListener, nullptr, nullptr);
      if (client == INVALID_SOCKET) return;
      ++sdkAccepts;
      closesocket(client);
    });
    const openfsn::OfslContext sdkContext(allowed);
    const openfsn::network_capability::IPEndpoint sdkEndpoint{
        {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, sdkPort};
    // FIX-01 默认启用 rejectPrivateIp，环回测试需显式放行并保证失败路径先关闭监听 socket 避免 jthread 死锁。
    openfsn::network_tcp::TCPConnectOptions sdkConnectOptions;
    sdkConnectOptions.rejectPrivateIp = false;
    sdkConnectOptions.timeoutMs = 5000U;
    auto sdkSocketRes = openfsn::network_tcp::TCP::connect(sdkContext, sdkEndpoint, sdkConnectOptions);
    if (!sdkSocketRes.ok()) {
      closesocket(sdkListener);
      throw std::runtime_error("TCP SDK connect 失败");
    }
    auto sdkSocket = std::move(sdkSocketRes.value());
    const auto sdkInfoRes = sdkSocket.info(sdkContext);
    if (!sdkInfoRes.ok() || sdkInfoRes.value().peer.port != sdkPort) {
      sdkSocket.dispose();
      closesocket(sdkListener);
      return 73;
    }
    sdkSocket.dispose();
    sdkServer.join();
    closesocket(sdkListener);
    if (sdkAccepts.load() != 1) return 74;

    ofsn_context_destroy(denied);
    ofsn_context_destroy(allowed);
    WSACleanup();
    std::cout << "NETWORK_TCP_C_ABI_HARNESS_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}
#endif

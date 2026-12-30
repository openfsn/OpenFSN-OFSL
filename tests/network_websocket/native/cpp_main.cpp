#include "network_websocket_core.h"
#include "ofsn_context.h"
#include "security_wave2_fixture.hpp"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <variant>
#include <vector>

namespace ws = ofsl::network_websocket;
namespace pal = ofsl::network::pal;

template <typename Function>
void expectStatus(Function&& function, ofsn_status_t expected, const char* label) {
  try {
    function();
  } catch (const pal::NetworkProviderError& error) {
    if (error.status() == expected) return;
    throw std::runtime_error(std::string(label) + " 返回了错误状态：expected="
                             + std::to_string(static_cast<int>(expected))
                             + " actual=" + std::to_string(static_cast<int>(error.status())));
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

ofsn_context_t* makeContext(const std::string& permissions) {
  ofsn_context_t* context = nullptr;
  if (ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(permissions.data()),
          permissions.size(), &context) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return context;
}

std::string endpoint(std::uint16_t port, const char* path) {
  return "ws://127.0.0.1:" + std::to_string(port) + path;
}

ofsn_status_t resolveWsV217Material(
    void* userData, const char* ref, std::uint64_t refLen, std::uint32_t, std::uint64_t maxBytes,
    const std::uint8_t** outBytes, std::uint64_t* outLen, void** outToken) noexcept {
  if (userData == nullptr || ref == nullptr || outBytes == nullptr || outLen == nullptr || outToken == nullptr) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto* m = static_cast<const std::map<std::string, std::vector<std::uint8_t>>*>(userData);
  const auto it = m->find(std::string(ref, static_cast<std::size_t>(refLen)));
  if (it == m->end()) return OFSN_ERR_INVALID_ARG;
  if (it->second.size() > maxBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outBytes = it->second.data();
  *outLen = static_cast<std::uint64_t>(it->second.size());
  *outToken = const_cast<void*>(static_cast<const void*>(it->second.data()));
  return OFSN_OK;
}

void releaseWsV217Material(void*, void*) noexcept {}

std::vector<std::uint8_t> readWsV217File(const char* path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) throw std::runtime_error(std::string("读取测试证书失败: ") + path);
  return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

int runWssTlsSsrfMode(int argc, char** argv) {
  if (argc < 8) throw std::runtime_error("--wss-tls-ssrf 参数不足");
  const auto wssPort = static_cast<std::uint16_t>(std::stoul(argv[2]));
  std::map<std::string, std::vector<std::uint8_t>> materials;
  materials["ca"] = readWsV217File(argv[3]);
  materials["client-cert"] = readWsV217File(argv[4]);
  materials["client-key"] = readWsV217File(argv[5]);
  const std::string serverCertHex = argv[6];
  const std::string serverSpkiB64 = argv[7];

  auto* ctx = makeContext(
      R"(["network.websocket.connect","network.websocket.read","network.websocket.write","network.websocket.close"])");
  if (ofsn_context_set_tls_material_resolver(
          ctx, resolveWsV217Material, releaseWsV217Material, &materials) != OFSN_OK) {
    ofsn_context_destroy(ctx);
    throw std::runtime_error("WebSocket TLS resolver 注册失败");
  }
  ws::WebSocketCore core;
  const std::string wssUrl = "wss://localhost:" + std::to_string(wssPort) + "/ws";

  // 1. SSRF 拦截环回地址
  {
    ws::WebSocketConnectOptions opts;
    opts.rejectPrivateIp = true;
    opts.connectAddress = "127.0.0.1";
    opts.sniHostname = "localhost";
    opts.trustRef = "ca";
    opts.clientCertificateRef = "client-cert";
    opts.clientPrivateKeyRef = "client-key";
    opts.timeoutMs = 3000U;
    expectStatus([&] { (void)core.connect(ctx, wssUrl, opts); },
                 OFSN_ERR_PERMISSION_DENIED, "WSS rejectPrivateIp");
  }

  // 2. AWS-LC WSS + mTLS + connectAddress/sniHostname + DER/SPKI 双 Pin 往返
  {
    ws::WebSocketConnectOptions opts;
    opts.connectAddress = "127.0.0.1";
    opts.sniHostname = "localhost";
    opts.trustRef = "ca";
    opts.clientCertificateRef = "client-cert";
    opts.clientPrivateKeyRef = "client-key";
    opts.pinnedCertSha256Hex = serverCertHex;
    opts.pinnedSpkiSha256Base64 = serverSpkiB64;
    opts.rejectPrivateIp = false;
    opts.timeoutMs = 5000U;
    auto conn = core.connect(ctx, wssUrl, opts);
    conn->write(ctx, ws::NetworkTextMessageWire{"ws-ping"});
    const auto rx = conn->read(ctx);
    const auto* textMsg = std::get_if<ws::NetworkTextMessageWire>(&rx);
    if (textMsg == nullptr || textMsg->text != "ws-pong") {
      throw std::runtime_error("WSS mTLS 往返消息不匹配");
    }
    conn->close(ctx, static_cast<std::uint16_t>(1000), "done");
    conn->dispose();
  }

  // 3. SPKI Pin 错配负例
  {
    ws::WebSocketConnectOptions opts;
    opts.connectAddress = "127.0.0.1";
    opts.sniHostname = "localhost";
    opts.trustRef = "ca";
    opts.clientCertificateRef = "client-cert";
    opts.clientPrivateKeyRef = "client-key";
    opts.pinnedSpkiSha256Base64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    opts.rejectPrivateIp = false;
    opts.timeoutMs = 5000U;
    expectStatus([&] { (void)core.connect(ctx, wssUrl, opts); },
                 OFSN_ERR_PERMISSION_DENIED, "WSS SPKI Pin 错配");
  }

  ofsn_context_destroy(ctx);
  std::cout << "NETWORK_WEBSOCKET_V217_TLS_SSRF_GREEN\n";
  return 0;
}

int main(int argc, char** argv) {
  try {
    if (argc >= 2 && std::string(argv[1]) == "--wss-tls-ssrf") {
      return runWssTlsSsrfMode(argc, argv);
    }
    if (argc != 2) throw std::runtime_error("缺少 fixture port");
    const auto port = static_cast<std::uint16_t>(std::stoul(argv[1]));
    ws::WebSocketCore core;
    auto* denied = makeContext("[]");
    expectStatus([&] { (void)core.connect(denied, endpoint(port, "/idle")); }, OFSN_ERR_PERMISSION_DENIED, "connect permission");
    ofsn_context_destroy(denied);

    auto* allowed = makeContext("[\"network.websocket.connect\",\"network.websocket.read\",\"network.websocket.write\",\"network.websocket.close\"]");
    ws::WebSocketConnectOptions unsupported{};
    unsupported.provider = pal::NetworkProviderMode::WebSocketGateway;
    expectStatus([&] { (void)core.connect(allowed, endpoint(port, "/idle"), unsupported); }, OFSN_ERR_NOT_SUPPORTED, "gateway mode");

    ws::WebSocketConnectOptions poisoned{};
    poisoned.headers.entries.push_back({"X-Test", "super-secret\r\nInjected: yes"});
    try {
      (void)core.connect(allowed, endpoint(port, "/idle"), poisoned);
      throw std::runtime_error("header 注入未拒绝");
    } catch (const pal::NetworkProviderError& error) {
      if (error.status() != OFSN_ERR_INVALID_ARG || std::string(error.what()).find("super-secret") != std::string::npos) {
        throw std::runtime_error("header 错误未脱敏");
      }
    }
    ws::WebSocketConnectOptions loopbackOpts{};
    loopbackOpts.rejectPrivateIp = false;
    const auto ordinaryPathUrl = endpoint(port, "/network/train");
    auto ordinaryPath = core.connect(allowed, ordinaryPathUrl, loopbackOpts);
    if (ordinaryPath->info(allowed).url != ordinaryPathUrl) {
      throw std::runtime_error("包含 t/r/n 的 WebSocket path 被错误拒绝");
    }
    ordinaryPath->close(allowed, static_cast<std::uint16_t>(1000), "done");
    ordinaryPath->dispose();
    const std::vector<std::string> rejectedPathSuffixes{
        std::string("/invalid\tpath"), std::string("/invalid\rpath"),
        std::string("/invalid\npath"), std::string("/invalid\\path")};
    for (const auto& rejectedPath : rejectedPathSuffixes) {
      const auto rejectedUrl = endpoint(port, rejectedPath.c_str());
      expectStatus([&] { (void)core.connect(allowed, rejectedUrl); },
                   OFSN_ERR_INVALID_ARG, "WebSocket path 控制字符或反斜杠");
    }

    auto* connectOnly = makeContext("[\"network.websocket.connect\"]");
    auto limited = core.connect(connectOnly, endpoint(port, "/idle"), loopbackOpts);
    expectStatus([&] { (void)limited->read(connectOnly); }, OFSN_ERR_PERMISSION_DENIED, "read permission");
    limited->dispose();
    ofsn_context_destroy(connectOnly);

    ws::WebSocketConnectOptions options{};
    options.subprotocols = {"chat", "fallback"};
    options.headers.entries = {{"X-Trace", "first"}, {"X-Trace", "second"}};
    options.maxMessageBytes = 1024;
    options.rejectPrivateIp = false;
    auto connection = core.connect(allowed, endpoint(port, "/echo"), options);
    const auto opened = connection->info(allowed);
    if (opened.url != endpoint(port, "/echo") || opened.subprotocol != std::optional<std::string>("chat")
        || opened.state != ws::WebSocketConnectionStateWire::Open) {
      throw std::runtime_error("handshake info 错误");
    }

    connection->write(allowed, ws::NetworkTextMessageWire{"hello"});
    const auto text = connection->read(allowed);
    if (!std::holds_alternative<ws::NetworkTextMessageWire>(text)
        || std::get<ws::NetworkTextMessageWire>(text).text != "hello") {
      throw std::runtime_error("fragmented text 重组错误");
    }
    const std::vector<std::byte> binary{std::byte{0}, std::byte{1}, std::byte{2}};
    connection->write(allowed, ws::NetworkBinaryMessageWire{binary});
    const auto binaryReply = connection->read(allowed);
    if (!std::holds_alternative<ws::NetworkBinaryMessageWire>(binaryReply)
        || std::get<ws::NetworkBinaryMessageWire>(binaryReply).data != binary) {
      throw std::runtime_error("binary raw payload 错误");
    }
    const std::string invalidUtf8("\xc3\x28", 2);
    expectStatus([&] { connection->write(allowed, ws::NetworkTextMessageWire{invalidUtf8}); }, OFSN_ERR_INVALID_ARG, "invalid UTF-8 write");
    expectStatus([&] { (void)connection->close(allowed, static_cast<std::uint16_t>(999), "bad"); }, OFSN_ERR_INVALID_ARG, "invalid close code");
    connection->close(allowed, static_cast<std::uint16_t>(1000), "done");
    connection->close(allowed, static_cast<std::uint16_t>(1000), "done");
    if (connection->info(allowed).state != ws::WebSocketConnectionStateWire::Closed) {
      throw std::runtime_error("close handshake 状态错误");
    }
    connection->dispose();
    expectStatus([&] { (void)connection->info(allowed); }, OFSN_ERR_NOT_INITIALIZED, "disposed info");

    auto timeoutFragments = core.connect(allowed, endpoint(port, "/timeout-fragments"), loopbackOpts);
    ws::WebSocketReadOptions fragmentedRead{};
    fragmentedRead.timeoutMs = 100;
    expectStatus([&] { (void)timeoutFragments->read(allowed, fragmentedRead); },
                 OFSN_ERR_TIMEOUT, "fragment absolute deadline");
    if (timeoutFragments->info(allowed).state != ws::WebSocketConnectionStateWire::Open) {
      throw std::runtime_error("fragment timeout 错误关闭 connection");
    }
    timeoutFragments->dispose();

    auto timeoutClose = core.connect(allowed, endpoint(port, "/timeout-close"), loopbackOpts);
    expectStatus([&] { timeoutClose->close(allowed, static_cast<std::uint16_t>(1000), "timeout"); },
                 OFSN_ERR_TIMEOUT, "close absolute deadline");
    if (timeoutClose->info(allowed).state != ws::WebSocketConnectionStateWire::Failed) {
      throw std::runtime_error("close timeout 未进入 failed");
    }
    timeoutClose->dispose();

    auto oversize = core.connect(allowed, endpoint(port, "/oversize"), loopbackOpts);
    ws::WebSocketReadOptions tiny{};
    tiny.maxMessageBytes = 4;
    expectStatus([&] { (void)oversize->read(allowed, tiny); }, OFSN_ERR_RESOURCE_EXHAUSTED, "oversize fragmented message");
    if (oversize->info(allowed).state != ws::WebSocketConnectionStateWire::Failed) throw std::runtime_error("oversize 未进入 failed");
    oversize->dispose();

    for (const auto path : {"/invalid", "/masked", "/orphan"}) {
      auto malformed = core.connect(allowed, endpoint(port, path), loopbackOpts);
      expectStatus([&] { (void)malformed->read(allowed); }, OFSN_ERR_INVALID_ARG, "malformed server frame");
      malformed->dispose();
    }

    auto slow = core.connect(allowed, endpoint(port, "/slow"), loopbackOpts);
    ws::WebSocketReadOptions quick{};
    quick.timeoutMs = 25;
    expectStatus([&] { (void)slow->read(allowed, quick); }, OFSN_ERR_TIMEOUT, "read timeout");
    if (slow->info(allowed).state != ws::WebSocketConnectionStateWire::Open) throw std::runtime_error("timeout 错误关闭 connection");

    pal::WebSocketOperationControl control;
    std::atomic<ofsn_status_t> cancelled{OFSN_OK};
    std::thread pendingCancel([&] {
      try {
        ws::WebSocketReadOptions wait{};
        wait.timeoutMs = 5000;
        (void)slow->read(allowed, wait, &control);
      } catch (const pal::NetworkProviderError& error) {
        cancelled.store(error.status());
      }
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(60));
    control.cancel();
    pendingCancel.join();
    if (cancelled.load() != OFSN_ERR_BUSY) throw std::runtime_error("cancel 未中断 pending read");

    std::atomic<ofsn_status_t> disposed{OFSN_OK};
    std::thread pendingDispose([&] {
      try {
        ws::WebSocketReadOptions wait{};
        wait.timeoutMs = 5000;
        (void)slow->read(allowed, wait);
      } catch (const pal::NetworkProviderError& error) {
        disposed.store(error.status());
      }
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(60));
    slow->dispose();
    slow->dispose();
    pendingDispose.join();
    if (disposed.load() != OFSN_ERR_NOT_INITIALIZED) throw std::runtime_error("dispose 未中断 pending read");

    ws::test::verifyWebSocketWave2Security(core, allowed, port);
    ofsn_context_destroy(allowed);
    std::cout << "NETWORK_WEBSOCKET_NATIVE_HARNESS_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}

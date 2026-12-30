// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-verification
// 统一单事件循环 Network Server 全协议端到端验收场景：同端口 HTTP/1.1+HTTP/2+HTTP/3+WSS、mTLS、UDS、drain 与抗 DoS 负例。

#pragma once

#include "network_tcp_provider.hpp"
#include "unified_server_e2e_extra.h"

#if defined(OFSL_SERVER_TEST_HAS_LIBCURL)
#include <curl/curl.h>
#endif

#include <atomic>
#include <chrono>
#include <cstring>
#include <iostream>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

struct UnifiedE2EResolverState final {
  std::vector<std::uint8_t> ca;
  std::vector<std::uint8_t> serverCert;
  std::vector<std::uint8_t> serverKey;
  std::vector<std::uint8_t> clientCert;
  std::vector<std::uint8_t> clientKey;
  std::vector<std::uint8_t> badClientCert;
  std::vector<std::uint8_t> badClientKey;
  std::atomic<std::uint32_t> resolved{0};
  std::atomic<std::uint32_t> released{0};
};

ofsn_status_t resolveUnifiedE2EMaterial(
    void* userData,
    const char* reference,
    std::uint64_t referenceLength,
    std::uint32_t purpose,
    std::uint64_t maximumBytes,
    const std::uint8_t** outBytes,
    std::uint64_t* outLength,
    void** outToken) {
  auto& st = *static_cast<UnifiedE2EResolverState*>(userData);
  const std::string_view ref(reference, static_cast<std::size_t>(referenceLength));
  const std::vector<std::uint8_t>* mat = nullptr;
  if (ref == "e2e-ca" && purpose == OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE) {
    mat = &st.ca;
  } else if (ref == "e2e-server-cert" && purpose == OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE) {
    mat = &st.serverCert;
  } else if (ref == "e2e-server-key" && purpose == OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY) {
    mat = &st.serverKey;
  } else if (ref == "e2e-client-cert" && purpose == OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE) {
    mat = &st.clientCert;
  } else if (ref == "e2e-client-key" && purpose == OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY) {
    mat = &st.clientKey;
  } else if (ref == "e2e-bad-client-cert" && purpose == OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE) {
    mat = &st.badClientCert;
  } else if (ref == "e2e-bad-client-key" && purpose == OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY) {
    mat = &st.badClientKey;
  } else {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (mat->empty() || mat->size() > maximumBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outBytes = mat->data();
  *outLength = mat->size();
  *outToken = new std::uint8_t{1};
  ++st.resolved;
  return OFSN_OK;
}

void releaseUnifiedE2EMaterial(void* userData, void* token) {
  auto& st = *static_cast<UnifiedE2EResolverState*>(userData);
  ++st.released;
  delete static_cast<std::uint8_t*>(token);
}

#if defined(OFSL_SERVER_TEST_HAS_LIBCURL)
struct CurlGetResult final {
  long status = 0;
  long httpVersion = 0;
  std::string headers;
  std::string body;
};

size_t writeCurlBody(char* ptr, size_t size, size_t nmemb, void* userdata) {
  auto* out = static_cast<std::string*>(userdata);
  out->append(ptr, size * nmemb);
  return size * nmemb;
}

size_t writeCurlHeaders(char* ptr, size_t size, size_t nmemb, void* userdata) {
  auto* out = static_cast<std::string*>(userdata);
  out->append(ptr, size * nmemb);
  return size * nmemb;
}

CurlGetResult performCurlGet(
    const std::string& url,
    const std::string& caPath,
    long httpVersion) {
  static const int sCurlInit = (curl_global_init(CURL_GLOBAL_DEFAULT), 0);
  (void)sCurlInit;
  CURL* curl = curl_easy_init();
  if (curl == nullptr) throw std::runtime_error("curl_easy_init 失败");
  struct CurlGuard final {
    CURL* ptr;
    ~CurlGuard() noexcept { curl_easy_cleanup(ptr); }
  } guard{curl};

  CurlGetResult res;
  curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
  curl_easy_setopt(curl, CURLOPT_CAINFO, caPath.c_str());
  curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 1L);
  curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 2L);
  curl_easy_setopt(curl, CURLOPT_HTTP_VERSION, httpVersion);
  curl_easy_setopt(curl, CURLOPT_TIMEOUT, 6L);
  curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, writeCurlBody);
  curl_easy_setopt(curl, CURLOPT_WRITEDATA, &res.body);
  curl_easy_setopt(curl, CURLOPT_HEADERFUNCTION, writeCurlHeaders);
  curl_easy_setopt(curl, CURLOPT_HEADERDATA, &res.headers);
  const CURLcode rc = curl_easy_perform(curl);
  if (rc != CURLE_OK) {
    throw std::runtime_error(
        "curl_easy_perform 失败 (" + url + "): " + std::string(curl_easy_strerror(rc)));
  }
  curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &res.status);
  curl_easy_getinfo(curl, CURLINFO_HTTP_VERSION, &res.httpVersion);
  return res;
}
#endif

std::vector<std::byte> toBytes(std::string_view text) {
  std::vector<std::byte> out(text.size());
  if (!text.empty()) std::memcpy(out.data(), text.data(), text.size());
  return out;
}

std::string fromBytes(const std::vector<std::byte>& bytes) {
  return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size());
}

void verifySamePortMultiProtocol(
    ofsn_context_t* rawCtx,
    const openfsn::network_server::OfslContext& sdkCtx,
    const std::string& caPath) {
#if !defined(OFSL_SERVER_TEST_HAS_LIBCURL)
  (void)rawCtx;
  (void)sdkCtx;
  (void)caPath;
  throw std::runtime_error("缺少 OFSL_SERVER_TEST_HAS_LIBCURL，无法验证 HTTP/1.1+HTTP/2+HTTP/3");
#else
  namespace sdk = openfsn::network_server;
  sdk::NetworkListenOptions opts{};
  opts.protocol = sdk::NetworkServerProtocol::HTTP;
  opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
  opts.placement = sdk::NetworkServerPlacement::LOCAL;
  opts.tls = sdk::ServerTLSOptions{
      sdk::ServerTLSMode::TERMINATE,
      "e2e-server-cert", "e2e-server-key",
      std::nullopt, std::nullopt,
      std::vector<std::string>{"h2", "http/1.1"},
      true, true};
  opts.limits = sdk::NetworkServerLimits{
      32U, 65536U, 5000U, 5000U, 3000U, 3000U, 5000U, 10U, 16384U, 65536U};

  auto listener = sdk::Server::listen(sdkCtx, opts);
  const auto info = listener.info(sdkCtx);
  const auto port = info.endpoint.port;

  std::mutex workersMutex;
  std::vector<std::thread> workers;
  std::thread acceptThread = std::thread([&]() {
    for (;;) {
      std::shared_ptr<sdk::NetworkSession> sessPtr;
      try {
        auto s = listener.accept(sdkCtx, openfsn::network_capability::NetworkOperationOptions{5000U, std::nullopt});
        sessPtr = std::make_shared<sdk::NetworkSession>(std::move(s));
      } catch (...) {
        break;
      }
      std::lock_guard lock(workersMutex);
      workers.push_back(std::thread([&sdkCtx, sess = std::move(sessPtr)]() {
        try {
          for (;;) {
            const auto frame = sess->read(sdkCtx, {16384U, 4000U});
            if (std::holds_alternative<sdk::NetworkServerFrameHttpRequest>(frame)) {
              const auto& req = std::get<sdk::NetworkServerFrameHttpRequest>(frame);
              std::string payload = "unknown";
              if (req.target == "/h1") payload = "h1-ok";
              else if (req.target == "/h2") payload = "h2-ok";
              else if (req.target == "/h3") payload = "h3-ok";
              sess->write(sdkCtx, sdk::NetworkServerFrameHttpResponse{
                  req.requestId, 200U,
                  {{{"Content-Type", "text/plain"}}},
                  std::vector<std::uint8_t>(payload.begin(), payload.end()), true}, std::nullopt);
            } else if (std::holds_alternative<sdk::NetworkServerFrameWebsocket>(frame)) {
              const auto& ws = std::get<sdk::NetworkServerFrameWebsocket>(frame).message;
              if (std::holds_alternative<openfsn::network_capability::NetworkMessageText>(ws)) {
                const auto& txt = std::get<openfsn::network_capability::NetworkMessageText>(ws).text;
                if (txt == "ws-text") {
                  sess->write(sdkCtx, sdk::NetworkServerFrameWebsocket{
                      openfsn::network_capability::NetworkMessageText{"ws-text-ack"}}, std::nullopt);
                }
              } else if (std::holds_alternative<openfsn::network_capability::NetworkMessageBinary>(ws)) {
                const auto& bin = std::get<openfsn::network_capability::NetworkMessageBinary>(ws).data;
                if (bin == std::vector<std::uint8_t>{0x11U, 0x22U}) {
                  sess->write(sdkCtx, sdk::NetworkServerFrameWebsocket{
                      openfsn::network_capability::NetworkMessageBinary{{0x22U, 0x11U}}}, std::nullopt);
                  break;
                }
              }
            } else {
              break;
            }
          }
        } catch (...) {}
        try { sess->close(sdkCtx, std::nullopt, std::nullopt); } catch (...) {}
        try { sess->dispose(); } catch (...) {}
      }));
    }
  });

  try {
    const std::string base = "https://localhost:" + std::to_string(port);
    const auto r1 = performCurlGet(base + "/h1", caPath, CURL_HTTP_VERSION_1_1);
    if (r1.status != 200L || r1.body != "h1-ok"
        || r1.headers.find("Alt-Svc: h3=\":" + std::to_string(port) + "\"") == std::string::npos) {
      throw std::runtime_error("HTTP/1.1 同端口校验失败: status=" + std::to_string(r1.status)
                               + " body=" + r1.body + " headers=" + r1.headers);
    }
    std::cout << "UNIFIED_SAME_PORT_HTTP1_ALT_SVC_GREEN\n" << std::flush;

    const auto r2 = performCurlGet(base + "/h2", caPath, CURL_HTTP_VERSION_2_0);
    if (r2.status != 200L || r2.httpVersion != CURL_HTTP_VERSION_2_0 || r2.body != "h2-ok") {
      throw std::runtime_error("HTTP/2 同端口 ALPN 协商或响应校验失败");
    }
    std::cout << "UNIFIED_SAME_PORT_HTTP2_GREEN\n" << std::flush;

    const auto r3 = performCurlGet(base + "/h3", caPath, CURL_HTTP_VERSION_3ONLY);
    if (r3.status != 200L || r3.httpVersion != CURL_HTTP_VERSION_3 || r3.body != "h3-ok") {
      throw std::runtime_error("HTTP/3 同端口 QUIC UDP 协商或响应校验失败");
    }
    std::cout << "UNIFIED_SAME_PORT_HTTP3_GREEN\n" << std::flush;

    pal::WebSocketProviderConnectOptions wsOpts{};
    wsOpts.timeoutMs = 5000;
    wsOpts.trustRef = "e2e-ca";
    wsOpts.rejectPrivateIp = false;
    auto wsClient = pal::connectNativeWebSocket(
        rawCtx, pal::NetworkProviderMode::Auto,
        "wss://localhost:" + std::to_string(port) + "/ws", wsOpts);
    const std::string wsPing = "ws-text";
    wsClient->sendFrame(pal::WebSocketFrameOpcode::Text, true, toBytes(wsPing), 5000);
    const auto wsReply1 = wsClient->readFrame(1024, 5000);
    if (wsReply1.opcode != pal::WebSocketFrameOpcode::Text || fromBytes(wsReply1.payload) != "ws-text-ack") {
      throw std::runtime_error("同端口 WSS 文本帧往返失败");
    }
    const std::vector<std::byte> binReq{std::byte{0x11}, std::byte{0x22}};
    wsClient->sendFrame(pal::WebSocketFrameOpcode::Binary, true, binReq, 5000);
    const auto wsReply2 = wsClient->readFrame(1024, 5000);
    if (wsReply2.opcode != pal::WebSocketFrameOpcode::Binary
        || wsReply2.payload != std::vector<std::byte>{std::byte{0x22}, std::byte{0x11}}) {
      throw std::runtime_error("同端口 WSS 二进制帧往返失败");
    }
    wsClient->sendFrame(pal::WebSocketFrameOpcode::Close, true, {}, 2000);
    wsClient->dispose();
    std::cout << "UNIFIED_SAME_PORT_WSS_GREEN\n" << std::flush;
  } catch (...) {
    listener.dispose();
    acceptThread.join();
    std::lock_guard lock(workersMutex);
    for (auto& w : workers) if (w.joinable()) w.join();
    throw;
  }

  listener.dispose();
  acceptThread.join();
  {
    std::lock_guard lock(workersMutex);
    for (auto& w : workers) if (w.joinable()) w.join();
  }
#endif
}

void verifyTcpMtls(
    ofsn_context_t* rawCtx,
    const openfsn::network_server::OfslContext& sdkCtx) {
  namespace sdk = openfsn::network_server;
  sdk::NetworkListenOptions opts{};
  opts.protocol = sdk::NetworkServerProtocol::TCP;
  opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
  opts.placement = sdk::NetworkServerPlacement::LOCAL;
  opts.tls = sdk::ServerTLSOptions{
      sdk::ServerTLSMode::TERMINATE,
      "e2e-server-cert", "e2e-server-key",
      "e2e-ca", true,
      std::nullopt, false, false};

  auto listener = sdk::Server::listen(sdkCtx, opts);
  const auto port = listener.info(sdkCtx).endpoint.port;

  TestThread serverThread([&] {
    auto session = listener.accept(sdkCtx, openfsn::network_capability::NetworkOperationOptions{5000U, std::nullopt});
    const auto frame = session.read(sdkCtx, {1024U, 5000U});
    if (!std::holds_alternative<sdk::NetworkServerFrameTcp>(frame)) {
      throw std::runtime_error("TCP mTLS frame 类型错误");
    }
    const auto& bytes = std::get<sdk::NetworkServerFrameTcp>(frame).data;
    if (std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()) != "mtls-ping") {
      throw std::runtime_error("TCP mTLS 请求荷载错误");
    }
    session.write(sdkCtx, sdk::NetworkServerFrameTcp{
        std::vector<std::uint8_t>{'m', 't', 'l', 's', '-', 'p', 'o', 'n', 'g'}}, std::nullopt);
    session.close(sdkCtx, std::nullopt, std::nullopt);
    session.dispose();
  });

  const pal::TCPProviderEndpoint ep{pal::TCPProviderAddressFamily::IPv4, "127.0.0.1", std::nullopt, port};

  {
    pal::TCPProviderConnectOptions validOpts{};
    validOpts.timeoutMs = 5000;
    validOpts.enableTls = true;
    validOpts.sniHostname = "localhost";
    validOpts.trustRef = "e2e-ca";
    validOpts.clientCertificateRef = "e2e-client-cert";
    validOpts.clientPrivateKeyRef = "e2e-client-key";
    validOpts.rejectPrivateIp = false;
    auto client = pal::connectNativeTCP(rawCtx, pal::NetworkProviderMode::Auto, ep, validOpts);
    (void)client->write(toBytes("mtls-ping"), 5000);
    const auto reply = client->read(64, 5000);
    if (fromBytes(reply) != "mtls-pong") {
      throw std::runtime_error("TCP mTLS 合法客户端往返失败");
    }
    client->dispose();
  }
  serverThread.join();

  auto expectMtlsRejected = [&](pal::TCPProviderConnectOptions badOpts, const char* label) {
    bool rejected = false;
    try {
      auto sock = pal::connectNativeTCP(rawCtx, pal::NetworkProviderMode::Auto, ep, badOpts);
      const auto data = sock->read(64, 2000);
      if (data.empty()) rejected = true;
      sock->dispose();
    } catch (const pal::NetworkProviderError&) {
      rejected = true;
    }
    if (!rejected) throw std::runtime_error(std::string(label) + " 未被 mTLS 拒绝");
  };

  pal::TCPProviderConnectOptions noCertOpts{};
  noCertOpts.timeoutMs = 2000;
  noCertOpts.enableTls = true;
  noCertOpts.sniHostname = "localhost";
  noCertOpts.trustRef = "e2e-ca";
  noCertOpts.rejectPrivateIp = false;
  expectMtlsRejected(noCertOpts, "无客户端证书");

  pal::TCPProviderConnectOptions untrustedCertOpts = noCertOpts;
  untrustedCertOpts.clientCertificateRef = "e2e-bad-client-cert";
  untrustedCertOpts.clientPrivateKeyRef = "e2e-bad-client-key";
  expectMtlsRejected(untrustedCertOpts, "非法 CA 客户端证书");

  listener.dispose();
  std::cout << "UNIFIED_TCP_MTLS_GREEN\n" << std::flush;
}

void verifyUdsServerAndClient(
    ofsn_context_t* rawCtx,
    const openfsn::network_server::OfslContext& sdkCtx) {
  namespace sdk = openfsn::network_server;
  const auto tick = std::to_string(
      std::chrono::steady_clock::now().time_since_epoch().count());
#if defined(_WIN32)
  const std::string rawPipe = "\\\\.\\pipe\\ofsl_uds_raw_" + tick;
  const std::string httpPipe = "\\\\.\\pipe\\ofsl_uds_http_" + tick;
#else
  const std::string rawPipe = "/tmp/ofsl_uds_raw_" + tick + ".sock";
  const std::string httpPipe = "/tmp/ofsl_uds_http_" + tick + ".sock";
#endif

  // 1. UDS 原始流监听与客户端往返。
  {
    sdk::NetworkListenOptions opts{};
    opts.protocol = sdk::NetworkServerProtocol::UDS;
    opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
    opts.placement = sdk::NetworkServerPlacement::LOCAL;
    opts.udsPath = rawPipe;
    auto listener = sdk::Server::listen(sdkCtx, opts);

    TestThread serverThread([&] {
      auto session = listener.accept(sdkCtx, openfsn::network_capability::NetworkOperationOptions{5000U, std::nullopt});
      const auto frame = session.read(sdkCtx, {1024U, 5000U});
      if (!std::holds_alternative<sdk::NetworkServerFrameTcp>(frame)) {
        throw std::runtime_error("UDS raw frame 类型错误");
      }
      const auto& d = std::get<sdk::NetworkServerFrameTcp>(frame).data;
      if (std::string(reinterpret_cast<const char*>(d.data()), d.size()) != "uds-raw") {
        throw std::runtime_error("UDS raw 荷载错误");
      }
      session.write(sdkCtx, sdk::NetworkServerFrameTcp{
          std::vector<std::uint8_t>{'u', 'd', 's', '-', 'a', 'c', 'k'}}, std::nullopt);
      session.close(sdkCtx, std::nullopt, std::nullopt);
      session.dispose();
    });

    pal::TCPProviderConnectOptions clientOpts{};
    clientOpts.timeoutMs = 5000;
    clientOpts.udsPath = rawPipe;
    const pal::TCPProviderEndpoint dummyEp{pal::TCPProviderAddressFamily::IPv4, "127.0.0.1", std::nullopt, 0};
    auto client = pal::connectNativeTCP(rawCtx, pal::NetworkProviderMode::Auto, dummyEp, clientOpts);
    (void)client->write(toBytes("uds-raw"), 5000);
    const auto reply = client->read(64, 5000);
    if (fromBytes(reply) != "uds-ack") throw std::runtime_error("UDS raw 客户端往返失败");
    client->dispose();
    serverThread.join();
    listener.dispose();
  }

  // 2. HTTP-over-UDS 监听与客户端往返。
  {
    sdk::NetworkListenOptions opts{};
    opts.protocol = sdk::NetworkServerProtocol::HTTP;
    opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
    opts.placement = sdk::NetworkServerPlacement::LOCAL;
    opts.udsPath = httpPipe;
    auto listener = sdk::Server::listen(sdkCtx, opts);

    TestThread serverThread([&] {
      auto session = listener.accept(sdkCtx, openfsn::network_capability::NetworkOperationOptions{5000U, std::nullopt});
      const auto frame = session.read(sdkCtx, {4096U, 5000U});
      if (!std::holds_alternative<sdk::NetworkServerFrameHttpRequest>(frame)) {
        throw std::runtime_error("HTTP over UDS frame 类型错误");
      }
      const auto& req = std::get<sdk::NetworkServerFrameHttpRequest>(frame);
      if (req.target != "/uds-http") throw std::runtime_error("HTTP over UDS target 错误");
      const std::string body = "uds-http-ok";
      session.write(sdkCtx, sdk::NetworkServerFrameHttpResponse{
          req.requestId, 200U, {{{"Content-Type", "text/plain"}}},
          std::vector<std::uint8_t>(body.begin(), body.end()), true}, std::nullopt);
      session.close(sdkCtx, std::nullopt, std::nullopt);
      session.dispose();
    });

    pal::TCPProviderConnectOptions clientOpts{};
    clientOpts.timeoutMs = 5000;
    clientOpts.udsPath = httpPipe;
    const pal::TCPProviderEndpoint dummyEp{pal::TCPProviderAddressFamily::IPv4, "127.0.0.1", std::nullopt, 0};
    auto client = pal::connectNativeTCP(rawCtx, pal::NetworkProviderMode::Auto, dummyEp, clientOpts);
    (void)client->write(
        toBytes("GET /uds-http HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"), 5000);
    std::string rawResp;
    for (;;) {
      const auto chunk = client->read(4096, 5000);
      if (chunk.empty()) break;
      rawResp += fromBytes(chunk);
    }
    client->dispose();
    serverThread.join();
    listener.dispose();
    if (rawResp.find("HTTP/1.1 200") == std::string::npos || rawResp.find("uds-http-ok") == std::string::npos) {
      throw std::runtime_error("HTTP over UDS 响应校验失败: " + rawResp);
    }
  }
  std::cout << "UNIFIED_UDS_GREEN\n" << std::flush;
}

void verifyGracefulDrain(const openfsn::network_server::OfslContext& sdkCtx) {
  namespace sdk = openfsn::network_server;
  sdk::NetworkListenOptions opts{};
  opts.protocol = sdk::NetworkServerProtocol::HTTP;
  opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
  opts.placement = sdk::NetworkServerPlacement::LOCAL;
  auto listener = sdk::Server::listen(sdkCtx, opts);
  const auto port = listener.info(sdkCtx).endpoint.port;

  std::atomic<bool> inFlightAccepted{false};
  std::atomic<bool> rejectVerified{false};
  TestThread client1([&] {
    const auto sock = connectLoopback(port);
    sendText(sock, "GET /slow-drain HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    const auto resp = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(5000));
    closeSocket(sock);
    if (!resp.has_value() || resp->find("HTTP/1.1 200") == std::string::npos
        || resp->find("drained-ok") == std::string::npos) {
      throw std::runtime_error("drain 期间在途请求未正常完成");
    }
  });

  TestThread worker([&] {
    auto session = listener.accept(sdkCtx, openfsn::network_capability::NetworkOperationOptions{5000U, std::nullopt});
    const auto frame = session.read(sdkCtx, {4096U, 5000U});
    if (!std::holds_alternative<sdk::NetworkServerFrameHttpRequest>(frame)) {
      throw std::runtime_error("drain 在途请求 kind 错误");
    }
    inFlightAccepted.store(true);
    std::this_thread::sleep_for(std::chrono::milliseconds(160));
    const auto& req = std::get<sdk::NetworkServerFrameHttpRequest>(frame);
    const std::string body = "drained-ok";
    session.write(sdkCtx, sdk::NetworkServerFrameHttpResponse{
        req.requestId, 200U, {{{"Content-Type", "text/plain"}}},
        std::vector<std::uint8_t>(body.begin(), body.end()), true}, std::nullopt);
    session.close(sdkCtx, std::nullopt, std::nullopt);
    session.dispose();
  });

  while (!inFlightAccepted.load()) std::this_thread::sleep_for(std::chrono::milliseconds(5));

  TestThread rejectProbe([&] {
    std::this_thread::sleep_for(std::chrono::milliseconds(40));
    bool rejected = false;
    try {
      const auto sock = connectLoopback(port);
      sendText(sock, "GET /after-drain HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      const auto resp = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(800));
      closeSocket(sock);
      if (!resp.has_value() || resp->find("HTTP/1.1 200") == std::string::npos) rejected = true;
    } catch (...) {
      rejected = true;
    }
    rejectVerified.store(rejected);
  });

  listener.drain(sdkCtx, 2000U);
  rejectProbe.join();
  worker.join();
  client1.join();
  if (!rejectVerified.load()) throw std::runtime_error("drain 期间未拒绝新连接");
  listener.dispose();
  std::cout << "UNIFIED_DRAIN_GREEN\n" << std::flush;
}

void verifyAntiDosNegatives(const openfsn::network_server::OfslContext& sdkCtx) {
  namespace sdk = openfsn::network_server;

  // 1. Slowloris headerTimeoutMs = 120 强断。
  {
    sdk::NetworkListenOptions opts{};
    opts.protocol = sdk::NetworkServerProtocol::HTTP;
    opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
    opts.placement = sdk::NetworkServerPlacement::LOCAL;
    opts.limits = sdk::NetworkServerLimits{
        8U, 65536U, 5000U, 5000U, 120U, 3000U, 5000U, 10U, 16384U, 65536U};
    auto listener = sdk::Server::listen(sdkCtx, opts);
    const auto port = listener.info(sdkCtx).endpoint.port;
    const auto sock = connectLoopback(port);
    sendText(sock, "GET /slowloris HTTP/1.1\r\nHost: localhost\r\n");
    const auto start = std::chrono::steady_clock::now();
    const auto eofCheck = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(1500));
    const auto elapsed = std::chrono::steady_clock::now() - start;
    closeSocket(sock);
    listener.dispose();
    if (eofCheck.has_value() || elapsed > std::chrono::milliseconds(1200)) {
      throw std::runtime_error("Slowloris headerTimeoutMs 未及时强断");
    }
  }

  // 2. maxHeaderBytes = 64 -> 431 并断连。
  {
    sdk::NetworkListenOptions opts{};
    opts.protocol = sdk::NetworkServerProtocol::HTTP;
    opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
    opts.placement = sdk::NetworkServerPlacement::LOCAL;
    opts.limits = sdk::NetworkServerLimits{
        8U, 65536U, 5000U, 5000U, 3000U, 3000U, 5000U, 10U, 64U, 65536U};
    auto listener = sdk::Server::listen(sdkCtx, opts);
    const auto port = listener.info(sdkCtx).endpoint.port;
    const auto sock = connectLoopback(port);
    sendText(sock,
        "GET /big-header HTTP/1.1\r\nHost: localhost\r\n"
        "X-Oversized-Header: 01234567890123456789012345678901234567890123456789\r\n\r\n");
    const auto resp = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(2000));
    closeSocket(sock);
    listener.dispose();
    if (!resp.has_value() || resp->find("431") == std::string::npos) {
      throw std::runtime_error("maxHeaderBytes 未返回 431 强断");
    }
  }

  // 3. maxRequestsPerConnection = 2 -> 第 3 次请求返回 400 并强断。
  {
    sdk::NetworkListenOptions opts{};
    opts.protocol = sdk::NetworkServerProtocol::HTTP;
    opts.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
    opts.placement = sdk::NetworkServerPlacement::LOCAL;
    opts.limits = sdk::NetworkServerLimits{
        8U, 65536U, 5000U, 5000U, 3000U, 3000U, 5000U, 2U, 16384U, 65536U};
    auto listener = sdk::Server::listen(sdkCtx, opts);
    const auto port = listener.info(sdkCtx).endpoint.port;
    TestThread serverThread([&] {
      auto session = listener.accept(sdkCtx, openfsn::network_capability::NetworkOperationOptions{5000U, std::nullopt});
      for (int i = 0; i < 2; ++i) {
        const auto frame = session.read(sdkCtx, {4096U, 5000U});
        const auto& req = std::get<sdk::NetworkServerFrameHttpRequest>(frame);
        const std::string body = "ok";
        session.write(sdkCtx, sdk::NetworkServerFrameHttpResponse{
            req.requestId, 200U, {{{"Content-Type", "text/plain"}}},
            std::vector<std::uint8_t>(body.begin(), body.end()), true}, std::nullopt);
      }
      try { (void)session.read(sdkCtx, {4096U, 1500U}); } catch (...) {}
      session.dispose();
    });

    const auto sock = connectLoopback(port);
    for (int i = 0; i < 2; ++i) {
      sendText(sock, "GET /ka HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n");
      const auto resp = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(3000));
      if (!resp.has_value() || resp->find("200") == std::string::npos) {
        closeSocket(sock);
        throw std::runtime_error("maxRequestsPerConnection 前两次 keep-alive 失败");
      }
    }
    sendText(sock, "GET /ka HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n");
    const auto third = receiveHTTPResponseOrEOF(sock, std::chrono::milliseconds(3000));
    closeSocket(sock);
    serverThread.join();
    listener.dispose();
    if (third.has_value() && third->find("400") == std::string::npos) {
      throw std::runtime_error("maxRequestsPerConnection 第 3 次请求未返回 400 或强断");
    }
  }

  std::cout << "UNIFIED_ANTIDOS_GREEN\n" << std::flush;
}

void verifyUnifiedDrainSessionDisposeRace(ofsn_context_t* rawCtx) {
  // 并发 drain + session dispose 生命周期验证，确保停服不会与会话清理竞态悬垂。
  const openfsn::network_server::OfslContext sdkCtx(rawCtx);
  openfsn::network_server::NetworkListenOptions lifecycleOpts{};
  lifecycleOpts.protocol = openfsn::network_server::NetworkServerProtocol::HTTP;
  lifecycleOpts.endpoint = {
      {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
  lifecycleOpts.placement = openfsn::network_server::NetworkServerPlacement::LOCAL;
  auto lifecycleListener = openfsn::network_server::Server::listen(sdkCtx, lifecycleOpts);
  const auto lifecyclePort = lifecycleListener.info(sdkCtx).endpoint.port;
  TestThread lifecycleClient([&] {
    const auto s = connectLoopback(lifecyclePort);
    sendText(s, "GET /life HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    (void)receiveHTTPResponseOrEOF(s, std::chrono::milliseconds(1500));
    closeSocket(s);
  });
  auto lifecycleSess = lifecycleListener.accept(
      sdkCtx, openfsn::network_capability::NetworkOperationOptions{3000U, std::nullopt});
  TestThread closer([&] { lifecycleSess.dispose(); });
  lifecycleListener.drain(sdkCtx, 500U);
  closer.join();
  lifecycleClient.join();
  lifecycleListener.dispose();
}

int runUnifiedServerE2EScenarios(int argc, char** argv) {
  if (argc < 9) {
    throw std::runtime_error("--unified-e2e 需要 7 个 PEM 路径参数");
  }
  UnifiedE2EResolverState resolver{};
  resolver.ca = readTestTLSMaterial(argv[2]);
  resolver.serverCert = readTestTLSMaterial(argv[3]);
  resolver.serverKey = readTestTLSMaterial(argv[4]);
  resolver.clientCert = readTestTLSMaterial(argv[5]);
  resolver.clientKey = readTestTLSMaterial(argv[6]);
  resolver.badClientCert = readTestTLSMaterial(argv[7]);
  resolver.badClientKey = readTestTLSMaterial(argv[8]);

  ofsn_context_t* rawCtx = makeContext(
      "[\"network.server.listen\",\"network.server.accept\",\"network.server.read\","
      "\"network.server.write\",\"network.server.close\",\"network.tcp.connect\","
      "\"network.tcp.read\",\"network.tcp.write\",\"network.websocket.connect\","
      "\"network.websocket.read\",\"network.websocket.write\",\"network.websocket.close\","
      "\"network.http.open\",\"network.http.read\",\"network.http.write\"]");
  struct Guard final {
    ofsn_context_t* ctx;
    ~Guard() noexcept { ofsn_context_destroy(ctx); }
  } ctxGuard{rawCtx};

  if (ofsn_context_set_tls_material_resolver(
          rawCtx, resolveUnifiedE2EMaterial, releaseUnifiedE2EMaterial, &resolver) != OFSN_OK) {
    throw std::runtime_error("注册 E2E TLS resolver 失败");
  }

  const openfsn::network_server::OfslContext sdkCtx(rawCtx);
  verifySamePortMultiProtocol(rawCtx, sdkCtx, argv[2]);
  verifyTcpMtls(rawCtx, sdkCtx);
  verifyUdsServerAndClient(rawCtx, sdkCtx);
  verifyGracefulDrain(sdkCtx);
  verifyAntiDosNegatives(sdkCtx);
  verifyH1BodySlowlorisDeadline(sdkCtx);
  verifyH2ImmediateRstOnLimit(sdkCtx);
#if defined(OFSL_SERVER_TEST_HAS_LIBCURL)
  verifyH3MultiEventSse(sdkCtx, argv[2], [](const std::string& url, const std::string& ca, long ver) {
    return performCurlGet(url, ca, ver);
  });
#endif

  if (resolver.resolved.load() == 0U || resolver.resolved.load() != resolver.released.load()) {
    throw std::runtime_error("E2E TLS 材料 resolve/release 不配平");
  }
  std::cout << "OFSL_UNIFIED_SERVER_E2E_GREEN\n" << std::flush;
  return 0;
}

}  // namespace

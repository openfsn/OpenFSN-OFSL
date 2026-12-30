#pragma once

#include <algorithm>
#include <iostream>

namespace {

pal::HTTPProviderRequest httpsRequest(
    std::uint16_t port, std::string_view target = "/secure") {
  return {"GET", "https://localhost:" + std::to_string(port) + std::string(target), {}};
}

void expectHTTPSFailure(
    ofsn_context_t* context,
    std::uint16_t port,
    std::optional<std::string> trustRef,
    ofsn_status_t expected,
    const char* label,
    bool useMismatchedHostname = false) {
  pal::HTTPProviderOpenOptions options{};
  options.timeoutMs = 3000;
  options.trustRef = std::move(trustRef);
  options.rejectPrivateIp = false;
  auto request = httpsRequest(port);
  if (useMismatchedHostname) {
    request.url = "https://127.0.0.1:" + std::to_string(port) + "/secure";
  }
  expectStatus([&] {
    auto exchange = pal::openNativeHTTP(
        context, pal::NetworkProviderMode::Auto, request, options);
    (void)exchange->write({}, true, 3000);
    (void)exchange->info();
  }, expected, label);
}

void verifyHTTPS(ofsn_context_t* context) {
  const openfsn::network_server::OfslContext sdkContext(context);
  openfsn::network_server::NetworkListenOptions options{};
  options.protocol = openfsn::network_server::NetworkServerProtocol::HTTP;
  options.endpoint = {
      {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
  options.placement = openfsn::network_server::NetworkServerPlacement::LOCAL;
  options.tls = openfsn::network_server::ServerTLSOptions{
      openfsn::network_server::ServerTLSMode::TERMINATE,
      "fixture-cert", "fixture-key"};
  options.limits = openfsn::network_server::NetworkServerLimits{
      8U, 65536U, 5000U, 5000U};
  auto listener = openfsn::network_server::Server::listen(
      sdkContext, options);
  const auto info = listener.info(sdkContext);

  expectHTTPSFailure(context, info.endpoint.port, std::nullopt,
                     OFSN_ERR_PERMISSION_DENIED, "HTTPS 默认信任拒绝测试 CA");
  expectHTTPSFailure(context, info.endpoint.port, "fixture-trust",
                     OFSN_ERR_PERMISSION_DENIED, "HTTPS hostname 验证", true);
  expectHTTPSFailure(context, info.endpoint.port, "fixture-invalid",
                     OFSN_ERR_INVALID_ARG, "HTTPS trust bundle 格式");

  constexpr std::size_t streamingBodySize = 32768U;
  const std::vector<std::uint8_t> streamingBody(streamingBodySize, static_cast<std::uint8_t>('x'));
  TestThread client([&] {
    pal::HTTPProviderOpenOptions clientOptions{};
    clientOptions.timeoutMs = 5000;
    clientOptions.trustRef = "fixture-trust";
    clientOptions.rejectPrivateIp = false;
    {
      auto exchange = pal::openNativeHTTP(
          context, pal::NetworkProviderMode::Auto,
          httpsRequest(info.endpoint.port, "/secure/one"), clientOptions);
      if (exchange->write({}, true, 5000) != 0U) {
        throw std::runtime_error("HTTPS 第一请求写入错误");
      }
      const auto head = exchange->info();
      const auto body = exchange->read(16U, 5000);
      if (head.status != 200U || !body.end
          || body.data != std::vector<std::byte>{
              std::byte{'s'}, std::byte{'e'}, std::byte{'c'},
              std::byte{'u'}, std::byte{'r'}, std::byte{'e'}}) {
        throw std::runtime_error("HTTPS 可信证书响应错误");
      }
      exchange->dispose();
      std::cout << "TLS_HTTPS_CLIENT_FIRST_GREEN\n" << std::flush;
    }
    {
      auto exchange = pal::openNativeHTTP(
          context, pal::NetworkProviderMode::Auto,
          httpsRequest(info.endpoint.port, "/secure/stream"), clientOptions);
      if (exchange->write({}, true, 5000) != 0U) {
        throw std::runtime_error("HTTPS 流式请求写入错误");
      }
      const auto head = exchange->info();
      std::vector<std::byte> body;
      std::size_t readCount = 0U;
      bool ended = false;
      while (!ended) {
        const auto chunk = exchange->read(4096U, 5000);
        ++readCount;
        body.insert(body.end(), chunk.data.begin(), chunk.data.end());
        ended = chunk.end;
      }
      if (head.status != 200U || readCount < 2U || body.size() != streamingBody.size()
          || !std::all_of(body.begin(), body.end(), [](std::byte value) {
            return value == std::byte{'x'};
          })) {
        throw std::runtime_error("HTTPS 有界流式读取错误");
      }
      exchange->dispose();
      std::cout << "TLS_HTTPS_CLIENT_STREAM_GREEN\n" << std::flush;
    }
  });
  auto session = listener.accept(sdkContext, openfsn::network_capability::NetworkOperationOptions{
      5000U, std::nullopt});
  const auto firstRequest = session.read(sdkContext, {4096U, 5000U});
  if (!std::holds_alternative<openfsn::network_server::NetworkServerFrameHttpRequest>(firstRequest)) {
    throw std::runtime_error("HTTPS request kind 错误");
  }
  const auto& firstFrame = std::get<openfsn::network_server::NetworkServerFrameHttpRequest>(firstRequest);
  std::cout << "TLS_HTTPS_SERVER_FIRST_READ_GREEN\n" << std::flush;
  if (firstFrame.target != "/secure/one") throw std::runtime_error("HTTPS 第一请求目标错误");
  session.write(sdkContext, openfsn::network_server::NetworkServerFrameHttpResponse{
      firstFrame.requestId, 200,
      {{{"Content-Type", "text/plain"}, {"Content-Length", "6"}}},
      {'s', 'e', 'c', 'u', 'r', 'e'}, true}, std::nullopt);
  std::cout << "TLS_HTTPS_SERVER_FIRST_WRITE_GREEN\n" << std::flush;
  const auto secondRequest = session.read(sdkContext, {4096U, 5000U});
  if (!std::holds_alternative<openfsn::network_server::NetworkServerFrameHttpRequest>(secondRequest)) {
    throw std::runtime_error("HTTPS keep-alive 第二请求 kind 错误");
  }
  const auto& secondFrame = std::get<openfsn::network_server::NetworkServerFrameHttpRequest>(secondRequest);
  std::cout << "TLS_HTTPS_SERVER_SECOND_READ_GREEN\n" << std::flush;
  if (secondFrame.target != "/secure/stream"
      || secondFrame.requestId == firstFrame.requestId) {
    throw std::runtime_error("HTTPS keep-alive requestId 或目标错误");
  }
  session.write(sdkContext, openfsn::network_server::NetworkServerFrameHttpResponse{
      secondFrame.requestId, 200,
      {{{"Content-Type", "application/octet-stream"},
        {"Content-Length", std::to_string(streamingBody.size())}}},
      streamingBody, true}, std::nullopt);
  std::cout << "TLS_HTTPS_SERVER_SECOND_WRITE_GREEN\n" << std::flush;
  session.close(sdkContext, std::nullopt, std::nullopt);
  client.join();
  session.dispose();
  listener.dispose();
}

void expectWSSFailure(
    ofsn_context_t* context,
    std::uint16_t port,
    std::optional<std::string> trustRef,
    ofsn_status_t expected,
    const char* label,
    bool useMismatchedHostname = false) {
  pal::WebSocketProviderConnectOptions options{};
  options.timeoutMs = 3000;
  options.trustRef = std::move(trustRef);
  options.rejectPrivateIp = false;
  const auto host = useMismatchedHostname ? "127.0.0.1" : "localhost";
  expectStatus([&] {
    (void)pal::connectNativeWebSocket(
        context, pal::NetworkProviderMode::Auto,
        "wss://" + std::string(host) + ":" + std::to_string(port) + "/secure",
        options);
  }, expected, label);
}

void verifyWSS(ofsn_context_t* context) {
  const openfsn::network_server::OfslContext sdkContext(context);
  openfsn::network_server::NetworkListenOptions options{};
  options.protocol = openfsn::network_server::NetworkServerProtocol::WEBSOCKET;
  options.endpoint = {
      {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
  options.placement = openfsn::network_server::NetworkServerPlacement::LOCAL;
  options.tls = openfsn::network_server::ServerTLSOptions{
      openfsn::network_server::ServerTLSMode::TERMINATE,
      "fixture-cert", "fixture-key"};
  options.limits = openfsn::network_server::NetworkServerLimits{
      8U, 4096U, 5000U, 5000U};
  auto listener = openfsn::network_server::Server::listen(
      sdkContext, options);
  const auto info = listener.info(sdkContext);

  expectWSSFailure(context, info.endpoint.port, std::nullopt,
                   OFSN_ERR_PERMISSION_DENIED, "WSS 默认信任拒绝测试 CA");
  expectWSSFailure(context, info.endpoint.port, "fixture-trust",
                   OFSN_ERR_PERMISSION_DENIED, "WSS hostname 验证", true);
  expectWSSFailure(context, info.endpoint.port, "fixture-invalid",
                   OFSN_ERR_INVALID_ARG, "WSS trust bundle 格式");

  TestThread client([&] {
    pal::WebSocketProviderConnectOptions clientOptions{};
    clientOptions.timeoutMs = 5000;
    clientOptions.trustRef = "fixture-trust";
    clientOptions.rejectPrivateIp = false;
    auto connection = pal::connectNativeWebSocket(
        context, pal::NetworkProviderMode::Auto,
        "wss://localhost:" + std::to_string(info.endpoint.port) + "/secure",
        clientOptions);
    const std::vector<std::byte> payload{
        std::byte{'h'}, std::byte{'e'}, std::byte{'l'},
        std::byte{'l'}, std::byte{'o'}};
    connection->sendFrame(pal::WebSocketFrameOpcode::Text, true, payload, 5000);
    const auto response = connection->readFrame(16U, 5000);
    if (response.opcode != pal::WebSocketFrameOpcode::Binary
        || response.payload != std::vector<std::byte>{std::byte{1}, std::byte{2}}) {
      throw std::runtime_error("WSS 可信证书响应错误");
    }
    connection->dispose();
  });
  auto session = listener.accept(sdkContext, openfsn::network_capability::NetworkOperationOptions{
      5000U, std::nullopt});
  const auto message = session.read(sdkContext, {1024U, 5000U});
  if (!std::holds_alternative<openfsn::network_server::NetworkServerFrameWebsocket>(message)
      || !std::holds_alternative<openfsn::network_capability::NetworkMessageText>(
          std::get<openfsn::network_server::NetworkServerFrameWebsocket>(message).message)
      || std::get<openfsn::network_capability::NetworkMessageText>(
          std::get<openfsn::network_server::NetworkServerFrameWebsocket>(message).message).text != "hello") {
    throw std::runtime_error("WSS request frame 错误");
  }
  session.write(sdkContext, openfsn::network_server::NetworkServerFrameWebsocket{
      openfsn::network_capability::NetworkMessageBinary{{1U, 2U}}}, std::nullopt);
  session.close(sdkContext, static_cast<std::uint16_t>(1000), "done");
  client.join();
  session.dispose();
  listener.dispose();
}

void configureTLSResolver(
    int argc,
    char** argv,
    ofsn_context_t* context,
    TestTLSMaterialResolver& resolver,
    int pathOffset = 1) {
  if (pathOffset < 1 || argc != pathOffset + 5) {
    throw std::runtime_error("缺少 TLS fixture 路径");
  }
  resolver.certificate = readTestTLSMaterial(argv[pathOffset]);
  resolver.privateKey = readTestTLSMaterial(argv[pathOffset + 1]);
  resolver.mismatchedPrivateKey = readTestTLSMaterial(argv[pathOffset + 2]);
  resolver.trustBundle = readTestTLSMaterial(argv[pathOffset + 3]);
  resolver.expiredCertificate = readTestTLSMaterial(argv[pathOffset + 4]);
  if (ofsn_context_set_tls_material_resolver(
          context, resolveTestTLSMaterial, releaseTestTLSMaterial,
          &resolver) != OFSN_OK) {
    throw std::runtime_error("TLS resolver 注册失败");
  }
}

openfsn::network_server::NetworkListenOptions browserTLSOptions(
    openfsn::network_server::NetworkServerProtocol protocol) {
  openfsn::network_server::NetworkListenOptions options{};
  options.protocol = protocol;
  options.endpoint = {
      {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 0};
  options.placement = openfsn::network_server::NetworkServerPlacement::LOCAL;
  options.tls = openfsn::network_server::ServerTLSOptions{
      openfsn::network_server::ServerTLSMode::TERMINATE,
      "fixture-cert", "fixture-key"};
  options.limits = openfsn::network_server::NetworkServerLimits{
      4U, 65536U, 10000U, 10000U};
  return options;
}

void verifyTLSReleaseBalance(const TestTLSMaterialResolver& resolver);

int runBrowserTLSFixture(int argc, char** argv) {
  auto* context = makeContext(
      "[\"network.server.listen\",\"network.server.accept\",\"network.server.read\","
      "\"network.server.write\",\"network.server.close\"]");
  const openfsn::network_server::OfslContext sdkContext(context);
  TestTLSMaterialResolver resolver;
  configureTLSResolver(argc, argv, context, resolver, 2);
  auto httpsListener = openfsn::network_server::Server::listen(
      sdkContext,
      browserTLSOptions(openfsn::network_server::NetworkServerProtocol::HTTP));
  auto wssListener = openfsn::network_server::Server::listen(
      sdkContext,
      browserTLSOptions(openfsn::network_server::NetworkServerProtocol::WEBSOCKET));
  const auto httpsPort = httpsListener.info(sdkContext).endpoint.port;
  const auto wssPort = wssListener.info(sdkContext).endpoint.port;
  std::cout << "OFSL_BROWSER_TLS_READY {\"httpsPort\":" << httpsPort
            << ",\"wssPort\":" << wssPort << "}\n" << std::flush;

  TestThread httpsServer([&] {
    auto session = httpsListener.accept(sdkContext,
        openfsn::network_capability::NetworkOperationOptions{10000U, std::nullopt});
    const auto request = session.read(sdkContext, {4096U, 10000U});
    if (!std::holds_alternative<openfsn::network_server::NetworkServerFrameHttpRequest>(request)) {
      throw std::runtime_error("Firefox HTTPS request kind 错误");
    }
    const auto& frame = std::get<openfsn::network_server::NetworkServerFrameHttpRequest>(request);
    const std::string body = "browser-https";
    session.write(sdkContext, openfsn::network_server::NetworkServerFrameHttpResponse{
        frame.requestId, 200,
        {{{"Content-Type", "text/html; charset=utf-8"},
          {"Content-Length", std::to_string(body.size())}}},
        std::vector<std::uint8_t>(body.begin(), body.end()), true}, std::nullopt);
    session.close(sdkContext, std::nullopt, std::nullopt);
    session.dispose();
  });
  TestThread wssServer([&] {
    auto session = wssListener.accept(sdkContext,
        openfsn::network_capability::NetworkOperationOptions{10000U, std::nullopt});
    const auto message = session.read(sdkContext, {4096U, 10000U});
    if (!std::holds_alternative<openfsn::network_server::NetworkServerFrameWebsocket>(message)) {
      throw std::runtime_error("Firefox WSS message kind 错误");
    }
    session.write(sdkContext, openfsn::network_server::NetworkServerFrameWebsocket{
        openfsn::network_capability::NetworkMessageText{"browser-wss-ok"}}, std::nullopt);
    session.close(sdkContext, static_cast<std::uint16_t>(1000), "done");
    session.dispose();
  });
  httpsServer.join();
  wssServer.join();
  httpsListener.dispose();
  wssListener.dispose();
  verifyTLSReleaseBalance(resolver);
  ofsn_context_destroy(context);
  std::cout << "OFSL_BROWSER_TLS_SERVER_GREEN\n" << std::flush;
  return 0;
}

void verifyRejectedServerTLSMaterials(
    server::ServerCore& core,
    ofsn_context_t* context) {
  auto invalidTLS = listenOptions(server::NetworkServerProtocolWire::HTTP);
  invalidTLS.tls.mode = server::ServerTLSModeWire::Terminate;
  invalidTLS.tls.certificateRef = "fixture-invalid";
  invalidTLS.tls.privateKeyRef = "fixture-key";
  expectStatus([&] { (void)core.listen(context, invalidTLS); },
               OFSN_ERR_INVALID_ARG, "TLS certificate 格式");

  auto expiredTLS = listenOptions(server::NetworkServerProtocolWire::HTTP);
  expiredTLS.tls.mode = server::ServerTLSModeWire::Terminate;
  expiredTLS.tls.certificateRef = "fixture-expired-cert";
  expiredTLS.tls.privateKeyRef = "fixture-key";
  expectStatus([&] { (void)core.listen(context, expiredTLS); },
               OFSN_ERR_INVALID_ARG, "TLS certificate 有效期");

  auto mismatchedTLS = listenOptions(server::NetworkServerProtocolWire::HTTP);
  mismatchedTLS.tls.mode = server::ServerTLSModeWire::Terminate;
  mismatchedTLS.tls.certificateRef = "fixture-cert";
  mismatchedTLS.tls.privateKeyRef = "fixture-mismatched-key";
  expectStatus([&] { (void)core.listen(context, mismatchedTLS); },
               OFSN_ERR_INVALID_ARG, "TLS certificate/private key 配对");

  auto deniedTLS = listenOptions(server::NetworkServerProtocolWire::HTTP);
  deniedTLS.tls.mode = server::ServerTLSModeWire::Terminate;
  deniedTLS.tls.certificateRef = "fixture-denied";
  deniedTLS.tls.privateKeyRef = "fixture-key";
  try {
    (void)core.listen(context, deniedTLS);
    throw std::runtime_error("TLS 未知 secret-ref 未拒绝");
  } catch (const pal::NetworkProviderError& error) {
    if (error.status() != OFSN_ERR_PERMISSION_DENIED
        || std::string(error.what()).find("fixture-denied") != std::string::npos) {
      throw std::runtime_error("TLS 错误未脱敏");
    }
  }
}

void verifyTLSListenerNegatives(
    server::ServerCore& core,
    ofsn_context_t* context) {
  auto occupied = core.listen(context, listenOptions(server::NetworkServerProtocolWire::HTTP));
  auto occupiedTLS = listenOptions(server::NetworkServerProtocolWire::HTTP);
  occupiedTLS.endpoint.port = occupied->info(context).endpoint.port;
  occupiedTLS.tls.mode = server::ServerTLSModeWire::Terminate;
  occupiedTLS.tls.certificateRef = "fixture-cert";
  occupiedTLS.tls.privateKeyRef = "fixture-key";
  expectStatus([&] { (void)core.listen(context, occupiedTLS); },
               OFSN_ERR_INVALID_ARG, "TLS 端口占用");
  occupied->dispose();
  occupied.reset();

  auto cleartextTLS = listenOptions(server::NetworkServerProtocolWire::HTTP);
  cleartextTLS.tls.mode = server::ServerTLSModeWire::Terminate;
  cleartextTLS.tls.certificateRef = "fixture-cert";
  cleartextTLS.tls.privateKeyRef = "fixture-key";
  auto cleartextListener = core.listen(context, cleartextTLS);
  const auto cleartextPort = cleartextListener->info(context).endpoint.port;
  const auto cleartextSocket = connectLoopback(cleartextPort);
  sendText(cleartextSocket,
           "GET /plaintext HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  const auto observed = receiveSomeOrEOF(cleartextSocket, std::chrono::milliseconds(3000));
  if (observed.has_value() && observed->find("HTTP/1.1 200") != std::string::npos) {
    closeSocket(cleartextSocket);
    throw std::runtime_error("TLS listener 错误接受明文 HTTP");
  }
  closeSocket(cleartextSocket);
  cleartextListener->dispose();
  cleartextListener.reset();

  auto handshakeTLS = listenOptions(server::NetworkServerProtocolWire::HTTP);
  handshakeTLS.tls.mode = server::ServerTLSModeWire::Terminate;
  handshakeTLS.tls.certificateRef = "fixture-cert";
  handshakeTLS.tls.privateKeyRef = "fixture-key";
  auto handshakeListener = core.listen(context, handshakeTLS);
  const auto handshakeSocket = connectLoopback(handshakeListener->info(context).endpoint.port);
  const auto started = std::chrono::steady_clock::now();
  handshakeListener->dispose();
  const auto elapsed = std::chrono::steady_clock::now() - started;
  closeSocket(handshakeSocket);
  if (elapsed > std::chrono::seconds(5)) {
    throw std::runtime_error("TLS 半握手 listener stop 清理超时");
  }
}

void verifyTLSReleaseBalance(const TestTLSMaterialResolver& resolver) {
  if (resolver.successfulResolveCount.load() != resolver.releaseCount.load()) {
    throw std::runtime_error("TLS material token 未 exactly-once release");
  }
}

}  // namespace

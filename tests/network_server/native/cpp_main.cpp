#include "network_server_fixture_support.h"
#include "network_server_tls_scenarios.h"
#include "public_context_owner_scenarios.h"
#include "request_queue_scenarios.h"
#include "request_queue_p0_p1_scenarios.h"
#include "unified_server_e2e_scenarios.h"
#include "security_wave2_scenarios.h"

#include <atomic>
#if !defined(_WIN32)
#include <csignal>
#endif
#include <iostream>
#include <variant>

int main(int argc, char** argv) {
  try {
#if defined(_WIN32)
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) throw std::runtime_error("fixture Winsock 失败");
    struct WinsockGuard final {
      ~WinsockGuard() noexcept { WSACleanup(); }
    } winsockGuard;
#else
    // POSIX 对对端已关闭的 socket 写入可能触发 SIGPIPE 并直接终止进程，测试进程统一忽略该信号。
    std::signal(SIGPIPE, SIG_IGN);
#endif
    if (argc > 1 && std::string_view(argv[1]) == "--browser-tls-fixture") {
      const auto status = runBrowserTLSFixture(argc, argv);
      return status;
    }
    if (argc > 1 && std::string_view(argv[1]) == "--unified-e2e") {
      return runUnifiedServerE2EScenarios(argc, argv);
    }
    verifyPublicContextProviderOwner(argv[0]);
    server::ServerCore core;
    verifyPublicListenRouteDiagnostics();
    auto* denied = makeContext("[]");
    expectStatus([&] { (void)core.listen(denied, listenOptions(server::NetworkServerProtocolWire::TCP)); },
                 OFSN_ERR_PERMISSION_DENIED, "listen permission");
    ofsn_context_destroy(denied);

    auto* allowed = makeContext("[\"network.server.listen\",\"network.server.accept\",\"network.server.read\",\"network.server.write\",\"network.server.close\",\"network.http.open\",\"network.http.read\",\"network.http.write\",\"network.websocket.connect\",\"network.websocket.read\",\"network.websocket.write\",\"network.websocket.close\"]");
    TestTLSMaterialResolver tlsResolver;
    struct ContextGuard final {
      ofsn_context_t* value;
      ~ContextGuard() noexcept { ofsn_context_destroy(value); }
    } allowedContext{allowed};
    configureTLSResolver(argc, argv, allowed, tlsResolver);
    auto gateway = listenOptions(server::NetworkServerProtocolWire::TCP);
    gateway.placement = server::NetworkServerPlacementWire::Gateway;
    expectStatus([&] { (void)core.listen(allowed, gateway); }, OFSN_ERR_NOT_SUPPORTED, "gateway no fallback");
    verifyRejectedServerTLSMaterials(core, allowed);
    std::cout << "TLS_MATERIAL_NEGATIVES_GREEN\n" << std::flush;
    verifyTLSListenerNegatives(core, allowed);
    std::cout << "TLS_LISTENER_NEGATIVES_GREEN\n" << std::flush;
    verifyHTTPS(allowed);
    std::cout << "TLS_HTTPS_KEEPALIVE_STREAM_GREEN\n" << std::flush;
    verifyWSS(allowed);
    std::cout << "TLS_WSS_GREEN\n" << std::flush;
    auto invalidIpv4Scope = listenOptions(server::NetworkServerProtocolWire::TCP);
    invalidIpv4Scope.endpoint.address.scopeId = 1U;
    expectStatus([&] { (void)core.listen(allowed, invalidIpv4Scope); },
                 OFSN_ERR_INVALID_ARG, "IPv4 scopeId fail-closed");
    auto invalidIpv6Zone = listenOptions(server::NetworkServerProtocolWire::TCP);
    invalidIpv6Zone.endpoint.address = {server::IPFamilyWire::IPv6, "::1%1", std::nullopt};
    expectStatus([&] { (void)core.listen(allowed, invalidIpv6Zone); },
                 OFSN_ERR_INVALID_ARG, "IPv6 embedded scope fail-closed");

    auto tcpListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::TCP));
    const auto tcpInfo = tcpListener->info(allowed);
    if (tcpInfo.actualPlacement != server::NetworkServerPlacementWire::Local || tcpInfo.endpoint.port == 0) throw std::runtime_error("TCP listener info 错误");
    std::atomic<int> tcpClientCount{0};
    TestThread tcpClient([&] {
      const auto socketValue = connectLoopback(tcpInfo.endpoint.port);
      ++tcpClientCount;
      sendText(socketValue, "ping");
      if (receiveSome(socketValue) != "pong") throw std::runtime_error("TCP response 错误");
      closeSocket(socketValue);
    });
    auto tcpSession = tcpListener->accept(allowed);
    expectStatus([&] {
      server::NetworkOperationOptionsWire immediate{};
      immediate.timeoutMs = 0;
      (void)tcpListener->accept(allowed, immediate);
    }, OFSN_ERR_TIMEOUT, "accept exactly-once");
    tcpListener->dispose();
    tcpListener.reset();
    const auto tcpFrame = tcpSession->read(allowed, {16, 1000});
    if (!std::holds_alternative<server::NetworkTCPFrameWire>(tcpFrame)
        || std::get<server::NetworkTCPFrameWire>(tcpFrame).data
            != std::vector<std::byte>{std::byte{'p'}, std::byte{'i'}, std::byte{'n'}, std::byte{'g'}}) {
      throw std::runtime_error("TCP frame 错误");
    }
    tcpSession->write(allowed, server::NetworkTCPFrameWire{
        {std::byte{'p'}, std::byte{'o'}, std::byte{'n'}, std::byte{'g'}}, false});
    tcpSession->close(allowed);
    tcpClient.join();
    if (tcpClientCount.load() != 1) throw std::runtime_error("TCP accept 重复执行");
    tcpSession->dispose();

    constexpr std::size_t tcpTailPayloadBytes = 65536U;
    std::string tcpTailPayload(tcpTailPayloadBytes, '\0');
    for (std::size_t index = 0; index < tcpTailPayload.size(); ++index) {
      tcpTailPayload[index] = static_cast<char>('a' + (index % 26U));
    }
    const std::vector<std::byte> expectedTcpTail(
        reinterpret_cast<const std::byte*>(tcpTailPayload.data()),
        reinterpret_cast<const std::byte*>(tcpTailPayload.data() + tcpTailPayload.size()));
    auto tcpTailListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::TCP));
    const auto tcpTailInfo = tcpTailListener->info(allowed);
    TestThread tcpTailClient([&] {
      const auto socketValue = connectLoopback(tcpTailInfo.endpoint.port);
      sendText(socketValue, tcpTailPayload);
      if (receiveSome(socketValue) != "tail-ok") throw std::runtime_error("TCP tail response 错误");
      closeSocket(socketValue);
    });
    auto tcpTailSession = tcpTailListener->accept(allowed);
    std::vector<std::byte> tcpTailReceived;
    tcpTailReceived.reserve(expectedTcpTail.size());
    while (tcpTailReceived.size() < expectedTcpTail.size()) {
      const auto fragment = tcpTailSession->read(allowed, {256, 5000});
      if (!std::holds_alternative<server::NetworkTCPFrameWire>(fragment)) {
        throw std::runtime_error("TCP tail frame kind 错误");
      }
      const auto& data = std::get<server::NetworkTCPFrameWire>(fragment).data;
      if (data.empty() || data.size() > expectedTcpTail.size() - tcpTailReceived.size()) {
        throw std::runtime_error("TCP tail 提前结束或长度错误");
      }
      tcpTailReceived.insert(tcpTailReceived.end(), data.begin(), data.end());
    }
    if (tcpTailReceived != expectedTcpTail) throw std::runtime_error("TCP read maxBytes 丢失尾部");
    tcpTailSession->write(allowed, server::NetworkTCPFrameWire{
        {std::byte{'t'}, std::byte{'a'}, std::byte{'i'}, std::byte{'l'},
         std::byte{'-'}, std::byte{'o'}, std::byte{'k'}}, false});
    tcpTailSession->close(allowed);
    tcpTailClient.join();
    tcpTailSession->dispose();
    tcpTailListener->dispose();

    auto deadlineListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::TCP));
    const auto deadlineInfo = deadlineListener->info(allowed);
    const auto deadlineClient = connectLoopback(deadlineInfo.endpoint.port);
    auto deadlineSession = deadlineListener->accept(allowed);
    const auto deadlineStarted = std::chrono::steady_clock::now();
    expectStatus([&] { (void)deadlineSession->read(allowed, {16, 100}); },
                 OFSN_ERR_TIMEOUT, "read absolute deadline");
    if (std::chrono::steady_clock::now() - deadlineStarted > std::chrono::seconds(1)) {
      throw std::runtime_error("read absolute deadline 超出有界窗口");
    }
    deadlineSession->dispose();
    deadlineListener->dispose();
    closeSocket(deadlineClient);

    auto stopListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::TCP));
    const auto stopInfo = stopListener->info(allowed);
    const auto stopClient = connectLoopback(stopInfo.endpoint.port);
    auto stopSession = stopListener->accept(allowed);
    std::atomic<bool> stopReadStarted{false};
    std::atomic<ofsn_status_t> stopReadStatus{OFSN_ERR_INTERNAL};
    std::thread pendingRead([&] {
      stopReadStarted.store(true);
      try {
        (void)stopSession->read(allowed, {16, 5000});
        stopReadStatus.store(OFSN_OK);
      } catch (const pal::NetworkProviderError& error) {
        stopReadStatus.store(error.status());
      } catch (...) {
        stopReadStatus.store(OFSN_ERR_INTERNAL);
      }
    });
    while (!stopReadStarted.load()) std::this_thread::yield();
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    stopSession->close(allowed);
    pendingRead.join();
    closeSocket(stopClient);
    stopSession->dispose();
    stopListener->dispose();
    if (stopReadStatus.load() != OFSN_ERR_BUSY) {
      throw std::runtime_error("stop 未中断 pending read，status=" + std::to_string(stopReadStatus.load()));
    }

    auto disposeListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::TCP));
    const auto disposeInfo = disposeListener->info(allowed);
    const auto disposeClient = connectLoopback(disposeInfo.endpoint.port);
    auto disposeSession = disposeListener->accept(allowed);
    std::atomic<bool> disposeReadStarted{false};
    std::atomic<ofsn_status_t> disposeReadStatus{OFSN_ERR_INTERNAL};
    std::thread pendingDisposeRead([&] {
      disposeReadStarted.store(true);
      try {
        (void)disposeSession->read(allowed, {16, 5000});
        disposeReadStatus.store(OFSN_OK);
      } catch (const pal::NetworkProviderError& error) {
        disposeReadStatus.store(error.status());
      } catch (...) {
        disposeReadStatus.store(OFSN_ERR_INTERNAL);
      }
    });
    while (!disposeReadStarted.load()) std::this_thread::yield();
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    disposeSession->dispose();
    pendingDisposeRead.join();
    closeSocket(disposeClient);
    disposeListener->dispose();
    if (disposeReadStatus.load() != OFSN_ERR_NOT_INITIALIZED) {
      throw std::runtime_error("dispose 未安全中断 pending read");
    }

    auto interruptListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::TCP));
    pal::ServerOperationControl acceptControl;
    std::atomic<ofsn_status_t> cancelled{OFSN_OK};
    TestThread pendingAccept([&] {
      try {
        server::NetworkOperationOptionsWire wait{};
        wait.timeoutMs = 5000;
        (void)interruptListener->accept(allowed, wait, &acceptControl);
      } catch (const pal::NetworkProviderError& error) { cancelled.store(error.status()); }
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    acceptControl.cancel();
    pendingAccept.join();
    if (cancelled.load() != OFSN_ERR_BUSY) throw std::runtime_error("accept cancel 失败");
    std::atomic<ofsn_status_t> disposedAccept{OFSN_OK};
    TestThread pendingDispose([&] {
      try {
        server::NetworkOperationOptionsWire wait{};
        wait.timeoutMs = 5000;
        (void)interruptListener->accept(allowed, wait);
      } catch (const pal::NetworkProviderError& error) { disposedAccept.store(error.status()); }
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    interruptListener->dispose();
    interruptListener->dispose();
    pendingDispose.join();
    if (disposedAccept.load() != OFSN_ERR_NOT_INITIALIZED) throw std::runtime_error("listener dispose 未中断 accept");

    verifyRequestQueue(allowed);
    verifyStaticProfileRanges(allowed);
    verifySSE256ConcurrencyAndLimit(allowed);
    verifyRequestQueueKeepAlive(allowed);
    verifyNextRequestErrorZeroesLengths(allowed);
    verifyStaticProfileHostAndSecurity(allowed);
    verifySSECustomHeadersAndSanitization(allowed);
    auto httpListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::HTTP));
    const auto httpInfo = httpListener->info(allowed);
    TestThread httpClient([&] {
      const auto socketValue = connectLoopback(httpInfo.endpoint.port);
      sendText(socketValue, "POST /echo HTTP/1.1\r\nHost: localhost\r\nX-Test: value\r\nContent-Length: 3\r\n\r\nabc");
      const auto response = receiveHTTPResponse(socketValue);
      if (response.find("HTTP/1.1 200") == std::string::npos || response.find("ok") == std::string::npos) throw std::runtime_error("HTTP response 错误");
      closeSocket(socketValue);
    });
    auto httpSession = httpListener->accept(allowed);
    const auto request = httpSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(request)) throw std::runtime_error("HTTP request kind 错误");
    const auto& requestFrame = std::get<server::NetworkHTTPRequestFrameWire>(request);
    if (requestFrame.method != "POST" || requestFrame.target != "/echo"
        || requestFrame.data != std::vector<std::byte>{std::byte{'a'}, std::byte{'b'}, std::byte{'c'}}) {
      throw std::runtime_error("HTTP request 解析错误");
    }
    expectStatus([&] { httpSession->write(allowed, server::NetworkTCPFrameWire{}); }, OFSN_ERR_INVALID_ARG, "HTTP frame direction");
    httpSession->write(allowed, server::NetworkHTTPResponseFrameWire{
        requestFrame.requestId, 200, {{{"Content-Type", "text/plain"}, {"Content-Length", "2"}}},
        {std::byte{'o'}, std::byte{'k'}}, true});
    expectStatus([&] { httpSession->close(allowed, static_cast<std::uint16_t>(1000), "bad"); }, OFSN_ERR_INVALID_ARG, "HTTP close fields");
    httpSession->close(allowed);
    httpClient.join();
    httpSession->dispose();
    httpListener->dispose();

    auto keepAliveOptions = listenOptions(server::NetworkServerProtocolWire::HTTP);
    keepAliveOptions.limits.maxSessions = 1;
    auto keepAliveListener = core.listen(allowed, keepAliveOptions);
    const auto keepAliveInfo = keepAliveListener->info(allowed);
    TestThread keepAliveClient([&] {
      const auto socketValue = connectLoopback(keepAliveInfo.endpoint.port);
      sendText(socketValue,
               "POST /one HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n"
               "Content-Length: 3\r\n\r\none");
      const auto firstResponse = receiveHTTPResponse(socketValue);
      if (firstResponse.find("HTTP/1.1 200") == std::string::npos
          || firstResponse.find("one") == std::string::npos) {
        closeSocket(socketValue);
        throw std::runtime_error("HTTP keep-alive 第一响应错误");
      }
      sendText(socketValue,
               "POST /two HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
               "Content-Length: 3\r\n\r\ntwo");
      const auto secondResponse = receiveHTTPResponse(socketValue);
      closeSocket(socketValue);
      if (secondResponse.find("HTTP/1.1 200") == std::string::npos
          || secondResponse.find("two") == std::string::npos) {
        throw std::runtime_error("HTTP keep-alive 第二响应错误");
      }
    });
    auto keepAliveSession = keepAliveListener->accept(allowed);
    const auto firstKeepAliveRequest = keepAliveSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(firstKeepAliveRequest)) {
      throw std::runtime_error("HTTP keep-alive 第一请求 kind 错误");
    }
    const auto& firstKeepAliveFrame = std::get<server::NetworkHTTPRequestFrameWire>(firstKeepAliveRequest);
    if (firstKeepAliveFrame.requestId.empty() || firstKeepAliveFrame.target != "/one") {
      throw std::runtime_error("HTTP keep-alive 第一请求关联错误");
    }
    keepAliveSession->write(allowed, server::NetworkHTTPResponseFrameWire{
        firstKeepAliveFrame.requestId, 200, {{{"Content-Type", "text/plain"}, {"Content-Length", "3"}}},
        {std::byte{'o'}, std::byte{'n'}, std::byte{'e'}}, true});
    const auto secondKeepAliveRequest = keepAliveSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(secondKeepAliveRequest)) {
      throw std::runtime_error("HTTP keep-alive 第二请求 kind 错误");
    }
    const auto& secondKeepAliveFrame = std::get<server::NetworkHTTPRequestFrameWire>(secondKeepAliveRequest);
    if (secondKeepAliveFrame.requestId.empty()
        || secondKeepAliveFrame.requestId == firstKeepAliveFrame.requestId
        || secondKeepAliveFrame.target != "/two") {
      throw std::runtime_error("HTTP keep-alive requestId 未递增或目标错误");
    }
    keepAliveSession->write(allowed, server::NetworkHTTPResponseFrameWire{
        secondKeepAliveFrame.requestId, 200, {{{"Content-Type", "text/plain"}, {"Content-Length", "3"}}},
        {std::byte{'t'}, std::byte{'w'}, std::byte{'o'}}, true});
    keepAliveSession->close(allowed);
    keepAliveClient.join();
    keepAliveSession->dispose();
    keepAliveListener->dispose();

    auto reservationOptions = listenOptions(server::NetworkServerProtocolWire::HTTP);
    reservationOptions.limits.maxSessions = 1;
    reservationOptions.limits.idleTimeoutMs = 5000;
    auto reservationListener = core.listen(allowed, reservationOptions);
    const auto reservationInfo = reservationListener->info(allowed);
    std::atomic<bool> slowRequestReady{false};
    std::atomic<bool> releaseSlowRequest{false};
    TestThread slowRequestClient([&] {
      const auto socketValue = connectLoopback(reservationInfo.endpoint.port);
      sendText(socketValue,
               "POST /slow HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n"
               "Transfer-Encoding: chunked\r\n\r\n3\r\none\r\n");
      slowRequestReady.store(true);
      const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
      while (!releaseSlowRequest.load() && std::chrono::steady_clock::now() < deadline) {
        std::this_thread::yield();
      }
      if (!releaseSlowRequest.load()) {
        closeSocket(socketValue);
        throw std::runtime_error("maxSessions slow HTTP 请求释放超时");
      }
      sendText(socketValue, "0\r\n\r\n");
      const auto response = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(5000));
      closeSocket(socketValue);
      if (!response.has_value() || response->find("HTTP/1.1 200") == std::string::npos
          || response->find("ok") == std::string::npos) {
        throw std::runtime_error("maxSessions slow HTTP 响应错误");
      }
    });
    const auto slowReadyDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!slowRequestReady.load() && std::chrono::steady_clock::now() < slowReadyDeadline) {
      std::this_thread::yield();
    }
    if (!slowRequestReady.load()) {
      releaseSlowRequest.store(true);
      slowRequestClient.join();
      reservationListener->dispose();
      throw std::runtime_error("maxSessions slow HTTP 请求未进入读取阶段");
    }
    TestThread reservationRejectedClient([&] {
      const auto socketValue = connectLoopback(reservationInfo.endpoint.port);
      sendText(socketValue,
               "POST /rejected HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
               "Content-Length: 1\r\n\r\nx");
      const auto response = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(3000));
      closeSocket(socketValue);
      if (!response.has_value() || response->find("HTTP/1.1 503") == std::string::npos) {
        throw std::runtime_error("maxSessions 未原子预占未知长度 HTTP 配额");
      }
    });
    try {
      reservationRejectedClient.join();
    } catch (...) {
      releaseSlowRequest.store(true);
      slowRequestClient.join();
      reservationListener->dispose();
      throw;
    }
    releaseSlowRequest.store(true);
    auto reservationSession = reservationListener->accept(allowed);
    const auto reservationRequest = reservationSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(reservationRequest)) {
      throw std::runtime_error("maxSessions slow HTTP 请求 kind 错误");
    }
    const auto& reservationFrame = std::get<server::NetworkHTTPRequestFrameWire>(reservationRequest);
    reservationSession->write(allowed, server::NetworkHTTPResponseFrameWire{
        reservationFrame.requestId, 200, {{{"Content-Type", "text/plain"}, {"Content-Length", "2"}}},
        {std::byte{'o'}, std::byte{'k'}}, true});
    reservationSession->close(allowed);
    reservationSession->dispose();
    slowRequestClient.join();
    reservationListener->dispose();

    auto httpDisposeListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::HTTP));
    const auto httpDisposeInfo = httpDisposeListener->info(allowed);
    std::atomic<bool> firstDisposeResponseObserved{false};
    std::atomic<bool> secondDisposeOutcomeObserved{false};
    std::atomic<bool> reconnectNeeded{false};
    TestThread httpDisposeClient([&] {
      try {
        auto socketValue = connectLoopback(httpDisposeInfo.endpoint.port);
        sendText(socketValue,
                 "POST /dispose HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n"
                 "Content-Length: 1\r\n\r\nx");
        const auto firstResponse = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(5000));
        if (!firstResponse.has_value()
            || firstResponse->find("HTTP/1.1 200") == std::string::npos
            || firstResponse->find("first") == std::string::npos) {
          closeSocket(socketValue);
          throw std::runtime_error("HTTP dispose 第一响应错误");
        }
        firstDisposeResponseObserved.store(true);
        sendText(socketValue,
                 "POST /after-dispose HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                 "Content-Length: 1\r\n\r\ny");
        const auto secondResponse = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(3000));
        if (secondResponse.has_value()) {
          if (secondResponse->find("HTTP/1.1 504") != std::string::npos) {
            closeSocket(socketValue);
            throw std::runtime_error("HTTP dispose 第二请求错误地返回 504");
          }
          closeSocket(socketValue);
          throw std::runtime_error("HTTP dispose 后旧 keep-alive connection 被错误复用");
        }
        closeSocket(socketValue);
        reconnectNeeded.store(true);
        secondDisposeOutcomeObserved.store(true);
        socketValue = connectLoopback(httpDisposeInfo.endpoint.port);
        sendText(socketValue,
                 "POST /reconnect HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                 "Content-Length: 1\r\n\r\nz");
        const auto reconnectResponse = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(5000));
        closeSocket(socketValue);
        if (!reconnectResponse.has_value()
            || reconnectResponse->find("HTTP/1.1 200") == std::string::npos
            || reconnectResponse->find("reconnect") == std::string::npos) {
          throw std::runtime_error("HTTP dispose 重连响应错误");
        }
      } catch (...) {
        secondDisposeOutcomeObserved.store(true);
        throw;
      }
    });
    auto httpDisposeSession = httpDisposeListener->accept(allowed);
    const auto httpDisposeRequest = httpDisposeSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(httpDisposeRequest)) {
      throw std::runtime_error("HTTP dispose 第一请求 kind 错误");
    }
    const auto& httpDisposeRequestFrame = std::get<server::NetworkHTTPRequestFrameWire>(httpDisposeRequest);
    httpDisposeSession->write(allowed, server::NetworkHTTPResponseFrameWire{
        httpDisposeRequestFrame.requestId, 200, {{{"Content-Type", "text/plain"}, {"Content-Length", "5"}}},
        {std::byte{'f'}, std::byte{'i'}, std::byte{'r'}, std::byte{'s'}, std::byte{'t'}}, true});
    const auto firstDisposeDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!firstDisposeResponseObserved.load()
           && std::chrono::steady_clock::now() < firstDisposeDeadline) std::this_thread::yield();
    if (!firstDisposeResponseObserved.load()) {
      httpDisposeListener->dispose();
      httpDisposeClient.join();
      throw std::runtime_error("HTTP dispose 第一响应未完成");
    }
    httpDisposeSession->close(allowed);
    httpDisposeSession->dispose();
    const auto secondDisposeDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!secondDisposeOutcomeObserved.load()
           && std::chrono::steady_clock::now() < secondDisposeDeadline) std::this_thread::yield();
    if (!secondDisposeOutcomeObserved.load()) {
      httpDisposeListener->dispose();
      httpDisposeClient.join();
      throw std::runtime_error("HTTP dispose 第二请求未完成");
    }
    if (reconnectNeeded.load()) {
      server::NetworkOperationOptionsWire reconnectWait{};
      reconnectWait.timeoutMs = 5000;
      auto reconnectSession = httpDisposeListener->accept(allowed, reconnectWait);
      const auto reconnectRequest = reconnectSession->read(allowed, {4096, 1000});
      if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(reconnectRequest)) {
        throw std::runtime_error("HTTP dispose 重连请求 kind 错误");
      }
      const auto& reconnectRequestFrame = std::get<server::NetworkHTTPRequestFrameWire>(reconnectRequest);
      reconnectSession->write(allowed, server::NetworkHTTPResponseFrameWire{
          reconnectRequestFrame.requestId, 200,
          {{{"Content-Type", "text/plain"}, {"Content-Length", "9"}}},
          {std::byte{'r'}, std::byte{'e'}, std::byte{'c'}, std::byte{'o'}, std::byte{'n'},
           std::byte{'n'}, std::byte{'e'}, std::byte{'c'}, std::byte{'t'}}, true});
      reconnectSession->close(allowed);
      reconnectSession->dispose();
    }
    httpDisposeClient.join();
    httpDisposeListener->dispose();

    verifyUnifiedDrainSessionDisposeRace(allowed);

    auto pendingCloseOptions = listenOptions(server::NetworkServerProtocolWire::HTTP);
    pendingCloseOptions.limits.idleTimeoutMs = 5000;
    auto pendingCloseListener = core.listen(allowed, pendingCloseOptions);
    const auto pendingCloseInfo = pendingCloseListener->info(allowed);
    TestThread pendingCloseClient([&] {
      const auto socketValue = connectLoopback(pendingCloseInfo.endpoint.port);
      sendText(socketValue,
               "GET /pending-close HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
               "Content-Length: 0\r\n\r\n");
      const auto response = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(1500));
      closeSocket(socketValue);
      if (response.has_value()) {
        if (response->find("HTTP/1.1 504") != std::string::npos) {
          throw std::runtime_error("HTTP close 等待被错误转换为 504");
        }
        throw std::runtime_error("HTTP close pending 请求收到意外响应");
      }
    });
    auto pendingCloseSession = pendingCloseListener->accept(allowed);
    const auto closeStart = std::chrono::steady_clock::now();
    pendingCloseSession->close(allowed);
    const auto closeElapsed = std::chrono::steady_clock::now() - closeStart;
    if (closeElapsed > std::chrono::seconds(1)) {
      pendingCloseSession->dispose();
      pendingCloseListener->dispose();
      pendingCloseClient.join();
      throw std::runtime_error("HTTP close 未及时返回");
    }
    try {
      pendingCloseClient.join();
    } catch (...) {
      pendingCloseSession->dispose();
      pendingCloseListener->dispose();
      throw;
    }
    pendingCloseSession->dispose();
    pendingCloseListener->dispose();

    auto limitedOptions = listenOptions(server::NetworkServerProtocolWire::HTTP);
    limitedOptions.limits.maxSessions = 1;
    limitedOptions.limits.idleTimeoutMs = 5000;
    auto limitedListener = core.listen(allowed, limitedOptions);
    const auto limitedInfo = limitedListener->info(allowed);
    constexpr std::string_view limitedOrigin{"http://127.0.0.1:49101"};
    std::atomic<bool> limitedFirstReady{false};
    std::atomic<bool> limitedReleaseFirst{false};
    TestThread limitedFirstClient([&] {
      const auto socketValue = connectLoopback(limitedInfo.endpoint.port);
      sendText(socketValue,
               "POST /limit-one HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n"
               "Content-Length: 3\r\n\r\none");
      const auto response = receiveHTTPResponse(socketValue);
      if (response.find("HTTP/1.1 200") == std::string::npos) {
        closeSocket(socketValue);
        throw std::runtime_error("maxSessions 第一响应错误");
      }
      limitedFirstReady.store(true);
      const auto releaseDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
      while (!limitedReleaseFirst.load() && std::chrono::steady_clock::now() < releaseDeadline) {
        std::this_thread::yield();
      }
      closeSocket(socketValue);
    });
    auto limitedFirstSession = limitedListener->accept(allowed);
    const auto limitedFirstRequest = limitedFirstSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(limitedFirstRequest)) {
      throw std::runtime_error("maxSessions 第一请求 kind 错误");
    }
    const auto& limitedFirstFrame = std::get<server::NetworkHTTPRequestFrameWire>(limitedFirstRequest);
    limitedFirstSession->write(allowed, server::NetworkHTTPResponseFrameWire{
        limitedFirstFrame.requestId, 200, {{{"Content-Type", "text/plain"}, {"Content-Length", "2"}}},
        {std::byte{'o'}, std::byte{'k'}}, true});
    const auto limitedReadyDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!limitedFirstReady.load() && std::chrono::steady_clock::now() < limitedReadyDeadline) {
      std::this_thread::yield();
    }
    if (!limitedFirstReady.load()) throw std::runtime_error("maxSessions 第一连接未保持");
    TestThread limitedSecondClient([&] {
      const auto socketValue = connectLoopback(limitedInfo.endpoint.port);
      sendText(socketValue,
               "POST /limit-two HTTP/1.1\r\nHost: localhost\r\nOrigin: "
               "http://127.0.0.1:49101\r\nConnection: close\r\nContent-Length: 3\r\n\r\ntwo");
      const auto response = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(5000));
      closeSocket(socketValue);
      if (!response.has_value() || response->find("HTTP/1.1 503") == std::string::npos) {
        throw std::runtime_error("maxSessions 第二连接未拒绝");
      }
      expectServerCors(*response, limitedOrigin);
    });
    limitedSecondClient.join();
    limitedReleaseFirst.store(true);
    limitedFirstClient.join();
    limitedFirstSession->close(allowed);
    limitedFirstSession->dispose();
    server::NetworkOperationOptionsWire limitedImmediate{};
    limitedImmediate.timeoutMs = 0;
    expectStatus([&] { (void)limitedListener->accept(allowed, limitedImmediate); },
                 OFSN_ERR_TIMEOUT, "maxSessions 资源归零");
    limitedListener->dispose();

    auto oversizedOptions = listenOptions(server::NetworkServerProtocolWire::HTTP);
    oversizedOptions.limits.maxFrameBytes = 4;
    auto oversizedListener = core.listen(allowed, oversizedOptions);
    const auto oversizedInfo = oversizedListener->info(allowed);
    TestThread oversizedClient([&] {
      const auto socketValue = connectLoopback(oversizedInfo.endpoint.port);
      sendText(socketValue,
               "POST /oversized HTTP/1.1\r\nHost: localhost\r\nOrigin: "
               "http://127.0.0.1:49101\r\nConnection: close\r\nContent-Length: 5\r\n\r\nabcde");
      const auto response = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(5000));
      closeSocket(socketValue);
      if (!response.has_value() || response->find("HTTP/1.1 413") == std::string::npos) {
        throw std::runtime_error("413 超限响应错误");
      }
      expectServerCors(*response, limitedOrigin);
    });
    oversizedClient.join();
    oversizedListener->dispose();

    auto timeoutOptions = listenOptions(server::NetworkServerProtocolWire::HTTP);
    timeoutOptions.limits.idleTimeoutMs = 100;
    auto timeoutListener = core.listen(allowed, timeoutOptions);
    const auto timeoutInfo = timeoutListener->info(allowed);
    std::atomic<bool> timeoutResponseObserved{false};
    std::atomic<bool> timeoutConnectionClosed{false};
    std::atomic<bool> reconnectRequestSent{false};
    std::atomic<bool> timeoutClientFailed{false};
    TestThread timeoutClient([&] {
      try {
        auto socketValue = connectLoopback(timeoutInfo.endpoint.port);
        sendText(socketValue,
                 "GET /timeout HTTP/1.1\r\nHost: localhost\r\nOrigin: "
                 "http://127.0.0.1:49101\r\nConnection: keep-alive\r\n"
                 "Content-Length: 0\r\n\r\n");
        const auto response = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(5000));
        if (!response.has_value() || response->find("HTTP/1.1 504") == std::string::npos) {
          closeSocket(socketValue);
          throw std::runtime_error("504 超时响应错误");
        }
        expectServerCors(*response, limitedOrigin);
        timeoutResponseObserved.store(true);
        const auto trailingResponse = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(1000));
        if (trailingResponse.has_value()) {
          closeSocket(socketValue);
          throw std::runtime_error("504 后 keep-alive 连接未关闭");
        }
        timeoutConnectionClosed.store(true);
        closeSocket(socketValue);

        socketValue = connectLoopback(timeoutInfo.endpoint.port);
        sendText(socketValue,
                 "GET /reconnect HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                 "Content-Length: 0\r\n\r\n");
        reconnectRequestSent.store(true);
        const auto reconnectResponse = receiveHTTPResponseOrEOF(socketValue, std::chrono::milliseconds(5000));
        closeSocket(socketValue);
        if (!reconnectResponse.has_value()
            || reconnectResponse->find("HTTP/1.1 200") == std::string::npos
            || reconnectResponse->find("reconnect") == std::string::npos) {
          throw std::runtime_error("504 后重连响应错误");
        }
      } catch (...) {
        timeoutClientFailed.store(true);
        throw;
      }
    });
    auto timeoutSession = timeoutListener->accept(allowed);
    const auto timeoutRequest = timeoutSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(timeoutRequest)
        || std::get<server::NetworkHTTPRequestFrameWire>(timeoutRequest).target != "/timeout") {
      throw std::runtime_error("504 首请求 kind 或目标错误");
    }
    const auto timeoutResponseDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!timeoutResponseObserved.load() && std::chrono::steady_clock::now() < timeoutResponseDeadline) {
      std::this_thread::yield();
    }
    if (!timeoutResponseObserved.load()) {
      timeoutSession->dispose();
      timeoutClient.join();
      throw std::runtime_error("504 超时响应未完成");
    }
    timeoutSession->dispose();
    const auto reconnectDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    while (!reconnectRequestSent.load() && !timeoutClientFailed.load()
           && std::chrono::steady_clock::now() < reconnectDeadline) {
      std::this_thread::yield();
    }
    if (timeoutClientFailed.load()) {
      timeoutClient.join();
      throw std::runtime_error("504 后 HTTP 客户端场景失败");
    }
    if (!reconnectRequestSent.load()) {
      throw std::runtime_error("504 后重连请求未发送");
    }
    server::NetworkOperationOptionsWire reconnectWait{};
    reconnectWait.timeoutMs = 5000;
    auto reconnectSession = timeoutListener->accept(allowed, reconnectWait);
    const auto reconnectRequest = reconnectSession->read(allowed, {4096, 1000});
    if (!std::holds_alternative<server::NetworkHTTPRequestFrameWire>(reconnectRequest)
        || std::get<server::NetworkHTTPRequestFrameWire>(reconnectRequest).target != "/reconnect") {
      throw std::runtime_error("504 后重连请求 kind 或目标错误");
    }
    const auto& reconnectFrame = std::get<server::NetworkHTTPRequestFrameWire>(reconnectRequest);
    reconnectSession->write(allowed, server::NetworkHTTPResponseFrameWire{
        reconnectFrame.requestId, 200, {{{"Content-Type", "text/plain"}, {"Content-Length", "9"}}},
        {std::byte{'r'}, std::byte{'e'}, std::byte{'c'}, std::byte{'o'}, std::byte{'n'},
         std::byte{'n'}, std::byte{'e'}, std::byte{'c'}, std::byte{'t'}}, true});
    reconnectSession->close(allowed);
    reconnectSession->dispose();
    timeoutClient.join();
    if (!timeoutResponseObserved.load() || !timeoutConnectionClosed.load()) {
      throw std::runtime_error("504 后 HTTP 连接未关闭");
    }
    timeoutListener->dispose();

    auto webSocketListener = core.listen(allowed, listenOptions(server::NetworkServerProtocolWire::WebSocket));
    const auto webSocketInfo = webSocketListener->info(allowed);
    TestThread webSocketClient([&] {
      const auto socketValue = connectLoopback(webSocketInfo.endpoint.port);
      sendText(socketValue,
        "GET /chat HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
      const auto handshake = receiveHTTPHeaders(socketValue);
      if (handshake.find("101 Switching Protocols") == std::string::npos
          || handshake.find("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=") == std::string::npos) {
        throw std::runtime_error("WebSocket server handshake 错误");
      }
      sendBytes(socketValue, maskedFrame(1, "hello"));
      const auto binary = receiveServerFrame(socketValue);
      if (binary.opcode != 2U || binary.payload != std::string("\x01\x02", 2)) {
        throw std::runtime_error("WebSocket binary response 错误");
      }
      const auto closed = receiveServerFrame(socketValue);
      if (closed.opcode != 8U) {
        throw std::runtime_error("WebSocket close frame 缺失");
      }
      closeSocket(socketValue);
    });
    auto webSocketSession = webSocketListener->accept(allowed);
    const auto message = webSocketSession->read(allowed, {1024, 1000});
    if (!std::holds_alternative<server::NetworkWebSocketFrameWire>(message)
        || !std::holds_alternative<server::NetworkTextMessageWire>(std::get<server::NetworkWebSocketFrameWire>(message).message)
        || std::get<server::NetworkTextMessageWire>(std::get<server::NetworkWebSocketFrameWire>(message).message).text != "hello") {
      throw std::runtime_error("WebSocket server message 错误");
    }
    webSocketSession->write(allowed, server::NetworkWebSocketFrameWire{
        server::NetworkBinaryMessageWire{{std::byte{1}, std::byte{2}}}});
    webSocketSession->close(allowed, static_cast<std::uint16_t>(1000), "done");
    webSocketClient.join();
    webSocketSession->dispose();
    webSocketListener->dispose();

    verifyServerSecurityWave2Negatives(core, allowed);
    verifyTLSReleaseBalance(tlsResolver);
    std::cout << "NETWORK_SERVER_NATIVE_HARNESS_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}

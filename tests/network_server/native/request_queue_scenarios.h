// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-server-lane
#pragma once

#include "network_unified_server_test_access.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <exception>
#include <iostream>
#include <limits>
#include <memory>
#include <thread>

namespace {
struct ServerListenOperationDeleter final {
  void operator()(ofsn_server_listen_operation_t* value) const noexcept {
    if (value) (void)ofsn_server_listen_operation_destroy(value);
  }
};

struct ServerListenerDeleter final {
  void operator()(ofsn_server_listener_t* value) const noexcept {
    if (value) (void)ofsn_server_listener_destroy(value);
  }
};

struct ServerRequestReadOperationDeleter final {
  void operator()(ofsn_server_request_read_operation_t* value) const noexcept {
    if (value) (void)ofsn_server_request_read_operation_destroy(value);
  }
};

struct ServerStaticWriteOperationDeleter final {
  void operator()(ofsn_server_static_profile_write_operation_t* value) const noexcept {
    if (value) (void)ofsn_server_static_profile_write_operation_destroy(value);
  }
};

std::atomic<int> requestQueueSSEHookTarget{0};
std::atomic<bool> requestQueueSSEHookEntered{false};
std::atomic<bool> requestQueueSSEHookRelease{false};
std::atomic<bool> requestQueueSSEHookExited{false};
std::atomic<bool> requestQueueSSEChunkWriteFailed{false};

void requestQueueSSETestHook(int phase) noexcept {
  if (phase == 12) {
    requestQueueSSEChunkWriteFailed.store(true, std::memory_order_release);
    return;
  }
  if (phase != requestQueueSSEHookTarget.load(std::memory_order_acquire)) return;
  requestQueueSSEHookEntered.store(true, std::memory_order_release);
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(15);
  while (!requestQueueSSEHookRelease.load(std::memory_order_acquire)
         && std::chrono::steady_clock::now() < deadline) {
    std::this_thread::yield();
  }
  requestQueueSSEHookExited.store(true, std::memory_order_release);
}

void resetRequestQueueSSEHook(int target) noexcept {
  requestQueueSSEHookTarget.store(target, std::memory_order_release);
  requestQueueSSEHookEntered.store(false, std::memory_order_release);
  requestQueueSSEHookRelease.store(false, std::memory_order_release);
  requestQueueSSEHookExited.store(false, std::memory_order_release);
  requestQueueSSEChunkWriteFailed.store(false, std::memory_order_release);
  pal::setNativeUnifiedServerTestHook(requestQueueSSETestHook);
}

void waitForRequestQueueFlag(const std::atomic<bool>& flag, const char* failure) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
  while (!flag.load(std::memory_order_acquire)
         && std::chrono::steady_clock::now() < deadline) {
    std::this_thread::yield();
  }
  if (!flag.load(std::memory_order_acquire)) throw std::runtime_error(failure);
}

void waitForRequestQueueStatus(const std::atomic<int>& status, const char* failure) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
  while (status.load(std::memory_order_acquire) == std::numeric_limits<int>::min()
         && std::chrono::steady_clock::now() < deadline) {
    std::this_thread::yield();
  }
  if (status.load(std::memory_order_acquire) == std::numeric_limits<int>::min()) {
    throw std::runtime_error(failure);
  }
}

struct SSELoopbackExchange final {
  const ofsn_context_t* context;
  std::unique_ptr<server::NetworkListenerCore> listener;
  std::unique_ptr<server::NetworkSessionCore> session;
  std::unique_ptr<TestThread> client;
  std::atomic<bool> clientSawExpectedFrame{false};
  std::atomic<bool> clientResetRequested{false};
  std::atomic<bool> clientResetIssued{false};
  std::string requestId;

  SSELoopbackExchange(
      const ofsn_context_t* auth,
      std::uint32_t idleTimeoutMs,
      std::string expectedFrame,
      bool requireTerminalChunk,
      bool resetAfterExpectedFrame = false)
      : context(auth) {
    server::ServerCore core;
    auto options = listenOptions(server::NetworkServerProtocolWire::HTTP);
    options.limits.idleTimeoutMs = idleTimeoutMs;
    listener = core.listen(context, options);
    const auto port = listener->info(context).endpoint.port;
    client = std::make_unique<TestThread>([this, port, expectedFrame = std::move(expectedFrame),
                                           requireTerminalChunk, resetAfterExpectedFrame] {
      auto socket = connectLoopback(port);
      try {
        sendText(socket, "GET /events HTTP/1.1\r\nHost: localhost\r\n\r\n");
        auto response = receiveHTTPHeaders(socket);
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
        while (response.find(expectedFrame) == std::string::npos
               || (requireTerminalChunk && response.find("0\r\n\r\n") == std::string::npos)) {
          const auto now = std::chrono::steady_clock::now();
          if (now >= deadline) throw std::runtime_error("SSE 回环客户端等待预期帧超时");
          const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now);
          const auto chunk = receiveSomeOrEOF(socket, remaining);
          if (!chunk) throw std::runtime_error("SSE 回环客户端等待预期帧超时");
          if (chunk->empty()) throw std::runtime_error("SSE 预期帧前收到连接 EOF");
          response += *chunk;
        }
        clientSawExpectedFrame.store(true, std::memory_order_release);
        if (resetAfterExpectedFrame) {
          const auto resetDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
          while (!clientResetRequested.load(std::memory_order_acquire)
                 && std::chrono::steady_clock::now() < resetDeadline) {
            std::this_thread::yield();
          }
          if (!clientResetRequested.load(std::memory_order_acquire)) {
            throw std::runtime_error("SSE peer reset 没有收到测试同步");
          }
          linger reset{1, 0};
          if (setsockopt(socket, SOL_SOCKET, SO_LINGER,
                         reinterpret_cast<const char*>(&reset), sizeof(reset)) != 0) {
            throw std::runtime_error("SSE peer reset 设置失败");
          }
          closeSocket(socket);
          socket = invalidSocket;
          clientResetIssued.store(true, std::memory_order_release);
          return;
        }
        for (;;) {
          const auto now = std::chrono::steady_clock::now();
          if (now >= deadline) throw std::runtime_error("SSE 回环客户端等待关闭超时");
          const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now);
          const auto chunk = receiveSomeOrEOF(socket, remaining);
          if (!chunk) throw std::runtime_error("SSE 回环客户端等待关闭超时");
          if (chunk->empty()) break;
          response += *chunk;
        }
        closeSocket(socket);
        socket = invalidSocket;
      } catch (...) {
        if (socket != invalidSocket) closeSocket(socket);
        throw;
      }
    });
    try {
      session = listener->accept(context, {5000U, pal::NetworkProviderMode::Auto});
      const auto frame = session->read(context, {4096U, 5000U});
      const auto* request = std::get_if<server::NetworkHTTPRequestFrameWire>(&frame);
      if (request == nullptr || request->target != "/events" || request->requestId.empty()) {
        throw std::runtime_error("SSE 回环请求元数据不匹配");
      }
      requestId = request->requestId;
    } catch (...) {
      cleanup();
      throw;
    }
  }

  SSELoopbackExchange(const SSELoopbackExchange&) = delete;
  SSELoopbackExchange& operator=(const SSELoopbackExchange&) = delete;

  ~SSELoopbackExchange() noexcept { cleanup(); }

  void writeFrame(std::string_view data, bool end, std::uint32_t timeoutMs,
                  const pal::ServerOperationControl* control = nullptr) {
    server::NetworkHTTPResponseFrameWire frame{};
    frame.requestId = requestId;
    frame.status = 200;
    frame.end = end;
    frame.eventStream = true;
    frame.data.reserve(data.size());
    for (const auto value : data) {
      frame.data.push_back(static_cast<std::byte>(static_cast<unsigned char>(value)));
    }
    session->write(context, server::NetworkServerFrameWire{std::move(frame)},
                   {timeoutMs, pal::NetworkProviderMode::Auto}, control);
  }

  void waitForExpectedFrame() const {
    waitForRequestQueueFlag(clientSawExpectedFrame, "SSE 回环客户端未收到预期帧");
  }

  void requestPeerReset() {
    clientResetRequested.store(true, std::memory_order_release);
    waitForRequestQueueFlag(clientResetIssued, "SSE 回环客户端未发出 RST");
  }

  void finish() {
    if (client) {
      client->join();
      client.reset();
    }
    if (session) {
      session->dispose();
      session.reset();
    }
    if (listener) {
      listener->dispose();
      listener.reset();
    }
  }

private:
  void cleanup() noexcept {
    requestQueueSSEHookRelease.store(true, std::memory_order_release);
    if (listener) listener->dispose();
    if (session) session->dispose();
    if (client) {
      try { client->join(); }
      catch (...) { std::cerr << "network_server fixture cleanup failed: SSE loopback client.join" << '\n'; }
      client.reset();
    }
    session.reset();
    listener.reset();
  }
};

void verifySSETimeoutRejectsLateFrame(ofsn_context_t* context) {
  resetRequestQueueSSEHook(9);
  try {
    SSELoopbackExchange exchange(context, 250U, "data: first\n\n", false);
    exchange.writeFrame("data: first\n\n", false, 5000U);
    exchange.waitForExpectedFrame();
    waitForRequestQueueFlag(requestQueueSSEHookEntered, "SSE timeout failure window 未触发");
    bool rejectedAsClosed = false;
    try {
      exchange.writeFrame("data: late\n\n", false, 1000U);
    } catch (const pal::NetworkProviderError& error) {
      rejectedAsClosed = error.status() == OFSN_ERR_NOT_INITIALIZED;
      if (!rejectedAsClosed) throw;
    }
    if (!rejectedAsClosed) throw std::runtime_error("timeout callback 后的 SSE 帧被误报成功");
    requestQueueSSEHookRelease.store(true, std::memory_order_release);
    exchange.finish();
    waitForRequestQueueFlag(requestQueueSSEHookExited, "SSE timeout test hook 未退出");
    pal::setNativeUnifiedServerTestHook(nullptr);
  } catch (...) {
    requestQueueSSEHookRelease.store(true, std::memory_order_release);
    pal::setNativeUnifiedServerTestHook(nullptr);
    throw;
  }
  std::cout << "SERVER_SSE_TIMEOUT_REJECTS_LATE_FRAME_GREEN\n" << std::flush;
}

void verifySSEPeerCloseRejectsFrame(ofsn_context_t* context) {
  resetRequestQueueSSEHook(9);
  try {
    SSELoopbackExchange exchange(context, 15000U, "data: before-reset\n\n", false, true);
    exchange.writeFrame("data: before-reset\n\n", false, 5000U);
    exchange.waitForExpectedFrame();
    exchange.requestPeerReset();
    exchange.writeFrame("data: after-reset\n\n", false, 5000U);
    waitForRequestQueueFlag(
        requestQueueSSEChunkWriteFailed, "peer RST 后未观察到 SSE chunk 写失败（idle timeout 不可替代）");
    waitForRequestQueueFlag(requestQueueSSEHookEntered, "SSE peer RST 失败后未进入关闭窗口");
    bool rejectedAsClosed = false;
    try {
      exchange.writeFrame("data: late\n\n", false, 1000U);
    } catch (const pal::NetworkProviderError& error) {
      rejectedAsClosed = error.status() == OFSN_ERR_NOT_INITIALIZED;
      if (!rejectedAsClosed) throw;
    }
    if (!rejectedAsClosed) throw std::runtime_error("peer RST 写失败后迟到 SSE 帧被误报成功");
    requestQueueSSEHookRelease.store(true, std::memory_order_release);
    exchange.finish();
    waitForRequestQueueFlag(requestQueueSSEHookExited, "SSE peer-close test hook 未退出");
    pal::setNativeUnifiedServerTestHook(nullptr);
  } catch (...) {
    requestQueueSSEHookRelease.store(true, std::memory_order_release);
    pal::setNativeUnifiedServerTestHook(nullptr);
    throw;
  }
  std::cout << "SERVER_SSE_PEER_RST_CHUNK_WRITE_FAILURE_GREEN\n" << std::flush;
  std::cout << "SERVER_SSE_PEER_CLOSE_REJECTS_FRAME_GREEN\n" << std::flush;
}

void verifySSETerminalWaitControl(ofsn_context_t* context, bool cancel) {
  resetRequestQueueSSEHook(10);
  try {
    SSELoopbackExchange exchange(context, 10000U, "data: terminal\n\n", true);
    pal::ServerOperationControl control;
    std::atomic<int> status{std::numeric_limits<int>::min()};
    const auto timeoutMs = cancel ? 10000U : 150U;
    TestThread writer([&] {
      try {
        exchange.writeFrame("data: terminal\n\n", true, timeoutMs, cancel ? &control : nullptr);
        status.store(OFSN_OK, std::memory_order_release);
      } catch (const pal::NetworkProviderError& error) {
        status.store(static_cast<int>(error.status()), std::memory_order_release);
      } catch (...) {
        status.store(OFSN_ERR_INTERNAL, std::memory_order_release);
      }
    });
    try {
      waitForRequestQueueFlag(requestQueueSSEHookEntered, "SSE terminal callback 未到达完成信号等待窗口");
      exchange.waitForExpectedFrame();
      if (cancel) control.cancel();
      waitForRequestQueueStatus(status, "SSE terminal callback 等待未按控制退出");
      writer.join();
    } catch (...) {
      if (cancel) control.cancel();
      requestQueueSSEHookRelease.store(true, std::memory_order_release);
      try { writer.join(); }
      catch (...) { std::cerr << "network_server fixture cleanup failed: SSE terminal writer.join" << '\n'; }
      throw;
    }
    const auto expectedStatus = cancel ? OFSN_ERR_BUSY : OFSN_ERR_TIMEOUT;
    if (status.load(std::memory_order_acquire) != expectedStatus) {
      throw std::runtime_error(cancel ? "SSE terminal cancel 状态不匹配" : "SSE terminal timeout 状态不匹配");
    }
    requestQueueSSEHookRelease.store(true, std::memory_order_release);
    exchange.finish();
    waitForRequestQueueFlag(requestQueueSSEHookExited, "SSE terminal test hook 未退出");
    pal::setNativeUnifiedServerTestHook(nullptr);
  } catch (...) {
    requestQueueSSEHookRelease.store(true, std::memory_order_release);
    pal::setNativeUnifiedServerTestHook(nullptr);
    throw;
  }
  std::cout << (cancel ? "SERVER_SSE_TERMINAL_CANCEL_EXIT_GREEN\n"
                       : "SERVER_SSE_TERMINAL_TIMEOUT_EXIT_GREEN\n") << std::flush;
}

template <typename Operation, typename Poll>
void waitServerOperation(Operation* operation, Poll&& poll, const char* label) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
  auto state = OFSN_NETWORK_SERVER_OPERATION_PENDING;
  for (;;) {
    const auto status = poll(operation, &state);
    if (status != OFSN_OK) {
      throw std::runtime_error(std::string(label) + " poll 失败: " + std::to_string(status));
    }
    if (state != OFSN_NETWORK_SERVER_OPERATION_PENDING) break;
    if (std::chrono::steady_clock::now() >= deadline) {
      throw std::runtime_error(std::string(label) + " poll 超时");
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  if (state != OFSN_NETWORK_SERVER_OPERATION_READY) {
    throw std::runtime_error(std::string(label) + " 未进入 READY");
  }
}

void verifyRequestQueue(ofsn_context_t* context) {
  namespace sdk = openfsn::network_server;
  const openfsn::OfslContext auth(context);
  sdk::NetworkListenOptions options{};
  options.protocol = sdk::NetworkServerProtocol::HTTP;
  options.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
  options.placement = sdk::NetworkServerPlacement::LOCAL;
  auto listener = requireServerListenOk(sdk::Server::listen(auth, options), "verifyRequestQueue");
  const auto port = requireServerSdkOk(listener.info(auth), "verifyRequestQueue info").endpoint.port;
  openfsn::String requestId;
  TestThread client([&] {
    auto socket = connectLoopback(port);
    std::string reply;
    try {
      sendText(socket, "POST /echo HTTP/1.1\r\nHost: localhost\r\nContent-Length: 3\r\n\r\nabc");
      reply = receiveHTTPResponse(socket);
    } catch (...) {
      closeSocket(socket);
      throw;
    }
    closeSocket(socket);
    if (reply.find("HTTP/1.1 201") == reply.npos || !reply.ends_with("xyz"))
      throw std::runtime_error("请求级响应不匹配");
  });
  try {
    const auto request = requireServerSdkOk(listener.nextRequest(auth, {4096, 5000}), "verifyRequestQueue nextRequest");
    if (!(request.method == "POST") || !(request.target == "/echo") || request.requestId.empty() ||
        !(request.body == openfsn::Bytes{'a', 'b', 'c'}) || request.rangeHeader.has_value())
      throw std::runtime_error("请求级元数据或负载不匹配");
    requestId = request.requestId;
    sdk::NetworkHTTPResponse response{request.requestId, 201, openfsn::nullopt, {'x', 'y', 'z'}};
    requireServerSdkOk(listener.respond(auth, response, openfsn::nullopt), "verifyRequestQueue respond");
    client.join();
  } catch (...) {
    const auto failure = std::current_exception();
    listener.dispose();
    try { client.join(); }
    catch (...) { std::cerr << "network_server fixture cleanup failed: client.join" << '\n'; }
    std::rethrow_exception(failure);
  }
  sdk::NetworkHTTPResponse response{requestId, 201, openfsn::nullopt, {'x', 'y', 'z'}};
  const auto dupRes = listener.respond(auth, response, openfsn::nullopt);
  if (dupRes.ok() || dupRes.code() != OFSN_ERR_INVALID_ARG) {
    throw std::runtime_error("终帧后仍可重复响应");
  }
  std::cout << "SERVER_HTTP_REQUEST_RESPONSE_ONCE_GREEN\n" << std::flush;

  constexpr std::size_t largeBodySize = 1024U * 1024U + 1U;
  const std::string largeBody(largeBodySize, 'n');
  std::string largeResponse;
  TestThread largeClient([&] {
    auto socket = connectLoopback(port);
    try {
      const auto header = "POST /large-body HTTP/1.1\r\nHost: localhost\r\nContent-Length: "
          + std::to_string(largeBody.size()) + "\r\nConnection: close\r\n\r\n";
      sendText(socket, header + largeBody);
      const auto response = receiveHTTPResponseOrEOF(socket, std::chrono::seconds(10));
      closeSocket(socket);
      socket = invalidSocket;
      if (!response) throw std::runtime_error("大请求响应提前关闭");
      largeResponse = *response;
    } catch (...) {
      if (socket != invalidSocket) closeSocket(socket);
      throw;
    }
  });
  try {
    const auto largeReqRes = listener.nextRequest(auth, {static_cast<std::uint32_t>(largeBody.size() + 1U), 10000});
    if (!largeReqRes.ok()) {
      throw std::runtime_error("大请求 nextRequest 失败 status="
          + std::to_string(largeReqRes.code()) + ": " + largeReqRes.message());
    }
    const auto& largeRequest = largeReqRes.value();
    const bool requestBodyMatches = largeRequest.body.size() == largeBody.size()
        && std::all_of(largeRequest.body.begin(), largeRequest.body.end(), [](std::uint8_t value) {
             return value == static_cast<std::uint8_t>('n');
           });
    if (largeRequest.requestId.empty()) throw std::runtime_error("大请求 requestId 缺失");
    const auto largeRespRes = listener.respond(auth, sdk::NetworkHTTPResponse{
        largeRequest.requestId, 200, openfsn::nullopt, {'o', 'k'}}, openfsn::nullopt);
    if (!largeRespRes.ok()) {
      throw std::runtime_error("大请求 respond 失败 status="
          + std::to_string(largeRespRes.code()) + ": " + largeRespRes.message());
    }
    try {
      largeClient.join();
    } catch (const std::exception& error) {
      throw std::runtime_error(std::string("大请求客户端失败: ") + error.what());
    }
    const auto responseStart = largeResponse.find("HTTP/1.1 200");
    const bool responseWasSentOnce = responseStart != std::string::npos
        && largeResponse.find("HTTP/1.1 ", responseStart + 1U) == std::string::npos;
    if (!requestBodyMatches || !responseWasSentOnce || !largeResponse.ends_with("ok")) {
      throw std::runtime_error("超过 1 MiB 的 HTTP request 未完整经过 nextRequest C ABI");
    }
    std::cout << "SERVER_HTTP_REQUEST_OVER_1MIB_GREEN\n" << std::flush;
  } catch (...) {
    const auto failure = std::current_exception();
    listener.dispose();
    try { largeClient.join(); }
    catch (...) { std::cerr << "network_server fixture cleanup failed: large client.join" << '\n'; }
    std::rethrow_exception(failure);
  }

  TestThread events([&] {
    auto socket = connectLoopback(port);
    std::string reply;
    try {
      sendText(socket, "GET /events HTTP/1.1\r\nHost: localhost\r\n\r\n");
      reply = receiveHTTPHeaders(socket);
      while (!reply.ends_with("0\r\n\r\n")) {
        const auto chunk = receiveSomeOrEOF(socket, std::chrono::seconds(5));
        if (!chunk) throw std::runtime_error("事件流提前关闭");
        if (chunk->empty()) throw std::runtime_error("事件流终帧前收到连接 EOF");
        reply += *chunk;
      }
    } catch (...) {
      closeSocket(socket);
      throw;
    }
    closeSocket(socket);
    if (reply.find("text/event-stream") == reply.npos ||
        reply.find("event: state\nid: 1\nretry: 100\ndata: a\ndata: b\n\n") == reply.npos ||
        reply.find("data: done\n\n") == reply.npos)
      throw std::runtime_error("事件分帧错误");
  });
  try {
    const auto event = requireServerSdkOk(listener.nextRequest(auth, {4096, 5000}), "SSE nextRequest");
    requireServerSdkOk(listener.sendSseEvent(auth,
        {event.requestId, openfsn::String("state"), openfsn::String("1"), "a\r\nb", 100U, false},
        openfsn::nullopt), "SSE event 1");
    requireServerSdkOk(listener.sendSseEvent(auth,
        {event.requestId, openfsn::nullopt, openfsn::nullopt, "done", openfsn::nullopt, true},
        openfsn::nullopt), "SSE event 2");
    events.join();
  } catch (...) {
    const auto failure = std::current_exception();
    listener.dispose();
    try { events.join(); }
    catch (...) { std::cerr << "network_server fixture cleanup failed: SSE client.join" << '\n'; }
    std::rethrow_exception(failure);
  }
  listener.dispose();
  std::cout << "SERVER_SSE_ORDER_AND_TERMINAL_GREEN\n" << std::flush;
  verifySSETimeoutRejectsLateFrame(context);
  verifySSEPeerCloseRejectsFrame(context);
  verifySSETerminalWaitControl(context, true);
  verifySSETerminalWaitControl(context, false);
}

void verifyStaticProfileRanges(ofsn_context_t* context) {
  const std::string listenOptions =
      "{\"endpoint\":{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0},"
      "\"limits\":{\"acceptTimeoutMs\":null,\"idleTimeoutMs\":null,\"maxFrameBytes\":null,\"maxSessions\":null},"
      "\"placement\":1,\"protocol\":2,\"provider\":1,\"tls\":null}";
  ofsn_server_listen_operation_t* rawListenOperation = nullptr;
  const auto listenStatus = ofsn_server_listen(
      context, reinterpret_cast<const std::uint8_t*>(listenOptions.data()), listenOptions.size(),
      &rawListenOperation);
  if (listenStatus != OFSN_OK || rawListenOperation == nullptr) {
    throw std::runtime_error("静态 profile listener 启动失败: " + std::to_string(listenStatus));
  }
  std::unique_ptr<ofsn_server_listen_operation_t, ServerListenOperationDeleter> listenOperation(
      rawListenOperation);
  waitServerOperation(listenOperation.get(),
      [](auto* operation, auto* state) {
        return ofsn_server_listen_operation_poll(operation, state);
      }, "静态 profile listener");

  ofsn_server_listener_t* rawListener = nullptr;
  if (ofsn_server_listen_operation_take_listener(listenOperation.get(), &rawListener) != OFSN_OK
      || rawListener == nullptr) {
    throw std::runtime_error("静态 profile listener 取出失败");
  }
  std::unique_ptr<ofsn_server_listener_t, ServerListenerDeleter> listener(rawListener);

  std::uint64_t infoLength = 0;
  if (ofsn_server_listener_info(context, listener.get(), nullptr, 0, &infoLength)
      != OFSN_ERR_BUFFER_TOO_SMALL || infoLength == 0) {
    throw std::runtime_error("静态 profile listener info 长度查询失败");
  }
  std::vector<std::uint8_t> infoBytes(static_cast<std::size_t>(infoLength));
  if (ofsn_server_listener_info(context, listener.get(), infoBytes.data(), infoBytes.size(), &infoLength)
      != OFSN_OK) {
    throw std::runtime_error("静态 profile listener info 读取失败");
  }
  const std::string info(reinterpret_cast<const char*>(infoBytes.data()), infoBytes.size());
  const auto portMarker = info.find("\"port\":");
  if (portMarker == std::string::npos) throw std::runtime_error("listener info 缺少端口");
  const auto portStart = portMarker + std::string_view{"\"port\":"}.size();
  const auto portEnd = info.find_first_of(",}", portStart);
  const auto port = static_cast<std::uint16_t>(std::stoul(info.substr(portStart, portEnd - portStart)));
  if (port == 0) throw std::runtime_error("静态 profile listener 未绑定端口");

  server::StaticResource resource;
  resource.key = {"fixture-site", "/asset.bin"};
  constexpr std::string_view body = "0123456789";
  resource.bytes.assign(reinterpret_cast<const std::byte*>(body.data()),
                        reinterpret_cast<const std::byte*>(body.data() + body.size()));
  const auto registerStatus = server::registerStaticResource(listener.get(), std::move(resource));
  if (registerStatus != OFSN_OK) {
    throw std::runtime_error("静态 profile 预注册失败: " + std::to_string(registerStatus));
  }

  const auto transactRange = [&](std::string_view range) {
    std::string response;
    TestThread client([&] {
      const auto socket = connectLoopback(port);
      sendText(socket, "GET /asset.bin HTTP/1.1\r\nHost: localhost\r\nRange: "
          + std::string(range) + "\r\nConnection: close\r\n\r\n");
      const auto received = receiveHTTPResponseOrEOF(socket, std::chrono::seconds(5));
      closeSocket(socket);
      if (!received) throw std::runtime_error("静态 profile 响应提前关闭");
      response = *received;
    });

    const std::string readOptions = "{\"maxBytes\":4096,\"timeoutMs\":5000}";
    ofsn_server_request_read_operation_t* rawReadOperation = nullptr;
    const auto readStatus = ofsn_server_request_read(
        context, listener.get(), reinterpret_cast<const std::uint8_t*>(readOptions.data()),
        readOptions.size(), &rawReadOperation);
    if (readStatus != OFSN_OK || rawReadOperation == nullptr) {
      throw std::runtime_error("静态 profile nextRequest 失败: " + std::to_string(readStatus));
    }
    std::unique_ptr<ofsn_server_request_read_operation_t, ServerRequestReadOperationDeleter>
        readOperation(rawReadOperation);
    waitServerOperation(readOperation.get(),
        [](auto* operation, auto* state) {
          return ofsn_server_request_read_operation_poll(operation, state);
        }, "静态 profile nextRequest");

    std::uint64_t requestInfoLength = 0;
    if (ofsn_server_request_read_operation_take_info_json(
            readOperation.get(), nullptr, 0, &requestInfoLength) != OFSN_OK
        || requestInfoLength == 0) {
      throw std::runtime_error("静态 profile request info 长度读取失败");
    }
    std::vector<std::uint8_t> requestInfoBytes(static_cast<std::size_t>(requestInfoLength));
    if (ofsn_server_request_read_operation_take_info_json(
            readOperation.get(), requestInfoBytes.data(), requestInfoBytes.size(), &requestInfoLength)
        != OFSN_OK) {
      throw std::runtime_error("静态 profile request info 读取失败");
    }
    std::uint64_t requestBodyLength = 0;
    if (ofsn_server_request_read_operation_take_payload_bytes(
            readOperation.get(), nullptr, 0, &requestBodyLength) != OFSN_OK || requestBodyLength != 0) {
      throw std::runtime_error("静态 profile GET request body 非空");
    }
    const std::string requestInfo(reinterpret_cast<const char*>(requestInfoBytes.data()),
                                  requestInfoBytes.size());
    constexpr std::string_view requestIdMarker{"\"requestId\":\""};
    const auto requestIdStart = requestInfo.find(requestIdMarker);
    if (requestIdStart == std::string::npos) throw std::runtime_error("request info 缺少 requestId");
    const auto idStart = requestIdStart + requestIdMarker.size();
    const auto idEnd = requestInfo.find('"', idStart);
    if (idEnd == std::string::npos) throw std::runtime_error("requestId 格式非法");
    const auto requestId = requestInfo.substr(idStart, idEnd - idStart);

    const std::string staticRequest = "{\"profileId\":\"fixture-site\",\"rangeHeader\":\""
        + std::string(range) + "\",\"requestId\":\"" + requestId
        + "\",\"requestPath\":\"/asset.bin\"}";
    ofsn_server_static_profile_write_operation_t* rawWriteOperation = nullptr;
    const auto writeStatus = ofsn_server_static_profile_write(
        context, listener.get(), reinterpret_cast<const std::uint8_t*>(staticRequest.data()),
        staticRequest.size(), &rawWriteOperation);
    if (writeStatus != OFSN_OK || rawWriteOperation == nullptr) {
      throw std::runtime_error("静态 profile respond 失败: " + std::to_string(writeStatus));
    }
    std::unique_ptr<ofsn_server_static_profile_write_operation_t, ServerStaticWriteOperationDeleter>
        writeOperation(rawWriteOperation);
    waitServerOperation(writeOperation.get(),
        [](auto* operation, auto* state) {
          return ofsn_server_static_profile_write_operation_poll(operation, state);
        }, "静态 profile respond");
    if (ofsn_server_static_profile_write_operation_take(writeOperation.get()) != OFSN_OK) {
      throw std::runtime_error("静态 profile response 写入失败");
    }
    client.join();
    return response;
  };

  const auto partial = transactRange("bytes=2-5");
  if (partial.find("HTTP/1.1 206") == std::string::npos
      || partial.find("Content-Range: bytes 2-5/10") == std::string::npos
      || partial.find("Content-Type: application/octet-stream") == std::string::npos
      || !partial.ends_with("2345")) {
    throw std::runtime_error("预注册静态资源 Range 206 响应错误");
  }
  std::cout << "SERVER_STATIC_RANGE_206_GREEN\n" << std::flush;
  const auto unsatisfied = transactRange("bytes=20-25");
  if (unsatisfied.find("HTTP/1.1 416") == std::string::npos
      || unsatisfied.find("Content-Range: bytes */10") == std::string::npos
      || !unsatisfied.ends_with("\r\n\r\n")) {
    throw std::runtime_error("预注册静态资源 Range 416 响应错误");
  }
  std::cout << "SERVER_STATIC_RANGE_416_GREEN\n" << std::flush;
}
}  // namespace

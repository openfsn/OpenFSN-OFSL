// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-server-lane
#pragma once

#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <variant>
#include <vector>

namespace {

void verifySSE256ConcurrencyAndLimit(ofsn_context_t* context) {
  namespace sdk = openfsn::network_server;
  const openfsn::OfslContext auth(context);
  sdk::NetworkListenOptions options{};
  options.protocol = sdk::NetworkServerProtocol::HTTP;
  options.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
  options.placement = sdk::NetworkServerPlacement::LOCAL;
  auto listener = requireServerListenOk(sdk::Server::listen(auth, options), "SSE256");
  const auto port = requireServerSdkOk(listener.info(auth), "SSE256 info").endpoint.port;

  struct ScopedSocket final {
    Socket value = invalidSocket;
    ~ScopedSocket() noexcept { if (value != invalidSocket) closeSocket(value); }
  };

  constexpr std::size_t kSseTarget = 256U;
  std::vector<std::unique_ptr<ScopedSocket>> sseSockets;
  sseSockets.reserve(kSseTarget);
  std::vector<openfsn::String> sseRequestIds;
  sseRequestIds.reserve(kSseTarget);

  try {
    for (std::size_t index = 0; index < kSseTarget; ++index) {
      auto sock = std::make_unique<ScopedSocket>();
      sock->value = connectLoopback(port);
      sendText(sock->value, "GET /sse/" + std::to_string(index)
          + " HTTP/1.1\r\nHost: localhost\r\n\r\n");
      const auto req = requireServerSdkOk(listener.nextRequest(auth, {4096, 5000}), "SSE256 nextRequest");
      const std::string idxStr = std::to_string(index);
      const std::string dataStr = "stream-" + idxStr;
      requireServerSdkOk(listener.sendSseEvent(auth, {
          req.requestId, openfsn::String("tick"), openfsn::String(idxStr.data(), idxStr.size()),
          openfsn::String(dataStr.data(), dataStr.size()), openfsn::nullopt, false}, openfsn::nullopt),
          "SSE256 sendSseEvent");
      sseRequestIds.push_back(req.requestId);
      sseSockets.push_back(std::move(sock));
    }

    for (std::size_t index = 0; index < kSseTarget; ++index) {
      std::string received;
      const auto expected = "data: stream-" + std::to_string(index) + "\n\n";
      const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
      while (received.find(expected) == std::string::npos) {
        const auto now = std::chrono::steady_clock::now();
        if (now >= deadline) {
          throw std::runtime_error("256 并发 SSE 客户端未收到首帧 index=" + std::to_string(index));
        }
        const auto chunk = receiveSomeOrEOF(
            sseSockets[index]->value,
            std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now));
        if (!chunk || chunk->empty()) {
          throw std::runtime_error("256 并发 SSE 客户端提前关闭 index=" + std::to_string(index));
        }
        received += *chunk;
      }
      if (received.find("Content-Type: text/event-stream") == std::string::npos
          || received.find("Cache-Control: no-cache") == std::string::npos) {
        throw std::runtime_error("256 并发 SSE 缺少标准头");
      }
    }

    // 256 个 SSE 连接全部保持期间，普通 HTTP 请求仍可立即响应。
    for (int i = 0; i < 4; ++i) {
      std::string httpReply;
      TestThread httpClient([&] {
        auto sock = connectLoopback(port);
        try {
          sendText(sock, "POST /normal HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi");
          const auto reply = receiveHTTPResponseOrEOF(sock, std::chrono::seconds(5));
          closeSocket(sock);
          if (!reply) throw std::runtime_error("普通 HTTP 请求在 256 SSE 下超时/提前关闭");
          httpReply = *reply;
        } catch (...) {
          closeSocket(sock);
          throw;
        }
      });
      const auto req = requireServerSdkOk(listener.nextRequest(auth, {4096, 5000}), "SSE256 normal nextRequest");
      if (!(req.target == "/normal")) throw std::runtime_error("普通 HTTP 请求路径不匹配");
      requireServerSdkOk(listener.respond(auth, {req.requestId, 200, openfsn::nullopt, {'o', 'k'}}, openfsn::nullopt),
          "SSE256 normal respond");
      httpClient.join();
      if (httpReply.find("HTTP/1.1 200") == std::string::npos || !httpReply.ends_with("ok")) {
        throw std::runtime_error("256 SSE 并发期间普通 HTTP 响应错误");
      }
    }

    // 第 257 个 SSE 请求必须快速返回 RESOURCE_EXHAUSTED 并向客户端返回 503。
    std::string overflowReply;
    TestThread overflowClient([&] {
      auto sock = connectLoopback(port);
      try {
        sendText(sock, "GET /sse/256 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
        const auto reply = receiveHTTPResponseOrEOF(sock, std::chrono::seconds(5));
        closeSocket(sock);
        if (!reply) throw std::runtime_error("第 257 个 SSE 客户端未收到 503");
        overflowReply = *reply;
      } catch (...) {
        closeSocket(sock);
        throw;
      }
    });
    const auto overflowReq = requireServerSdkOk(listener.nextRequest(auth, {4096, 5000}), "SSE256 overflow nextRequest");
    const auto overflowRes = listener.sendSseEvent(auth,
        {overflowReq.requestId, openfsn::nullopt, openfsn::nullopt, "overflow", openfsn::nullopt, false},
        openfsn::nullopt);
    overflowClient.join();
    if (overflowRes.ok() || overflowRes.code() != OFSN_ERR_RESOURCE_EXHAUSTED) {
      throw std::runtime_error("第 257 个 SSE 连接未被 RESOURCE_EXHAUSTED 拒绝");
    }
    if (overflowReply.find("HTTP/1.1 503") == std::string::npos) {
      throw std::runtime_error("第 257 个 SSE 客户端未快速收到 503: " + overflowReply);
    }

    // 单事件超过 1 MiB 必须被拒绝。
    const std::string hugeStd(1024U * 1024U + 16U, 'x');
    const auto hugeRes = listener.sendSseEvent(auth,
        {sseRequestIds[0], openfsn::nullopt, openfsn::nullopt,
         openfsn::String(hugeStd.data(), hugeStd.size()), openfsn::nullopt, false},
        openfsn::nullopt);
    if (hugeRes.ok() || hugeRes.code() != OFSN_ERR_RESOURCE_EXHAUSTED) {
      throw std::runtime_error("超过 1 MiB 的 SSE 事件未被拒绝");
    }

    for (std::size_t index = 0; index < kSseTarget; ++index) {
      requireServerSdkOk(listener.sendSseEvent(auth,
          {sseRequestIds[index], openfsn::nullopt, openfsn::nullopt, "bye", openfsn::nullopt, true},
          openfsn::nullopt), "SSE256 send bye");
    }
    for (std::size_t index = 0; index < kSseTarget; ++index) {
      std::string tail;
      const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
      while (tail.find("0\r\n\r\n") == std::string::npos) {
        const auto now = std::chrono::steady_clock::now();
        if (now >= deadline) throw std::runtime_error("SSE 终帧等待超时");
        const auto chunk = receiveSomeOrEOF(
            sseSockets[index]->value,
            std::chrono::duration_cast<std::chrono::milliseconds>(deadline - now));
        if (!chunk) throw std::runtime_error("SSE 终帧等待超时");
        if (chunk->empty()) break;
        tail += *chunk;
      }
    }
  } catch (...) {
    listener.dispose();
    throw;
  }
  listener.dispose();
  std::cout << "SERVER_SSE_256_CONCURRENCY_AND_LIMIT_GREEN\n" << std::flush;
}

void verifyRequestQueueKeepAlive(ofsn_context_t* context) {
  namespace sdk = openfsn::network_server;
  const openfsn::OfslContext auth(context);
  sdk::NetworkListenOptions options{};
  options.protocol = sdk::NetworkServerProtocol::HTTP;
  options.endpoint = {{openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
  options.placement = sdk::NetworkServerPlacement::LOCAL;
  auto listener = requireServerListenOk(sdk::Server::listen(auth, options), "KeepAlive");
  const auto port = requireServerSdkOk(listener.info(auth), "KeepAlive info").endpoint.port;

  std::string replyOne;
  std::string replyTwo;
  TestThread client([&] {
    auto sock = connectLoopback(port);
    try {
      sendText(sock, "GET /ka-one HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\n\r\n");
      replyOne = receiveHTTPResponse(sock);
      sendText(sock, "POST /ka-two HTTP/1.1\r\nHost: localhost\r\nConnection: keep-alive\r\nContent-Length: 5\r\n\r\nhello");
      replyTwo = receiveHTTPResponse(sock);
      closeSocket(sock);
    } catch (...) {
      closeSocket(sock);
      throw;
    }
  });

  const auto reqOne = requireServerSdkOk(listener.nextRequest(auth, {4096, 5000}), "KeepAlive reqOne");
  if (!(reqOne.target == "/ka-one")) throw std::runtime_error("Keep-Alive 第一请求路径错误");
  requireServerSdkOk(listener.respond(auth, {reqOne.requestId, 200, openfsn::nullopt, {'o', 'n', 'e'}}, openfsn::nullopt),
      "KeepAlive respond 1");

  const auto reqTwo = requireServerSdkOk(listener.nextRequest(auth, {4096, 5000}), "KeepAlive reqTwo");
  if (!(reqTwo.target == "/ka-two") || !(reqTwo.body == openfsn::Bytes{'h', 'e', 'l', 'l', 'o'})) {
    throw std::runtime_error("Keep-Alive 第二请求未在同一连接复用");
  }
  requireServerSdkOk(listener.respond(auth, {reqTwo.requestId, 200, openfsn::nullopt, {'t', 'w', 'o'}}, openfsn::nullopt),
      "KeepAlive respond 2");
  client.join();
  listener.dispose();
  if (!replyOne.ends_with("one") || !replyTwo.ends_with("two")) {
    throw std::runtime_error("Keep-Alive 连续请求响应内容错误");
  }
  std::cout << "SERVER_REQUEST_QUEUE_KEEP_ALIVE_GREEN\n" << std::flush;
}

void verifyNextRequestErrorZeroesLengths(ofsn_context_t* context) {
  const std::string listenOptions =
      "{\"endpoint\":{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0},"
      "\"limits\":{\"acceptTimeoutMs\":null,\"idleTimeoutMs\":null,\"maxFrameBytes\":null,\"maxSessions\":null},"
      "\"placement\":1,\"protocol\":2,\"provider\":1,\"tls\":null}";
  ofsn_server_listen_operation_t* rawListen = nullptr;
  if (ofsn_server_listen(context, reinterpret_cast<const std::uint8_t*>(listenOptions.data()),
                         listenOptions.size(), &rawListen) != OFSN_OK || rawListen == nullptr) {
    throw std::runtime_error("nextRequest 长度清零测试 listen 失败");
  }
  std::unique_ptr<ofsn_server_listen_operation_t, ServerListenOperationDeleter> listenOp(rawListen);
  waitServerOperation(listenOp.get(),
      [](auto* op, auto* st) { return ofsn_server_listen_operation_poll(op, st); }, "nextRequest zero-len listen");
  ofsn_server_listener_t* rawListener = nullptr;
  if (ofsn_server_listen_operation_take_listener(listenOp.get(), &rawListener) != OFSN_OK || rawListener == nullptr) {
    throw std::runtime_error("nextRequest 长度清零测试 take listener 失败");
  }
  std::unique_ptr<ofsn_server_listener_t, ServerListenerDeleter> listener(rawListener);

  std::uint64_t infoLen = 99999U;
  std::uint64_t payloadLen = 88888U;
  std::array<std::uint8_t, 64> infoBuf{};
  std::array<std::uint8_t, 64> payloadBuf{};
  const std::string timeoutOpts = "{\"maxBytes\":4096,\"timeoutMs\":20}";
  const auto timeoutStatus = server::nextRequest(
      context, listener.get(), reinterpret_cast<const std::uint8_t*>(timeoutOpts.data()),
      timeoutOpts.size(), infoBuf.data(), infoBuf.size(), &infoLen,
      payloadBuf.data(), payloadBuf.size(), &payloadLen);
  if (timeoutStatus != OFSN_ERR_TIMEOUT || infoLen != 0U || payloadLen != 0U) {
    throw std::runtime_error("nextRequest 超时路径未清零输出长度");
  }

  infoLen = 11111U;
  payloadLen = 22222U;
  const std::string badOpts = "{\"maxBytes\":0,\"timeoutMs\":20}";
  const auto invalidStatus = server::nextRequest(
      context, listener.get(), reinterpret_cast<const std::uint8_t*>(badOpts.data()),
      badOpts.size(), infoBuf.data(), infoBuf.size(), &infoLen,
      payloadBuf.data(), payloadBuf.size(), &payloadLen);
  if (invalidStatus != OFSN_ERR_INVALID_ARG || infoLen != 0U || payloadLen != 0U) {
    throw std::runtime_error("nextRequest 非法参数路径未清零输出长度");
  }
  std::cout << "SERVER_NEXT_REQUEST_ERROR_ZEROES_LENGTHS_GREEN\n" << std::flush;
}

void verifyStaticProfileHostAndSecurity(ofsn_context_t* context) {
  namespace fs = std::filesystem;
  const auto tempRoot = fs::current_path() / ("temp/network-server-static-" + std::to_string(
      std::chrono::steady_clock::now().time_since_epoch().count()));
  struct TempDirGuard final {
    fs::path path;
    ~TempDirGuard() noexcept {
      std::error_code ec;
      fs::remove_all(path, ec);
    }
  } guard{tempRoot};
  fs::create_directories(tempRoot);
  {
    std::ofstream html(tempRoot / "index.html", std::ios::binary);
    html << "<h1>ok</h1>";
  }
  {
    std::ofstream json(tempRoot / "data.json", std::ios::binary);
    json << "{\"ok\":true}";
  }
  {
    std::ofstream raw(tempRoot / "blob.unknownext", std::ios::binary);
    raw << "abc";
  }

  const std::string listenOptions =
      "{\"endpoint\":{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0},"
      "\"limits\":{\"acceptTimeoutMs\":null,\"idleTimeoutMs\":null,\"maxFrameBytes\":null,\"maxSessions\":null},"
      "\"placement\":1,\"protocol\":2,\"provider\":1,\"tls\":null}";
  ofsn_server_listen_operation_t* rawListen = nullptr;
  if (ofsn_server_listen(context, reinterpret_cast<const std::uint8_t*>(listenOptions.data()),
                         listenOptions.size(), &rawListen) != OFSN_OK || rawListen == nullptr) {
    throw std::runtime_error("静态托管安全测试 listen 失败");
  }
  std::unique_ptr<ofsn_server_listen_operation_t, ServerListenOperationDeleter> listenOp(rawListen);
  waitServerOperation(listenOp.get(),
      [](auto* op, auto* st) { return ofsn_server_listen_operation_poll(op, st); }, "static security listen");
  ofsn_server_listener_t* rawListener = nullptr;
  if (ofsn_server_listen_operation_take_listener(listenOp.get(), &rawListener) != OFSN_OK || rawListener == nullptr) {
    throw std::runtime_error("静态托管安全测试 take listener 失败");
  }
  std::unique_ptr<ofsn_server_listener_t, ServerListenerDeleter> listener(rawListener);

  const auto rootUtf8 = tempRoot.u8string();
  const std::string rootStr(reinterpret_cast<const char*>(rootUtf8.data()), rootUtf8.size());
  if (server::registerStaticProfileRoot(listener.get(), "host-site", rootStr.c_str()) != OFSN_OK) {
    throw std::runtime_error("宿主静态根目录注册失败");
  }

  // 超过 16 MiB 的内存静态资源注册必须被拒绝。
  server::StaticResource oversize;
  oversize.key = {"host-site", "/too-big.bin"};
  oversize.bytes.resize(16U * 1024U * 1024U + 1U);
  if (server::registerStaticResource(listener.get(), std::move(oversize)) != OFSN_ERR_RESOURCE_EXHAUSTED) {
    throw std::runtime_error("超过 16 MiB 的静态资源未被拒绝");
  }

  // 路径穿越校验。
  bool traversalRejected = false;
  try {
    (void)pal::readStaticProfileAssetFromRoot(
        pal::canonicalizeHostStaticProfileRoot(rootStr), "/../secret.txt", 16U * 1024U * 1024U);
  } catch (const pal::NetworkProviderError& error) {
    traversalRejected = error.status() == OFSN_ERR_INVALID_ARG;
  }
  if (!traversalRejected) throw std::runtime_error("静态路径穿越未被拒绝");

  // 符号链接校验（若当前 OS 权限允许创建符号链接则验证必须拒绝）。
  std::error_code symEc;
  const auto linkPath = tempRoot / "link.html";
  fs::create_symlink(tempRoot / "index.html", linkPath, symEc);
  if (!symEc) {
    bool symlinkRejected = false;
    try {
      (void)pal::readStaticProfileAssetFromRoot(
          pal::canonicalizeHostStaticProfileRoot(rootStr), "/link.html", 16U * 1024U * 1024U);
    } catch (const pal::NetworkProviderError& error) {
      symlinkRejected = error.status() == OFSN_ERR_PERMISSION_DENIED;
    }
    if (!symlinkRejected) throw std::runtime_error("静态符号链接未被拒绝");
  }

  // 验证真实 HTTP 响应的 Content-Type 推断。
  std::uint64_t infoLen = 0;
  (void)ofsn_server_listener_info(context, listener.get(), nullptr, 0, &infoLen);
  std::vector<std::uint8_t> infoBytes(static_cast<std::size_t>(infoLen));
  if (ofsn_server_listener_info(context, listener.get(), infoBytes.data(), infoBytes.size(), &infoLen) != OFSN_OK) {
    throw std::runtime_error("listener info 失败");
  }
  const std::string info(reinterpret_cast<const char*>(infoBytes.data()), infoBytes.size());
  const auto portPos = info.find("\"port\":");
  if (portPos == std::string::npos) throw std::runtime_error("listener info 缺少端口");
  const auto port = static_cast<std::uint16_t>(std::stoul(info.substr(portPos + 7U)));

  const auto fetchStatic = [&](std::string_view reqPath, std::string_view expectedMime, std::string_view expectedBody) {
    std::string response;
    TestThread client([&] {
      auto sock = connectLoopback(port);
      sendText(sock, "GET " + std::string(reqPath) + " HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      const auto received = receiveHTTPResponseOrEOF(sock, std::chrono::seconds(5));
      closeSocket(sock);
      if (!received) throw std::runtime_error("静态响应提前关闭");
      response = *received;
    });
    const std::string readOpts = "{\"maxBytes\":4096,\"timeoutMs\":5000}";
    std::array<std::uint8_t, 8192> reqInfoBuf{};
    std::array<std::uint8_t, 4096> reqPayloadBuf{};
    std::uint64_t reqInfoLen = 0;
    std::uint64_t reqPayloadLen = 0;
    if (server::nextRequest(context, listener.get(), reinterpret_cast<const std::uint8_t*>(readOpts.data()),
                            readOpts.size(), reqInfoBuf.data(), reqInfoBuf.size(), &reqInfoLen,
                            reqPayloadBuf.data(), reqPayloadBuf.size(), &reqPayloadLen) != OFSN_OK) {
      throw std::runtime_error("静态托管 nextRequest 失败");
    }
    const std::string reqInfo(reinterpret_cast<const char*>(reqInfoBuf.data()), static_cast<std::size_t>(reqInfoLen));
    const auto idMarker = reqInfo.find("\"requestId\":\"");
    if (idMarker == std::string::npos) throw std::runtime_error("静态托管 requestId 缺失");
    const auto idStart = idMarker + 13U;
    const auto idEnd = reqInfo.find('"', idStart);
    if (idEnd == std::string::npos) throw std::runtime_error("静态托管 requestId 截断");
    const auto requestId = reqInfo.substr(idStart, idEnd - idStart);
    const std::string staticReq = "{\"profileId\":\"host-site\",\"rangeHeader\":null,\"requestId\":\""
        + requestId + "\",\"requestPath\":\"" + std::string(reqPath) + "\"}";
    if (server::serveStaticProfile(context, listener.get(),
            reinterpret_cast<const std::uint8_t*>(staticReq.data()), staticReq.size()) != OFSN_OK) {
      throw std::runtime_error("静态托管 serveStaticProfile 失败");
    }
    client.join();
    if (response.find("HTTP/1.1 200") == std::string::npos
        || response.find(expectedMime) == std::string::npos
        || !response.ends_with(expectedBody)) {
      throw std::runtime_error("静态响应 MIME 或正文不匹配: " + response);
    }
  };

  fetchStatic("/index.html", "Content-Type: text/html; charset=utf-8", "<h1>ok</h1>");
  fetchStatic("/data.json", "Content-Type: application/json; charset=utf-8", "{\"ok\":true}");
  fetchStatic("/blob.unknownext", "Content-Type: application/octet-stream", "abc");
  std::cout << "SERVER_STATIC_HOST_PROFILE_AND_MIME_GREEN\n" << std::flush;
}

void verifySSECustomHeadersAndSanitization(ofsn_context_t* context) {
  server::ServerCore core;
  auto listener = core.listen(context, listenOptions(server::NetworkServerProtocolWire::HTTP));
  const auto port = listener->info(context).endpoint.port;

  std::string reply;
  TestThread client([&] {
    auto sock = connectLoopback(port);
    try {
      sendText(sock, "GET /sse-hdr HTTP/1.1\r\nHost: localhost\r\n\r\n");
      reply = receiveHTTPHeaders(sock);
      while (reply.find("0\r\n\r\n") == std::string::npos) {
        const auto chunk = receiveSomeOrEOF(sock, std::chrono::seconds(5));
        if (!chunk || chunk->empty()) break;
        reply += *chunk;
      }
      closeSocket(sock);
    } catch (...) {
      closeSocket(sock);
      throw;
    }
  });
  auto session = listener->accept(context, {5000U, pal::NetworkProviderMode::Auto});
  const auto frame = session->read(context, {4096U, 5000U});
  const auto& req = std::get<server::NetworkHTTPRequestFrameWire>(frame);
  server::NetworkHTTPResponseFrameWire sseFrame{};
  sseFrame.requestId = req.requestId;
  sseFrame.status = 200;
  sseFrame.eventStream = true;
  sseFrame.end = true;
  sseFrame.headers.entries = {
      {"X-Stream-Id", "s-42"},
      {"Content-Type", "text/plain"},
      {"Cache-Control", "max-age=999"},
  };
  const std::string body = "data: ok\n\n";
  for (const char ch : body) sseFrame.data.push_back(static_cast<std::byte>(ch));
  session->write(context, server::NetworkServerFrameWire{std::move(sseFrame)}, {5000U, pal::NetworkProviderMode::Auto});
  client.join();
  session->dispose();
  listener->dispose();

  if (reply.find("X-Stream-Id: s-42") == std::string::npos
      || reply.find("Content-Type: text/event-stream") == std::string::npos
      || reply.find("Cache-Control: no-cache") == std::string::npos
      || reply.find("text/plain") != std::string::npos
      || reply.find("max-age=999") != std::string::npos) {
    throw std::runtime_error("SSE 自定义头合并或协议头保护失败: " + reply);
  }
  std::cout << "SERVER_SSE_CUSTOM_HEADERS_GREEN\n" << std::flush;
}

}  // namespace

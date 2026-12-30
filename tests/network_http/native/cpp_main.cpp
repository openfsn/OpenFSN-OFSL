#if defined(_WIN32)
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#include "network_http_core.h"
#include "../../../cpp/pal/network/network_http_provider_test_access.hpp"
#include "network_native_runtime_test_access.hpp"
#include "../../../cpp/pal/network/libcurl_uv_multi_test_access.hpp"
#include "http_exchange_core.h"
#include "ofsn_network_http.h"
#include "ofsn_context.h"
#include "url_differential_fixture.hpp"
#include "tls_ssrf_fixture.hpp"
#include "http2_e2e_fixture.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace http = ofsl::network_http;
namespace pal = ofsl::network::pal;

#if defined(_WIN32)
using SocketHandle = SOCKET;
using SocketLength = int;
constexpr SocketHandle kInvalidSocket = INVALID_SOCKET;
#else
using SocketHandle = int;
using SocketLength = socklen_t;
constexpr SocketHandle kInvalidSocket = -1;
#endif

class SocketRuntime final {
public:
  SocketRuntime() {
#if defined(_WIN32)
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) throw std::runtime_error("Winsock 初始化失败");
#endif
  }

  ~SocketRuntime() noexcept {
#if defined(_WIN32)
    WSACleanup();
#endif
  }
};

class SocketOwner final {
public:
  explicit SocketOwner(SocketHandle socketValue) : socket_(socketValue) {}
  SocketOwner(const SocketOwner&) = delete;
  SocketOwner& operator=(const SocketOwner&) = delete;

  ~SocketOwner() noexcept {
    close();
  }

  void close() noexcept {
    if (socket_ == kInvalidSocket) return;
#if defined(_WIN32)
    closesocket(socket_);
#else
    ::close(socket_);
#endif
    socket_ = kInvalidSocket;
  }

  [[nodiscard]] SocketHandle get() const noexcept { return socket_; }

private:
  SocketHandle socket_ = kInvalidSocket;
};

int receiveBytes(SocketHandle socketValue, char* buffer, std::size_t capacity) {
#if defined(_WIN32)
  return recv(socketValue, buffer, static_cast<int>(capacity), 0);
#else
  return static_cast<int>(recv(socketValue, buffer, capacity, 0));
#endif
}

int sendBytes(SocketHandle socketValue, const char* buffer, std::size_t size) {
#if defined(_WIN32)
  return send(socketValue, buffer, static_cast<int>(size), 0);
#else
#if defined(MSG_NOSIGNAL)
  return static_cast<int>(send(socketValue, buffer, size, MSG_NOSIGNAL));
#else
  return static_cast<int>(send(socketValue, buffer, size, 0));
#endif
#endif
}

void shutdownSocket(SocketHandle socketValue) {
#if defined(_WIN32)
  shutdown(socketValue, SD_BOTH);
#else
  shutdown(socketValue, SHUT_RDWR);
#endif
}

class LoopbackListener final {
public:
  explicit LoopbackListener(int backlog = 4)
      : listener_(socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)) {
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = 0;
    if (listener_.get() == kInvalidSocket
        || bind(listener_.get(), reinterpret_cast<const sockaddr*>(&address), sizeof(address)) != 0
        || listen(listener_.get(), backlog) != 0) {
      throw std::runtime_error("HTTP fixture listener 失败");
    }
    SocketLength length = sizeof(address);
    if (getsockname(listener_.get(), reinterpret_cast<sockaddr*>(&address), &length) != 0) {
      throw std::runtime_error("HTTP fixture address 失败");
    }
    port_ = ntohs(address.sin_port);
  }

  [[nodiscard]] SocketHandle get() const noexcept { return listener_.get(); }
  [[nodiscard]] std::uint16_t port() const noexcept { return port_; }
  void stop() noexcept {
    // WHY：析构期间必须先唤醒另一个线程中的 accept/recv，不能只依赖跨线程 close 的平台差异。
    shutdownSocket(listener_.get());
    listener_.close();
  }

private:
  SocketOwner listener_;
  std::uint16_t port_ = 0;
};

std::string receiveRequest(SocketHandle socketValue) {
  std::array<char, 1024> buffer{};
  std::string request;
  while (request.find("\r\n\r\n") == std::string::npos) {
    const int count = receiveBytes(socketValue, buffer.data(), buffer.size());
    if (count <= 0) break;
    request.append(buffer.data(), static_cast<std::size_t>(count));
  }
  return request;
}

#include "large_response_fixture.hpp"
#include "slow_upload_fixture.hpp"

http::HTTPStreamRequest fixtureRequest(std::uint16_t port, const char* path) {
  return {"GET", "http://127.0.0.1:" + std::to_string(port) + path, std::nullopt};
}

#include "redirect_fixture.hpp"

class DelayedResponseFixture final {
public:
  explicit DelayedResponseFixture(std::chrono::milliseconds bodyDelay, std::size_t expectedClients = 1U)
      : listener_(), bodyDelay_(bodyDelay), expectedClients_(expectedClients), server_([this] { serve(); }) {}

  ~DelayedResponseFixture() noexcept { stop(); }

  [[nodiscard]] std::uint16_t port() const noexcept { return listener_.port(); }
  [[nodiscard]] int responseAttempts() const noexcept { return responseAttempts_.load(); }

  void stop() noexcept {
    listener_.stop();
    if (server_.joinable()) server_.join();
  }

private:
  void serve() noexcept {
    std::vector<std::unique_ptr<SocketOwner>> clients;
    clients.reserve(expectedClients_);
    for (std::size_t index = 0; index < expectedClients_; ++index) {
      auto client = std::make_unique<SocketOwner>(accept(listener_.get(), nullptr, nullptr));
      if (client->get() == kInvalidSocket) return;
      (void)receiveRequest(client->get());
      clients.push_back(std::move(client));
    }
    static constexpr char headers[] =
        "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n";
    std::this_thread::sleep_for(bodyDelay_);
    for (const auto& client : clients) {
      (void)sendBytes(client->get(), headers, sizeof(headers) - 1U);
      ++responseAttempts_;
      (void)sendBytes(client->get(), "pong", 4U);
      shutdownSocket(client->get());
    }
  }

  LoopbackListener listener_;
  std::chrono::milliseconds bodyDelay_;
  std::size_t expectedClients_;
  std::atomic<int> responseAttempts_{0};
  std::jthread server_;
};

class StreamingRequestFixture final {
public:
  StreamingRequestFixture()
      : listener_(), server_([this] { serve(); }) {}

  StreamingRequestFixture(const StreamingRequestFixture&) = delete;
  StreamingRequestFixture& operator=(const StreamingRequestFixture&) = delete;

  ~StreamingRequestFixture() noexcept {
    stop();
  }

  [[nodiscard]] std::uint16_t port() const noexcept { return listener_.port(); }
  [[nodiscard]] bool firstChunkObserved() const noexcept { return firstChunkObserved_.load(); }
  [[nodiscard]] bool chunkedRequestObserved() const noexcept { return chunkedRequestObserved_.load(); }
  [[nodiscard]] bool connectionAccepted() const noexcept { return connectionAccepted_.load(); }

  void stop() noexcept {
    listener_.stop();
    if (server_.joinable()) server_.join();
  }

private:
  void serve() noexcept {
    SocketOwner client(accept(listener_.get(), nullptr, nullptr));
    if (client.get() == kInvalidSocket) return;
    connectionAccepted_.store(true);
#if defined(_WIN32)
    const DWORD receiveTimeoutMs = 500;
    (void)setsockopt(client.get(), SOL_SOCKET, SO_RCVTIMEO,
                     reinterpret_cast<const char*>(&receiveTimeoutMs), sizeof(receiveTimeoutMs));
#else
    const timeval receiveTimeout{0, 500000};
    (void)setsockopt(client.get(), SOL_SOCKET, SO_RCVTIMEO,
                     &receiveTimeout, sizeof(receiveTimeout));
#endif
    std::array<char, 2048> buffer{};
    std::string request;
    while (true) {
      const int count = receiveBytes(client.get(), buffer.data(), buffer.size());
      if (count <= 0) return;
      request.append(buffer.data(), static_cast<std::size_t>(count));
      if (request.size() > 65536U) return;
      const auto bodyOffset = request.find("\r\n\r\n");
      if (bodyOffset != std::string::npos
          && request.find("first", bodyOffset + 4U) != std::string::npos) {
        firstChunkObserved_.store(true);
        break;
      }
    }
    while (request.find("second") == std::string::npos) {
      const int count = receiveBytes(client.get(), buffer.data(), buffer.size());
      if (count <= 0) return;
      request.append(buffer.data(), static_cast<std::size_t>(count));
      if (request.size() > 65536U) return;
    }
    while (request.find("\r\n0\r\n\r\n") == std::string::npos) {
      const int count = receiveBytes(client.get(), buffer.data(), buffer.size());
      if (count <= 0) return;
      request.append(buffer.data(), static_cast<std::size_t>(count));
      if (request.size() > 65536U) return;
    }
    auto normalizedRequest = request;
    std::transform(normalizedRequest.begin(), normalizedRequest.end(), normalizedRequest.begin(), [](char value) {
      return static_cast<char>(std::tolower(static_cast<unsigned char>(value)));
    });
    chunkedRequestObserved_.store(normalizedRequest.find("transfer-encoding: chunked") != std::string::npos);
    static constexpr char response[] =
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
    (void)sendBytes(client.get(), response, sizeof(response) - 1U);
  }

  LoopbackListener listener_;
  std::atomic<bool> connectionAccepted_{false};
  std::atomic<bool> firstChunkObserved_{false};
  std::atomic<bool> chunkedRequestObserved_{false};
  std::jthread server_;
};

class KeepAliveFixture final {
public:
  KeepAliveFixture() : listener_(), server_([this] { serve(); }) {}

  KeepAliveFixture(const KeepAliveFixture&) = delete;
  KeepAliveFixture& operator=(const KeepAliveFixture&) = delete;

  ~KeepAliveFixture() noexcept { stop(); }

  [[nodiscard]] std::uint16_t port() const noexcept { return listener_.port(); }
  [[nodiscard]] int acceptedConnections() const noexcept { return acceptedConnections_.load(); }
  [[nodiscard]] int servedRequests() const noexcept { return servedRequests_.load(); }

  void stop() noexcept {
    listener_.stop();
    if (server_.joinable()) server_.join();
  }

private:
  void serve() noexcept {
    SocketOwner client(accept(listener_.get(), nullptr, nullptr));
    if (client.get() == kInvalidSocket) return;
    ++acceptedConnections_;
#if defined(_WIN32)
    const DWORD receiveTimeoutMs = 500;
    (void)setsockopt(client.get(), SOL_SOCKET, SO_RCVTIMEO,
                     reinterpret_cast<const char*>(&receiveTimeoutMs), sizeof(receiveTimeoutMs));
#else
    const timeval receiveTimeout{0, 500000};
    (void)setsockopt(client.get(), SOL_SOCKET, SO_RCVTIMEO,
                     &receiveTimeout, sizeof(receiveTimeout));
#endif
    for (int requestIndex = 0; requestIndex < 2; ++requestIndex) {
      const auto request = receiveRequest(client.get());
      if (request.find("\r\n\r\n") == std::string::npos) return;
      ++servedRequests_;
      const char* response = requestIndex == 0
          ? "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: keep-alive\r\n\r\nfirst"
          : "HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nsecond";
      if (sendBytes(client.get(), response, std::strlen(response)) <= 0) return;
    }
    shutdownSocket(client.get());
  }

  LoopbackListener listener_;
  std::atomic<int> acceptedConnections_{0};
  std::atomic<int> servedRequests_{0};
  std::jthread server_;
};

namespace ofsl::network_http {
ofsn_status_t open(const ofsn_context_t*, const std::uint8_t*, std::uint64_t,
                   const std::uint8_t*, std::uint64_t, ofsn_http_exchange_t**) noexcept;
ofsn_status_t write(const ofsn_context_t*, ofsn_http_exchange_t*, const std::uint8_t*,
                    std::uint64_t, std::int32_t, const std::uint8_t*, std::uint64_t,
                    std::uint64_t*) noexcept;
ofsn_status_t read(const ofsn_context_t*, ofsn_http_exchange_t*, std::uint32_t,
                   const std::uint8_t*, std::uint64_t, std::uint8_t*, std::uint64_t,
                   std::uint64_t*, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t info(const ofsn_context_t*, ofsn_http_exchange_t*, std::uint8_t*,
                   std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t cancel(const ofsn_context_t*, ofsn_http_exchange_t*) noexcept;
ofsn_status_t dispose(ofsn_http_exchange_t*) noexcept;
}

template <typename Function>
void expectStatus(Function&& function, ofsn_status_t expected, const char* label) {
  try {
    function();
  } catch (const pal::NetworkProviderError& error) {
    if (error.status() == expected) return;
    throw std::runtime_error(std::string(label) + " 状态漂移");
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

ofsn_context_t* makeContext(const char* json) {
  ofsn_context_t* result = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(json), std::strlen(json), &result) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return result;
}

class ContextScope final {
public:
  ~ContextScope() noexcept {
    for (auto* context : contexts_) {
      if (context != nullptr) ofsn_context_destroy(context);
    }
  }

  [[nodiscard]] ofsn_context_t* create(const char* json) {
    auto* context = makeContext(json);
    contexts_.push_back(context);
    return context;
  }

private:
  std::vector<ofsn_context_t*> contexts_;
};

void reportCase(const char* id, const char* stage) {
  std::cout << id << ' ' << stage << std::endl;
}

#include "runtime_cache_fixture.hpp"
#include "phase3_p0_p1_fixture.hpp"
#include "security_wave2_fixture.hpp"

int run() {
  reportCase("NET-RUNTIME-CLOSE-WAKEUP", "BEGIN");
  pal::verifyLibcurlUvMultiCloseWaitForTest();
  reportCase("NET-RUNTIME-CLOSE-WAKEUP", "PASS");
  reportCase("NET-RUNTIME-WAKEUP-GENERATION", "BEGIN");
  pal::verifyLibcurlUvMultiWakeupForTest();
  reportCase("NET-RUNTIME-WAKEUP-GENERATION", "PASS");
  SocketRuntime runtime;
  SocketOwner listener(socket(AF_INET, SOCK_STREAM, IPPROTO_TCP));
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = 0;
  if (listener.get() == kInvalidSocket
      || bind(listener.get(), reinterpret_cast<const sockaddr*>(&address), sizeof(address)) != 0
      || listen(listener.get(), 1) != 0) {
    throw std::runtime_error("HTTP fixture listener 失败");
  }
  SocketLength length = sizeof(address);
  if (getsockname(listener.get(), reinterpret_cast<sockaddr*>(&address), &length) != 0) {
    throw std::runtime_error("HTTP fixture address 失败");
  }
  const auto port = ntohs(address.sin_port);
  std::atomic<int> requests{0};
  std::string requestText;

  ContextScope contexts;
  auto* denied = contexts.create("[]");
  auto* openContext = contexts.create("[\"network.http.open\"]");
  auto* writeContext = contexts.create("[\"network.http.write\"]");
  auto* readContext = contexts.create("[\"network.http.read\"]");
  auto* cancelContext = contexts.create("[\"network.http.cancel\"]");
  http::HTTPCore core;
  http::HTTPStreamRequest request{
      "GET", "http://127.0.0.1:" + std::to_string(port) + "/hello",
      http::NetworkHeadersWire{{{"x-test", "value"}}}};
  expectStatus([&] { (void)core.open(denied, request, {}); }, OFSN_ERR_PERMISSION_DENIED, "open permission");
  auto browser = http::HTTPOpenOptions{};
  browser.provider = pal::NetworkProviderMode::Browser;
  expectStatus([&] { (void)core.open(openContext, request, browser); }, OFSN_ERR_NOT_SUPPORTED, "explicit browser");
  auto gateway = http::HTTPOpenOptions{};
  gateway.provider = pal::NetworkProviderMode::WebTransportGateway;
  expectStatus([&] { (void)core.open(openContext, request, gateway); }, OFSN_ERR_NOT_SUPPORTED, "gateway placeholder");
  auto zeroTimeout = http::HTTPOpenOptions{};
  zeroTimeout.timeoutMs = 0;
  expectStatus([&] { (void)core.open(openContext, request, zeroTimeout); }, OFSN_ERR_TIMEOUT, "open timeout=0");
  try {
    auto invalid = request;
    invalid.headers->entries[0].value = "token=secret\r\nforged: yes";
    (void)core.open(openContext, invalid, {});
    throw std::runtime_error("header injection 未拒绝");
  } catch (const std::invalid_argument& error) {
    if (std::string(error.what()).find("secret") != std::string::npos) throw std::runtime_error("错误泄漏敏感 header");
  }

  std::jthread server([&] {
    for (int requestIndex = 0; requestIndex < 1; ++requestIndex) {
      SocketOwner client(accept(listener.get(), nullptr, nullptr));
      if (client.get() == kInvalidSocket) return;
      ++requests;
      std::array<char, 1024> buffer{};
      std::string currentRequest;
      while (currentRequest.find("\r\n\r\n") == std::string::npos) {
        const int count = receiveBytes(client.get(), buffer.data(), buffer.size());
        if (count <= 0) break;
        currentRequest.append(buffer.data(), static_cast<std::size_t>(count));
      }
      if (requestIndex == 0) requestText = currentRequest;
      const char response[] = "HTTP/1.1 201 Created\r\nContent-Length: 4\r\nX-Reply: yes\r\nConnection: close\r\n\r\npong";
      sendBytes(client.get(), response, sizeof(response) - 1);
#if defined(_WIN32)
      shutdown(client.get(), SD_BOTH);
#else
      shutdown(client.get(), SHUT_RDWR);
#endif
    }
  });
  const std::string rawRequest = "{\"headers\":{\"entries\":[{\"name\":\"x-test\",\"value\":\"value\"}]},\"method\":\"GET\",\"url\":\"http://127.0.0.1:"
      + std::to_string(port) + "/hello\"}";
  const std::string rawOptions =
      "{\"cancelId\":null,\"cookies\":null,\"decompress\":null,\"maxBufferedBytes\":null,"
      "\"maxChunkBytes\":null,\"maxRedirects\":null,\"provider\":null,\"proxy\":null,"
      "\"range\":null,\"redirect\":null,\"rejectPrivateIp\":false,\"timeoutMs\":null,"
      "\"trustRef\":null,\"version\":null}";
  reportCase("NET-RUNTIME-C-ABI-ANCHOR", "BEGIN");
  ofsn_http_exchange_t* rawExchange = nullptr;
  const auto openAnchorStatus = http::open(
      openContext, reinterpret_cast<const std::uint8_t*>(rawRequest.data()), rawRequest.size(),
      reinterpret_cast<const std::uint8_t*>(rawOptions.data()), rawOptions.size(), &rawExchange);
  if (openAnchorStatus != OFSN_OK || rawExchange == nullptr) {
    shutdownSocket(listener.get());
    listener.close();
    throw std::runtime_error("HTTP open anchor 失败 status=" + std::to_string(openAnchorStatus));
  }
  std::uint64_t written = 0;
  const auto writeStatus = http::write(writeContext, rawExchange, nullptr, 0, 1, nullptr, 0, &written);
  if (writeStatus != OFSN_OK || written != 0) {
    server.join();
    throw std::runtime_error("HTTP write anchor 失败 status=" + std::to_string(writeStatus)
        + " written=" + std::to_string(written));
  }
  std::uint64_t infoLength = 0;
  const auto infoProbeStatus = http::info(readContext, rawExchange, nullptr, 0, &infoLength);
  if (infoProbeStatus != OFSN_OK || infoLength == 0) {
    throw std::runtime_error("HTTP info anchor size probe 失败 status=" + std::to_string(infoProbeStatus)
        + " length=" + std::to_string(infoLength));
  }
  std::vector<std::uint8_t> infoBytes(infoLength);
  if (http::info(readContext, rawExchange, infoBytes.data(), infoBytes.size(), &infoLength) != OFSN_OK) {
    throw std::runtime_error("HTTP info anchor 失败");
  }
  std::vector<std::uint8_t> rawBody;
  for (;;) {
    std::array<std::uint8_t, 32> chunkInfo{};
    std::uint64_t chunkInfoLength = 0;
    std::array<std::uint8_t, 2> chunkPayload{};
    std::uint64_t chunkPayloadLength = 0;
    if (http::read(
            readContext, rawExchange, 2, nullptr, 0,
            chunkInfo.data(), chunkInfo.size(), &chunkInfoLength,
            chunkPayload.data(), chunkPayload.size(), &chunkPayloadLength) != OFSN_OK) {
      throw std::runtime_error("HTTP read anchor 失败");
    }
    rawBody.insert(
        rawBody.end(), chunkPayload.begin(),
        chunkPayload.begin() + static_cast<std::ptrdiff_t>(chunkPayloadLength));
    const std::string metadata(
        reinterpret_cast<const char*>(chunkInfo.data()),
        static_cast<std::size_t>(chunkInfoLength));
    if (metadata.find("\"end\":true") != std::string::npos) break;
  }
  if (std::string(reinterpret_cast<const char*>(rawBody.data()), rawBody.size()) != "pong") {
    throw std::runtime_error("HTTP read anchor raw body 错误");
  }
  if (http::cancel(cancelContext, rawExchange) != OFSN_OK || http::cancel(cancelContext, rawExchange) != OFSN_OK) {
    throw std::runtime_error("HTTP cancel anchor 非幂等");
  }
  if (http::dispose(rawExchange) != OFSN_OK) throw std::runtime_error("HTTP dispose anchor 失败");
  server.join();
  if (requests.load() != 1) throw std::runtime_error("HTTP I/O 未保持 exactly-once");
  reportCase("NET-RUNTIME-C-ABI-ANCHOR", "PASS");

  {
    reportCase("NET-RUNTIME-SAME-CONNECTION", "BEGIN");
    KeepAliveFixture fixture;
    auto options = http::HTTPOpenOptions{};
    options.timeoutMs = 2000;
    options.rejectPrivateIp = false;
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 1000;
    const auto performRequest = [&] {
      auto exchange = core.open(openContext, fixtureRequest(fixture.port(), "/reuse"), options);
      if (exchange->write(writeContext, {}, true, operation) != 0U) {
        throw std::runtime_error("HTTP keep-alive request 写入错误");
      }
      const auto head = exchange->info(readContext);
      const auto response = exchange->read(readContext, 16U, operation);
      exchange->dispose();
      if (head.status != 200 || !response.end) {
        throw std::runtime_error("HTTP keep-alive response 状态错误");
      }
      return std::string(reinterpret_cast<const char*>(response.data.data()), response.data.size());
    };
    if (performRequest() != "first" || performRequest() != "second") {
      fixture.stop();
      throw std::runtime_error("HTTP keep-alive response body 错误");
    }
    fixture.stop();
    if (fixture.acceptedConnections() != 1 || fixture.servedRequests() != 2) {
      throw std::runtime_error("同 context 顺序 HTTP request 未复用真实连接");
    }
    reportCase("NET-RUNTIME-SAME-CONNECTION", "PASS");
  }

  {
    reportCase("NET-RUNTIME-PRE-END-CHUNK", "BEGIN");
    StreamingRequestFixture fixture;
    http::HTTPStreamRequest streamingRequest{
        "POST", "http://127.0.0.1:" + std::to_string(fixture.port()) + "/stream", std::nullopt};
    auto streamingOptions = http::HTTPOpenOptions{};
    streamingOptions.timeoutMs = 2000;
    streamingOptions.rejectPrivateIp = false;
    auto exchange = core.open(openContext, streamingRequest, streamingOptions);
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 1000;
    const std::vector<std::byte> firstChunk{std::byte{'f'}, std::byte{'i'}, std::byte{'r'},
                                            std::byte{'s'}, std::byte{'t'}};
    const std::vector<std::byte> secondChunk{std::byte{'s'}, std::byte{'e'}, std::byte{'c'},
                                             std::byte{'o'}, std::byte{'n'}, std::byte{'d'}};
    if (exchange->write(writeContext, firstChunk, false, operation) != firstChunk.size()) {
      fixture.stop();
      throw std::runtime_error("HTTP pre-end chunk 写入长度错误");
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(250));
    if (!fixture.firstChunkObserved()) {
      fixture.stop();
      throw std::runtime_error("HTTP pre-end chunk 未在 end=true 前到达真实 origin");
    }
    if (exchange->write(writeContext, secondChunk, true, operation) != secondChunk.size()) {
      fixture.stop();
      throw std::runtime_error("HTTP streaming end chunk 写入长度错误");
    }
    const auto responseHead = exchange->info(readContext);
    if (responseHead.status != 200) {
      fixture.stop();
      throw std::runtime_error("HTTP streaming response status 错误");
    }
    const auto response = exchange->read(readContext, 16, operation);
    if (std::string(reinterpret_cast<const char*>(response.data.data()), response.data.size()) != "ok"
        || !response.end) {
      fixture.stop();
      throw std::runtime_error("HTTP streaming response body 错误");
    }
    exchange->dispose();
    fixture.stop();
    if (!fixture.chunkedRequestObserved()) {
      throw std::runtime_error("HTTP streaming request 未使用 Transfer-Encoding: chunked");
    }
    reportCase("NET-RUNTIME-PRE-END-CHUNK", "PASS");
  }

  {
    reportCase("NET-RUNTIME-UPLOAD-BACKPRESSURE", "BEGIN");
    SlowUploadFixture fixture(std::chrono::milliseconds(150));
    http::HTTPStreamRequest uploadRequest{
        "POST", "http://127.0.0.1:" + std::to_string(fixture.port()) + "/upload",
        http::NetworkHeadersWire{{{"content-length", std::to_string(SlowUploadFixture::kBodyBytes)}}}};
    auto options = http::HTTPOpenOptions{};
    options.timeoutMs = 5000;
    options.rejectPrivateIp = false;
    options.maxChunkBytes = static_cast<std::uint32_t>(SlowUploadFixture::kBodyBytes);
    // RFC-0054 默认 maxBufferedBytes 背压水位为 4 MiB（超限返回 BUSY）；显式上调背压预算以命中 PAL 写队列硬限 RESOURCE_EXHAUSTED。
    options.maxBufferedBytes = static_cast<std::uint64_t>(SlowUploadFixture::kBodyBytes) + 1024ULL;
    auto exchange = core.open(openContext, uploadRequest, options);
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 5000;
    const std::vector<std::byte> payload(SlowUploadFixture::kBodyBytes, std::byte{'u'});
    if (exchange->write(writeContext, payload, false, operation) != payload.size()
        || exchange->write(writeContext, {}, true, operation) != 0U) {
      throw std::runtime_error("上传写入长度错误");
    }
    http::HTTPChunk response;
    try {
      response = exchange->read(readContext, 16U, operation);
    } catch (const pal::NetworkProviderError& error) {
      std::cout << "NET-RUNTIME-UPLOAD-BACKPRESSURE OBSERVED error=" << error.status()
                << " headersComplete=" << fixture.headersComplete()
                << " declaredContentLength=" << fixture.declaredContentLength()
                << " bodyReadCalls=" << fixture.bodyReadCalls()
                << " bodyReadBytes=" << fixture.bodyReadBytes()
                << " responseSent=" << fixture.responseSent() << std::endl;
      throw;
    }
    exchange->dispose();
    fixture.stop();
    if (!response.end
        || std::string(reinterpret_cast<const char*>(response.data.data()), response.data.size()) != "ok"
        || fixture.acceptedConnections() != 1
        || fixture.receivedBytes() != SlowUploadFixture::kBodyBytes) {
      throw std::runtime_error("HTTP 4MiB 慢读取上传未完整背压排空");
    }
    reportCase("NET-RUNTIME-UPLOAD-BACKPRESSURE", "PASS");
  }

  {
    reportCase("NET-RUNTIME-RESPONSE-BACKPRESSURE", "BEGIN");
    LargeResponseFixture fixture;
    auto options = http::HTTPOpenOptions{};
    options.timeoutMs = 5000;
    options.rejectPrivateIp = false;
    options.maxChunkBytes = 1024U * 1024U;
    const auto observationBefore = pal::networkHTTPProviderTestObservationForTest();
    auto exchange = core.open(openContext, fixtureRequest(fixture.port(), "/large-response"), options);
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 5000;
    if (exchange->write(writeContext, {}, true, operation) != 0U) {
      fixture.stop();
      throw std::runtime_error("HTTP 4MiB 响应请求写入错误");
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    std::size_t received = 0U;
    for (;;) {
      const auto response = exchange->read(readContext, 32768U, operation);
      if (!std::all_of(response.data.begin(), response.data.end(), [](std::byte value) {
            return value == std::byte{'r'};
          })) {
        throw std::runtime_error("响应内容损坏");
      }
      received += response.data.size();
      if (response.end) break;
    }
    exchange->dispose();
    fixture.stop();
    const auto observationAfter = pal::networkHTTPProviderTestObservationForTest();
    const auto queueLimit = options.maxChunkBytes.value_or(1048576U);
    if (received != LargeResponseFixture::kBodyBytes
        || fixture.bytesSent() != LargeResponseFixture::kBodyBytes
        || observationAfter.responsePauseCount <= observationBefore.responsePauseCount
        || observationAfter.responseResumeCount <= observationBefore.responseResumeCount
        || observationAfter.responseQueuePeakBytes <= observationBefore.responseQueuePeakBytes
        || observationAfter.responseQueuePeakBytes > queueLimit) {
      throw std::runtime_error("响应 pause/drain 失败");
    }
    std::cout << "NET-RUNTIME-RESPONSE-BACKPRESSURE OBSERVED pauseCount="
              << (observationAfter.responsePauseCount - observationBefore.responsePauseCount)
              << " resumeCount="
              << (observationAfter.responseResumeCount - observationBefore.responseResumeCount)
              << " queuePeakBytes=" << observationAfter.responseQueuePeakBytes << std::endl;
    reportCase("NET-RUNTIME-RESPONSE-BACKPRESSURE", "PASS");
  }

  {
    reportCase("NET-RUNTIME-WRITE-LIMIT", "BEGIN");
    SlowUploadFixture fixture(std::chrono::milliseconds(50));
    http::HTTPStreamRequest uploadRequest{
        "POST", "http://127.0.0.1:" + std::to_string(fixture.port()) + "/write-limit",
        http::NetworkHeadersWire{{{"content-length", std::to_string(SlowUploadFixture::kBodyBytes)}}}};
    auto options = http::HTTPOpenOptions{};
    options.timeoutMs = 5000;
    options.rejectPrivateIp = false;
    options.maxChunkBytes = static_cast<std::uint32_t>(SlowUploadFixture::kBodyBytes);
    // RFC-0054 默认 maxBufferedBytes 背压水位为 4 MiB（超限返回 BUSY）；显式上调背压预算以命中 PAL 写队列硬限 RESOURCE_EXHAUSTED。
    options.maxBufferedBytes = static_cast<std::uint64_t>(SlowUploadFixture::kBodyBytes) + 1024ULL;
    auto exchange = core.open(openContext, uploadRequest, options);
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 5000;
    const std::vector<std::byte> oversized(SlowUploadFixture::kBodyBytes + 1U, std::byte{'x'});
    expectStatus(
        [&] { (void)exchange->write(writeContext, oversized, false, operation); },
        OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP 超限 write");
    if (fixture.acceptedConnections() != 0) {
      throw std::runtime_error("超限 write 产生连接");
    }
    const std::vector<std::byte> payload(SlowUploadFixture::kBodyBytes, std::byte{'v'});
    if (exchange->write(writeContext, payload, false, operation) != payload.size()
        || exchange->write(writeContext, {}, true, operation) != 0U) {
      throw std::runtime_error("合法 body 未接受");
    }
    const auto response = exchange->read(readContext, 16U, operation);
    exchange->dispose();
    fixture.stop();
    if (!response.end
        || fixture.acceptedConnections() != 1
        || fixture.receivedBytes() != SlowUploadFixture::kBodyBytes) {
      throw std::runtime_error("超限 write 部分接受");
    }
    reportCase("NET-RUNTIME-WRITE-LIMIT", "PASS");
  }

  {
    reportCase("NET-RUNTIME-BUDGET-TIMEOUT", "BEGIN");
    DelayedResponseFixture fixture(std::chrono::milliseconds(250));
    auto options = http::HTTPOpenOptions{};
    options.timeoutMs = 1000;
    options.rejectPrivateIp = false;
    auto exchange = core.open(openContext, fixtureRequest(fixture.port(), "/timeout"), options);
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 25;
    if (exchange->write(writeContext, {}, true, operation) != 0) {
      throw std::runtime_error("HTTP timeout fixture request 写入错误");
    }
    const auto begin = std::chrono::steady_clock::now();
    ofsn_status_t timeoutStatus = OFSN_OK;
    try {
      (void)exchange->read(readContext, 4, operation);
    } catch (const pal::NetworkProviderError& error) {
      timeoutStatus = error.status();
    }
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - begin);
    if (timeoutStatus != OFSN_ERR_TIMEOUT || elapsed > std::chrono::milliseconds(200)) {
      throw std::runtime_error("HTTP per-operation timeout 未按请求生效，elapsedMs="
          + std::to_string(elapsed.count()));
    }
    reportCase("NET-RUNTIME-BUDGET-TIMEOUT", "PASS");
  }

  {
    reportCase("NET-RUNTIME-CANCEL-ISOLATION", "BEGIN");
    DelayedResponseFixture fixture(std::chrono::milliseconds(750), 2U);
    auto options = http::HTTPOpenOptions{};
    options.timeoutMs = 5000;
    options.rejectPrivateIp = false;
    auto cancelled = core.open(openContext, fixtureRequest(fixture.port(), "/cancelled"), options);
    auto survivor = core.open(openContext, fixtureRequest(fixture.port(), "/survivor"), options);
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 1000;
    if (cancelled->write(writeContext, {}, true, operation) != 0
        || survivor->write(writeContext, {}, true, operation) != 0) {
      throw std::runtime_error("HTTP cancel isolation fixture request 写入错误");
    }
    std::atomic<bool> started{false};
    std::atomic<ofsn_status_t> pendingStatus{OFSN_OK};
    std::thread pending([&] {
      started.store(true);
      try {
        auto wait = http::NetworkOperationOptionsWire{};
        wait.timeoutMs = 5000;
        (void)cancelled->read(readContext, 4, wait);
      } catch (const pal::NetworkProviderError& error) {
        pendingStatus.store(error.status());
      }
    });
    while (!started.load()) std::this_thread::yield();
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    const auto begin = std::chrono::steady_clock::now();
    cancelled->cancel(cancelContext);
    pending.join();
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - begin);
    if (elapsed > std::chrono::milliseconds(300)
        || pendingStatus.load() != OFSN_ERR_NOT_INITIALIZED) {
      throw std::runtime_error("HTTP cancel 未及时中断 pending read");
    }
    auto survivorWait = http::NetworkOperationOptionsWire{};
    survivorWait.timeoutMs = 2000;
    const auto response = survivor->read(readContext, 4, survivorWait);
    const std::string body(reinterpret_cast<const char*>(response.data.data()), response.data.size());
    if (!response.end || body != "pong") {
      throw std::runtime_error("HTTP cancel 错误影响同 multi 的存活 exchange");
    }
    cancelled->dispose();
    survivor->dispose();
    reportCase("NET-RUNTIME-CANCEL-ISOLATION", "PASS");
  }

  {
    reportCase("NET-RUNTIME-LATE-CALLBACK", "BEGIN");
    DelayedResponseFixture fixture(std::chrono::milliseconds(750));
    auto options = http::HTTPOpenOptions{};
    options.timeoutMs = 5000;
    options.rejectPrivateIp = false;
    auto exchange = core.open(openContext, fixtureRequest(fixture.port(), "/dispose"), options);
    auto operation = http::NetworkOperationOptionsWire{};
    operation.timeoutMs = 1000;
    if (exchange->write(writeContext, {}, true, operation) != 0) {
      throw std::runtime_error("HTTP dispose fixture request 写入错误");
    }
    std::atomic<bool> started{false};
    std::atomic<ofsn_status_t> pendingStatus{OFSN_OK};
    std::atomic<int> readCompletions{0};
    std::thread pending([&] {
      started.store(true);
      try {
        auto wait = http::NetworkOperationOptionsWire{};
        wait.timeoutMs = 5000;
        (void)exchange->read(readContext, 4, wait);
      } catch (const pal::NetworkProviderError& error) {
        pendingStatus.store(error.status());
      }
      ++readCompletions;
    });
    while (!started.load()) std::this_thread::yield();
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    const auto begin = std::chrono::steady_clock::now();
    exchange->dispose();
    pending.join();
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - begin);
    if (elapsed > std::chrono::milliseconds(300)
        || pendingStatus.load() != OFSN_ERR_NOT_INITIALIZED) {
      throw std::runtime_error("HTTP dispose 未及时中断 pending read");
    }
    const auto responseDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(1);
    while (fixture.responseAttempts() == 0
           && std::chrono::steady_clock::now() < responseDeadline) {
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    if (fixture.responseAttempts() != 1) {
      throw std::runtime_error("HTTP dispose 后 fixture 未送达迟到响应");
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    if (readCompletions.load() != 1 || pendingStatus.load() != OFSN_ERR_NOT_INITIALIZED) {
      throw std::runtime_error("HTTP dispose 后迟到 callback 重入了已结束 read");
    }
    reportCase("NET-RUNTIME-LATE-CALLBACK", "PASS");
  }

  reportCase("NET-HTTP-REDIRECT-FOLLOW", "BEGIN");
  auto* executeContext = contexts.create("[\"network.http.execute\"]");
  verifyRedirectFollowBehavior(core, openContext, writeContext, readContext, executeContext);
  reportCase("NET-HTTP-REDIRECT-FOLLOW", "PASS");

  reportCase("NET-RUNTIME-RESOURCE-ZERO", "BEGIN");
  verifyRuntimeCacheCapacity(core, port);
  reportCase("NET-RUNTIME-RESOURCE-ZERO", "PASS");

  reportCase("NET-HTTP-URL-LIBCURL-DIFF", "BEGIN");
  http::test::verifyUrlAndQueryWithLibcurlDifferential();
  reportCase("NET-HTTP-URL-LIBCURL-DIFF", "PASS");

  verifyPhase3P0P1Behavior(core, openContext, writeContext, readContext);
  http::test::runHttpSecurityWave2Checks(core, openContext, readContext, writeContext, port);

  auto normalizedRequestText = requestText;
  std::transform(normalizedRequestText.begin(), normalizedRequestText.end(), normalizedRequestText.begin(), [](char value) {
    return static_cast<char>(std::tolower(static_cast<unsigned char>(value)));
  });
  if (normalizedRequestText.find("get /hello http/1.1") == std::string::npos
      || normalizedRequestText.find("x-test: value") == std::string::npos) {
    throw std::runtime_error("method/url/header 未到达真实 origin");
  }
  return 0;
}

int main(int argc, char** argv) {
  try {
    if (argc >= 2 && std::string(argv[1]) == "--tls-ssrf") {
      return http::test::runTlsSsrf(argc, argv);
    }
    if (argc >= 2 && std::string(argv[1]) == "--http2-e2e") {
      return http::test::runHttp2E2e(argc, argv);
    }
    const auto status = run();
    std::cout << "NETWORK_HTTP_NATIVE_HARNESS_GREEN\n";
    return status;
  } catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
  }
}

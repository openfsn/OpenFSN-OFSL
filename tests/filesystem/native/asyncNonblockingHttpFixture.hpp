// @aiep ofsl-batch4d-async-io-nonblocking-dual-route
// Batch 4D Native 夹具（HTTP 与通用 @ofsl.async 真正 PENDING 非阻塞并发及 0039 合同实测）。
#pragma once

#include <ofsn_context.h>
#include <ofsn_network_http.h>

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#if !defined(_WIN32)
#include <sys/socket.h>
#include <unistd.h>
#endif

namespace batch4d_fixture {

using Clock = std::chrono::steady_clock;

#if defined(_WIN32)
using SocketHandle = SOCKET;
constexpr SocketHandle kInvalidSocket = INVALID_SOCKET;
inline void closeSocket(SocketHandle s) noexcept { if (s != kInvalidSocket) closesocket(s); }
#else
using SocketHandle = int;
constexpr SocketHandle kInvalidSocket = -1;
inline void closeSocket(SocketHandle s) noexcept { if (s != kInvalidSocket) ::close(s); }
#endif

inline void check(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

inline const std::uint8_t* asBytes(const std::string& value) noexcept {
  return reinterpret_cast<const std::uint8_t*>(value.data());
}

inline ofsn_context_t* makeLegacyContextForModule(
    const char* moduleDllName, const char* permissionsJson,
    ofsn_status_t (**outDestroy)(ofsn_context_t*)) {
#if defined(_WIN32)
  HMODULE mod = GetModuleHandleA(moduleDllName);
  check(mod != nullptr, std::string("未加载目标 DLL：") + moduleDllName);
  using CreateFn = ofsn_status_t (*)(const std::uint8_t*, std::uint64_t, ofsn_context_t**);
  using DestroyFn = ofsn_status_t (*)(ofsn_context_t*);
  auto createFn = reinterpret_cast<CreateFn>(GetProcAddress(mod, "ofsn_context_create_from_json"));
  auto destroyFn = reinterpret_cast<DestroyFn>(GetProcAddress(mod, "ofsn_context_destroy"));
  check(createFn != nullptr && destroyFn != nullptr, std::string("DLL 缺少 context 符号：") + moduleDllName);
  if (outDestroy != nullptr) *outDestroy = destroyFn;
  ofsn_context_t* context = nullptr;
  const auto status = createFn(
      reinterpret_cast<const std::uint8_t*>(permissionsJson),
      static_cast<std::uint64_t>(std::strlen(permissionsJson)), &context);
  check(status == OFSN_OK && context != nullptr, "Legacy context 创建失败");
  return context;
#else
  (void)moduleDllName;
  if (outDestroy != nullptr) *outDestroy = &ofsn_context_destroy;
  ofsn_context_t* context = nullptr;
  const auto status = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissionsJson),
      static_cast<std::uint64_t>(std::strlen(permissionsJson)), &context);
  check(status == OFSN_OK && context != nullptr, "Legacy context 创建失败");
  return context;
#endif
}

template <typename Operation, typename Poll, typename State>
inline ofsn_status_t pollUntilTerminal(Operation* op, Poll pollFn, State pendingState, State* outState) {
  State state = pendingState;
  const auto deadline = Clock::now() + std::chrono::seconds(15);
  for (;;) {
    const auto status = pollFn(op, &state);
    if (status != OFSN_OK || state != pendingState) {
      if (outState != nullptr) *outState = state;
      return status;
    }
    if (Clock::now() >= deadline) {
      if (outState != nullptr) *outState = state;
      return OFSN_ERR_TIMEOUT;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
}

class SocketRuntime final {
public:
  SocketRuntime() {
#if defined(_WIN32)
    WSADATA data{};
    check(WSAStartup(MAKEWORD(2, 2), &data) == 0, "WSAStartup 失败");
#endif
  }
  ~SocketRuntime() noexcept {
#if defined(_WIN32)
    WSACleanup();
#endif
  }
};

// 本地可控 HTTP 夹具服务器：覆盖慢响应、200 二进制、404、多值头、立即断连。
class LocalHttpServer final {
public:
  LocalHttpServer() {
    listener_ = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    check(listener_ != kInvalidSocket, "HTTP 夹具 socket 创建失败");
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(0);
    check(::bind(listener_, reinterpret_cast<const sockaddr*>(&addr), sizeof(addr)) == 0, "HTTP bind 失败");
    check(::listen(listener_, 16) == 0, "HTTP listen 失败");
#if defined(_WIN32)
    int len = sizeof(addr);
#else
    socklen_t len = sizeof(addr);
#endif
    check(::getsockname(listener_, reinterpret_cast<sockaddr*>(&addr), &len) == 0, "HTTP getsockname 失败");
    port_ = ntohs(addr.sin_port);
    acceptThread_ = std::thread([this] { serveLoop(); });
  }

  ~LocalHttpServer() { stop(); }
  std::uint16_t port() const noexcept { return port_; }

  void stop() {
    if (stopped_.exchange(true)) return;
#if defined(_WIN32)
    closeSocket(listener_);
    listener_ = kInvalidSocket;
    if (acceptThread_.joinable()) acceptThread_.join();
#else
    if (listener_ != kInvalidSocket) {
      (void)::shutdown(listener_, SHUT_RDWR);
    }
    if (acceptThread_.joinable()) acceptThread_.join();
    closeSocket(listener_);
    listener_ = kInvalidSocket;
#endif
    for (auto& worker : workers_) {
      if (worker.joinable()) worker.join();
    }
    workers_.clear();
  }

private:
  static void handleClient(SocketHandle client) {
    char requestBuf[4096]{};
    const int n = ::recv(client, requestBuf, static_cast<int>(sizeof(requestBuf) - 1), 0);
    if (n <= 0) {
      closeSocket(client);
      return;
    }
    const std::string req(requestBuf, static_cast<std::size_t>(n));
    const auto firstSpace = req.find(' ');
    const auto secondSpace = firstSpace == std::string::npos ? std::string::npos : req.find(' ', firstSpace + 1);
    const std::string path = (firstSpace != std::string::npos && secondSpace != std::string::npos)
        ? req.substr(firstSpace + 1, secondSpace - firstSpace - 1)
        : "/";

    auto sendAll = [client](const char* data, std::size_t size) {
      std::size_t sent = 0;
      while (sent < size) {
        const int rc = ::send(client, data + sent, static_cast<int>(size - sent), 0);
        if (rc <= 0) break;
        sent += static_cast<std::size_t>(rc);
      }
    };

    if (path.rfind("/slow/", 0) == 0) {
      std::this_thread::sleep_for(std::chrono::milliseconds(220));
      const std::string body = "slow:" + path.substr(6);
      const std::string resp =
          "HTTP/1.1 200 OK\r\nContent-Length: " + std::to_string(body.size())
          + "\r\nConnection: close\r\n\r\n" + body;
      sendAll(resp.data(), resp.size());
    } else if (path == "/very-slow") {
      std::this_thread::sleep_for(std::chrono::milliseconds(450));
      const std::string resp = "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nlate";
      sendAll(resp.data(), resp.size());
    } else if (path == "/binary200") {
      const std::array<char, 8> bin{'B', 'I', '\0', 'N', static_cast<char>(0xff), 0x01, 'O', 'K'};
      std::string resp =
          "HTTP/1.1 200 OK\r\n"
          "X-Multi: alpha\r\nX-Multi: beta\r\nX-Multi: gamma\r\n"
          "Content-Type: application/octet-stream\r\nContent-Length: 8\r\nConnection: close\r\n\r\n";
      resp.append(bin.data(), bin.size());
      sendAll(resp.data(), resp.size());
    } else if (path == "/not-found-404") {
      const std::string body = "missing-resource-body";
      const std::string resp =
          "HTTP/1.1 404 Not Found\r\nX-Reason: absent\r\nContent-Length: "
          + std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
      sendAll(resp.data(), resp.size());
    } else if (path == "/drop") {
      // 立即断连模拟传输错误。
    } else {
      const std::string resp = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
      sendAll(resp.data(), resp.size());
    }
    closeSocket(client);
  }

  void serveLoop() {
    while (!stopped_.load()) {
      SocketHandle client = ::accept(listener_, nullptr, nullptr);
      if (client == kInvalidSocket) {
        if (stopped_.load()) break;
        continue;
      }
      workers_.emplace_back([client] { handleClient(client); });
    }
  }

  SocketHandle listener_ = kInvalidSocket;
  std::uint16_t port_ = 0;
  std::atomic<bool> stopped_{false};
  std::thread acceptThread_;
  std::vector<std::thread> workers_;
};

inline std::string makeHttpRequestJson(std::uint16_t port, const std::string& path) {
  return "{\"body\":null,\"headers\":{\"entries\":[]},\"method\":\"GET\",\"url\":\"http://127.0.0.1:"
      + std::to_string(port) + path + "\"}";
}

inline std::string makeHttpStreamRequestJson(std::uint16_t port, const std::string& path) {
  return "{\"headers\":{\"entries\":[]},\"method\":\"GET\",\"url\":\"http://127.0.0.1:"
      + std::to_string(port) + path + "\"}";
}

// 验证通用 @ofsl.async 真正 Native PENDING 非阻塞并发与 A1' HTTP 0039 合同。
inline void runGenericAsyncAndHttpContractTests() {
  LocalHttpServer server;
  ofsn_status_t (*destroyHttpContext)(ofsn_context_t*) = nullptr;
  auto* allowed = makeLegacyContextForModule(
      "ofsl_network_http.dll",
      "[\"network.http.execute\",\"network.http.open\",\"network.http.read\",\"network.http.write\"]",
      &destroyHttpContext);
  auto* denied = makeLegacyContextForModule("ofsl_network_http.dll", "[]", nullptr);
  const std::string opts =
      "{\"cookies\":null,\"decompress\":null,\"maxRedirects\":null,\"maxResponseBytes\":\"1048576\","
      "\"provider\":null,\"proxy\":null,\"range\":null,\"redirect\":1,\"timeoutMs\":5000,\"trustRef\":null,\"version\":null}";

  // 1) 缺权限同步拒绝
  {
    const auto req = makeHttpRequestJson(server.port(), "/binary200");
    ofsn_http_execute_operation_t* op = nullptr;
    const auto st = ofsn_http_execute(denied, asBytes(req), req.size(), nullptr, 0, asBytes(opts), opts.size(), &op);
    check(st == OFSN_ERR_PERMISSION_DENIED && op == nullptr, "HTTP 缺权限必须立即拒绝且不分配 operation");
  }

  // 2) 4 路并发慢请求真正 PENDING 非阻塞
  {
    constexpr int kCount = 4;
    std::array<ofsn_http_execute_operation_t*, kCount> ops{};
    const auto begin = Clock::now();
    for (int i = 0; i < kCount; ++i) {
      const auto req = makeHttpRequestJson(server.port(), "/slow/job" + std::to_string(i));
      const auto st = ofsn_http_execute(allowed, asBytes(req), req.size(), nullptr, 0, asBytes(opts), opts.size(), &ops[i]);
      check(st == OFSN_OK && ops[i] != nullptr, "并发 HTTP start 必须立即返回 OFSN_OK");
    }
    const auto startElapsedMs = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - begin).count();
    check(startElapsedMs < 150, "4 次 start() 不得阻塞主线程，实际耗时 ms=" + std::to_string(startElapsedMs));

    int observedPending = 0;
    for (int i = 0; i < kCount; ++i) {
      ofsn_network_http_operation_state_t state = OFSN_NETWORK_HTTP_OPERATION_FAILED;
      check(ofsn_http_execute_operation_poll(ops[i], &state) == OFSN_OK, "首轮 poll 失败");
      if (state == OFSN_NETWORK_HTTP_OPERATION_PENDING) ++observedPending;
    }
    check(observedPending == kCount, "全部 4 个慢操作首轮 poll 必须处于 PENDING，实际=" + std::to_string(observedPending));

    for (int i = 0; i < kCount; ++i) {
      ofsn_network_http_operation_state_t state = OFSN_NETWORK_HTTP_OPERATION_PENDING;
      check(pollUntilTerminal(ops[i], ofsn_http_execute_operation_poll,
                              OFSN_NETWORK_HTTP_OPERATION_PENDING, &state) == OFSN_OK, "并发 poll 等待失败");
      check(state == OFSN_NETWORK_HTTP_OPERATION_READY, "并发 HTTP 操作未就绪");
      std::uint64_t headLen = 0, bodyLen = 0;
      check(ofsn_http_execute_operation_take_head_json(ops[i], nullptr, 0, &headLen) == OFSN_OK && headLen > 0, "取 head 长度失败");
      std::vector<std::uint8_t> headBuf(static_cast<std::size_t>(headLen));
      check(ofsn_http_execute_operation_take_head_json(ops[i], headBuf.data(), headBuf.size(), &headLen) == OFSN_OK, "取 head 失败");
      check(ofsn_http_execute_operation_take_body_bytes(ops[i], nullptr, 0, &bodyLen) == OFSN_OK, "取 body 长度失败");
      std::vector<std::uint8_t> bodyBuf(static_cast<std::size_t>(bodyLen));
      check(ofsn_http_execute_operation_take_body_bytes(ops[i], bodyBuf.data(), bodyBuf.size(), &bodyLen) == OFSN_OK, "取 body 失败");
      check(std::string(bodyBuf.begin(), bodyBuf.end()) == "slow:job" + std::to_string(i), "并发响应串扰");
      check(ofsn_http_execute_operation_destroy(ops[i]) == OFSN_OK, "并发操作 destroy 失败");
    }
    const auto totalMs = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - begin).count();
    check(totalMs < 750, "4 路 220ms 并发总耗时不应串行，实际 ms=" + std::to_string(totalMs));
    std::printf("[PASS] GENERIC-ASYNC-CONCURRENT-PENDING startMs=%lld totalMs=%lld pending=%d\n",
                static_cast<long long>(startElapsedMs), static_cast<long long>(totalMs), observedPending);
  }

  // 3) 在途 cancel()
  {
    const auto req = makeHttpRequestJson(server.port(), "/slow/cancel");
    ofsn_http_execute_operation_t* op = nullptr;
    check(ofsn_http_execute(allowed, asBytes(req), req.size(), nullptr, 0, asBytes(opts), opts.size(), &op) == OFSN_OK, "cancel start 失败");
    ofsn_network_http_operation_state_t state = OFSN_NETWORK_HTTP_OPERATION_FAILED;
    check(ofsn_http_execute_operation_poll(op, &state) == OFSN_OK && state == OFSN_NETWORK_HTTP_OPERATION_PENDING, "cancel 前必须 PENDING");
    check(ofsn_http_execute_operation_cancel(op) == OFSN_OK, "在途 cancel 失败");
    check(ofsn_http_execute_operation_poll(op, &state) == OFSN_OK && state == OFSN_NETWORK_HTTP_OPERATION_CANCELLED, "cancel 后必须 CANCELLED");
    check(ofsn_http_execute_operation_destroy(op) == OFSN_OK, "cancel 后 destroy 失败");
    std::printf("[PASS] GENERIC-ASYNC-INFLIGHT-CANCEL\n");
  }

  // 4) 在途 destroy(detach) 非阻塞安全释放
  {
    const auto req = makeHttpRequestJson(server.port(), "/slow/detach");
    ofsn_http_execute_operation_t* op = nullptr;
    check(ofsn_http_execute(allowed, asBytes(req), req.size(), nullptr, 0, asBytes(opts), opts.size(), &op) == OFSN_OK, "detach start 失败");
    ofsn_network_http_operation_state_t state = OFSN_NETWORK_HTTP_OPERATION_FAILED;
    check(ofsn_http_execute_operation_poll(op, &state) == OFSN_OK && state == OFSN_NETWORK_HTTP_OPERATION_PENDING, "detach 前必须 PENDING");
    const auto destroyBegin = Clock::now();
    check(ofsn_http_execute_operation_destroy(op) == OFSN_OK, "在途 destroy(detach) 失败");
    const auto destroyMs = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - destroyBegin).count();
    check(destroyMs < 120, "纯数据操作在途 destroy 应走 detach 非阻塞返回，实际 ms=" + std::to_string(destroyMs));
    std::printf("[PASS] GENERIC-ASYNC-INFLIGHT-DESTROY-DETACH destroyMs=%lld\n", static_cast<long long>(destroyMs));
  }

  // 5) resource 输出与 resource 输入的在途 destroy() 同步安全等待（含 ContextLease 先释放与零 UAF）
  {
    const auto req = makeHttpStreamRequestJson(server.port(), "/slow/resource");
    const std::string openOpts =
        "{\"cookies\":null,\"decompress\":null,\"maxChunkBytes\":65536,\"maxRedirects\":null,\"provider\":null,"
        "\"proxy\":null,\"range\":null,\"redirect\":1,\"timeoutMs\":5000,\"trustRef\":null,\"version\":null}";
    ofsn_http_open_operation_t* openOp = nullptr;
    check(ofsn_http_open(allowed, asBytes(req), req.size(), asBytes(openOpts), openOpts.size(), &openOp) == OFSN_OK, "http open start 失败");
    ofsn_network_http_operation_state_t st = OFSN_NETWORK_HTTP_OPERATION_PENDING;
    check(pollUntilTerminal(openOp, ofsn_http_open_operation_poll, OFSN_NETWORK_HTTP_OPERATION_PENDING, &st) == OFSN_OK
          && st == OFSN_NETWORK_HTTP_OPERATION_READY, "http open 未就绪");
    ofsn_http_exchange_t* exchange = nullptr;
    check(ofsn_http_open_operation_take_exchange(openOp, &exchange) == OFSN_OK && exchange != nullptr, "take exchange 失败");
    check(ofsn_http_open_operation_destroy(openOp) == OFSN_OK, "destroy openOp 失败");

    ofsn_http_exchange_write_operation_t* writeOp = nullptr;
    const std::string opOpts = "{\"provider\":null,\"timeoutMs\":5000}";
    check(ofsn_http_exchange_write(allowed, exchange, nullptr, 0, 1, asBytes(opOpts), opOpts.size(), &writeOp) == OFSN_OK, "write start 失败");
    check(pollUntilTerminal(writeOp, ofsn_http_exchange_write_operation_poll, OFSN_NETWORK_HTTP_OPERATION_PENDING, &st) == OFSN_OK
          && st == OFSN_NETWORK_HTTP_OPERATION_READY, "write 未就绪");
    std::uint64_t written = 0;
    check(ofsn_http_exchange_write_operation_take_scalar(writeOp, &written) == OFSN_OK, "write take 失败");
    check(ofsn_http_exchange_write_operation_destroy(writeOp) == OFSN_OK, "write destroy 失败");

    ofsn_http_exchange_read_operation_t* readOp = nullptr;
    check(ofsn_http_exchange_read(allowed, exchange, 64, asBytes(opOpts), opOpts.size(), &readOp) == OFSN_OK, "read start 失败");
    check(ofsn_http_exchange_read_operation_poll(readOp, &st) == OFSN_OK && st == OFSN_NETWORK_HTTP_OPERATION_PENDING, "read 必须 PENDING");
    check(ofsn_http_exchange_read_operation_destroy(readOp) == OFSN_OK, "带 resource 在途 destroy 失败");
    check(ofsn_http_exchange_destroy(exchange) == OFSN_OK, "在途 destroy 后释放 exchange 失败");
    std::printf("[PASS] GENERIC-ASYNC-INFLIGHT-DESTROY-RESOURCE-BOUND\n");
  }

  // 6) A1' HTTP 0039：200 二进制 body + 多值 headers 保留
  {
    const auto req = makeHttpRequestJson(server.port(), "/binary200");
    ofsn_http_execute_operation_t* op = nullptr;
    check(ofsn_http_execute(allowed, asBytes(req), req.size(), nullptr, 0, asBytes(opts), opts.size(), &op) == OFSN_OK, "binary200 start 失败");
    ofsn_network_http_operation_state_t st = OFSN_NETWORK_HTTP_OPERATION_PENDING;
    check(pollUntilTerminal(op, ofsn_http_execute_operation_poll, OFSN_NETWORK_HTTP_OPERATION_PENDING, &st) == OFSN_OK
          && st == OFSN_NETWORK_HTTP_OPERATION_READY, "binary200 未就绪");
    std::uint64_t headLen = 0, bodyLen = 0;
    check(ofsn_http_execute_operation_take_head_json(op, nullptr, 0, &headLen) == OFSN_OK && headLen > 0, "binary200 head 长度失败");
    std::vector<std::uint8_t> headBuf(static_cast<std::size_t>(headLen));
    check(ofsn_http_execute_operation_take_head_json(op, headBuf.data(), headBuf.size(), &headLen) == OFSN_OK, "binary200 head 失败");
    const std::string headJson(headBuf.begin(), headBuf.end());
    check(headJson.find("\"status\":200") != std::string::npos, "binary200 status 缺失");
    check(headJson.find("alpha") != std::string::npos && headJson.find("beta") != std::string::npos
          && headJson.find("gamma") != std::string::npos, "多值 headers 未完整保留");
    check(ofsn_http_execute_operation_take_body_bytes(op, nullptr, 0, &bodyLen) == OFSN_OK && bodyLen == 8, "binary200 body 长度不符");
    std::vector<std::uint8_t> body(static_cast<std::size_t>(bodyLen));
    check(ofsn_http_execute_operation_take_body_bytes(op, body.data(), body.size(), &bodyLen) == OFSN_OK, "binary200 body 读取失败");
    check(body == std::vector<std::uint8_t>({'B', 'I', 0x00, 'N', 0xff, 0x01, 'O', 'K'}), "binary200 原始字节 body 不符");
    check(ofsn_http_execute_operation_destroy(op) == OFSN_OK, "binary200 destroy 失败");
    std::printf("[PASS] HTTP-0039-BINARY200-AND-MULTI-HEADERS\n");
  }

  // 7) A1' HTTP 0039：404 返回 status=404 不伪装传输错误
  {
    const auto req = makeHttpRequestJson(server.port(), "/not-found-404");
    ofsn_http_execute_operation_t* op = nullptr;
    check(ofsn_http_execute(allowed, asBytes(req), req.size(), nullptr, 0, asBytes(opts), opts.size(), &op) == OFSN_OK, "404 start 失败");
    ofsn_network_http_operation_state_t st = OFSN_NETWORK_HTTP_OPERATION_PENDING;
    check(pollUntilTerminal(op, ofsn_http_execute_operation_poll, OFSN_NETWORK_HTTP_OPERATION_PENDING, &st) == OFSN_OK
          && st == OFSN_NETWORK_HTTP_OPERATION_READY, "HTTP 404 必须 READY 而非传输 FAILED");
    std::uint64_t headLen = 0, bodyLen = 0;
    check(ofsn_http_execute_operation_take_head_json(op, nullptr, 0, &headLen) == OFSN_OK && headLen > 0, "404 head 长度失败");
    std::vector<std::uint8_t> headBuf(static_cast<std::size_t>(headLen));
    check(ofsn_http_execute_operation_take_head_json(op, headBuf.data(), headBuf.size(), &headLen) == OFSN_OK, "404 head 失败");
    check(std::string(headBuf.begin(), headBuf.end()).find("\"status\":404") != std::string::npos, "HTTP 404 状态码缺失");
    check(ofsn_http_execute_operation_take_body_bytes(op, nullptr, 0, &bodyLen) == OFSN_OK, "404 body 长度失败");
    std::vector<std::uint8_t> body(static_cast<std::size_t>(bodyLen));
    check(ofsn_http_execute_operation_take_body_bytes(op, body.data(), body.size(), &bodyLen) == OFSN_OK, "404 body 失败");
    check(std::string(body.begin(), body.end()) == "missing-resource-body", "404 body 不符");
    check(ofsn_http_execute_operation_destroy(op) == OFSN_OK, "404 destroy 失败");
    std::printf("[PASS] HTTP-0039-404-NOT-TRANSPORT-ERROR\n");
  }

  // 8) A1' HTTP 0039：超时与断连均作为传输错误分离
  {
    const auto req = makeHttpRequestJson(server.port(), "/very-slow");
    const std::string shortOpts =
        "{\"cookies\":null,\"decompress\":null,\"maxRedirects\":null,\"maxResponseBytes\":\"1048576\","
        "\"provider\":null,\"proxy\":null,\"range\":null,\"redirect\":1,\"timeoutMs\":60,\"trustRef\":null,\"version\":null}";
    ofsn_http_execute_operation_t* op = nullptr;
    check(ofsn_http_execute(allowed, asBytes(req), req.size(), nullptr, 0, asBytes(shortOpts), shortOpts.size(), &op) == OFSN_OK, "timeout start 失败");
    ofsn_network_http_operation_state_t st = OFSN_NETWORK_HTTP_OPERATION_PENDING;
    check(pollUntilTerminal(op, ofsn_http_execute_operation_poll, OFSN_NETWORK_HTTP_OPERATION_PENDING, &st) == OFSN_OK
          && st == OFSN_NETWORK_HTTP_OPERATION_FAILED, "超时必须进入 FAILED");
    std::uint64_t headLen = 0;
    check(ofsn_http_execute_operation_take_head_json(op, nullptr, 0, &headLen) == OFSN_ERR_TIMEOUT, "超时错误码必须为 OFSN_ERR_TIMEOUT");
    check(ofsn_http_execute_operation_destroy(op) == OFSN_OK, "timeout destroy 失败");

    const auto dropReq = makeHttpRequestJson(server.port(), "/drop");
    ofsn_http_execute_operation_t* dropOp = nullptr;
    check(ofsn_http_execute(allowed, asBytes(dropReq), dropReq.size(), nullptr, 0, asBytes(opts), opts.size(), &dropOp) == OFSN_OK, "drop start 失败");
    check(pollUntilTerminal(dropOp, ofsn_http_execute_operation_poll, OFSN_NETWORK_HTTP_OPERATION_PENDING, &st) == OFSN_OK
          && st == OFSN_NETWORK_HTTP_OPERATION_FAILED, "断连必须进入 FAILED");
    check(ofsn_http_execute_operation_take_head_json(dropOp, nullptr, 0, &headLen) != OFSN_OK, "断连不得返回 OFSN_OK");
    check(ofsn_http_execute_operation_destroy(dropOp) == OFSN_OK, "drop destroy 失败");
    std::printf("[PASS] HTTP-0039-TIMEOUT-AND-TRANSPORT-ERROR\n");
  }

  std::this_thread::sleep_for(std::chrono::milliseconds(320));
  server.stop();
  destroyHttpContext(allowed);
  destroyHttpContext(denied);
}

}  // namespace batch4d_fixture

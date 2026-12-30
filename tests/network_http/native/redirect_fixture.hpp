#pragma once

// HTTP 重定向 loopback 测试夹具：覆盖多跳 FOLLOW、MANUAL、POST 302/307、DELETE 303、300 隔离、maxRedirects、跨源凭据/Cookie 防泄漏与非法协议拦截。

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

class RedirectLoopbackFixture final {
public:
  explicit RedirectLoopbackFixture(std::uint16_t crossOriginPort = 0)
      : listener_(32), crossOriginPort_(crossOriginPort), server_([this] { serve(); }) {}

  RedirectLoopbackFixture(const RedirectLoopbackFixture&) = delete;
  RedirectLoopbackFixture& operator=(const RedirectLoopbackFixture&) = delete;

  ~RedirectLoopbackFixture() noexcept { stop(); }

  [[nodiscard]] std::uint16_t port() const noexcept { return listener_.port(); }

  void setBouncePort(std::uint16_t port) noexcept { bouncePort_.store(port); }

  [[nodiscard]] std::vector<std::string> capturedRequests() const {
    std::lock_guard lock(requestsMutex_);
    return capturedRequests_;
  }

  void stop() noexcept {
    stopping_.store(true);
    listener_.stop();
    if (server_.joinable()) server_.join();
  }

private:
  static bool sendAll(SocketHandle socketValue, const std::string& data) noexcept {
    std::size_t offset = 0;
    while (offset < data.size()) {
      const int count = sendBytes(socketValue, data.data() + offset, data.size() - offset);
      if (count <= 0) return false;
      offset += static_cast<std::size_t>(count);
    }
    return true;
  }

  static std::string receiveFullRequest(SocketHandle socketValue) {
    auto request = receiveRequest(socketValue);
    const auto headerEnd = request.find("\r\n\r\n");
    if (headerEnd == std::string::npos) return request;
    std::string lower = request.substr(0U, headerEnd);
    std::transform(lower.begin(), lower.end(), lower.begin(), [](char c) {
      return static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    });
    std::size_t contentLength = 0;
    const auto clPos = lower.find("content-length:");
    if (clPos != std::string::npos) {
      const auto lineEnd = lower.find("\r\n", clPos);
      auto val = lower.substr(clPos + 15U, lineEnd == std::string::npos ? std::string::npos : lineEnd - clPos - 15U);
      val.erase(0U, val.find_first_not_of(" \t"));
      if (!val.empty()) contentLength = static_cast<std::size_t>(std::stoull(val));
    }
    const auto bodyStart = headerEnd + 4U;
    std::array<char, 1024> buffer{};
    while (request.size() - bodyStart < contentLength) {
      const int count = receiveBytes(socketValue, buffer.data(), buffer.size());
      if (count <= 0) break;
      request.append(buffer.data(), static_cast<std::size_t>(count));
    }
    return request;
  }

  static std::string extractMethod(const std::string& request) {
    const auto firstSpace = request.find(' ');
    return firstSpace == std::string::npos ? "" : request.substr(0U, firstSpace);
  }

  static std::string extractTargetPath(const std::string& request) {
    const auto firstSpace = request.find(' ');
    if (firstSpace == std::string::npos) return "/";
    const auto secondSpace = request.find(' ', firstSpace + 1U);
    if (secondSpace == std::string::npos) return "/";
    return request.substr(firstSpace + 1U, secondSpace - firstSpace - 1U);
  }

  static std::string extractBody(const std::string& request) {
    const auto headerEnd = request.find("\r\n\r\n");
    return headerEnd == std::string::npos ? "" : request.substr(headerEnd + 4U);
  }

  void serve() noexcept {
    while (!stopping_.load()) {
      SocketOwner client(accept(listener_.get(), nullptr, nullptr));
      if (client.get() == kInvalidSocket) return;
      const auto request = receiveFullRequest(client.get());
      if (request.find("\r\n\r\n") == std::string::npos) continue;
      {
        std::lock_guard lock(requestsMutex_);
        capturedRequests_.push_back(request);
      }
      const auto method = extractMethod(request);
      const auto path = extractTargetPath(request);
      const auto reqBody = extractBody(request);
      std::string response;
      if (path == "/hop1") {
        static constexpr char kBody[] = "redirect-body-ignored";
        response = "HTTP/1.1 302 Found\r\nLocation: /hop2\r\nX-Hop: hop1\r\nContent-Length: "
            + std::to_string(sizeof(kBody) - 1U) + "\r\nConnection: close\r\n\r\n" + kBody;
      } else if (path == "/hop2") {
        response = "HTTP/1.1 307 Temporary Redirect\r\nLocation: /final\r\nX-Hop: hop2\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (path == "/hop300") {
        static constexpr char kBody[] = "choices-body-ignored";
        response = "HTTP/1.1 300 Multiple Choices\r\nLocation: /final\r\nX-Hop: hop300\r\nContent-Length: "
            + std::to_string(sizeof(kBody) - 1U) + "\r\nConnection: close\r\n\r\n" + kBody;
      } else if (path == "/post-302") {
        response = "HTTP/1.1 302 Found\r\nLocation: /method-echo\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (path == "/post-307") {
        response = "HTTP/1.1 307 Temporary Redirect\r\nLocation: /method-echo\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (path == "/delete-303") {
        response = "HTTP/1.1 303 See Other\r\nLocation: /method-echo\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (path == "/method-echo") {
        const std::string body = method + ":" + reqBody;
        response = "HTTP/1.1 200 OK\r\nContent-Length: " + std::to_string(body.size())
            + "\r\nConnection: close\r\n\r\n" + body;
      } else if (path == "/final") {
        static constexpr char kBody[] = "redirect-final";
        response = "HTTP/1.1 200 OK\r\nX-Final: ok\r\nContent-Length: "
            + std::to_string(sizeof(kBody) - 1U) + "\r\nConnection: close\r\n\r\n" + kBody;
      } else if (path == "/cross-origin") {
        response = "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:"
            + std::to_string(crossOriginPort_) + "/secret-target\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (path == "/secret-target") {
        static constexpr char kBody[] = "cross-origin-ok";
        response = "HTTP/1.1 200 OK\r\nContent-Length: "
            + std::to_string(sizeof(kBody) - 1U) + "\r\nConnection: close\r\n\r\n" + kBody;
      } else if (path == "/bounce-back") {
        response = "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:"
            + std::to_string(crossOriginPort_) + "/bounce-hop\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (path == "/bounce-hop") {
        response = "HTTP/1.1 302 Found\r\nLocation: http://localhost:"
            + std::to_string(bouncePort_.load()) + "/bounce-final\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (path == "/bounce-final") {
        static constexpr char kBody[] = "bounce-final-ok";
        response = "HTTP/1.1 200 OK\r\nContent-Length: "
            + std::to_string(sizeof(kBody) - 1U) + "\r\nConnection: close\r\n\r\n" + kBody;
      } else if (path == "/bad-scheme") {
        response = "HTTP/1.1 302 Found\r\nLocation: file:///etc/passwd\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n";
      } else {
        response = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
      }
      (void)sendAll(client.get(), response);
      shutdownSocket(client.get());
    }
  }

  LoopbackListener listener_;
  std::uint16_t crossOriginPort_ = 0;
  std::atomic<std::uint16_t> bouncePort_{0};
  std::atomic<bool> stopping_{false};
  mutable std::mutex requestsMutex_;
  std::vector<std::string> capturedRequests_;
  std::jthread server_;
};

inline void verifyRedirectFollowBehavior(
    http::HTTPCore& core,
    const ofsn_context_t* openContext,
    const ofsn_context_t* writeContext,
    const ofsn_context_t* readContext,
    const ofsn_context_t* executeContext) {
  RedirectLoopbackFixture targetOrigin;
  RedirectLoopbackFixture origin(targetOrigin.port());

  auto runSingle = [&](http::HTTPStreamRequest req, http::HTTPOpenOptions opts, const std::string& payload = {}) {
    if (!opts.rejectPrivateIp.has_value()) opts.rejectPrivateIp = false;
    auto exchange = core.open(openContext, std::move(req), opts);
    auto op = http::NetworkOperationOptionsWire{};
    op.timeoutMs = 5000;
    std::vector<std::byte> bytes(payload.size());
    for (std::size_t i = 0; i < payload.size(); ++i) bytes[i] = static_cast<std::byte>(payload[i]);
    if (exchange->write(writeContext, bytes, true, op) != bytes.size()) {
      throw std::runtime_error("HTTP redirect 测试请求写入失败");
    }
    const auto head = exchange->info(readContext);
    std::string body;
    while (true) {
      const auto chunk = exchange->read(readContext, 4096, op);
      body.append(reinterpret_cast<const char*>(chunk.data.data()), chunk.data.size());
      if (chunk.end) break;
    }
    exchange->dispose();
    return std::pair<http::HTTPResponseHead, std::string>(head, std::move(body));
  };

  // 1. 多跳 302 -> 307 -> 200 正向跟随，验证中间响应头/体被彻底隔离。
  {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    opts.redirect = http::HTTPRedirectMode::Follow;
    opts.maxRedirects = std::uint16_t{3};
    const auto [head, body] = runSingle(fixtureRequest(origin.port(), "/hop1"), opts);
    if (head.status != 200U || body != "redirect-final") {
      throw std::runtime_error("HTTP redirect FOLLOW 最终状态或正文错误");
    }
    bool sawFinalHeader = false;
    for (const auto& h : head.headers.entries) {
      if (h.name == "x-hop") throw std::runtime_error("HTTP redirect FOLLOW 泄漏了中间 3xx 响应头");
      if (h.name == "x-final" && h.value == "ok") sawFinalHeader = true;
    }
    if (!sawFinalHeader) throw std::runtime_error("HTTP redirect FOLLOW 缺失最终响应头 x-final");
  }

  // 2. 300 Multiple Choices + Location 跟随，验证全部 3xx 均无中间头/体污染（P0-2 回归）。
  {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    opts.redirect = http::HTTPRedirectMode::Follow;
    opts.maxRedirects = std::uint16_t{3};
    const auto [head, body] = runSingle(fixtureRequest(origin.port(), "/hop300"), opts);
    if (head.status != 200U || body != "redirect-final") {
      throw std::runtime_error("HTTP 300 Multiple Choices 重定向响应污染，body=" + body);
    }
    for (const auto& h : head.headers.entries) {
      if (h.name == "x-hop") throw std::runtime_error("HTTP 300 重定向泄漏了中间响应头 x-hop");
    }
  }

  // 3. POST + body -> 302 切为 GET 且不带原正文；POST + body -> 307 保留 POST 并重放正文（P0-1 回归）。
  {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    opts.redirect = http::HTTPRedirectMode::Follow;
    opts.maxRedirects = std::uint16_t{3};
    http::HTTPStreamRequest post302{"POST", "http://127.0.0.1:" + std::to_string(origin.port()) + "/post-302", std::nullopt};
    const auto [h302, b302] = runSingle(std::move(post302), opts, "post-payload");
    if (h302.status != 200U || b302 != "GET:") {
      throw std::runtime_error("POST->302 未切换为无体 GET，实际=" + b302);
    }
    http::HTTPStreamRequest post307{"POST", "http://127.0.0.1:" + std::to_string(origin.port()) + "/post-307", std::nullopt};
    const auto [h307, b307] = runSingle(std::move(post307), opts, "post-payload");
    if (h307.status != 200U || b307 != "POST:post-payload") {
      throw std::runtime_error("POST->307 未保留 POST 并重放正文，实际=" + b307);
    }
  }

  // 4. DELETE -> 303 See Other 必须按 RFC 9110 切换为 GET（P0-1 回归）。
  {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    opts.redirect = http::HTTPRedirectMode::Follow;
    opts.maxRedirects = std::uint16_t{3};
    http::HTTPStreamRequest del303{"DELETE", "http://127.0.0.1:" + std::to_string(origin.port()) + "/delete-303", std::nullopt};
    const auto [h303, b303] = runSingle(std::move(del303), opts);
    if (h303.status != 200U || b303 != "GET:") {
      throw std::runtime_error("DELETE->303 未切换为 GET，实际=" + b303);
    }
  }

  // 5. 默认 MANUAL 模式不跟随重定向，原样返回 302。
  {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    const auto [head, body] = runSingle(fixtureRequest(origin.port(), "/hop1"), opts);
    if (head.status != 302U || body != "redirect-body-ignored") {
      throw std::runtime_error("HTTP redirect MANUAL 应直接返回 302");
    }
  }

  // 6. maxRedirects 超限（含 maxRedirects=0 与 maxRedirects=1 遇 2 跳）均返回 RESOURCE_EXHAUSTED。
  for (const std::uint16_t limit : {std::uint16_t{0}, std::uint16_t{1}}) {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    opts.redirect = http::HTTPRedirectMode::Follow;
    opts.maxRedirects = limit;
    ofsn_status_t observed = OFSN_OK;
    try {
      (void)runSingle(fixtureRequest(origin.port(), "/hop1"), opts);
    } catch (const pal::NetworkProviderError& error) {
      observed = error.status();
    }
    if (observed != OFSN_ERR_RESOURCE_EXHAUSTED) {
      throw std::runtime_error("HTTP redirect 超出 maxRedirects 未返回 RESOURCE_EXHAUSTED");
    }
  }

  // 7. openContext 越权调用 openForExecute 必须被拒绝；executeContext 跨主机重定向禁止透传 Authorization 与 cookies。
  {
    http::HTTPExecuteOptions authOpts{};
    authOpts.timeoutMs = 5000;
    ofsn_status_t deniedStatus = OFSN_OK;
    try {
      (void)core.openForExecute(openContext, fixtureRequest(origin.port(), "/final"), authOpts);
    } catch (const pal::NetworkProviderError& error) {
      deniedStatus = error.status();
    }
    if (deniedStatus != OFSN_ERR_PERMISSION_DENIED) {
      throw std::runtime_error("仅含 network.http.open 的 context 越权调用 openForExecute 未返回 PERMISSION_DENIED");
    }

    http::HTTPStreamRequest req{
        "GET", "http://localhost:" + std::to_string(origin.port()) + "/cross-origin",
        http::NetworkHeadersWire{{{"authorization", "Bearer top-secret-token"}}}};
    http::HTTPExecuteOptions execOpts{};
    execOpts.timeoutMs = 5000;
    execOpts.rejectPrivateIp = false;
    execOpts.redirect = http::HTTPRedirectMode::Follow;
    execOpts.maxRedirects = std::uint16_t{3};
    execOpts.cookies = std::vector<http::HTTPCookie>{
        {"sid", "cookie-secret-val", std::nullopt, std::nullopt, std::nullopt, std::nullopt, std::nullopt, std::nullopt}};
    auto exchange = core.openForExecute(executeContext, std::move(req), execOpts);
    if (exchange->writeForExecute({}, true) != 0) throw std::runtime_error("execute 重定向写入失败");
    const auto head = exchange->infoForExecute();
    const auto chunk = exchange->readForExecute(4096);
    const std::string body(reinterpret_cast<const char*>(chunk.data.data()), chunk.data.size());
    exchange->dispose();
    if (head.status != 200U || body != "cross-origin-ok") {
      throw std::runtime_error("HTTP execute 跨主机重定向未返回 200");
    }
    const auto targetRequests = targetOrigin.capturedRequests();
    if (targetRequests.size() != 1U) throw std::runtime_error("HTTP 跨主机重定向目标请求计数错误");
    auto lowerReq = targetRequests.front();
    std::transform(lowerReq.begin(), lowerReq.end(), lowerReq.begin(), [](char c) {
      return static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    });
    if (lowerReq.find("authorization:") != std::string::npos
        || lowerReq.find("top-secret-token") != std::string::npos
        || lowerReq.find("cookie:") != std::string::npos
        || lowerReq.find("cookie-secret-val") != std::string::npos) {
      throw std::runtime_error("HTTP 跨主机重定向泄漏了 Authorization 或 Cookie");
    }
  }

  // 8. 非法协议重定向（file://）必须被协议白名单拒绝。
  {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    opts.redirect = http::HTTPRedirectMode::Follow;
    opts.maxRedirects = std::uint16_t{3};
    ofsn_status_t observed = OFSN_OK;
    try {
      (void)runSingle(fixtureRequest(origin.port(), "/bad-scheme"), opts);
    } catch (const pal::NetworkProviderError& error) {
      observed = error.status();
    }
    if (observed != OFSN_ERR_INVALID_ARG) {
      throw std::runtime_error("HTTP 重定向至 file:// 未返回 INVALID_ARG");
    }
  }

  // 9. maxRedirects > 20 在 Core 入参阶段即拒绝。
  {
    auto opts = http::HTTPOpenOptions{};
    opts.timeoutMs = 5000;
    opts.redirect = http::HTTPRedirectMode::Follow;
    opts.maxRedirects = std::uint16_t{21};
    bool rejected = false;
    try {
      (void)core.open(openContext, fixtureRequest(origin.port(), "/final"), opts);
    } catch (const std::invalid_argument&) {
      rejected = true;
    }
    if (!rejected) throw std::runtime_error("HTTP maxRedirects > 20 未在 Core 入参校验拒绝");
  }

  // 10. [P1-NET-3] A -> B -> A 跨源回跳后，粘性 everCrossOrigin 仍禁止恢复初始 Authorization/Proxy-Authorization/Cookie。
  {
    targetOrigin.setBouncePort(origin.port());
    const auto originBefore = origin.capturedRequests().size();
    http::HTTPStreamRequest req{
        "GET", "http://localhost:" + std::to_string(origin.port()) + "/bounce-back",
        http::NetworkHeadersWire{{
            {"authorization", "Bearer bounce-secret"},
            {"proxy-authorization", "Basic c2VjcmV0"},
        }}};
    http::HTTPExecuteOptions execOpts{};
    execOpts.timeoutMs = 5000;
    execOpts.rejectPrivateIp = false;
    execOpts.redirect = http::HTTPRedirectMode::Follow;
    execOpts.maxRedirects = std::uint16_t{5};
    execOpts.cookies = std::vector<http::HTTPCookie>{
        {"sid", "bounce-cookie-val", std::nullopt, std::nullopt, std::nullopt, std::nullopt, std::nullopt, std::nullopt}};
    auto exchange = core.openForExecute(executeContext, std::move(req), execOpts);
    if (exchange->writeForExecute({}, true) != 0) throw std::runtime_error("bounce execute 写入失败");
    const auto head = exchange->infoForExecute();
    const auto chunk = exchange->readForExecute(4096);
    const std::string body(reinterpret_cast<const char*>(chunk.data.data()), chunk.data.size());
    exchange->dispose();
    if (head.status != 200U || body != "bounce-final-ok") {
      throw std::runtime_error("HTTP A->B->A 跨源回跳未返回 200");
    }
    const auto originReqs = origin.capturedRequests();
    if (originReqs.size() < originBefore + 2U) {
      throw std::runtime_error("HTTP A->B->A 缺少回跳请求记录");
    }
    auto finalReq = originReqs.back();
    std::transform(finalReq.begin(), finalReq.end(), finalReq.begin(), [](char c) {
      return static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    });
    if (finalReq.find("bounce-secret") != std::string::npos
        || finalReq.find("c2vjcmv0") != std::string::npos
        || finalReq.find("authorization:") != std::string::npos
        || finalReq.find("proxy-authorization:") != std::string::npos
        || finalReq.find("bounce-cookie-val") != std::string::npos
        || finalReq.find("cookie:") != std::string::npos) {
      throw std::runtime_error("HTTP A->B->A 跨源回跳后违规恢复了初始凭据或 Cookie");
    }
  }

  // 11. [P1-NET-3] POST multipartFields -> 302 切换为 GET 时必须清空 multipartFields 并丢弃原表单体。
  {
    http::HTTPStreamRequest req{
        "POST", "http://127.0.0.1:" + std::to_string(origin.port()) + "/post-302", std::nullopt};
    http::HTTPExecuteOptions execOpts{};
    execOpts.timeoutMs = 5000;
    execOpts.rejectPrivateIp = false;
    execOpts.redirect = http::HTTPRedirectMode::Follow;
    execOpts.maxRedirects = std::uint16_t{3};
    execOpts.multipartFields = std::vector<http::HTTPMultipartFormFieldWire>{
        {"field", std::nullopt, std::string("text/plain"),
         {std::byte{'o'}, std::byte{'k'}}}};
    auto exchange = core.openForExecute(executeContext, std::move(req), execOpts);
    if (exchange->writeForExecute({}, true) != 0) throw std::runtime_error("multipart 302 写入失败");
    const auto head = exchange->infoForExecute();
    const auto chunk = exchange->readForExecute(4096);
    const std::string body(reinterpret_cast<const char*>(chunk.data.data()), chunk.data.size());
    exchange->dispose();
    if (head.status != 200U || body != "GET:") {
      throw std::runtime_error("POST multipart->302 未切换为无体 GET，实际=" + body);
    }
  }
}

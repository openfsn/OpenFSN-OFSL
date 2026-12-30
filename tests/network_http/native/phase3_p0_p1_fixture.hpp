#pragma once

// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP v2.13 Phase 3 全量 P0/P1 修复验收夹具：覆盖 16 MiB、代理校验、Cookie Jar、PSL、零锁 progress、Multipart 与 Range。

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

class Phase3LoopbackFixture final {
public:
  Phase3LoopbackFixture() : listener_(32), server_([this] { serve(); }) {}
  ~Phase3LoopbackFixture() noexcept { stop(); }
  [[nodiscard]] std::uint16_t port() const noexcept { return listener_.port(); }

  void stop() noexcept {
    stopping_.store(true);
    listener_.stop();
    if (server_.joinable()) server_.join();
  }

  [[nodiscard]] std::vector<std::string> requests() const {
    std::lock_guard lock(mutex_);
    return requests_;
  }

private:
  static bool sendAll(SocketHandle sock, const std::string& data) noexcept {
    std::size_t off = 0;
    while (off < data.size()) {
      const int sent = sendBytes(sock, data.data() + off, data.size() - off);
      if (sent <= 0) return false;
      off += static_cast<std::size_t>(sent);
    }
    return true;
  }

  static std::string decodeChunkedBody(std::string_view raw) {
    std::string decoded;
    std::size_t pos = 0U;
    while (pos < raw.size()) {
      const auto lineEnd = raw.find("\r\n", pos);
      if (lineEnd == std::string_view::npos) break;
      auto sizePart = raw.substr(pos, lineEnd - pos);
      if (const auto semi = sizePart.find(';'); semi != std::string_view::npos) {
        sizePart = sizePart.substr(0U, semi);
      }
      std::size_t chunkSize = 0U;
      for (const char ch : sizePart) {
        if (ch >= '0' && ch <= '9') chunkSize = chunkSize * 16U + static_cast<std::size_t>(ch - '0');
        else if (ch >= 'a' && ch <= 'f') chunkSize = chunkSize * 16U + static_cast<std::size_t>(10 + ch - 'a');
        else if (ch >= 'A' && ch <= 'F') chunkSize = chunkSize * 16U + static_cast<std::size_t>(10 + ch - 'A');
      }
      pos = lineEnd + 2U;
      if (chunkSize == 0U) break;
      if (pos + chunkSize > raw.size()) break;
      decoded.append(raw.substr(pos, chunkSize));
      pos += chunkSize + 2U;
    }
    return decoded;
  }

  static std::string recvHttp(SocketHandle sock, std::string& decodedBodyOut) {
    auto req = receiveRequest(sock);
    const auto headerEnd = req.find("\r\n\r\n");
    if (headerEnd == std::string::npos) return req;
    std::string lower = req.substr(0U, headerEnd);
    for (char& ch : lower) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    const auto bodyStart = headerEnd + 4U;
    std::vector<char> buf(65536U);
    if (lower.find("transfer-encoding: chunked") != std::string::npos) {
      while (req.find("\r\n0\r\n\r\n", bodyStart) == std::string::npos
             && req.find("0\r\n\r\n", bodyStart) != bodyStart) {
        const int n = receiveBytes(sock, buf.data(), buf.size());
        if (n <= 0) break;
        req.append(buf.data(), static_cast<std::size_t>(n));
      }
      decodedBodyOut = decodeChunkedBody(std::string_view(req).substr(bodyStart));
      return req;
    }
    std::size_t cl = 0U;
    if (const auto pos = lower.find("content-length:"); pos != std::string::npos) {
      const auto end = lower.find("\r\n", pos);
      auto val = lower.substr(pos + 15U, end == std::string::npos ? std::string::npos : end - pos - 15U);
      const auto first = val.find_first_not_of(" \t");
      if (first != std::string::npos) cl = static_cast<std::size_t>(std::stoull(val.substr(first)));
    }
    while (req.size() - bodyStart < cl) {
      const int n = receiveBytes(sock, buf.data(), buf.size());
      if (n <= 0) break;
      req.append(buf.data(), static_cast<std::size_t>(n));
    }
    decodedBodyOut = req.substr(bodyStart, (std::min)(cl, req.size() - bodyStart));
    return req;
  }

  void serve() noexcept {
    while (!stopping_.load()) {
      SocketOwner client(accept(listener_.get(), nullptr, nullptr));
      if (client.get() == kInvalidSocket) return;
      std::string body;
      const auto raw = recvHttp(client.get(), body);
      if (raw.find("\r\n\r\n") == std::string::npos) continue;
      {
        std::lock_guard lock(mutex_);
        requests_.push_back(raw);
      }
      const auto firstSp = raw.find(' ');
      const auto secondSp = firstSp == std::string::npos ? std::string::npos : raw.find(' ', firstSp + 1U);
      const auto target = (firstSp != std::string::npos && secondSp != std::string::npos)
          ? raw.substr(firstSp + 1U, secondSp - firstSp - 1U) : std::string("/");
      std::string resp;
      if (target == "/echo-16m") {
        resp = "HTTP/1.1 200 OK\r\nContent-Length: " + std::to_string(body.size())
            + "\r\nConnection: close\r\n\r\n" + body;
      } else if (target == "/over-16m") {
        const std::size_t overSize = (16ULL * 1024ULL * 1024ULL) + 1ULL;
        resp = "HTTP/1.1 200 OK\r\nContent-Length: " + std::to_string(overSize)
            + "\r\nConnection: close\r\n\r\n" + std::string(overSize, 'Z');
      } else if (target.find("/proxy-range") != std::string::npos || target.rfind("http://", 0U) == 0U) {
        const std::string out = "proxy-range-ok";
        resp = "HTTP/1.1 206 Partial Content\r\nContent-Length: " + std::to_string(out.size())
            + "\r\nConnection: close\r\n\r\n" + out;
      } else if (target == "/jar-start") {
        resp = "HTTP/1.1 302 Found\r\nLocation: /jar-end\r\n"
            "Set-Cookie: hop_cookie=hop1; Path=/; SameSite=Lax\r\n"
            "Set-Cookie: bad_tld=x; Domain=com; Path=/\r\n"
            "Set-Cookie: bad_psl=x; Domain=co.uk; Path=/\r\n"
            "Set-Cookie: bad_cn=x; Domain=com.cn; Path=/\r\n"
            "Content-Length: 0\r\nConnection: close\r\n\r\n";
      } else if (target == "/jar-end") {
        resp = "HTTP/1.1 200 OK\r\n"
            "Set-Cookie: final_cookie=fin2; Path=/; HttpOnly; SameSite=Strict\r\n"
            "Set-Cookie: final_visible=fin3; Path=/; SameSite=Strict\r\n"
            "Content-Length: 2\r\nConnection: close\r\n\r\nok";
      } else {
        resp = "HTTP/1.1 200 OK\r\nContent-Length: " + std::to_string(body.size())
            + "\r\nConnection: close\r\n\r\n" + body;
      }
      (void)sendAll(client.get(), resp);
      shutdownSocket(client.get());
    }
  }

  LoopbackListener listener_;
  std::atomic<bool> stopping_{false};
  mutable std::mutex mutex_;
  std::vector<std::string> requests_;
  std::jthread server_;
};

struct CookieJarScope final {
  ofsn_http_cookie_jar_t* handle = nullptr;
  ~CookieJarScope() noexcept {
    if (handle != nullptr) (void)ofsl::network_http::cookieJarDispose(handle);
  }
};

inline void verifyPhase3P0P1Behavior(
    http::HTTPCore& core,
    const ofsn_context_t* openContext,
    const ofsn_context_t* writeContext,
    const ofsn_context_t* readContext) {
  ContextScope scopes;
  auto* execCtx = scopes.create("[\"network.http.open\",\"network.http.write\",\"network.http.read\",\"network.http.execute\"]");
  Phase3LoopbackFixture fixture;
  const std::string base = "http://127.0.0.1:" + std::to_string(fixture.port());

  // 1. [P0-NET-2] 16 MiB 请求与响应往返成功，16 MiB + 1 返回 OFSN_ERR_RESOURCE_EXHAUSTED。
  reportCase("NET-P0-2-16MIB-BUDGET", "BEGIN");
  {
    constexpr std::size_t k16MiB = 16ULL * 1024ULL * 1024ULL;
    const std::string reqJson = "{\"body\":{\"kind\":2,\"parts\":null},\"headers\":null,\"method\":\"POST\",\"url\":\"" + base + "/echo-16m\"}";
    const std::string optsJson = "{\"cookies\":null,\"decompress\":true,\"maxRedirects\":5,\"maxResponseBytes\":\"16777216\",\"provider\":2,\"proxy\":null,\"range\":null,\"redirect\":1,\"rejectPrivateIp\":false,\"timeoutMs\":10000,\"trustRef\":null,\"version\":1}";
    std::vector<std::uint8_t> reqBody(k16MiB, static_cast<std::uint8_t>('A'));
    std::vector<std::uint8_t> outInfo(65536U);
    std::vector<std::uint8_t> outBody(k16MiB);
    std::uint64_t outInfoLen = 0;
    std::uint64_t outBodyLen = 0;
    const auto status = ofsl::network_http::execute(
        execCtx,
        reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
        reqBody.data(), reqBody.size(),
        reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
        outInfo.data(), outInfo.size(), &outInfoLen,
        outBody.data(), outBody.size(), &outBodyLen);
    if (status != OFSN_OK || outBodyLen != k16MiB || outBody.front() != 'A' || outBody.back() != 'A') {
      throw std::runtime_error(
          "16 MiB execute 往返失败: status=" + std::to_string(status)
          + " outBodyLen=" + std::to_string(outBodyLen)
          + " outInfoLen=" + std::to_string(outInfoLen));
    }

    std::vector<std::uint8_t> overReq(k16MiB + 1U, static_cast<std::uint8_t>('B'));
    const auto reqStatus = ofsl::network_http::execute(
        execCtx,
        reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
        overReq.data(), overReq.size(),
        reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
        outInfo.data(), outInfo.size(), &outInfoLen,
        outBody.data(), outBody.size(), &outBodyLen);
    if (reqStatus != OFSN_ERR_RESOURCE_EXHAUSTED) {
      throw std::runtime_error("16 MiB+1 请求未返回 RESOURCE_EXHAUSTED, status=" + std::to_string(reqStatus));
    }

    const std::string overRespReq = "{\"body\":null,\"headers\":null,\"method\":\"GET\",\"url\":\"" + base + "/over-16m\"}";
    const auto respStatus = ofsl::network_http::execute(
        execCtx,
        reinterpret_cast<const std::uint8_t*>(overRespReq.data()), overRespReq.size(),
        nullptr, 0U,
        reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
        outInfo.data(), outInfo.size(), &outInfoLen,
        outBody.data(), outBody.size(), &outBodyLen);
    if (respStatus != OFSN_ERR_RESOURCE_EXHAUSTED) {
      throw std::runtime_error("16 MiB+1 响应未返回 RESOURCE_EXHAUSTED, status=" + std::to_string(respStatus));
    }
  }
  reportCase("NET-P0-2-16MIB-BUDGET", "PASS");

  // 2. [P0-NET-4] 严格校验 Proxy URL，禁止非 http/https、内嵌凭据、控制字符；正向 proxy + Range 测试。
  reportCase("NET-P0-4-PROXY-VALIDATION", "BEGIN");
  {
    for (const char* badProxy : {
             "socks4://127.0.0.1:1080",
             "socks5://127.0.0.1:1080",
             "file:///tmp/proxy",
             "HTTP://127.0.0.1:8080",
             "http://user:pass@127.0.0.1:8080",
             "http://127.0.0.1:8080\r\nX-Inject: 1"}) {
      bool rejected = false;
      try {
        http::HTTPExecuteOptions opts;
        opts.proxy = http::HTTPProxyOptions{badProxy, std::nullopt};
        (void)core.openForExecute(execCtx, fixtureRequest(fixture.port(), "/proxy-range"), opts);
      } catch (const std::invalid_argument&) {
        rejected = true;
      }
      if (!rejected) throw std::runtime_error(std::string("非法代理 URL 未被拒绝: ") + badProxy);
    }
    const std::string reqJson = "{\"body\":null,\"headers\":null,\"method\":\"GET\",\"url\":\"http://proxy-target.invalid/proxy-range\"}";
    const std::string optsJson = "{\"cookies\":null,\"decompress\":true,\"maxRedirects\":5,\"maxResponseBytes\":\"4096\",\"provider\":2,\"proxy\":{\"headers\":{\"entries\":[{\"name\":\"proxy-authorization\",\"value\":\"Bearer tok\"}]},\"url\":\"" + base + "\"},\"range\":{\"end\":\"15\",\"start\":\"0\"},\"redirect\":1,\"rejectPrivateIp\":false,\"timeoutMs\":5000,\"trustRef\":null,\"version\":1}";
    std::vector<std::uint8_t> outInfo(8192U), outBody(4096U);
    std::uint64_t outInfoLen = 0, outBodyLen = 0;
    const auto st = ofsl::network_http::executeWithProxy(
        execCtx,
        reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
        nullptr, 0U,
        reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
        outInfo.data(), outInfo.size(), &outInfoLen,
        outBody.data(), outBody.size(), &outBodyLen);
    if (st != OFSN_OK || std::string(reinterpret_cast<const char*>(outBody.data()), outBodyLen) != "proxy-range-ok") {
      throw std::runtime_error("executeWithProxy + Range 执行失败");
    }
    const auto captured = fixture.requests().back();
    if (captured.find("Range: bytes=0-15") == std::string::npos
        && captured.find("range: bytes=0-15") == std::string::npos) {
      throw std::runtime_error("structured range 未发送 Range: bytes=0-15");
    }
  }
  reportCase("NET-P0-4-PROXY-VALIDATION", "PASS");

  // 3. [P0-NET-5 + P1-NET-1] Cookie Jar PSL 防护、cookieJarExecute 重定向同步与 sameSite 透传。
  reportCase("NET-P0-5-P1-1-COOKIE-JAR", "BEGIN");
  {
    CookieJarScope jar;
    if (ofsl::network_http::cookieJarCreate(execCtx, &jar.handle) != OFSN_OK || jar.handle == nullptr) {
      throw std::runtime_error("cookieJarCreate 失败");
    }
    for (const char* badDomain : {"com", "org", "cn", "co.uk", "com.cn", "net.cn", "org.cn",
                                  "gov.cn", "edu.cn", "ac.uk", "com.au", "co.jp", "127.0.0.1"}) {
      const std::string c = std::string("{\"domain\":\"") + badDomain
          + "\",\"expiresEpochMs\":null,\"httpOnly\":false,\"name\":\"bad\",\"path\":\"/\",\"sameSite\":2,\"secure\":false,\"value\":\"v\"}";
      const std::string u = std::string("https://sub.example.") + (std::strchr(badDomain, '.') ? std::string("co.uk") : std::string("com"));
      if (ofsl::network_http::cookieJarSet(execCtx, jar.handle, u.c_str(), u.size(),
          reinterpret_cast<const std::uint8_t*>(c.data()), c.size()) == OFSN_OK) {
        throw std::runtime_error(std::string("PSL/IP supercookie 未被拒绝: ") + badDomain);
      }
    }
    const std::string seed = "{\"domain\":null,\"expiresEpochMs\":null,\"httpOnly\":false,\"name\":\"pre\",\"path\":\"/\",\"sameSite\":2,\"secure\":false,\"value\":\"seed1\"}";
    const std::string startUrl = base + "/jar-start";
    if (ofsl::network_http::cookieJarSet(execCtx, jar.handle, startUrl.c_str(), startUrl.size(),
        reinterpret_cast<const std::uint8_t*>(seed.data()), seed.size()) != OFSN_OK) {
      throw std::runtime_error("合法 host-only cookieJarSet 失败");
    }
    const std::string reqJson = "{\"body\":null,\"headers\":null,\"method\":\"GET\",\"url\":\"" + startUrl + "\"}";
    const std::string optsJson = "{\"cookies\":null,\"decompress\":true,\"maxRedirects\":5,\"maxResponseBytes\":\"4096\",\"provider\":2,\"proxy\":null,\"range\":null,\"redirect\":2,\"rejectPrivateIp\":false,\"timeoutMs\":5000,\"trustRef\":null,\"version\":1}";
    std::vector<std::uint8_t> outInfo(16384U), outBody(4096U);
    std::uint64_t outInfoLen = 0, outBodyLen = 0;
    const auto st = ofsl::network_http::cookieJarExecute(
        execCtx, jar.handle,
        reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
        nullptr, 0U,
        reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
        outInfo.data(), outInfo.size(), &outInfoLen,
        outBody.data(), outBody.size(), &outBodyLen);
    if (st != OFSN_OK || std::string(reinterpret_cast<const char*>(outBody.data()), outBodyLen) != "ok") {
      throw std::runtime_error("cookieJarExecute 执行失败");
    }
    std::vector<std::uint8_t> listBuf(8192U);
    std::uint64_t listLen = 0;
    const std::string endUrl = base + "/jar-end";
    if (ofsl::network_http::cookieJarList(execCtx, jar.handle, endUrl.c_str(), endUrl.size(),
        listBuf.data(), listBuf.size(), &listLen) != OFSN_OK) {
      throw std::runtime_error("cookieJarList 失败");
    }
    const std::string listed(reinterpret_cast<const char*>(listBuf.data()), listLen);
    if (listed.find("hop_cookie") == std::string::npos
        || listed.find("final_visible") == std::string::npos
        || listed.find("final_cookie") != std::string::npos
        || listed.find("bad_tld") != std::string::npos
        || listed.find("bad_psl") != std::string::npos
        || listed.find("bad_cn") != std::string::npos) {
      throw std::runtime_error("cookieJarList 回写、HttpOnly 隐藏或 PSL 过滤结果异常: " + listed);
    }
    // 验证 cookieJarList() 含 sameSite 的返回值可直接回传给 options.cookies。
    const std::string replayOpts = "{\"cookies\":" + listed
        + ",\"decompress\":true,\"maxRedirects\":5,\"maxResponseBytes\":\"4096\",\"provider\":2,\"proxy\":null,\"range\":null,\"redirect\":1,\"rejectPrivateIp\":false,\"timeoutMs\":5000,\"trustRef\":null,\"version\":1}";
    const std::string replayReq = "{\"body\":null,\"headers\":null,\"method\":\"GET\",\"url\":\"" + endUrl + "\"}";
    if (ofsl::network_http::execute(
            execCtx, reinterpret_cast<const std::uint8_t*>(replayReq.data()), replayReq.size(),
            nullptr, 0U, reinterpret_cast<const std::uint8_t*>(replayOpts.data()), replayOpts.size(),
            outInfo.data(), outInfo.size(), &outInfoLen, outBody.data(), outBody.size(), &outBodyLen) != OFSN_OK) {
      throw std::runtime_error("cookieJarList 含 sameSite 回传 options.cookies 失败");
    }
    // 验证内部出站请求仍携带 HttpOnly Cookie，仅脚本 list() 隐藏。
    const std::string wireVerifyOpts =
        "{\"cookies\":null,\"decompress\":true,\"maxRedirects\":5,\"maxResponseBytes\":\"4096\",\"provider\":2,\"proxy\":null,\"range\":null,\"redirect\":1,\"rejectPrivateIp\":false,\"timeoutMs\":5000,\"trustRef\":null,\"version\":1}";
    if (ofsl::network_http::cookieJarExecute(
            execCtx, jar.handle,
            reinterpret_cast<const std::uint8_t*>(replayReq.data()), replayReq.size(),
            nullptr, 0U, reinterpret_cast<const std::uint8_t*>(wireVerifyOpts.data()), wireVerifyOpts.size(),
            outInfo.data(), outInfo.size(), &outInfoLen, outBody.data(), outBody.size(), &outBodyLen) != OFSN_OK) {
      throw std::runtime_error("cookieJarExecute 二次请求发送 HttpOnly Cookie 失败");
    }
    if (fixture.requests().back().find("final_cookie=fin2") == std::string::npos) {
      throw std::runtime_error("cookieJarExecute 未在出站 HTTP 请求携带 HttpOnly Cookie");
    }
    if (ofsl::network_http::cookieJarClear(execCtx, jar.handle) != OFSN_OK) {
      throw std::runtime_error("cookieJarClear 失败");
    }
  }
  reportCase("NET-P0-5-P1-1-COOKIE-JAR", "PASS");

  // 4. [P1-NET-2] read() 持有 lifecycleMutex_ 阻塞期间，progress() 零锁即时返回。
  reportCase("NET-P1-2-PROGRESS-LOCKFREE", "BEGIN");
  {
    DelayedResponseFixture delayed(std::chrono::milliseconds(300));
    http::HTTPOpenOptions opts;
    opts.timeoutMs = 5000;
    opts.rejectPrivateIp = false;
    const auto progressReq = fixtureRequest(delayed.port(), "/progress");
    auto ex = core.open(openContext, progressReq, opts);
    http::NetworkOperationOptionsWire op;
    op.timeoutMs = 5000;
    if (ex->write(writeContext, {}, true, op) != 0) throw std::runtime_error("progress 测试 write 失败");
    std::atomic<bool> reading{false};
    std::thread reader([&] {
      reading.store(true);
      while (!ex->read(readContext, 16, op).end) {}
    });
    while (!reading.load()) std::this_thread::yield();
    std::this_thread::sleep_for(std::chrono::milliseconds(40));
    const auto t0 = std::chrono::steady_clock::now();
    const auto p0 = ex->progress(readContext);
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - t0);
    if (elapsed > std::chrono::milliseconds(80) || p0.done) {
      throw std::runtime_error("progress() 在 read() 阻塞期间发生了锁争抢或状态错误");
    }
    reader.join();
    const auto p1 = ex->progress(readContext);
    if (!p1.done || p1.downloadedBytes != 4U) {
      throw std::runtime_error("progress() 完成后统计错误");
    }
    ex->dispose();
  }
  reportCase("NET-P1-2-PROGRESS-LOCKFREE", "PASS");

  // 5. [P1-NET-4] HTTPBodyKind::MULTIPART 真实接线 + MIME 注入防护。
  reportCase("NET-P1-4-MULTIPART-WIRE", "BEGIN");
  {
    const std::string partData = "hello-multipart";
    const std::string reqJson = "{\"body\":{\"kind\":3,\"parts\":[{\"headers\":{\"entries\":[{\"name\":\"Content-Disposition\",\"value\":\"form-data; name=\\\"file\\\"; filename=\\\"a.txt\\\"\"},{\"name\":\"Content-Type\",\"value\":\"text/plain\"}]},\"length\":\""
        + std::to_string(partData.size()) + "\",\"offset\":\"0\"}]},\"headers\":null,\"method\":\"POST\",\"url\":\"" + base + "/mp-wire\"}";
    const std::string optsJson = "{\"cookies\":null,\"decompress\":true,\"maxRedirects\":5,\"maxResponseBytes\":\"4096\",\"provider\":2,\"proxy\":null,\"range\":null,\"redirect\":1,\"rejectPrivateIp\":false,\"timeoutMs\":5000,\"trustRef\":null,\"version\":1}";
    std::vector<std::uint8_t> outInfo(8192U), outBody(4096U);
    std::uint64_t outInfoLen = 0, outBodyLen = 0;
    const auto st = ofsl::network_http::execute(
        execCtx,
        reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
        reinterpret_cast<const std::uint8_t*>(partData.data()), partData.size(),
        reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
        outInfo.data(), outInfo.size(), &outInfoLen,
        outBody.data(), outBody.size(), &outBodyLen);
    if (st != OFSN_OK) {
      throw std::runtime_error("HTTPBodyKind::MULTIPART execute 失败, status=" + std::to_string(st));
    }
    const std::string echo(reinterpret_cast<const char*>(outBody.data()), outBodyLen);
    std::string lowerEcho = echo;
    for (char& ch : lowerEcho) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    if (lowerEcho.find("content-disposition: form-data; name=\"file\"; filename=\"a.txt\"") == std::string::npos
        || lowerEcho.find("content-type: text/plain") == std::string::npos
        || echo.find("hello-multipart") == std::string::npos) {
      throw std::runtime_error("HTTPBodyKind::MULTIPART 未真正发送 multipart/form-data: " + echo);
    }

    const std::string badFields = "[{\"contentType\":\"text/plain\\r\\nX-Bad: 1\",\"data\":\"YQ\",\"filename\":\"a.txt\",\"name\":\"f\"}]";
    const std::string mpReq = "{\"body\":null,\"headers\":null,\"method\":\"POST\",\"url\":\"" + base + "/mp-bad\"}";
    if (ofsl::network_http::executeMultipart(
            execCtx, reinterpret_cast<const std::uint8_t*>(mpReq.data()), mpReq.size(),
            reinterpret_cast<const std::uint8_t*>(badFields.data()), badFields.size(),
            reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
            outInfo.data(), outInfo.size(), &outInfoLen, outBody.data(), outBody.size(), &outBodyLen) != OFSN_ERR_INVALID_ARG) {
      throw std::runtime_error("executeMultipart MIME CR/LF 注入未被拒绝");
    }
  }
  reportCase("NET-P1-4-MULTIPART-WIRE", "PASS");
}

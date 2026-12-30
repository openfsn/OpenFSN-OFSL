// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// HTTP/2 客户端端到端验收夹具：覆盖 TLS ALPN 协商、强制 H2/H1.1、h2c 先验知识、同边界并发多路复用、流式读取、重定向与 H1.1 诚实回退。
#ifndef OPENFSN_OFSL_TESTS_NETWORK_HTTP_NATIVE_HTTP2_E2E_FIXTURE_HPP_
#define OPENFSN_OFSL_TESTS_NETWORK_HTTP_NATIVE_HTTP2_E2E_FIXTURE_HPP_

#include "http_exchange_core.h"
#include "network_http_core.h"
#include "ofsn_context.h"
#include "tls_ssrf_fixture.hpp"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <map>
#include <mutex>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace ofsl::network_http::test {

inline std::string findHeaderValue(const NetworkHeadersWire& headers, std::string_view targetName) {
  for (const auto& entry : headers.entries) {
    if (entry.name == targetName) return entry.value;
  }
  return {};
}

inline std::string makeDeterministicStreamPayload(std::size_t totalBytes) {
  std::string expected(totalBytes, '\0');
  for (std::size_t i = 0U; i < totalBytes; ++i) {
    expected[i] = static_cast<char>('A' + (i % 26U));
  }
  return expected;
}

inline int runHttp2E2e(int argc, char** argv) {
  if (argc < 6) throw std::runtime_error("--http2-e2e 参数不足（需要 tlsH2Port h2cPort tlsH1Port caPath）");
  const auto tlsH2Port = static_cast<std::uint16_t>(std::stoul(argv[2]));
  const auto h2cPort = static_cast<std::uint16_t>(std::stoul(argv[3]));
  const auto tlsH1Port = static_cast<std::uint16_t>(std::stoul(argv[4]));

  std::map<std::string, std::vector<std::uint8_t>> materials;
  materials["ca"] = readHttpTlsFile(argv[5]);

  const char* perms = R"(["network.http.execute","network.http.open","network.http.read","network.http.write"])";
  ofsn_context_t* ctx = nullptr;
  if (ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(perms), std::strlen(perms), &ctx) != OFSN_OK
      || ctx == nullptr) {
    throw std::runtime_error("HTTP/2 E2E context 创建失败");
  }
  struct ContextGuard final {
    ofsn_context_t* handle = nullptr;
    ~ContextGuard() noexcept {
      if (handle != nullptr) ofsn_context_destroy(handle);
    }
  } ctxGuard{ctx};

  if (ofsn_context_set_tls_material_resolver(
          ctx, resolveHttpTlsMaterial, releaseHttpTlsMaterial, &materials) != OFSN_OK) {
    throw std::runtime_error("HTTP/2 E2E TLS resolver 注册失败");
  }

  HTTPCore core;
  const std::string tlsH2Base = "https://localhost:" + std::to_string(tlsH2Port);
  const std::string h2cBase = "http://127.0.0.1:" + std::to_string(h2cPort);
  const std::string tlsH1Base = "https://localhost:" + std::to_string(tlsH1Port);

  auto makeTlsExecuteOpts = [&](HTTPVersionPreference pref) {
    HTTPExecuteOptions opts;
    opts.connectAddress = "127.0.0.1";
    opts.sniHostname = "localhost";
    opts.trustRef = "ca";
    opts.rejectPrivateIp = false;
    opts.version = pref;
    opts.timeoutMs = 8000U;
    return opts;
  };

  auto runExecute = [&](const HTTPStreamRequest& req,
                        const HTTPExecuteOptions& opts,
                        std::string_view payload = {}) {
    auto ex = core.openForExecute(ctx, req, opts);
    std::vector<std::byte> bytes(payload.size());
    for (std::size_t i = 0U; i < payload.size(); ++i) {
      bytes[i] = static_cast<std::byte>(payload[i]);
    }
    if (ex->writeForExecute(bytes, true) != bytes.size()) {
      throw std::runtime_error("HTTP/2 E2E writeForExecute 长度不匹配");
    }
    const auto head = ex->infoForExecute();
    std::string body;
    for (;;) {
      const auto chunk = ex->readForExecute(16384U);
      body.append(reinterpret_cast<const char*>(chunk.data.data()), chunk.data.size());
      if (chunk.end) break;
    }
    ex->dispose();
    return std::pair<HTTPResponseHead, std::string>(head, std::move(body));
  };

  // 1. 强制 HTTPVersionPreference::HTTP2 请求 TLS H2 服务端返回 HTTPVersion::HTTP2（同时验证 C ABI execute JSON）。
  {
    const HTTPStreamRequest req{
        "GET", tlsH2Base + "/h2-echo",
        NetworkHeadersWire{{{"x-req-echo", "h2-forced"}}}};
    const auto [head, body] = runExecute(req, makeTlsExecuteOpts(HTTPVersionPreference::HTTP2));
    if (head.status != 200U || head.version != HTTPVersion::HTTP2 || body != "h2-tls-ok") {
      throw std::runtime_error(
          "强制 HTTP/2 请求失败 status=" + std::to_string(head.status)
          + " version=" + std::to_string(static_cast<int>(head.version)) + " body=" + body);
    }
    if (findHeaderValue(head.headers, "x-proto") != "h2"
        || findHeaderValue(head.headers, "x-server-http-version") != "2.0"
        || findHeaderValue(head.headers, "x-req-echo") != "h2-forced") {
      throw std::runtime_error("强制 HTTP/2 响应头不完整或协议版本异常");
    }

    // 经 C ABI execute 验证 JSON 元数据中的 version=2 编码链路。
    const std::string reqJson =
        "{\"body\":null,\"headers\":{\"entries\":[{\"name\":\"x-req-echo\",\"value\":\"c-abi-h2\"}]},"
        "\"method\":\"GET\",\"url\":\"" + tlsH2Base + "/h2-echo\"}";
    const std::string optsJson =
        "{\"clientCertificateRef\":null,\"clientPrivateKeyRef\":null,\"connectAddress\":\"127.0.0.1\","
        "\"cookies\":null,\"decompress\":true,\"maxRedirects\":5,\"maxResponseBytes\":\"16384\","
        "\"pinnedCertSha256Hex\":null,\"pinnedSpkiSha256Base64\":null,\"provider\":2,\"proxy\":null,"
        "\"range\":null,\"redirect\":1,\"rejectPrivateIp\":false,\"sniHostname\":\"localhost\","
        "\"timeoutMs\":8000,\"trustRef\":\"ca\",\"udsPath\":null,\"version\":3}";
    std::vector<std::uint8_t> outInfo(16384U);
    std::vector<std::uint8_t> outBody(4096U);
    std::uint64_t outInfoLen = 0U;
    std::uint64_t outBodyLen = 0U;
    const auto st = ofsl::network_http::execute(
        ctx,
        reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
        nullptr, 0U,
        reinterpret_cast<const std::uint8_t*>(optsJson.data()), optsJson.size(),
        outInfo.data(), outInfo.size(), &outInfoLen,
        outBody.data(), outBody.size(), &outBodyLen);
    const std::string infoText(reinterpret_cast<const char*>(outInfo.data()), static_cast<std::size_t>(outInfoLen));
    const std::string bodyText(reinterpret_cast<const char*>(outBody.data()), static_cast<std::size_t>(outBodyLen));
    if (st != OFSN_OK || bodyText != "h2-tls-ok" || infoText.find("\"version\":2") == std::string::npos) {
      throw std::runtime_error(
          "C ABI HTTP/2 execute 失败 status=" + std::to_string(st)
          + " info=" + infoText + " body=" + bodyText);
    }
    std::cout << "HTTP2_E2E_FORCED_TLS_PASS\n";
  }

  // 2. Auto 模式经 TLS ALPN 自动协商 HTTPVersion::HTTP2。
  {
    const HTTPStreamRequest req{
        "GET", tlsH2Base + "/h2-echo",
        NetworkHeadersWire{{{"x-req-echo", "h2-auto"}}}};
    const auto [head, body] = runExecute(req, makeTlsExecuteOpts(HTTPVersionPreference::Auto));
    if (head.status != 200U || head.version != HTTPVersion::HTTP2 || body != "h2-tls-ok"
        || findHeaderValue(head.headers, "x-server-http-version") != "2.0") {
      throw std::runtime_error(
          "Auto 模式未能经 ALPN 协商 HTTP/2 version=" + std::to_string(static_cast<int>(head.version)));
    }
    std::cout << "HTTP2_E2E_AUTO_ALPN_PASS\n";
  }

  // 3. 强制 HTTP1_1 请求同一支持 H2+H1 的 TLS 服务端，必须稳定返回 HTTPVersion::HTTP1_1。
  {
    const HTTPStreamRequest req{
        "GET", tlsH2Base + "/h2-echo",
        NetworkHeadersWire{{{"x-req-echo", "h1-forced"}}}};
    const auto [head, body] = runExecute(req, makeTlsExecuteOpts(HTTPVersionPreference::HTTP1_1));
    if (head.status != 200U || head.version != HTTPVersion::HTTP1_1 || body != "h1-tls-ok"
        || findHeaderValue(head.headers, "x-server-http-version") != "1.1") {
      throw std::runtime_error(
          "强制 HTTP/1.1 协议漂移 version=" + std::to_string(static_cast<int>(head.version)) + " body=" + body);
    }
    std::cout << "HTTP2_E2E_FORCED_H1_PASS\n";
  }

  // 4. 明文 http:// 搭配 HTTPVersionPreference::HTTP2 走 h2c 先验知识。
  {
    HTTPExecuteOptions h2cOpts;
    h2cOpts.rejectPrivateIp = false;
    h2cOpts.version = HTTPVersionPreference::HTTP2;
    h2cOpts.timeoutMs = 8000U;
    const auto [head, body] = runExecute({"GET", h2cBase + "/h2c", std::nullopt}, h2cOpts);
    if (head.status != 200U || head.version != HTTPVersion::HTTP2 || body != "h2c-prior-ok"
        || findHeaderValue(head.headers, "x-proto") != "h2c") {
      throw std::runtime_error(
          "明文 h2c 先验知识请求失败 version=" + std::to_string(static_cast<int>(head.version)) + " body=" + body);
    }
    std::cout << "HTTP2_E2E_H2C_PRIOR_PASS\n";
  }

  // 5. 同安全边界 4 路并发请求验证真实 HTTP/2 多路复用（共享单条 TLS/H2 session、不同 stream id）。
  {
    constexpr std::size_t kConcurrency = 4U;
    std::vector<std::string> sessionIds(kConcurrency);
    std::vector<std::string> streamIds(kConcurrency);
    std::vector<std::string> errors(kConcurrency);
    std::vector<std::thread> workers;
    workers.reserve(kConcurrency);
    for (std::size_t i = 0U; i < kConcurrency; ++i) {
      workers.emplace_back([&, i]() {
        try {
          const HTTPStreamRequest req{
              "GET", tlsH2Base + "/h2-slow?id=" + std::to_string(i), std::nullopt};
          const auto [head, body] = runExecute(req, makeTlsExecuteOpts(HTTPVersionPreference::HTTP2));
          if (head.status != 200U || head.version != HTTPVersion::HTTP2
              || body != ("slow-" + std::to_string(i))) {
            errors[i] = "并发 H2 响应异常 status=" + std::to_string(head.status)
                + " version=" + std::to_string(static_cast<int>(head.version)) + " body=" + body;
            return;
          }
          sessionIds[i] = findHeaderValue(head.headers, "x-session-id");
          streamIds[i] = findHeaderValue(head.headers, "x-stream-id");
        } catch (const std::exception& err) {
          errors[i] = err.what();
        }
      });
    }
    for (auto& worker : workers) worker.join();
    for (std::size_t i = 0U; i < kConcurrency; ++i) {
      if (!errors[i].empty()) throw std::runtime_error("并发多路复用失败[" + std::to_string(i) + "]: " + errors[i]);
      if (sessionIds[i].empty() || streamIds[i].empty()) {
        throw std::runtime_error("并发多路复用缺少 session/stream 观测头");
      }
    }
    const std::set<std::string> uniqueSessions(sessionIds.begin(), sessionIds.end());
    const std::set<std::string> uniqueStreams(streamIds.begin(), streamIds.end());
    if (uniqueSessions.size() != 1U || uniqueStreams.size() != kConcurrency) {
      throw std::runtime_error(
          "同安全边界并发请求未完成单连接 HTTP/2 多路复用: sessions="
          + std::to_string(uniqueSessions.size()) + " streams=" + std::to_string(uniqueStreams.size()));
    }
    std::cout << "HTTP2_E2E_MULTIPLEX_PASS session=" << *uniqueSessions.begin()
              << " streams=" << uniqueStreams.size() << "\n";
  }

  // 6. HTTP/2 流式读取、响应头完整性与 POST 上传回显验证。
  {
    constexpr std::size_t kStreamBytes = 128U * 1024U;
    HTTPOpenOptions streamOpts;
    streamOpts.connectAddress = "127.0.0.1";
    streamOpts.sniHostname = "localhost";
    streamOpts.trustRef = "ca";
    streamOpts.rejectPrivateIp = false;
    streamOpts.version = HTTPVersionPreference::HTTP2;
    streamOpts.maxChunkBytes = 16384U;
    streamOpts.timeoutMs = 8000U;
    auto exchange = core.open(ctx, {"GET", tlsH2Base + "/h2-stream", std::nullopt}, streamOpts);
    NetworkOperationOptionsWire op{};
    op.timeoutMs = 8000U;
    if (exchange->write(ctx, {}, true, op) != 0U) {
      throw std::runtime_error("HTTP/2 流式 GET write 异常");
    }
    const auto head = exchange->info(ctx);
    if (head.status != 200U || head.version != HTTPVersion::HTTP2
        || findHeaderValue(head.headers, "x-stream-chunks") != "4"
        || findHeaderValue(head.headers, "x-custom-integrity") != "ofsl-h2-stream") {
      throw std::runtime_error("HTTP/2 流式响应头不完整或版本异常");
    }
    std::string received;
    received.reserve(kStreamBytes);
    std::size_t readCalls = 0U;
    for (;;) {
      const auto chunk = exchange->read(ctx, 4096U, op);
      ++readCalls;
      received.append(reinterpret_cast<const char*>(chunk.data.data()), chunk.data.size());
      if (chunk.end) break;
    }
    exchange->dispose();
    const auto expected = makeDeterministicStreamPayload(kStreamBytes);
    if (readCalls < 2U || received != expected) {
      throw std::runtime_error(
          "HTTP/2 流式响应字节不完整 readCalls=" + std::to_string(readCalls)
          + " received=" + std::to_string(received.size()));
    }

    const std::string uploadPayload = makeDeterministicStreamPayload(64U * 1024U);
    const HTTPStreamRequest postReq{
        "POST", tlsH2Base + "/h2-post",
        NetworkHeadersWire{{{"x-upload-tag", "h2-post-64k"}}}};
    const auto [postHead, postBody] = runExecute(
        postReq, makeTlsExecuteOpts(HTTPVersionPreference::HTTP2), uploadPayload);
    if (postHead.status != 200U || postHead.version != HTTPVersion::HTTP2
        || findHeaderValue(postHead.headers, "x-upload-tag") != "h2-post-64k"
        || postBody != uploadPayload) {
      throw std::runtime_error("HTTP/2 POST 64KiB 回显校验失败");
    }
    std::cout << "HTTP2_E2E_STREAM_AND_POST_PASS readCalls=" << readCalls << "\n";
  }

  // 7. HTTP/2 Follow 重定向验证：保持 H2 协议并隔离中间 3xx 响应头与正文。
  {
    auto opts = makeTlsExecuteOpts(HTTPVersionPreference::HTTP2);
    opts.redirect = HTTPRedirectMode::Follow;
    opts.maxRedirects = std::uint16_t{3};
    const auto [head, body] = runExecute({"GET", tlsH2Base + "/h2-redirect", std::nullopt}, opts);
    if (head.status != 200U || head.version != HTTPVersion::HTTP2 || body != "h2-redirect-final"
        || !findHeaderValue(head.headers, "x-hop").empty()
        || findHeaderValue(head.headers, "x-final") != "h2-yes") {
      throw std::runtime_error(
          "HTTP/2 重定向校验失败 status=" + std::to_string(head.status)
          + " version=" + std::to_string(static_cast<int>(head.version)) + " body=" + body);
    }
    std::cout << "HTTP2_E2E_REDIRECT_PASS\n";
  }

  // 8. 偏好 HTTPVersionPreference::HTTP2 访问纯 HTTP/1.1 TLS 服务端时，诚实协商回退并报告 HTTP1_1。
  {
    const auto [head, body] = runExecute(
        {"GET", tlsH1Base + "/h1-only", std::nullopt},
        makeTlsExecuteOpts(HTTPVersionPreference::HTTP2));
    if (head.status != 200U || head.version != HTTPVersion::HTTP1_1 || body != "h1-only-ok") {
      throw std::runtime_error(
          "HTTP/2 偏好回退 HTTP/1.1 语义异常 version="
          + std::to_string(static_cast<int>(head.version)) + " body=" + body);
    }
    std::cout << "HTTP2_E2E_FALLBACK_H1_HONEST_PASS\n";
  }

  // 9. 非法 HTTPVersionPreference 枚举值必须被 Core 明确拒绝。
  {
    HTTPOpenOptions badVer;
    badVer.version = static_cast<HTTPVersionPreference>(99);
    bool rejected = false;
    try {
      (void)core.normalizeOptions(badVer);
    } catch (const std::invalid_argument&) {
      rejected = true;
    }
    if (!rejected) throw std::runtime_error("非法 HTTPVersionPreference(99) 未被 normalizeOptions 拒绝");
  }

  std::cout << "NETWORK_HTTP2_NATIVE_E2E_GREEN\n";
  return 0;
}

}  // namespace ofsl::network_http::test

#endif  // OPENFSN_OFSL_TESTS_NETWORK_HTTP_NATIVE_HTTP2_E2E_FIXTURE_HPP_

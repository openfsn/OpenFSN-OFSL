// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// network_http Wave 2 安全负向与边界验收夹具（FIX-01/FIX-06/FIX-15）。
#pragma once

#include "../../runtime/native/functionalAuthority.hpp"
#include "ofsn_authority.h"

#include <chrono>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace ofsl::network_http::test {

inline ofsn_context_t* createManagedVerifiedHttpContext(
    ofsl::test::Token& outAuthority,
    ofsl::test::Token& outOwner,
    std::uint64_t& outGrantGen) {
  std::uint64_t len = 0U;
  if (ofsl::test::bindFunctionalAuthority(outAuthority.data(), outAuthority.size(), &len) != OFSN_OK
      || len != outAuthority.size()) {
    throw std::runtime_error("HTTP 受管 test authority 绑定失败");
  }
  const std::string subject = "wave2-http-miniapp";
  const std::string domain = "network";
  if (ofsn_resource_owner_create_v1(
          outAuthority.data(), outAuthority.size(),
          subject.data(), subject.size(),
          domain.data(), domain.size(),
          16U, outOwner.data(), outOwner.size(), &len) != OFSN_OK
      || len != outOwner.size()) {
    throw std::runtime_error("HTTP 受管 owner 创建失败");
  }
  const std::string uri = "datafile://app/net";
  const std::string scopes = "[\"network.http.open\",\"network.http.execute\"]";
  const auto expiry = ofsl::test::nowMs() + 120000ULL;
  std::array<std::uint8_t, 64> grant{};
  std::uint64_t grantLen = 0U;
  if (ofsn_grant_issue_v1(
          outAuthority.data(), outAuthority.size(),
          outOwner.data(), outOwner.size(),
          uri.data(), uri.size(),
          OFSN_GRANT_SCOPE_SUBTREE,
          reinterpret_cast<const std::uint8_t*>(scopes.data()), scopes.size(),
          expiry, grant.data(), grant.size(), &grantLen, &outGrantGen) != OFSN_OK) {
    throw std::runtime_error("HTTP 受管 grant 签发失败");
  }
  ofsn_context_t* ctx = nullptr;
  if (ofsn_verified_context_bind_v1(
          outAuthority.data(), outAuthority.size(),
          outOwner.data(), outOwner.size(),
          grant.data(), grantLen, outGrantGen, &ctx) != OFSN_OK
      || ctx == nullptr) {
    throw std::runtime_error("HTTP 受管 verified context 绑定失败");
  }
  return ctx;
}

inline void verifyHttpWave2Fix01Ssrf(
    ofsl::network_http::HTTPCore& core,
    const ofsn_context_t* openContext) {
  // 1. FIX-01 默认拒绝（未传 rejectPrivateIp）拦截私网、环回、NAT64、6to4 与 Teredo。
  const char* blockedUrls[] = {
      "http://127.0.0.1:80/",
      "http://169.254.169.254/latest/meta-data/",
      "http://0.0.0.0:80/",
      "http://[::1]:80/",
      "http://[::ffff:127.0.0.1]:80/",
      "http://[64:ff9b::7f00:1]:80/",
      "http://[2001::1]:80/",
      "http://[2002:7f00:1::1]:80/",
  };
  for (const char* url : blockedUrls) {
    ofsl::network_http::HTTPOpenOptions defOpts{};
    defOpts.timeoutMs = 1500U;
    bool rejected = false;
    try {
      (void)core.open(openContext, {"GET", url, std::nullopt}, defOpts);
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error(std::string("FIX-01 HTTP 默认 SSRF 返回非 PERMISSION_DENIED: ") + url);
      }
      rejected = true;
    }
    if (!rejected) {
      throw std::runtime_error(std::string("FIX-01 HTTP 默认 SSRF 未拦截: ") + url);
    }
  }

  // 2. 受管/MiniApp 上下文显式尝试 rejectPrivateIp=false 必须被拒绝。
  ofsl::test::Token auth{};
  ofsl::test::Token owner{};
  std::uint64_t gen = 0U;
  ofsn_context_t* managedCtx = createManagedVerifiedHttpContext(auth, owner, gen);
  try {
    ofsl::network_http::HTTPOpenOptions bypassOpts{};
    bypassOpts.rejectPrivateIp = false;
    bypassOpts.timeoutMs = 1500U;
    bool blocked = false;
    try {
      (void)core.open(managedCtx, {"GET", "http://127.0.0.1:80/", std::nullopt}, bypassOpts);
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() == OFSN_ERR_PERMISSION_DENIED) blocked = true;
    }
    if (!blocked) {
      throw std::runtime_error("FIX-01 HTTP 受管上下文允许了 rejectPrivateIp=false");
    }
  } catch (...) {
    (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &managedCtx);
    (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
    (void)ofsn_host_authority_shutdown_v1(auth.data(), auth.size());
    throw;
  }
  (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &managedCtx);
  (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
  (void)ofsn_host_authority_shutdown_v1(auth.data(), auth.size());
  std::cout << "HTTP_WAVE2_FIX01_SSRF_GREEN\n";
}

inline void verifyHttpWave2Fix06Handles(
    const ofsn_context_t* openContext,
    const ofsn_context_t* writeContext,
    std::uint16_t loopbackPort) {
  // 1. CookieJar double-dispose + ABA 句柄复用拦截。
  ofsn_http_cookie_jar_t* jar1 = nullptr;
  if (ofsl::network_http::cookieJarCreate(openContext, &jar1) != OFSN_OK || jar1 == nullptr) {
    throw std::runtime_error("FIX-06 cookieJarCreate jar1 失败");
  }
  if (ofsl::network_http::cookieJarDispose(jar1) != OFSN_OK) {
    throw std::runtime_error("FIX-06 cookieJarDispose 首次释放失败");
  }
  if (ofsl::network_http::cookieJarDispose(jar1) != OFSN_ERR_NOT_INITIALIZED) {
    throw std::runtime_error("FIX-06 cookieJarDispose 二次释放未返回 NOT_INITIALIZED");
  }
  ofsn_http_cookie_jar_t* jar2 = nullptr;
  if (ofsl::network_http::cookieJarCreate(openContext, &jar2) != OFSN_OK || jar2 == nullptr) {
    throw std::runtime_error("FIX-06 cookieJarCreate jar2 失败");
  }
  const std::string cookieJson =
      "{\"domain\":null,\"expiresEpochMs\":null,\"httpOnly\":false,"
      "\"name\":\"k\",\"path\":\"/\",\"sameSite\":null,\"secure\":false,\"value\":\"v\"}";
  const std::string url = "https://app.example.com/";
  if (ofsl::network_http::cookieJarSet(
          writeContext, jar1, url.c_str(), url.size(),
          reinterpret_cast<const std::uint8_t*>(cookieJson.data()), cookieJson.size())
      != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsl::network_http::cookieJarDispose(jar2);
    throw std::runtime_error("FIX-06 CookieJar ABA 旧句柄未被拦截");
  }
  if (ofsl::network_http::cookieJarDispose(jar1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsl::network_http::cookieJarDispose(jar2);
    throw std::runtime_error("FIX-06 CookieJar ABA dispose 旧句柄影响新槽位");
  }
  if (ofsl::network_http::cookieJarSet(
          writeContext, jar2, url.c_str(), url.size(),
          reinterpret_cast<const std::uint8_t*>(cookieJson.data()), cookieJson.size())
      != OFSN_OK) {
    (void)ofsl::network_http::cookieJarDispose(jar2);
    throw std::runtime_error("FIX-06 CookieJar 新句柄功能受损");
  }
  (void)ofsl::network_http::cookieJarDispose(jar2);

  // 2. HTTPExchange double-dispose + ABA 句柄复用拦截。
  const std::string reqJson =
      "{\"headers\":{\"entries\":[]},\"method\":\"GET\",\"url\":\"http://127.0.0.1:"
      + std::to_string(loopbackPort) + "/aba\"}";
  const std::string optJson =
      "{\"cancelId\":null,\"cookies\":null,\"decompress\":null,\"maxBufferedBytes\":null,"
      "\"maxChunkBytes\":null,\"maxRedirects\":null,\"provider\":null,\"proxy\":null,"
      "\"range\":null,\"redirect\":null,\"rejectPrivateIp\":false,\"timeoutMs\":1500,"
      "\"trustRef\":null,\"version\":null}";
  ofsn_http_exchange_t* ex1 = nullptr;
  if (ofsl::network_http::open(
          openContext,
          reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
          reinterpret_cast<const std::uint8_t*>(optJson.data()), optJson.size(),
          &ex1) != OFSN_OK || ex1 == nullptr) {
    throw std::runtime_error("FIX-06 HTTP exchange ex1 创建失败");
  }
  if (ofsl::network_http::dispose(ex1) != OFSN_OK
      || ofsl::network_http::dispose(ex1) != OFSN_ERR_NOT_INITIALIZED) {
    throw std::runtime_error("FIX-06 HTTP exchange double-dispose 未拦截");
  }
  ofsn_http_exchange_t* ex2 = nullptr;
  if (ofsl::network_http::open(
          openContext,
          reinterpret_cast<const std::uint8_t*>(reqJson.data()), reqJson.size(),
          reinterpret_cast<const std::uint8_t*>(optJson.data()), optJson.size(),
          &ex2) != OFSN_OK || ex2 == nullptr) {
    throw std::runtime_error("FIX-06 HTTP exchange ex2 创建失败");
  }
  if (ofsl::network_http::dispose(ex1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsl::network_http::dispose(ex2);
    throw std::runtime_error("FIX-06 HTTP exchange ABA 旧句柄未拦截");
  }
  if (ofsl::network_http::dispose(ex2) != OFSN_OK) {
    throw std::runtime_error("FIX-06 HTTP exchange ex2 释放失败");
  }
  std::cout << "HTTP_WAVE2_FIX06_HANDLES_GREEN\n";
}

inline void verifyHttpWave2Fix15PslAndHttpOnly(
    const ofsn_context_t* openContext,
    const ofsn_context_t* readContext,
    const ofsn_context_t* writeContext) {
  ofsn_http_cookie_jar_t* jar = nullptr;
  if (ofsl::network_http::cookieJarCreate(openContext, &jar) != OFSN_OK || jar == nullptr) {
    throw std::runtime_error("FIX-15 cookieJarCreate 失败");
  }
  struct JarGuard final {
    ofsn_http_cookie_jar_t* h;
    ~JarGuard() noexcept { if (h != nullptr) (void)ofsl::network_http::cookieJarDispose(h); }
  } guard{jar};

  struct PslCase {
    const char* url;
    const char* domain;
    bool expectedAccept;
  };
  const PslCase cases[] = {
      {"https://sub.example.co.uk/", "co.uk", false},
      {"https://sub.example.com.cn/", "com.cn", false},
      {"https://sub.gov.cn/", "gov.cn", false},
      {"https://user.github.io/", "github.io", false},
      {"https://user.github.io/", "user.github.io", true},
      {"https://raw.githubusercontent.com/", "githubusercontent.com", false},
      {"https://app.pages.dev/", "pages.dev", false},
      {"https://app.workers.dev/", "workers.dev", false},
      {"https://app.vercel.app/", "vercel.app", false},
      {"https://app.netlify.app/", "netlify.app", false},
      {"https://app.herokuapp.com/", "herokuapp.com", false},
      {"https://bucket.s3.amazonaws.com/", "s3.amazonaws.com", false},
      {"https://bucket.s3.amazonaws.com/", "bucket.s3.amazonaws.com", true},
      {"https://lb.elb.amazonaws.com/", "elb.amazonaws.com", false},
      {"https://d111.cloudfront.net/", "cloudfront.net", false},
      {"https://demo.appspot.com/", "appspot.com", false},
      {"https://site.azurewebsites.net/", "azurewebsites.net", false},
      {"https://school.k12.ca.us/", "k12.ca.us", false},
      {"https://sub.foo.ck/", "foo.ck", false},
      {"https://www.ck/", "www.ck", true},
      {"https://sub.ward.kawasaki.jp/", "ward.kawasaki.jp", false},
      {"https://city.kawasaki.jp/", "city.kawasaki.jp", true},
  };
  for (const auto& tc : cases) {
    const std::string c = std::string("{\"domain\":\"") + tc.domain
        + "\",\"expiresEpochMs\":null,\"httpOnly\":false,"
          "\"name\":\"psl\",\"path\":\"/\",\"sameSite\":2,\"secure\":true,\"value\":\"v\"}";
    const auto st = ofsl::network_http::cookieJarSet(
        writeContext, jar, tc.url, std::strlen(tc.url),
        reinterpret_cast<const std::uint8_t*>(c.data()), c.size());
    if ((st == OFSN_OK) != tc.expectedAccept) {
      throw std::runtime_error(
          std::string("FIX-15 PSL 判定不符合预期 domain=") + tc.domain
          + " status=" + std::to_string(st));
    }
  }

  // 验证 HttpOnly Cookie 存入后不经 cookieJarList() 向脚本侧暴露。
  const std::string origin = "https://secure.example.com/";
  const std::string secretCookie =
      "{\"domain\":null,\"expiresEpochMs\":null,\"httpOnly\":true,"
      "\"name\":\"sess_secret\",\"path\":\"/\",\"sameSite\":3,\"secure\":true,\"value\":\"hidden\"}";
  const std::string publicCookie =
      "{\"domain\":null,\"expiresEpochMs\":null,\"httpOnly\":false,"
      "\"name\":\"ui_theme\",\"path\":\"/\",\"sameSite\":2,\"secure\":true,\"value\":\"dark\"}";
  if (ofsl::network_http::cookieJarSet(
          writeContext, jar, origin.c_str(), origin.size(),
          reinterpret_cast<const std::uint8_t*>(secretCookie.data()), secretCookie.size()) != OFSN_OK
      || ofsl::network_http::cookieJarSet(
          writeContext, jar, origin.c_str(), origin.size(),
          reinterpret_cast<const std::uint8_t*>(publicCookie.data()), publicCookie.size()) != OFSN_OK) {
    throw std::runtime_error("FIX-15 cookieJarSet 写入测试 Cookie 失败");
  }
  std::vector<std::uint8_t> outBuf(4096U);
  std::uint64_t outLen = 0U;
  if (ofsl::network_http::cookieJarList(
          readContext, jar, origin.c_str(), origin.size(),
          outBuf.data(), outBuf.size(), &outLen) != OFSN_OK) {
    throw std::runtime_error("FIX-15 cookieJarList 失败");
  }
  const std::string listed(reinterpret_cast<const char*>(outBuf.data()), outLen);
  if (listed.find("ui_theme") == std::string::npos
      || listed.find("sess_secret") != std::string::npos) {
    throw std::runtime_error("FIX-15 cookieJarList 泄漏了 HttpOnly Cookie: " + listed);
  }
  std::cout << "HTTP_WAVE2_FIX15_PSL_HTTPONLY_GREEN\n";
}

inline void runHttpSecurityWave2Checks(
    ofsl::network_http::HTTPCore& core,
    const ofsn_context_t* openContext,
    const ofsn_context_t* readContext,
    const ofsn_context_t* writeContext,
    std::uint16_t loopbackPort) {
  verifyHttpWave2Fix01Ssrf(core, openContext);
  verifyHttpWave2Fix06Handles(openContext, writeContext, loopbackPort);
  verifyHttpWave2Fix15PslAndHttpOnly(openContext, readContext, writeContext);
}

}  // namespace ofsl::network_http::test

// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
#ifndef OPENFSN_OFSL_TESTS_NETWORK_HTTP_NATIVE_TLS_SSRF_FIXTURE_HPP_
#define OPENFSN_OFSL_TESTS_NETWORK_HTTP_NATIVE_TLS_SSRF_FIXTURE_HPP_

#include "http_exchange_core.h"
#include "network_http_core.h"
#include "ofsn_context.h"

#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>

namespace ofsl::network_http::test {

inline ofsn_status_t resolveHttpTlsMaterial(
    void* userData,
    const char* ref,
    std::uint64_t refLen,
    std::uint32_t,
    std::uint64_t maxBytes,
    const std::uint8_t** outBytes,
    std::uint64_t* outLen,
    void** outToken) noexcept {
  if (userData == nullptr || ref == nullptr || outBytes == nullptr || outLen == nullptr || outToken == nullptr) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto* mapPtr = static_cast<const std::map<std::string, std::vector<std::uint8_t>>*>(userData);
  const auto it = mapPtr->find(std::string(ref, static_cast<std::size_t>(refLen)));
  if (it == mapPtr->end()) return OFSN_ERR_INVALID_ARG;
  if (it->second.size() > maxBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outBytes = it->second.data();
  *outLen = static_cast<std::uint64_t>(it->second.size());
  *outToken = const_cast<void*>(static_cast<const void*>(it->second.data()));
  return OFSN_OK;
}

inline void releaseHttpTlsMaterial(void*, void*) noexcept {}

inline std::vector<std::uint8_t> readHttpTlsFile(const char* path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) throw std::runtime_error(std::string("读取测试证书失败: ") + path);
  return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

inline int runTlsSsrf(int argc, char** argv) {
  if (argc < 8) throw std::runtime_error("--tls-ssrf 参数不足");
  const auto httpsPort = static_cast<std::uint16_t>(std::stoul(argv[2]));
  std::map<std::string, std::vector<std::uint8_t>> materials;
  materials["ca"] = readHttpTlsFile(argv[3]);
  materials["client-cert"] = readHttpTlsFile(argv[4]);
  materials["client-key"] = readHttpTlsFile(argv[5]);
  const std::string serverCertHex = argv[6];
  const std::string serverSpkiB64 = argv[7];

  const char* perms = R"(["network.http.execute","network.http.open","network.http.read","network.http.write"])";
  ofsn_context_t* ctx = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(perms), std::strlen(perms), &ctx) != OFSN_OK) {
    throw std::runtime_error("HTTP context 创建失败");
  }
  if (ofsn_context_set_tls_material_resolver(
          ctx, resolveHttpTlsMaterial, releaseHttpTlsMaterial, &materials) != OFSN_OK) {
    ofsn_context_destroy(ctx);
    throw std::runtime_error("HTTP TLS resolver 注册失败");
  }

  HTTPCore core;
  const std::string url = "https://localhost:" + std::to_string(httpsPort) + "/v217";

  // 1. SSRF 拦截环回地址
  {
    HTTPExecuteOptions opts;
    opts.rejectPrivateIp = true;
    opts.connectAddress = "127.0.0.1";
    opts.sniHostname = "localhost";
    opts.trustRef = "ca";
    opts.clientCertificateRef = "client-cert";
    opts.clientPrivateKeyRef = "client-key";
    opts.timeoutMs = 3000U;
    bool rejected = false;
    try {
      auto ex = core.openForExecute(ctx, {"GET", url, std::nullopt}, opts);
      (void)ex->writeForExecute({}, true);
      (void)ex->infoForExecute();
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() != OFSN_ERR_PERMISSION_DENIED) throw;
      rejected = true;
    }
    if (!rejected) throw std::runtime_error("HTTP SSRF rejectPrivateIp 未拦截 127.0.0.1");
  }

  // 2. AWS-LC HTTPS + mTLS + connectAddress/sniHostname + DER/SPKI 双 Pin 正例
  {
    HTTPExecuteOptions opts;
    opts.connectAddress = "127.0.0.1";
    opts.sniHostname = "localhost";
    opts.trustRef = "ca";
    opts.clientCertificateRef = "client-cert";
    opts.clientPrivateKeyRef = "client-key";
    opts.pinnedCertSha256Hex = serverCertHex;
    opts.pinnedSpkiSha256Base64 = serverSpkiB64;
    opts.rejectPrivateIp = false;
    opts.timeoutMs = 5000U;
    auto ex = core.openForExecute(ctx, {"GET", url, std::nullopt}, opts);
    (void)ex->writeForExecute({}, true);
    const auto head = ex->infoForExecute();
    if (head.status != 200U) throw std::runtime_error("HTTP mTLS 返回非 200 状态");
    std::string body;
    for (;;) {
      const auto chunk = ex->readForExecute(4096U);
      for (const auto b : chunk.data) body.push_back(static_cast<char>(b));
      if (chunk.end) break;
    }
    if (body != "http-mtls-ok") throw std::runtime_error("HTTP mTLS 响应体不匹配: " + body);
    ex->dispose();
  }

  // 3. SPKI Pin 错配负例
  {
    HTTPExecuteOptions opts;
    opts.connectAddress = "127.0.0.1";
    opts.sniHostname = "localhost";
    opts.trustRef = "ca";
    opts.clientCertificateRef = "client-cert";
    opts.clientPrivateKeyRef = "client-key";
    opts.pinnedSpkiSha256Base64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    opts.rejectPrivateIp = false;
    opts.timeoutMs = 5000U;
    bool rejected = false;
    try {
      auto ex = core.openForExecute(ctx, {"GET", url, std::nullopt}, opts);
      (void)ex->writeForExecute({}, true);
      (void)ex->infoForExecute();
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() != OFSN_ERR_PERMISSION_DENIED) throw;
      rejected = true;
    }
    if (!rejected) throw std::runtime_error("HTTP SPKI Pin 错配未拒绝");
  }

  // 4. 非法 sniHostname 注入与 IPv6 文档/6to4 保留段 SSRF 拦截
  {
    HTTPExecuteOptions badSni;
    badSni.sniHostname = "attacker@evil.com";
    badSni.timeoutMs = 2000U;
    bool rejected = false;
    try {
      (void)core.openForExecute(ctx, {"GET", url, std::nullopt}, badSni);
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() != OFSN_ERR_INVALID_ARG) throw;
      rejected = true;
    }
    if (!rejected) throw std::runtime_error("HTTP 非法 sniHostname 未拒绝");
  }
  for (const char* v6Reserved : {"2001:db8::1", "2002:7f00:1::1"}) {
    HTTPExecuteOptions ssrfV6;
    ssrfV6.rejectPrivateIp = true;
    ssrfV6.connectAddress = v6Reserved;
    ssrfV6.sniHostname = "localhost";
    ssrfV6.trustRef = "ca";
    ssrfV6.clientCertificateRef = "client-cert";
    ssrfV6.clientPrivateKeyRef = "client-key";
    ssrfV6.timeoutMs = 2000U;
    bool rejected = false;
    try {
      auto ex = core.openForExecute(ctx, {"GET", url, std::nullopt}, ssrfV6);
      (void)ex->writeForExecute({}, true);
      (void)ex->infoForExecute();
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() != OFSN_ERR_PERMISSION_DENIED) throw;
      rejected = true;
    }
    if (!rejected) throw std::runtime_error(std::string("HTTP IPv6 SSRF 未拦截: ") + v6Reserved);
  }

  ofsn_context_destroy(ctx);
  std::cout << "NETWORK_HTTP_V217_TLS_SSRF_GREEN\n";
  return 0;
}

}  // namespace ofsl::network_http::test

#endif

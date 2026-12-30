// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// network_websocket Wave 2 安全负向与边界验收夹具（FIX-01/FIX-06）。
#pragma once

#include "../../runtime/native/functionalAuthority.hpp"
#include "ofsn_authority.h"

#include <array>
#include <iostream>
#include <stdexcept>
#include <string>

namespace ofsl::network_websocket::test {

inline void verifyWebSocketWave2Security(
    ofsl::network_websocket::WebSocketCore& core,
    const ofsn_context_t* allowedContext,
    std::uint16_t loopbackPort) {
  // 1. FIX-01：WebSocket 默认态（未设 rejectPrivateIp）必须拦截私网/环回/NAT64/6to4/Teredo。
  const char* blockedUrls[] = {
      "ws://127.0.0.1:80/",
      "ws://169.254.169.254/",
      "ws://0.0.0.0/",
      "ws://[::1]/",
      "ws://[::ffff:127.0.0.1]/",
      "ws://[64:ff9b::7f00:1]/",
      "ws://[2001::1]/",
      "ws://[2002:7f00:1::1]/",
  };
  for (const char* url : blockedUrls) {
    ofsl::network_websocket::WebSocketConnectOptions defOpts{};
    defOpts.timeoutMs = 1500U;
    bool rejected = false;
    try {
      (void)core.connect(allowedContext, url, defOpts);
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error(std::string("FIX-01 WS 默认 SSRF 返回非 PERMISSION_DENIED: ") + url);
      }
      rejected = true;
    }
    if (!rejected) {
      throw std::runtime_error(std::string("FIX-01 WS 默认 SSRF 未拦截: ") + url);
    }
  }

  // 2. FIX-01：受管/MiniApp 上下文禁止显式关闭 rejectPrivateIp。
  ofsl::test::Token auth{};
  ofsl::test::Token owner{};
  std::uint64_t len = 0U;
  if (ofsl::test::bindFunctionalAuthority(auth.data(), auth.size(), &len) != OFSN_OK) {
    throw std::runtime_error("WS 受管 authority 绑定失败");
  }
  const std::string subj = "wave2-ws-miniapp";
  const std::string dom = "network";
  if (ofsn_resource_owner_create_v1(
          auth.data(), auth.size(), subj.data(), subj.size(), dom.data(), dom.size(),
          16U, owner.data(), owner.size(), &len) != OFSN_OK) {
    throw std::runtime_error("WS 受管 owner 创建失败");
  }
  const std::string uri = "datafile://app/ws";
  const std::string scopes = "[\"network.websocket.connect\"]";
  std::array<std::uint8_t, 64> grant{};
  std::uint64_t grantLen = 0U;
  std::uint64_t gen = 0U;
  if (ofsn_grant_issue_v1(
          auth.data(), auth.size(), owner.data(), owner.size(), uri.data(), uri.size(),
          OFSN_GRANT_SCOPE_SUBTREE, reinterpret_cast<const std::uint8_t*>(scopes.data()), scopes.size(),
          ofsl::test::nowMs() + 120000ULL, grant.data(), grant.size(), &grantLen, &gen) != OFSN_OK) {
    throw std::runtime_error("WS 受管 grant 签发失败");
  }
  ofsn_context_t* managedCtx = nullptr;
  if (ofsn_verified_context_bind_v1(
          auth.data(), auth.size(), owner.data(), owner.size(),
          grant.data(), grantLen, gen, &managedCtx) != OFSN_OK || managedCtx == nullptr) {
    throw std::runtime_error("WS 受管 verified context 绑定失败");
  }
  try {
    ofsl::network_websocket::WebSocketConnectOptions bypass{};
    bypass.rejectPrivateIp = false;
    bypass.timeoutMs = 1500U;
    bool rejected = false;
    try {
      (void)core.connect(
          managedCtx, "ws://127.0.0.1:" + std::to_string(loopbackPort) + "/idle", bypass);
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() == OFSN_ERR_PERMISSION_DENIED) rejected = true;
    }
    if (!rejected) throw std::runtime_error("FIX-01 WS 受管上下文允许了 rejectPrivateIp=false");
  } catch (...) {
    (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &managedCtx);
    (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
    (void)ofsn_host_authority_shutdown_v1(auth.data(), auth.size());
    throw;
  }
  (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &managedCtx);
  (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
  (void)ofsn_host_authority_shutdown_v1(auth.data(), auth.size());

  // 3. FIX-06：WebSocket C ABI double-dispose 与 ABA 复用拦截。
  const std::string wsUrl = "ws://127.0.0.1:" + std::to_string(loopbackPort) + "/idle";
  const std::string optJson =
      "{\"headers\":null,\"maxMessageBytes\":null,\"provider\":null,"
      "\"rejectPrivateIp\":false,\"subprotocols\":[],\"timeoutMs\":2000,\"trustRef\":null}";
  ofsn_websocket_connection_t* c1 = nullptr;
  if (ofsl::network_websocket::connect(
          allowedContext, wsUrl.c_str(), wsUrl.size(),
          reinterpret_cast<const std::uint8_t*>(optJson.data()), optJson.size(),
          &c1) != OFSN_OK || c1 == nullptr) {
    throw std::runtime_error("FIX-06 WS c1 connect 失败");
  }
  if (ofsl::network_websocket::dispose(c1) != OFSN_OK
      || ofsl::network_websocket::dispose(c1) != OFSN_ERR_NOT_INITIALIZED) {
    throw std::runtime_error("FIX-06 WS double-dispose 未返回 NOT_INITIALIZED");
  }
  ofsn_websocket_connection_t* c2 = nullptr;
  if (ofsl::network_websocket::connect(
          allowedContext, wsUrl.c_str(), wsUrl.size(),
          reinterpret_cast<const std::uint8_t*>(optJson.data()), optJson.size(),
          &c2) != OFSN_OK || c2 == nullptr) {
    throw std::runtime_error("FIX-06 WS c2 connect 失败");
  }
  std::uint64_t infoLen = 0U;
  if (ofsl::network_websocket::info(allowedContext, c1, nullptr, 0U, &infoLen) != OFSN_ERR_NOT_INITIALIZED
      || ofsl::network_websocket::dispose(c1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsl::network_websocket::dispose(c2);
    throw std::runtime_error("FIX-06 WS ABA 旧句柄未拦截");
  }
  if (ofsl::network_websocket::dispose(c2) != OFSN_OK) {
    throw std::runtime_error("FIX-06 WS c2 释放失败");
  }
  std::cout << "WEBSOCKET_WAVE2_SECURITY_GREEN\n";
}

}  // namespace ofsl::network_websocket::test

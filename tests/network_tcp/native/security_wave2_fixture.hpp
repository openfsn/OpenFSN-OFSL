// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// network_tcp Wave 2 安全负向与边界验收夹具（FIX-01/FIX-06）。
#pragma once

#include "../../runtime/native/functionalAuthority.hpp"
#include "ofsn_authority.h"

#include <array>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>

namespace ofsl::network_tcp::test {

#if defined(_WIN32)
using Wave2Socket = SOCKET;
using Wave2SockLen = int;
inline constexpr Wave2Socket kWave2InvalidSocket = INVALID_SOCKET;
inline void wave2CloseSocket(Wave2Socket s) { closesocket(s); }
#else
using Wave2Socket = int;
using Wave2SockLen = socklen_t;
inline constexpr Wave2Socket kWave2InvalidSocket = -1;
inline void wave2CloseSocket(Wave2Socket s) { ::close(s); }
#endif

inline void verifyTcpWave2Security(
    ofsl::network_tcp::TCPCore& core,
    const ofsn_context_t* connectContext,
    std::uint16_t loopbackPort) {
  // 1. FIX-01：TCP 默认态（未设置 rejectPrivateIp）必须拦截私网/环回/NAT64/6to4/Teredo。
  struct AddrCase {
    ofsl::network_tcp::IPFamilyWire family;
    const char* ip;
  };
  const AddrCase blocked[] = {
      {ofsl::network_tcp::IPFamilyWire::IPv4, "127.0.0.1"},
      {ofsl::network_tcp::IPFamilyWire::IPv4, "169.254.169.254"},
      {ofsl::network_tcp::IPFamilyWire::IPv4, "0.0.0.0"},
      {ofsl::network_tcp::IPFamilyWire::IPv6, "::1"},
      {ofsl::network_tcp::IPFamilyWire::IPv6, "::ffff:127.0.0.1"},
      {ofsl::network_tcp::IPFamilyWire::IPv6, "64:ff9b::7f00:1"},
      {ofsl::network_tcp::IPFamilyWire::IPv6, "2001::1"},
      {ofsl::network_tcp::IPFamilyWire::IPv6, "2002:7f00:1::1"},
  };
  for (const auto& c : blocked) {
    ofsl::network_tcp::IPEndpointWire ep{{c.family, c.ip, std::nullopt}, loopbackPort};
    ofsl::network_tcp::TCPConnectOptions defOpts{};
    defOpts.timeoutMs = 1500U;
    bool rejected = false;
    try {
      (void)core.connect(connectContext, ep, defOpts);
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error(std::string("FIX-01 TCP 默认 SSRF 返回非 PERMISSION_DENIED: ") + c.ip);
      }
      rejected = true;
    }
    if (!rejected) {
      throw std::runtime_error(std::string("FIX-01 TCP 默认 SSRF 未拦截: ") + c.ip);
    }
  }

  // 2. FIX-01：受管/MiniApp 上下文禁止显式关闭 rejectPrivateIp。
  ofsl::test::Token auth{};
  ofsl::test::Token owner{};
  std::uint64_t len = 0U;
  if (ofsl::test::bindFunctionalAuthority(auth.data(), auth.size(), &len) != OFSN_OK) {
    throw std::runtime_error("TCP 受管 authority 绑定失败");
  }
  const std::string subj = "wave2-tcp-miniapp";
  const std::string dom = "network";
  if (ofsn_resource_owner_create_v1(
          auth.data(), auth.size(), subj.data(), subj.size(), dom.data(), dom.size(),
          16U, owner.data(), owner.size(), &len) != OFSN_OK) {
    throw std::runtime_error("TCP 受管 owner 创建失败");
  }
  const std::string uri = "datafile://app/tcp";
  const std::string scopes = "[\"network.tcp.connect\"]";
  std::array<std::uint8_t, 64> grant{};
  std::uint64_t grantLen = 0U;
  std::uint64_t gen = 0U;
  if (ofsn_grant_issue_v1(
          auth.data(), auth.size(), owner.data(), owner.size(), uri.data(), uri.size(),
          OFSN_GRANT_SCOPE_SUBTREE, reinterpret_cast<const std::uint8_t*>(scopes.data()), scopes.size(),
          ofsl::test::nowMs() + 120000ULL, grant.data(), grant.size(), &grantLen, &gen) != OFSN_OK) {
    throw std::runtime_error("TCP 受管 grant 签发失败");
  }
  ofsn_context_t* managedCtx = nullptr;
  if (ofsn_verified_context_bind_v1(
          auth.data(), auth.size(), owner.data(), owner.size(),
          grant.data(), grantLen, gen, &managedCtx) != OFSN_OK || managedCtx == nullptr) {
    throw std::runtime_error("TCP 受管 verified context 绑定失败");
  }
  try {
    ofsl::network_tcp::TCPConnectOptions bypass{};
    bypass.rejectPrivateIp = false;
    bypass.timeoutMs = 1500U;
    bool rejected = false;
    try {
      (void)core.connect(
          managedCtx,
          {{ofsl::network_tcp::IPFamilyWire::IPv4, "127.0.0.1", std::nullopt}, loopbackPort},
          bypass);
    } catch (const ofsl::network::pal::NetworkProviderError& err) {
      if (err.status() == OFSN_ERR_PERMISSION_DENIED) rejected = true;
    }
    if (!rejected) throw std::runtime_error("FIX-01 TCP 受管上下文允许了 rejectPrivateIp=false");
  } catch (...) {
    (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &managedCtx);
    (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
    (void)ofsn_host_authority_shutdown_v1(auth.data(), auth.size());
    throw;
  }
  (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &managedCtx);
  (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
  (void)ofsn_host_authority_shutdown_v1(auth.data(), auth.size());

  // 3. FIX-06：TCP C ABI 句柄 double-dispose 与 ABA 复用拦截（自建独立环回 listener）。
  {
    Wave2Socket abaListener = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (abaListener == kWave2InvalidSocket) throw std::runtime_error("FIX-06 TCP ABA listener 创建失败");
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;
    Wave2SockLen addrLen = sizeof(addr);
    if (::bind(abaListener, reinterpret_cast<const sockaddr*>(&addr), sizeof(addr)) != 0
        || ::listen(abaListener, 4) != 0
        || ::getsockname(abaListener, reinterpret_cast<sockaddr*>(&addr), &addrLen) != 0) {
      wave2CloseSocket(abaListener);
      throw std::runtime_error("FIX-06 TCP ABA listener bind 失败");
    }
    const auto abaPort = ntohs(addr.sin_port);
    std::thread abaServer([abaListener] {
      for (int i = 0; i < 2; ++i) {
        Wave2Socket c = ::accept(abaListener, nullptr, nullptr);
        if (c != kWave2InvalidSocket) wave2CloseSocket(c);
      }
      wave2CloseSocket(abaListener);
    });
    const std::string epJson =
        "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":"
        + std::to_string(abaPort) + "}";
    const std::string optJson =
        "{\"keepAliveMs\":null,\"noDelay\":true,\"provider\":null,\"rejectPrivateIp\":false,\"timeoutMs\":1000}";
    ofsn_tcp_socket_t* s1 = nullptr;
    if (ofsl::network_tcp::connect(
            connectContext,
            reinterpret_cast<const std::uint8_t*>(epJson.data()), epJson.size(),
            reinterpret_cast<const std::uint8_t*>(optJson.data()), optJson.size(),
            &s1) != OFSN_OK || s1 == nullptr) {
      abaServer.join();
      throw std::runtime_error("FIX-06 TCP s1 connect 失败");
    }
    if (ofsl::network_tcp::dispose(s1) != OFSN_OK
        || ofsl::network_tcp::dispose(s1) != OFSN_ERR_NOT_INITIALIZED) {
      abaServer.join();
      throw std::runtime_error("FIX-06 TCP double-dispose 未返回 NOT_INITIALIZED");
    }
    ofsn_tcp_socket_t* s2 = nullptr;
    if (ofsl::network_tcp::connect(
            connectContext,
            reinterpret_cast<const std::uint8_t*>(epJson.data()), epJson.size(),
            reinterpret_cast<const std::uint8_t*>(optJson.data()), optJson.size(),
            &s2) != OFSN_OK || s2 == nullptr) {
      abaServer.join();
      throw std::runtime_error("FIX-06 TCP s2 connect 失败");
    }
    if (ofsl::network_tcp::dispose(s1) != OFSN_ERR_NOT_INITIALIZED) {
      (void)ofsl::network_tcp::dispose(s2);
      abaServer.join();
      throw std::runtime_error("FIX-06 TCP ABA 旧句柄未拦截");
    }
    if (ofsl::network_tcp::dispose(s2) != OFSN_OK) {
      abaServer.join();
      throw std::runtime_error("FIX-06 TCP 新句柄释放失败");
    }
    abaServer.join();
  }
  std::cout << "TCP_WAVE2_SECURITY_GREEN\n";
}

}  // namespace ofsl::network_tcp::test

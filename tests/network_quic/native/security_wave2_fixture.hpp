// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// network_quic Wave 2 安全负向与边界验收夹具（FIX-01/FIX-06）。
#pragma once

#include "QUIC.hpp"
#include "ofsn_network_quic.h"

#include <chrono>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>

namespace ofsl::network_quic::test {

inline ofsn_status_t waitQuicOp(
    ofsn_quic_listen_operation_t* op,
    ofsn_network_quic_operation_state_t* outState) {
  ofsn_network_quic_operation_state_t st = OFSN_NETWORK_QUIC_OPERATION_PENDING;
  for (;;) {
    const auto rc = ofsn_quic_listen_operation_poll(op, &st);
    if (rc != OFSN_OK) {
      if (outState) *outState = st;
      return rc;
    }
    if (st != OFSN_NETWORK_QUIC_OPERATION_PENDING) {
      if (outState) *outState = st;
      return OFSN_OK;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
}

inline void verifyQuicWave2DefaultSsrf(const openfsn::network_quic::OfslContext& ctx) {
  namespace sdk = openfsn::network_quic;
  namespace cap = openfsn::network_capability;
  struct AddrCase {
    cap::IPFamily family;
    const char* ip;
  };
  const AddrCase blocked[] = {
      {cap::IPFamily::IPV4, "127.0.0.1"},
      {cap::IPFamily::IPV4, "169.254.169.254"},
      {cap::IPFamily::IPV4, "0.0.0.0"},
      {cap::IPFamily::IPV6, "::1"},
      {cap::IPFamily::IPV6, "::ffff:127.0.0.1"},
      {cap::IPFamily::IPV6, "64:ff9b::7f00:1"},
      {cap::IPFamily::IPV6, "2001::1"},
      {cap::IPFamily::IPV6, "2002:7f00:1::1"},
  };
  for (const auto& c : blocked) {
    cap::IPEndpoint ep;
    ep.address.family = c.family;
    ep.address.value = c.ip;
    ep.port = 4433U;
    // 默认 QuicConnectOptions 未显式配置 rejectPrivateIp，必须默认拒绝私网与保留地址。
    sdk::QuicConnectOptions defOpts;
    defOpts.alpnProtocols = {"ofsn/1"};
    defOpts.timeoutMs = 1500U;
    bool rejected = false;
    try {
      (void)sdk::QUIC::connect(ctx, ep, defOpts);
    } catch (const sdk::OFSLError& err) {
      if (err.code != OFSN_ERR_PERMISSION_DENIED) {
        throw std::runtime_error(
            std::string("FIX-01 QUIC 默认 SSRF 返回非 PERMISSION_DENIED: ") + c.ip);
      }
      rejected = true;
    }
    if (!rejected) {
      throw std::runtime_error(std::string("FIX-01 QUIC 默认 SSRF 未拦截: ") + c.ip);
    }
  }
  std::cout << "QUIC_WAVE2_FIX01_SSRF_GREEN\n";
}

inline void verifyQuicWave2Fix06Handles(const ofsn_context_t* rawCtx) {
  const std::string listenOpts =
      "{\"alpnProtocols\":[\"ofsn/1\"],\"certificateRef\":\"server-cert\","
      "\"clientTrustRef\":null,\"enableAddressValidation\":true,"
      "\"endpoint\":{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0},"
      "\"idleTimeoutMs\":5000,\"maxConnections\":4,\"maxDatagramFrameSize\":1200,"
      "\"privateKeyRef\":\"server-key\",\"provider\":null,\"requireClientCert\":false}";
  auto listenOnce = [&](ofsn_quic_listener_t** outListener) {
    ofsn_quic_listen_operation_t* op = nullptr;
    if (ofsn_quic_listen(
            rawCtx, reinterpret_cast<const std::uint8_t*>(listenOpts.data()),
            listenOpts.size(), &op) != OFSN_OK || op == nullptr) {
      throw std::runtime_error("FIX-06 QUIC C ABI listen 启动失败");
    }
    ofsn_network_quic_operation_state_t st{};
    if (waitQuicOp(op, &st) != OFSN_OK || st != OFSN_NETWORK_QUIC_OPERATION_READY
        || ofsn_quic_listen_operation_take_listener(op, outListener) != OFSN_OK
        || *outListener == nullptr) {
      (void)ofsn_quic_listen_operation_destroy(op);
      throw std::runtime_error("FIX-06 QUIC C ABI take_listener 失败");
    }
    (void)ofsn_quic_listen_operation_destroy(op);
  };

  ofsn_quic_listener_t* l1 = nullptr;
  listenOnce(&l1);
  if (ofsn_quic_listener_destroy(l1) != OFSN_OK
      || ofsn_quic_listener_destroy(l1) != OFSN_ERR_NOT_INITIALIZED) {
    throw std::runtime_error("FIX-06 QUIC listener double-dispose 未返回 NOT_INITIALIZED");
  }

  ofsn_quic_listener_t* l2 = nullptr;
  listenOnce(&l2);
  const std::string acceptTimeout = "100";
  ofsn_quic_listener_accept_operation_t* staleAccept = nullptr;
  // accept 为异步操作：提交后在 libuv 工作线程校验句柄表，需轮询并 take 确认返回 NOT_INITIALIZED。
  const auto acceptSubmit = ofsn_quic_listener_accept(
      rawCtx, l1, reinterpret_cast<const std::uint8_t*>(acceptTimeout.data()),
      acceptTimeout.size(), &staleAccept);
  ofsn_status_t acceptFinalStatus = acceptSubmit;
  if (acceptSubmit == OFSN_OK && staleAccept != nullptr) {
    ofsn_network_quic_operation_state_t st = OFSN_NETWORK_QUIC_OPERATION_PENDING;
    for (;;) {
      const auto pollRc = ofsn_quic_listener_accept_operation_poll(staleAccept, &st);
      if (pollRc != OFSN_OK) {
        acceptFinalStatus = pollRc;
        break;
      }
      if (st != OFSN_NETWORK_QUIC_OPERATION_PENDING) {
        ofsn_quic_connection_t* staleConn = nullptr;
        acceptFinalStatus = ofsn_quic_listener_accept_operation_take_connection(staleAccept, &staleConn);
        if (staleConn != nullptr) (void)ofsn_quic_connection_destroy(staleConn);
        break;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    (void)ofsn_quic_listener_accept_operation_destroy(staleAccept);
  }
  if (acceptFinalStatus != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsn_quic_listener_destroy(l2);
    throw std::runtime_error("FIX-06 QUIC listener ABA 旧句柄未被拦截");
  }
  if (ofsn_quic_listener_destroy(l1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsn_quic_listener_destroy(l2);
    throw std::runtime_error("FIX-06 QUIC listener ABA destroy 影响新槽位");
  }
  if (ofsn_quic_listener_destroy(l2) != OFSN_OK) {
    throw std::runtime_error("FIX-06 QUIC l2 listener 释放失败");
  }
  std::cout << "QUIC_WAVE2_FIX06_HANDLES_GREEN\n";
}

}  // namespace ofsl::network_quic::test

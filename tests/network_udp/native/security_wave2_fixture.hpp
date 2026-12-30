// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// network_udp Wave 2 安全负向与边界验收夹具（FIX-06）。
#pragma once

#include <iostream>
#include <stdexcept>
#include <string>

namespace ofsl::network_udp::test {

inline void verifyUdpWave2Fix06Handles(const ofsn_context_t* allowedContext) {
  const std::string epJson = "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0}";
  const std::string bindJson = "{\"broadcast\":false,\"provider\":null,\"reuseAddress\":true,\"timeoutMs\":1000}";
  ofsn_udp_socket_t* u1 = nullptr;
  if (ofsl::network_udp::bind(
          allowedContext,
          reinterpret_cast<const std::uint8_t*>(epJson.data()), epJson.size(),
          reinterpret_cast<const std::uint8_t*>(bindJson.data()), bindJson.size(),
          &u1) != OFSN_OK || u1 == nullptr) {
    throw std::runtime_error("FIX-06 UDP u1 bind 失败");
  }
  if (ofsl::network_udp::dispose(u1) != OFSN_OK
      || ofsl::network_udp::dispose(u1) != OFSN_ERR_NOT_INITIALIZED) {
    throw std::runtime_error("FIX-06 UDP double-dispose 未返回 NOT_INITIALIZED");
  }

  ofsn_udp_socket_t* u2 = nullptr;
  if (ofsl::network_udp::bind(
          allowedContext,
          reinterpret_cast<const std::uint8_t*>(epJson.data()), epJson.size(),
          reinterpret_cast<const std::uint8_t*>(bindJson.data()), bindJson.size(),
          &u2) != OFSN_OK || u2 == nullptr) {
    throw std::runtime_error("FIX-06 UDP u2 bind 失败");
  }
  std::uint64_t len = 0U;
  if (ofsl::network_udp::info(allowedContext, u1, nullptr, 0U, &len) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsl::network_udp::dispose(u2);
    throw std::runtime_error("FIX-06 UDP ABA info 旧句柄未拦截");
  }
  if (ofsl::network_udp::dispose(u1) != OFSN_ERR_NOT_INITIALIZED) {
    (void)ofsl::network_udp::dispose(u2);
    throw std::runtime_error("FIX-06 UDP ABA dispose 旧句柄影响新槽位");
  }
  if (ofsl::network_udp::info(allowedContext, u2, nullptr, 0U, &len) != OFSN_OK || len == 0U) {
    (void)ofsl::network_udp::dispose(u2);
    throw std::runtime_error("FIX-06 UDP u2 info 受损");
  }
  if (ofsl::network_udp::dispose(u2) != OFSN_OK) {
    throw std::runtime_error("FIX-06 UDP u2 释放失败");
  }
  std::cout << "UDP_WAVE2_FIX06_HANDLES_GREEN\n";
}

}  // namespace ofsl::network_udp::test

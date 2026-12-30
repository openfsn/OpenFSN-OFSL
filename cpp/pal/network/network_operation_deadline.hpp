#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_OPERATION_DEADLINE_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_OPERATION_DEADLINE_HPP_

// 绝对截止时间确保一次公开 Network 操作不会因分段 I/O 反复刷新超时。

#include <chrono>
#include <cstdint>
#include <limits>

namespace ofsl::network::pal {

using NetworkOperationDeadline = std::chrono::steady_clock::time_point;

[[nodiscard]] inline NetworkOperationDeadline makeNetworkOperationDeadline(
    std::uint32_t timeoutMs) {
  return std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
}

[[nodiscard]] inline std::uint32_t remainingNetworkOperationTimeoutMs(
    NetworkOperationDeadline deadline) {
  const auto now = std::chrono::steady_clock::now();
  if (now >= deadline) return 0U;
  const auto remaining = std::chrono::ceil<std::chrono::milliseconds>(deadline - now).count();
  const auto maximum = static_cast<std::int64_t>((std::numeric_limits<std::uint32_t>::max)());
  return static_cast<std::uint32_t>(remaining < maximum ? remaining : maximum);
}

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_OPERATION_DEADLINE_HPP_

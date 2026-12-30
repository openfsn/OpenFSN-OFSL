#pragma once

#include <cstddef>
#include <cstdint>

namespace ofsl::network::pal {

struct NetworkHTTPProviderTestObservation final {
  std::uint64_t responsePauseCount = 0;
  std::uint64_t responseResumeCount = 0;
  std::size_t responseQueuePeakBytes = 0;
};

// 仅供本仓 Native HTTP fixture 观察真实 Provider 回调，不属于 C ABI 或 SDK 公开面。
[[nodiscard]] NetworkHTTPProviderTestObservation networkHTTPProviderTestObservationForTest() noexcept;

}  // namespace ofsl::network::pal

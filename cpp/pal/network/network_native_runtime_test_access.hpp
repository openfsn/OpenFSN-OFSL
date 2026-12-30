#pragma once

#include <cstdint>
#include <cstddef>

namespace ofsl::network::pal {

struct NetworkNativeRuntimeTestState final {
  std::uint64_t activeLeases = 0;
  std::int32_t loopCloseStatus = 0;
  bool loopInitialized = false;
  bool accepting = false;
  bool stopping = false;
  std::size_t cacheEntries = 0;
  bool reaperRunning = false;
};

// 仅供本仓 Native fixture 观察共享运行时，不属于 C ABI 或 SDK 公开面。
[[nodiscard]] NetworkNativeRuntimeTestState networkNativeRuntimeTestStateForTest() noexcept;

}  // namespace ofsl::network::pal

// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_SIGNALS_RUNTIME_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_SIGNALS_RUNTIME_PAL_HPP_

// platform 信号监听与运行态 PAL 抽象接口：SignalWatch、libuv OS 运行态快照（零 STL 依赖）。

#include "../../runtime/ofsn_status.h"

#include <atomic>
#include <cstddef>
#include <cstdint>

namespace ofsl::platform::pal {

// 信号监听抽象基类：掩码位 1=SIGINT、2=SIGTERM、4=SIGHUP、8=SIGBREAK（Windows 控制台）。
class SignalWatchPal {
public:
  virtual ~SignalWatchPal() noexcept = default;
  virtual std::int32_t next(std::uint32_t timeoutMs, const std::atomic<bool>* stopFlag) noexcept = 0;
};

ofsn_status_t openPlatformSignalWatch(std::uint32_t signalMask, SignalWatchPal** outWatch) noexcept;
void wakePlatformSignalWatch(SignalWatchPal* watch) noexcept;
void destroyPlatformSignalWatch(SignalWatchPal* watch) noexcept;

// libuv 采集的 OS 运行态快照载体。
struct RawOsRuntimeStats final {
  double uptimeSeconds = 0.0;
  double loadAvg1 = 0.0;
  double loadAvg5 = 0.0;
  double loadAvg15 = 0.0;
  char hostname[256]{};
  std::size_t hostnameLen = 0;
  std::uint64_t totalMemoryBytes = 0;
  std::uint64_t freeMemoryBytes = 0;
  std::uint32_t cpuCount = 0;
  std::uint32_t processId = 0;
  std::uint32_t parentProcessId = 0;
};

ofsn_status_t queryPlatformOsRuntimeStats(RawOsRuntimeStats* outStats) noexcept;

}  // namespace ofsl::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_SIGNALS_RUNTIME_PAL_HPP_

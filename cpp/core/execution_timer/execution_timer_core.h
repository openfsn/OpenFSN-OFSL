// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// execution_timer 模块 C++ Core 头文件：非阻塞 Timer 状态机与 libuv/WASM 双轨实现接口。
#ifndef OPENFSN_OFSL_CPP_CORE_EXECUTION_TIMER_EXECUTION_TIMER_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_EXECUTION_TIMER_EXECUTION_TIMER_CORE_H_

#include "../../c_api/ofsn_execution_timer.h"

#include <cstdint>

namespace ofsl::execution_timer {

struct TimerSnapshot final {
  std::int32_t state;
  std::uint64_t firedCount;
  std::uint64_t remainingMs;
  std::uint64_t intervalMs;
};

ofsn_status_t timerCreate(ofsn_timer_t** output) noexcept;
ofsn_status_t timerDestroy(ofsn_timer_t* timer) noexcept;
ofsn_status_t timerStart(ofsn_timer_t* timer, std::uint64_t delayMs, std::uint64_t intervalMs) noexcept;
ofsn_status_t timerCancel(ofsn_timer_t* timer) noexcept;
ofsn_status_t timerPoll(
    ofsn_timer_t* timer, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
ofsn_status_t timerGetState(
    ofsn_timer_t* timer, ofsn_execution_timer_timer_state_t* output) noexcept;
ofsn_status_t timerOwnerCleanupAll() noexcept;
ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::execution_timer

#endif

#ifndef OPENFSN_OFSL_CPP_CORE_DEBUG_DEBUG_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_DEBUG_DEBUG_CORE_H_

// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-ofstd-debug-unit
// OFSTD 第 12 单元 debug 唯一 C++ Core 接口声明：严格零 STL、零堆分配，双轨共用。

#include "../../c_api/ofsn_debug.h"

#include <cstdint>

namespace ofsl::debug {

// 唯一无状态/内部实例锚点核心：集中封装 Console 输出路由与 256 槽 LRU 计时器状态机。
class DebugCore final {
public:
  static ofsn_status_t writeConsole(
      ofsn_debug_console_level_t level,
      const char* message,
      std::uint64_t messageLength) noexcept;

  static ofsn_status_t beginTimer(const char* label, std::uint64_t labelLength) noexcept;

  static ofsn_status_t logTimer(
      const char* label,
      std::uint64_t labelLength,
      const char* message,
      std::uint64_t messageLength,
      std::uint64_t* outElapsedNs) noexcept;

  static ofsn_status_t endTimer(
      const char* label,
      std::uint64_t labelLength,
      std::uint64_t* outElapsedNs) noexcept;

  static ofsn_status_t isLevelEnabled(
      ofsn_debug_console_level_t level,
      std::int32_t* outEnabled) noexcept;
};

// 由 IDL @ofsl.generated_core_anchor 绑定的 9 个唯一 Core 入口函数。
ofsn_status_t consoleDebug(const char* message, std::uint64_t message_len) noexcept;
ofsn_status_t consoleLog(const char* message, std::uint64_t message_len) noexcept;
ofsn_status_t consoleInfo(const char* message, std::uint64_t message_len) noexcept;
ofsn_status_t consoleWarn(const char* message, std::uint64_t message_len) noexcept;
ofsn_status_t consoleError(const char* message, std::uint64_t message_len) noexcept;
ofsn_status_t consoleTime(const char* label, std::uint64_t label_len) noexcept;
ofsn_status_t consoleTimeLog(
    const char* label,
    std::uint64_t label_len,
    const char* message,
    std::uint64_t message_len,
    std::uint64_t* out_value) noexcept;
ofsn_status_t consoleTimeEnd(
    const char* label,
    std::uint64_t label_len,
    std::uint64_t* out_value) noexcept;
ofsn_status_t consoleIsEnabled(
    ofsn_debug_console_level_t level,
    std::int32_t* out_value) noexcept;

}  // namespace ofsl::debug

#endif  // OPENFSN_OFSL_CPP_CORE_DEBUG_DEBUG_CORE_H_

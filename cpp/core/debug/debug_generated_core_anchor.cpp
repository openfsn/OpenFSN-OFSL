// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-ofstd-debug-unit
// WHY：由 IDL generatedCoreAnchor 唯一绑定的 C++ Core 适配锚点，双轨共用唯一 DebugCore 实现。

#include "debug_core.h"

namespace ofsl::debug {

ofsn_status_t consoleDebug(const char* message, const std::uint64_t message_len) noexcept {
  return DebugCore::writeConsole(OFSN_DEBUG_CONSOLE_LEVEL_DEBUG, message, message_len);
}

ofsn_status_t consoleLog(const char* message, const std::uint64_t message_len) noexcept {
  return DebugCore::writeConsole(OFSN_DEBUG_CONSOLE_LEVEL_LOG, message, message_len);
}

ofsn_status_t consoleInfo(const char* message, const std::uint64_t message_len) noexcept {
  return DebugCore::writeConsole(OFSN_DEBUG_CONSOLE_LEVEL_INFO, message, message_len);
}

ofsn_status_t consoleWarn(const char* message, const std::uint64_t message_len) noexcept {
  return DebugCore::writeConsole(OFSN_DEBUG_CONSOLE_LEVEL_WARN, message, message_len);
}

ofsn_status_t consoleError(const char* message, const std::uint64_t message_len) noexcept {
  return DebugCore::writeConsole(OFSN_DEBUG_CONSOLE_LEVEL_ERROR, message, message_len);
}

ofsn_status_t consoleTime(const char* label, const std::uint64_t label_len) noexcept {
  return DebugCore::beginTimer(label, label_len);
}

ofsn_status_t consoleTimeLog(
    const char* label,
    const std::uint64_t label_len,
    const char* message,
    const std::uint64_t message_len,
    std::uint64_t* out_value) noexcept {
  return DebugCore::logTimer(label, label_len, message, message_len, out_value);
}

ofsn_status_t consoleTimeEnd(
    const char* label,
    const std::uint64_t label_len,
    std::uint64_t* out_value) noexcept {
  return DebugCore::endTimer(label, label_len, out_value);
}

ofsn_status_t consoleIsEnabled(
    const ofsn_debug_console_level_t level,
    std::int32_t* out_value) noexcept {
  return DebugCore::isLevelEnabled(level, out_value);
}

}  // namespace ofsl::debug

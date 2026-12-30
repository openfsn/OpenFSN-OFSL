// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-ofstd-debug-unit
// OFSTD 第 12 单元 debug 唯一 C++ Core 实现：
// 1. Console 标准输出严格转发至 Layer 0 ofsn_debug_console_write，并只读遵循 ofsn_debug_get_config；
// 2. 256 槽固定数组 LRU 计时器使用 constinit + std::atomic_flag 自旋锁，零 STL、零堆分配、无静态析构风险；
// 3. 高精度计时采用 std::chrono::steady_clock，标签上限严格为 128 字节。

#include "debug_core.h"

#include "../../c_api/ofsn_debug.h"
#include "../../runtime/ofsn_runtime_debug.h"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace ofsl::debug {
namespace {

constexpr std::size_t kTimerCapacity = 256U;
constexpr std::size_t kTimerLabelMaxBytes = 128U;
constexpr std::size_t kFormattedLineMaxBytes = 512U;

struct TimerSlot final {
  bool active;
  std::uint8_t labelLength;
  std::uint8_t reserved[6];
  std::uint64_t lruTick;
  std::uint64_t startNs;
  char label[kTimerLabelMaxBytes];
};

struct TimerTableState final {
  std::atomic_flag lock{};
  std::uint64_t accessCounter{0U};
  TimerSlot slots[kTimerCapacity]{};
};

// 每模块实例（DLL / .wasm）独立 POD 计时表，constinit 消除静态析构顺序隐患。
constinit TimerTableState g_timer_table{};

class SpinLockGuard final {
public:
  explicit SpinLockGuard(std::atomic_flag& flag) noexcept : flag_(flag) {
    while (flag_.test_and_set(std::memory_order_acquire)) {
      // 仅保护极短定长数组扫描，锁内严禁分配与 I/O。
    }
  }

  ~SpinLockGuard() noexcept {
    flag_.clear(std::memory_order_release);
  }

  SpinLockGuard(const SpinLockGuard&) = delete;
  SpinLockGuard& operator=(const SpinLockGuard&) = delete;

private:
  std::atomic_flag& flag_;
};

// 将公开 ConsoleLevel (1..5) 映射至 Layer 0 运行时日志级别，不自动放宽非法枚举值。
bool mapConsoleLevel(
    const ofsn_debug_console_level_t consoleLevel,
    std::int32_t* outRuntimeLevel) noexcept {
  if (outRuntimeLevel == nullptr) return false;
  switch (consoleLevel) {
    case OFSN_DEBUG_CONSOLE_LEVEL_DEBUG:
      *outRuntimeLevel = OFSN_DEBUG_LEVEL_DEBUG;
      return true;
    case OFSN_DEBUG_CONSOLE_LEVEL_LOG:
    case OFSN_DEBUG_CONSOLE_LEVEL_INFO:
      *outRuntimeLevel = OFSN_DEBUG_LEVEL_INFO;
      return true;
    case OFSN_DEBUG_CONSOLE_LEVEL_WARN:
      *outRuntimeLevel = OFSN_DEBUG_LEVEL_WARN;
      return true;
    case OFSN_DEBUG_CONSOLE_LEVEL_ERROR:
      *outRuntimeLevel = OFSN_DEBUG_LEVEL_ERROR;
      return true;
    default:
      return false;
  }
}

ofsn_status_t readConsoleEnabledState(
    const ofsn_debug_console_level_t level,
    std::int32_t* outRuntimeLevel,
    bool* outEnabled) noexcept {
  if (outRuntimeLevel == nullptr || outEnabled == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (!mapConsoleLevel(level, outRuntimeLevel)) {
    return OFSN_ERR_INVALID_ARG;
  }
  ofsn_debug_config_t config{};
  config.struct_size = static_cast<std::uint32_t>(sizeof(ofsn_debug_config_t));
  const ofsn_status_t status = ofsn_debug_get_config(&config);
  if (status != OFSN_OK) {
    return status;
  }
  // Console 标准输出 Provider 独立于诊断总线 PROD_SILENT，仅受 console_stdout_enabled 与标志位控制；
  // 处于非静默诊断模式且显式收窄 min_level 时，保持 CLI 默认开箱即用同时遵循 Console 开关。
  const bool stdoutFlagOn = (config.flags & OFSN_DEBUG_FLAG_CONSOLE_STDOUT) != 0U;
  *outEnabled = (config.console_stdout_enabled != 0) && stdoutFlagOn;
  return OFSN_OK;
}

std::uint64_t readMonotonicNs() noexcept {
  const auto count = std::chrono::duration_cast<std::chrono::nanoseconds>(
      std::chrono::steady_clock::now().time_since_epoch()).count();
  return count < 0 ? 0ULL : static_cast<std::uint64_t>(count);
}

bool labelMatches(const TimerSlot& slot, const char* label, const std::size_t length) noexcept {
  if (!slot.active || static_cast<std::size_t>(slot.labelLength) != length) {
    return false;
  }
  if (length == 0U) {
    return true;
  }
  return std::memcmp(slot.label, label, length) == 0;
}

std::size_t formatTimerMessage(
    char* buffer,
    const std::size_t capacity,
    const char* label,
    const std::size_t labelLength,
    const std::uint64_t elapsedNs,
    const char* message,
    const std::size_t messageLength) noexcept {
  if (buffer == nullptr || capacity == 0U) return 0U;
  std::size_t pos = 0U;
  const auto appendBytes = [&](const char* src, const std::size_t len) noexcept {
    if (src == nullptr || len == 0U || pos >= capacity) return;
    const std::size_t remaining = capacity - pos;
    const std::size_t toCopy = len < remaining ? len : remaining;
    std::memcpy(buffer + pos, src, toCopy);
    pos += toCopy;
  };
  appendBytes(label, labelLength);
  char suffix[48]{};
  const int suffixLen = std::snprintf(
      suffix, sizeof(suffix), ": %lluns", static_cast<unsigned long long>(elapsedNs));
  if (suffixLen > 0) {
    appendBytes(suffix, static_cast<std::size_t>(suffixLen));
  }
  if (message != nullptr && messageLength > 0U) {
    appendBytes(" - ", 3U);
    appendBytes(message, messageLength);
  }
  return pos;
}

}  // namespace

ofsn_status_t DebugCore::writeConsole(
    const ofsn_debug_console_level_t level,
    const char* message,
    const std::uint64_t messageLength) noexcept {
  if (message == nullptr && messageLength != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  std::int32_t runtimeLevel = OFSN_DEBUG_LEVEL_INFO;
  bool enabled = false;
  const ofsn_status_t configStatus = readConsoleEnabledState(level, &runtimeLevel, &enabled);
  if (configStatus != OFSN_OK) {
    return configStatus;
  }
  if (!enabled) {
    return OFSN_OK;
  }
  return ofsn_debug_console_write(runtimeLevel, message, messageLength);
}

ofsn_status_t DebugCore::isLevelEnabled(
    const ofsn_debug_console_level_t level,
    std::int32_t* outEnabled) noexcept {
  if (outEnabled == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  std::int32_t runtimeLevel = OFSN_DEBUG_LEVEL_INFO;
  bool enabled = false;
  const ofsn_status_t status = readConsoleEnabledState(level, &runtimeLevel, &enabled);
  if (status != OFSN_OK) {
    return status;
  }
  *outEnabled = enabled ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t DebugCore::beginTimer(
    const char* label,
    const std::uint64_t labelLength) noexcept {
  if (label == nullptr && labelLength != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (labelLength > static_cast<std::uint64_t>(kTimerLabelMaxBytes)) {
    return OFSN_DEBUG_ERR_TIMER_LABEL_TOO_LONG;
  }
  const std::size_t len = static_cast<std::size_t>(labelLength);
  const std::uint64_t nowNs = readMonotonicNs();

  SpinLockGuard guard(g_timer_table.lock);
  std::size_t freeIndex = kTimerCapacity;
  std::size_t lruIndex = 0U;
  std::uint64_t oldestTick = UINT64_MAX;

  for (std::size_t i = 0U; i < kTimerCapacity; ++i) {
    TimerSlot& slot = g_timer_table.slots[i];
    if (labelMatches(slot, label, len)) {
      // 同名计时器已存在时重置起点并刷新 LRU 热度。
      slot.startNs = nowNs;
      slot.lruTick = ++g_timer_table.accessCounter;
      return OFSN_OK;
    }
    if (!slot.active && freeIndex == kTimerCapacity) {
      freeIndex = i;
    }
    if (slot.active && slot.lruTick < oldestTick) {
      oldestTick = slot.lruTick;
      lruIndex = i;
    }
  }

  const std::size_t targetIndex = (freeIndex < kTimerCapacity) ? freeIndex : lruIndex;
  TimerSlot& target = g_timer_table.slots[targetIndex];
  target.active = true;
  target.labelLength = static_cast<std::uint8_t>(len);
  target.lruTick = ++g_timer_table.accessCounter;
  target.startNs = nowNs;
  if (len > 0U && label != nullptr) {
    std::memcpy(target.label, label, len);
  }
  return OFSN_OK;
}

ofsn_status_t DebugCore::logTimer(
    const char* label,
    const std::uint64_t labelLength,
    const char* message,
    const std::uint64_t messageLength,
    std::uint64_t* outElapsedNs) noexcept {
  if ((label == nullptr && labelLength != 0U)
      || (message == nullptr && messageLength != 0U)
      || outElapsedNs == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (labelLength > static_cast<std::uint64_t>(kTimerLabelMaxBytes)) {
    return OFSN_DEBUG_ERR_TIMER_LABEL_TOO_LONG;
  }
  const std::size_t len = static_cast<std::size_t>(labelLength);
  const std::uint64_t nowNs = readMonotonicNs();

  bool found = false;
  std::uint64_t elapsedNs = 0U;
  {
    SpinLockGuard guard(g_timer_table.lock);
    for (std::size_t i = 0U; i < kTimerCapacity; ++i) {
      TimerSlot& slot = g_timer_table.slots[i];
      if (labelMatches(slot, label, len)) {
        elapsedNs = nowNs >= slot.startNs ? (nowNs - slot.startNs) : 0ULL;
        slot.lruTick = ++g_timer_table.accessCounter;
        found = true;
        break;
      }
    }
  }

  if (!found) {
    return OFSN_DEBUG_ERR_TIMER_NOT_FOUND;
  }

  *outElapsedNs = elapsedNs;

  // 在自旋锁外格式化并输出控制台日志，杜绝持锁 I/O 阻塞。
  std::int32_t runtimeLevel = OFSN_DEBUG_LEVEL_INFO;
  bool enabled = false;
  if (readConsoleEnabledState(OFSN_DEBUG_CONSOLE_LEVEL_LOG, &runtimeLevel, &enabled) == OFSN_OK && enabled) {
    char line[kFormattedLineMaxBytes]{};
    const std::size_t safeMsgLen = static_cast<std::size_t>(
        messageLength < kFormattedLineMaxBytes ? messageLength : kFormattedLineMaxBytes);
    const std::size_t lineLen = formatTimerMessage(
        line, sizeof(line), label, len, elapsedNs, message, safeMsgLen);
    return ofsn_debug_console_write(runtimeLevel, line, static_cast<std::uint64_t>(lineLen));
  }
  return OFSN_OK;
}

ofsn_status_t DebugCore::endTimer(
    const char* label,
    const std::uint64_t labelLength,
    std::uint64_t* outElapsedNs) noexcept {
  if ((label == nullptr && labelLength != 0U) || outElapsedNs == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (labelLength > static_cast<std::uint64_t>(kTimerLabelMaxBytes)) {
    return OFSN_DEBUG_ERR_TIMER_LABEL_TOO_LONG;
  }
  const std::size_t len = static_cast<std::size_t>(labelLength);
  const std::uint64_t nowNs = readMonotonicNs();

  bool found = false;
  std::uint64_t elapsedNs = 0U;
  {
    SpinLockGuard guard(g_timer_table.lock);
    for (std::size_t i = 0U; i < kTimerCapacity; ++i) {
      TimerSlot& slot = g_timer_table.slots[i];
      if (labelMatches(slot, label, len)) {
        elapsedNs = nowNs >= slot.startNs ? (nowNs - slot.startNs) : 0ULL;
        slot.active = false;
        slot.labelLength = 0U;
        slot.lruTick = 0U;
        slot.startNs = 0U;
        found = true;
        break;
      }
    }
  }

  if (!found) {
    return OFSN_DEBUG_ERR_TIMER_NOT_FOUND;
  }

  *outElapsedNs = elapsedNs;

  std::int32_t runtimeLevel = OFSN_DEBUG_LEVEL_INFO;
  bool enabled = false;
  if (readConsoleEnabledState(OFSN_DEBUG_CONSOLE_LEVEL_LOG, &runtimeLevel, &enabled) == OFSN_OK && enabled) {
    char line[kFormattedLineMaxBytes]{};
    const std::size_t lineLen = formatTimerMessage(
        line, sizeof(line), label, len, elapsedNs, nullptr, 0U);
    return ofsn_debug_console_write(runtimeLevel, line, static_cast<std::uint64_t>(lineLen));
  }
  return OFSN_OK;
}

}  // namespace ofsl::debug

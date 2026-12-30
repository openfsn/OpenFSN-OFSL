// @aiep ofsl-rfc-0046-runtime-debug-console-and-diagnostic-logger#feature/rfc0046-layer0-runtime-debug
// Layer 0 每模块实例独立诊断总线与 64 槽无堆分配故障环（守 H3/P9 与 ofsl-runtime-objects.cmake:99）。
// 严格分离诊断总线（默认 PROD_SILENT）与 Console 标准输出 Provider（默认启用），
// 并使用 constinit + std::atomic_flag 自旋保护且禁止持锁调用用户回调。
// C++ 内部故障环实现与私有运行时钩子；不得纳入 Native 公共包头清单。
#ifndef OFSN_DEBUG_INTERNAL_HPP
#define OFSN_DEBUG_INTERNAL_HPP

#include "ofsn_runtime_debug.h"

#ifdef __cplusplus
extern "C" {
#endif

// 内部 Core/Runtime 故障记录钩子：零堆分配写入本实例 64 槽故障环。
void ofsn_debug_record_fault(
    int32_t status,
    int32_t level,
    uint32_t kind,
    const char* summary,
    const char* file,
    uint32_t line,
    const char* function);

// 内部 Layer 0 断言钩子：条件不满足时记录断言故障到本实例故障环，不泄露到 L1 公开面。
void ofsn_debug_assert(
    int32_t condition,
    const char* expression,
    const char* file,
    uint32_t line,
    const char* function);

#ifdef __cplusplus
}
#endif

#ifdef __cplusplus

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>

namespace ofsl::runtime::detail {

// 编译器不支持 C++20 std::source_location 时的零开销安全降级位置结构。
struct FallbackSourceLocation final {
  static constexpr FallbackSourceLocation current() noexcept { return {}; }
  constexpr const char* file_name() const noexcept { return ""; }
  constexpr uint32_t line() const noexcept { return 0U; }
  constexpr const char* function_name() const noexcept { return ""; }
};

// 固定 512 字节无堆分配 POD 故障槽位。
struct FaultSlot final {
  uint64_t sequence;
  uint64_t timestamp_ns;
  int32_t status;
  uint32_t line;
  uint8_t level;
  uint8_t kind;
  uint8_t reserved[6];
  char summary[OFSN_DEBUG_SUMMARY_MAX_BYTES];
  char file[OFSN_DEBUG_FILE_MAX_BYTES];
  char function[OFSN_DEBUG_FUNCTION_MAX_BYTES];
};

static_assert(sizeof(FaultSlot) == OFSN_DEBUG_FAULT_SLOT_BYTES, "FaultSlot 必须严格等于 512 字节");

// ELF 动态库下显式标记隐藏可见性，避免跨 .so 合并导致实例级诊断总线被全局共享（守 H3/P9 与 ofsl-runtime-objects.cmake:99）。
#if defined(__GNUC__) || defined(__clang__)
#define OFSN_DEBUG_HIDDEN_VISIBILITY __attribute__((visibility("hidden")))
#else
#define OFSN_DEBUG_HIDDEN_VISIBILITY
#endif

// 每模块实例（DLL/.wasm）唯一 POD 诊断总线，使用 constinit + atomic_flag 消除静态析构 UB。
struct RuntimeDiagnosticBus final {
  std::atomic_flag lock{};
  uint32_t mode{OFSN_DEBUG_MODE_PROD_SILENT};
  int32_t console_stdout_enabled{1};
  uint32_t min_level{OFSN_DEBUG_LEVEL_WARN};
  uint32_t flags{OFSN_DEBUG_FLAG_CONSOLE_STDOUT | OFSN_DEBUG_FLAG_FAULT_RING};
  ofsn_debug_sink_fn sink{nullptr};
  void* sink_userdata{nullptr};
  uint32_t fault_head{0U};
  uint32_t fault_count{0U};
  uint64_t next_sequence{1U};
  uint64_t dropped_count{0U};
  FaultSlot slots[OFSN_DEBUG_FAULT_RING_CAPACITY]{};
};

OFSN_DEBUG_HIDDEN_VISIBILITY
inline constinit RuntimeDiagnosticBus g_diagnostic_bus{};

inline void spinLockBus(std::atomic_flag& flag) noexcept {
  while (flag.test_and_set(std::memory_order_acquire)) {
    // 忙等待自旋保护极短 POD 内存拷贝，锁内严禁分配与回调。
  }
}

inline void spinUnlockBus(std::atomic_flag& flag) noexcept {
  flag.clear(std::memory_order_release);
}

// 截断发生时回退至完整 UTF-8 码点边界，避免在故障槽中截断出半个多字节序列。
inline size_t trimTruncatedUtf8Tail(const char* buf, size_t len) noexcept {
  if (buf == nullptr || len == 0U) return 0U;
  size_t pos = len;
  size_t contBytes = 0U;
  while (pos > 0U && contBytes < 3U
         && (static_cast<unsigned char>(buf[pos - 1U]) & 0xC0U) == 0x80U) {
    --pos;
    ++contBytes;
  }
  if (pos == 0U) return len;
  const unsigned char lead = static_cast<unsigned char>(buf[pos - 1U]);
  size_t expected = 1U;
  if ((lead & 0x80U) == 0U) {
    expected = 1U;
  } else if ((lead & 0xE0U) == 0xC0U) {
    expected = 2U;
  } else if ((lead & 0xF0U) == 0xE0U) {
    expected = 3U;
  } else if ((lead & 0xF8U) == 0xF0U) {
    expected = 4U;
  } else {
    return len;
  }
  const size_t actual = 1U + contBytes;
  return actual < expected ? (pos - 1U) : len;
}

inline void copyBoundedBytes(char* dst, size_t dstSize, const char* src, size_t srcLen) noexcept {
  if (dst == nullptr || dstSize == 0U) return;
  if (src == nullptr || srcLen == 0U) {
    dst[0] = '\0';
    return;
  }
  const size_t maxCopy = dstSize - 1U;
  const bool truncated = srcLen > maxCopy;
  size_t copyLen = truncated ? maxCopy : srcLen;
  for (size_t index = 0U; index < copyLen; ++index) {
    dst[index] = src[index];
  }
  if (truncated) {
    copyLen = trimTruncatedUtf8Tail(dst, copyLen);
  }
  dst[copyLen] = '\0';
}

inline void copyBoundedText(char* dst, size_t dstSize, const char* src) noexcept {
  if (dst == nullptr || dstSize == 0U) return;
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  size_t index = 0U;
  while (index + 1U < dstSize && src[index] != '\0') {
    dst[index] = src[index];
    ++index;
  }
  if (src[index] != '\0') {
    index = trimTruncatedUtf8Tail(dst, index);
  }
  dst[index] = '\0';
}

inline uint64_t readDiagnosticTimestampNs() noexcept {
  const auto count = std::chrono::duration_cast<std::chrono::nanoseconds>(
      std::chrono::steady_clock::now().time_since_epoch()).count();
  return count < 0 ? 0U : static_cast<uint64_t>(count);
}

inline void recordFaultToBus(
    int32_t status,
    int32_t level,
    uint32_t kind,
    const char* summary,
    const char* file,
    uint32_t line,
    const char* function) noexcept {
  const uint64_t timestamp = readDiagnosticTimestampNs();
  spinLockBus(g_diagnostic_bus.lock);
  if ((g_diagnostic_bus.flags & OFSN_DEBUG_FLAG_FAULT_RING) != 0U) {
    uint32_t writeIndex = 0U;
    if (g_diagnostic_bus.fault_count < OFSN_DEBUG_FAULT_RING_CAPACITY) {
      writeIndex = (g_diagnostic_bus.fault_head + g_diagnostic_bus.fault_count)
          % OFSN_DEBUG_FAULT_RING_CAPACITY;
      ++g_diagnostic_bus.fault_count;
    } else {
      writeIndex = g_diagnostic_bus.fault_head;
      g_diagnostic_bus.fault_head =
          (g_diagnostic_bus.fault_head + 1U) % OFSN_DEBUG_FAULT_RING_CAPACITY;
      ++g_diagnostic_bus.dropped_count;
    }
    FaultSlot& slot = g_diagnostic_bus.slots[writeIndex];
    slot.sequence = g_diagnostic_bus.next_sequence++;
    slot.timestamp_ns = timestamp;
    slot.status = status;
    slot.line = line;
    slot.level = static_cast<uint8_t>(
        level < 0 ? 0 : (level > OFSN_DEBUG_LEVEL_FATAL ? OFSN_DEBUG_LEVEL_FATAL : level));
    const uint32_t boundedKind = kind > static_cast<uint32_t>(OFSN_DEBUG_FAULT_AUDIT)
        ? static_cast<uint32_t>(OFSN_DEBUG_FAULT_RUNTIME)
        : kind;
    slot.kind = static_cast<uint8_t>(boundedKind);
    for (size_t i = 0; i < sizeof(slot.reserved); ++i) slot.reserved[i] = 0U;
    copyBoundedText(slot.summary, sizeof(slot.summary), summary);
    copyBoundedText(slot.file, sizeof(slot.file), file);
    copyBoundedText(slot.function, sizeof(slot.function), function);
  }
  spinUnlockBus(g_diagnostic_bus.lock);
}

template <typename SourceLoc>
inline ofsn_status_t recordExceptionStatus(
    ofsn_status_t status,
    const char* summary,
    const SourceLoc& loc) noexcept {
  recordFaultToBus(
      static_cast<int32_t>(status),
      OFSN_DEBUG_LEVEL_ERROR,
      OFSN_DEBUG_FAULT_EXCEPTION,
      summary,
      loc.file_name(),
      static_cast<uint32_t>(loc.line()),
      loc.function_name());
  return status;
}

inline void setBusSink(ofsn_debug_sink_fn sink, void* userdata) noexcept {
  spinLockBus(g_diagnostic_bus.lock);
  g_diagnostic_bus.sink = sink;
  g_diagnostic_bus.sink_userdata = sink == nullptr ? nullptr : userdata;
  spinUnlockBus(g_diagnostic_bus.lock);
}

inline void snapshotBusSinkAndMode(
    ofsn_debug_sink_fn* outSink,
    void** outUserdata,
    uint32_t* outMode,
    uint32_t* outMinLevel,
    uint32_t* outFlags) noexcept {
  spinLockBus(g_diagnostic_bus.lock);
  if (outSink != nullptr) *outSink = g_diagnostic_bus.sink;
  if (outUserdata != nullptr) *outUserdata = g_diagnostic_bus.sink_userdata;
  if (outMode != nullptr) *outMode = g_diagnostic_bus.mode;
  if (outMinLevel != nullptr) *outMinLevel = g_diagnostic_bus.min_level;
  if (outFlags != nullptr) *outFlags = g_diagnostic_bus.flags;
  spinUnlockBus(g_diagnostic_bus.lock);
}

}  // namespace ofsl::runtime::detail

#endif /* __cplusplus */

#endif /* OFSN_DEBUG_INTERNAL_HPP */

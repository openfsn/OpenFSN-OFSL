// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
// platform 信号监听与运行态共享 Core：SignalWatch 句柄与 ownerCleanup、libuv OS 运行态快照（零 STL findings、零异常）。

#include "platform_core.h"

#include "../../pal/platform/platform_signals_runtime_pal.hpp"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <array>
#include <atomic>
#include <charconv>
#include <cmath>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <new>

namespace ofsl::platform {
namespace {

constexpr std::size_t kMaxSignalWatches = 32u;
constexpr std::uint32_t kMaxSignalWaitMs = 60'000u;
constexpr std::size_t kMaxJsonOutBytes = 65'536u;

struct SignalWatchSlot final {
  std::uintptr_t identity = 0;
  pal::SignalWatchPal* watch = nullptr;
  bool busy = false;
  bool closing = false;
  std::atomic<bool> stopRequested{false};
};

std::mutex gWatchRegistryMutex;
std::condition_variable gWatchRegistryCv;
std::array<SignalWatchSlot, kMaxSignalWatches> gWatchSlots{};
std::uintptr_t gWatchGeneration = 0;

SignalWatchSlot* findWatchSlotLocked(ofsn_platform_signal_watch_t* handle) noexcept {
  const auto identity = reinterpret_cast<std::uintptr_t>(handle);
  if (identity == 0u) return nullptr;
  auto& slot = gWatchSlots[(identity - 1u) % gWatchSlots.size()];
  return (slot.identity == identity && slot.watch != nullptr) ? &slot : nullptr;
}

void resetWatchSlotLocked(SignalWatchSlot& slot) noexcept {
  slot.identity = 0;
  slot.watch = nullptr;
  slot.busy = false;
  slot.closing = false;
  slot.stopRequested.store(false, std::memory_order_release);
}

class CanonicalBuffer final {
public:
  CanonicalBuffer() noexcept = default;
  ~CanonicalBuffer() noexcept { delete[] data_; }
  CanonicalBuffer(const CanonicalBuffer&) = delete;
  CanonicalBuffer& operator=(const CanonicalBuffer&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0u) return true;
    if (len > kMaxJsonOutBytes || size_ > kMaxJsonOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0u ? 256u : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxJsonOutBytes / 2u) ? (nextCap * 2u) : kMaxJsonOutBytes;
      }
      if (nextCap < needed) return false;
      char* next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0u) std::memcpy(next, data_, size_);
      delete[] data_;
      data_ = next;
      capacity_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* lit) noexcept { return append(lit, std::strlen(lit)); }
  bool appendChar(char c) noexcept { return append(&c, 1u); }

  bool appendUInt32(std::uint32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendUInt64Quoted(std::uint64_t value) noexcept {
    char buf[32]{};
    buf[0] = '"';
    const auto res = std::to_chars(buf + 1, buf + sizeof(buf) - 1u, value, 10);
    if (res.ec != std::errc{}) return false;
    *res.ptr = '"';
    return append(buf, static_cast<std::size_t>((res.ptr - buf) + 1));
  }

  // 与 ofstd CanonicalJsonValidator::formatNumber 完全一致的有限双精度浮点数规范序列化。
  bool appendCanonicalDouble(double value) noexcept {
    if (!std::isfinite(value)) return false;
    if (value == 0.0) return appendChar('0');

    char raw[128]{};
    const auto rendered = std::to_chars(raw, raw + sizeof(raw), value, std::chars_format::general);
    if (rendered.ec != std::errc{}) return false;
    const std::size_t rawLen = static_cast<std::size_t>(rendered.ptr - raw);

    std::size_t expPos = rawLen;
    for (std::size_t i = 0; i < rawLen; ++i) {
      if (raw[i] == 'e' || raw[i] == 'E') {
        expPos = i;
        break;
      }
    }
    if (expPos == rawLen) {
      return append(raw, rawLen);
    }

    const bool negative = (raw[0] == '-');
    std::size_t mStart = negative ? 1u : 0u;
    char digits[128]{};
    std::size_t digitCount = 0;
    std::size_t integerDigits = 0;
    bool seenDot = false;
    for (std::size_t i = mStart; i < expPos; ++i) {
      if (raw[i] == '.') {
        seenDot = true;
      } else {
        if (!seenDot) ++integerDigits;
        if (digitCount < sizeof(digits)) digits[digitCount++] = raw[i];
      }
    }
    if (digitCount == 0u) return false;

    bool negExp = false;
    std::size_t eIdx = expPos + 1u;
    if (eIdx < rawLen && (raw[eIdx] == '+' || raw[eIdx] == '-')) {
      negExp = (raw[eIdx] == '-');
      ++eIdx;
    }
    int exponent = 0;
    for (; eIdx < rawLen; ++eIdx) {
      if (raw[eIdx] < '0' || raw[eIdx] > '9' || exponent > 1000) return false;
      exponent = exponent * 10 + (raw[eIdx] - '0');
    }
    if (negExp) exponent = -exponent;

    if (negative && !appendChar('-')) return false;
    const int adjustedExponent = exponent + static_cast<int>(integerDigits) - 1;
    if (adjustedExponent >= -6 && adjustedExponent < 21) {
      const int decimalIndex = static_cast<int>(integerDigits) + exponent;
      if (decimalIndex <= 0) {
        if (!appendLit("0.")) return false;
        for (int z = 0; z < -decimalIndex; ++z) {
          if (!appendChar('0')) return false;
        }
        return append(digits, digitCount);
      }
      if (decimalIndex >= static_cast<int>(digitCount)) {
        if (!append(digits, digitCount)) return false;
        for (int z = 0; z < decimalIndex - static_cast<int>(digitCount); ++z) {
          if (!appendChar('0')) return false;
        }
        return true;
      }
      const auto split = static_cast<std::size_t>(decimalIndex);
      return append(digits, split) && appendChar('.') && append(digits + split, digitCount - split);
    }

    if (!appendChar(digits[0])) return false;
    if (digitCount > 1u) {
      if (!appendChar('.') || !append(digits + 1, digitCount - 1u)) return false;
    }
    if (!appendChar('e') || !appendChar(adjustedExponent < 0 ? '-' : '+')) return false;
    const auto absExp = static_cast<std::uint32_t>(adjustedExponent < 0 ? -adjustedExponent : adjustedExponent);
    return appendUInt32(absExp);
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
          : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
      if (esc != nullptr) {
        if (!appendLit(esc)) return false;
      } else if (c < 0x20u) {
        const char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4u) & 0x0Fu], kHex[c & 0x0Fu]};
        if (!append(u, 6u)) return false;
      } else {
        if (!appendChar(static_cast<char>(c))) return false;
      }
    }
    return appendChar('"');
  }

  const char* data() const noexcept { return data_; }
  std::size_t size() const noexcept { return size_; }

private:
  char* data_ = nullptr;
  std::size_t size_ = 0;
  std::size_t capacity_ = 0;
};

ofsn_status_t writeJsonOutput(
    const CanonicalBuffer& buf, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(buf.size());
  if (outBuf == nullptr && outCap == 0u) return OFSN_OK;
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0u) std::memcpy(outBuf, buf.data(), buf.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t ownerCleanup() noexcept {
#if defined(__EMSCRIPTEN__)
  return OFSN_OK;
#else
  std::array<pal::SignalWatchPal*, kMaxSignalWatches> retired{};
  std::size_t retiredCount = 0;
  {
    std::unique_lock<std::mutex> lock(gWatchRegistryMutex);
    for (auto& slot : gWatchSlots) {
      if (slot.watch == nullptr) continue;
      slot.closing = true;
      slot.stopRequested.store(true, std::memory_order_release);
      // 主动唤醒阻塞中的系统事件/自管道，确保阻塞中的 next(timeoutMs) 毫秒级退出。
      pal::wakePlatformSignalWatch(slot.watch);
    }
    gWatchRegistryCv.wait(lock, []() noexcept {
      for (const auto& slot : gWatchSlots) {
        if (slot.watch != nullptr && slot.closing && slot.busy) {
          return false;
        }
      }
      return true;
    });
    for (auto& slot : gWatchSlots) {
      if (slot.watch == nullptr || !slot.closing) continue;
      retired[retiredCount++] = slot.watch;
      resetWatchSlotLocked(slot);
    }
    gWatchRegistryCv.notify_all();
  }
  for (std::size_t i = 0; i < retiredCount; ++i) {
    pal::destroyPlatformSignalWatch(retired[i]);
  }
  return OFSN_OK;
#endif
}

ofsn_status_t signalWatchOpen(
    const ofsn_context_t* auth,
    std::uint32_t signal_mask,
    ofsn_platform_signal_watch_t** out_handle) noexcept {
  static_cast<void>(auth);
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;

  {
    std::lock_guard<std::mutex> lock(gWatchRegistryMutex);
    bool hasFree = false;
    for (const auto& slot : gWatchSlots) {
      if (slot.identity == 0u) {
        hasFree = true;
        break;
      }
    }
    if (!hasFree) return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  pal::SignalWatchPal* watch = nullptr;
  const ofsn_status_t st = pal::openPlatformSignalWatch(signal_mask, &watch);
  if (st != OFSN_OK) return st;

  std::lock_guard<std::mutex> lock(gWatchRegistryMutex);
  for (std::size_t i = 0; i < gWatchSlots.size(); ++i) {
    if (gWatchSlots[i].identity != 0u) continue;
    resetWatchSlotLocked(gWatchSlots[i]);
    gWatchSlots[i].watch = watch;
    gWatchSlots[i].identity = (++gWatchGeneration) * gWatchSlots.size() + i + 1u;
    *out_handle = reinterpret_cast<ofsn_platform_signal_watch_t*>(gWatchSlots[i].identity);
    return OFSN_OK;
  }

  pal::destroyPlatformSignalWatch(watch);
  return OFSN_ERR_RESOURCE_EXHAUSTED;
}

ofsn_status_t signalWatchNext(
    const ofsn_context_t* auth,
    ofsn_platform_signal_watch_t* handle,
    std::uint32_t timeout_ms,
    std::int32_t* out_value) noexcept {
  static_cast<void>(auth);
  if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0;
  if (timeout_ms > kMaxSignalWaitMs) return OFSN_ERR_INVALID_ARG;

  pal::SignalWatchPal* watch = nullptr;
  std::uintptr_t identity = 0;
  const std::atomic<bool>* stopFlag = nullptr;
  {
    std::lock_guard<std::mutex> lock(gWatchRegistryMutex);
    auto* slot = findWatchSlotLocked(handle);
    if (slot == nullptr || slot->closing) return OFSN_ERR_NOT_INITIALIZED;
    if (slot->busy) return OFSN_ERR_BUSY;
    slot->busy = true;
    slot->stopRequested.store(false, std::memory_order_release);
    watch = slot->watch;
    identity = slot->identity;
    stopFlag = &slot->stopRequested;
  }

  const std::int32_t signalBit = watch->next(timeout_ms, stopFlag);

  {
    std::lock_guard<std::mutex> lock(gWatchRegistryMutex);
    auto* slot = findWatchSlotLocked(handle);
    if (slot != nullptr && slot->identity == identity) {
      slot->busy = false;
      gWatchRegistryCv.notify_all();
    }
  }
  *out_value = signalBit;
  return OFSN_OK;
}

ofsn_status_t signalWatchClose(ofsn_platform_signal_watch_t* handle) noexcept {
  if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  pal::SignalWatchPal* retired = nullptr;
  {
    std::lock_guard<std::mutex> lock(gWatchRegistryMutex);
    auto* slot = findWatchSlotLocked(handle);
    if (slot == nullptr) return OFSN_OK;  // 幂等释放
    if (slot->busy) return OFSN_ERR_BUSY;
    if (slot->closing) return OFSN_OK;
    retired = slot->watch;
    resetWatchSlotLocked(*slot);
  }
  pal::destroyPlatformSignalWatch(retired);
  return OFSN_OK;
}

ofsn_status_t osRuntimeStats(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if (out_buf == nullptr && out_cap != 0u) return OFSN_ERR_NULL_PTR;

  pal::RawOsRuntimeStats raw{};
  const ofsn_status_t palSt = pal::queryPlatformOsRuntimeStats(&raw);
  if (palSt != OFSN_OK) return palSt;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(raw.hostname), raw.hostnameLen)) {
    return OFSN_ERR_INTERNAL;
  }

  // 键严格按 UTF-8 字典序排列：cpuCount, freeMemoryBytes, hostname, loadAvg1, loadAvg15, loadAvg5, parentProcessId, processId, totalMemoryBytes, uptimeSeconds
  CanonicalBuffer json;
  const bool ok = json.appendLit("{\"cpuCount\":") && json.appendUInt32(raw.cpuCount)
      && json.appendLit(",\"freeMemoryBytes\":") && json.appendUInt64Quoted(raw.freeMemoryBytes)
      && json.appendLit(",\"hostname\":") && json.appendJsonString(raw.hostname, raw.hostnameLen)
      && json.appendLit(",\"loadAvg1\":") && json.appendCanonicalDouble(raw.loadAvg1)
      && json.appendLit(",\"loadAvg15\":") && json.appendCanonicalDouble(raw.loadAvg15)
      && json.appendLit(",\"loadAvg5\":") && json.appendCanonicalDouble(raw.loadAvg5)
      && json.appendLit(",\"parentProcessId\":") && json.appendUInt32(raw.parentProcessId)
      && json.appendLit(",\"processId\":") && json.appendUInt32(raw.processId)
      && json.appendLit(",\"totalMemoryBytes\":") && json.appendUInt64Quoted(raw.totalMemoryBytes)
      && json.appendLit(",\"uptimeSeconds\":") && json.appendCanonicalDouble(raw.uptimeSeconds)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

}  // namespace ofsl::platform

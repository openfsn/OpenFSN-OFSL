// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_SIGNALS_RUNTIME_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_SIGNALS_RUNTIME_PAL_HPP_

// Windows 信号监听与运行态快照 PAL：SetConsoleCtrlHandler 异步信号安全监听、libuv OS 运行态快照。

#include "../platform_signals_runtime_pal.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <limits>
#include <mutex>
#include <new>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#if ((defined(OFSL_PLATFORM_USE_LIBUV) && OFSL_PLATFORM_USE_LIBUV) || (defined(OFSL_RUNTIME_USE_LIBUV) && OFSL_RUNTIME_USE_LIBUV)) && !defined(__EMSCRIPTEN__)
#include <uv.h>
#define OFSL_PAL_WINDOWS_HAS_LIBUV 1
#else
#define OFSL_PAL_WINDOWS_HAS_LIBUV 0
#endif

namespace ofsl::platform::pal {
namespace detail {

#if defined(_WIN32)
constexpr std::size_t kWinSignalKinds = 4;
constexpr std::size_t kMaxWinWatchSlots = 64;
inline std::array<std::atomic<std::uint32_t>, kWinSignalKinds> gWinSignalCounters{};
inline std::array<std::atomic<int>, kWinSignalKinds> gWinSignalActiveRefs{};
// 常驻自动重置事件槽位池：永不关闭句柄，确保 SetConsoleCtrlHandler 内无锁 SetEvent 绝无句柄复用竞争。
inline std::array<std::atomic<HANDLE>, kMaxWinWatchSlots> gWinSlotEvents{};
inline std::array<std::atomic<std::uint32_t>, kMaxWinWatchSlots> gWinSlotMasks{};
inline std::array<bool, kMaxWinWatchSlots> gWinSlotOccupied{};
inline std::mutex gWinSignalInstallMutex;
inline bool gWinHandlerInstalled = false;

static_assert(std::atomic<std::uint32_t>::is_always_lock_free, "信号计数原子变量必须无锁");
static_assert(std::atomic<HANDLE>::is_always_lock_free, "事件句柄原子变量必须无锁");

// 控制台信号回调仅执行无锁原子递增与 SetEvent 唤醒，严禁堆分配或加锁。
inline BOOL WINAPI winConsoleSignalHandler(DWORD ctrlType) noexcept {
  int index = -1;
  switch (ctrlType) {
    case CTRL_C_EVENT:
      index = 0;
      break;
    case CTRL_CLOSE_EVENT:
    case CTRL_LOGOFF_EVENT:
    case CTRL_SHUTDOWN_EVENT:
      index = 1;
      break;
    case CTRL_BREAK_EVENT:
      index = 3;
      break;
    default:
      break;
  }
  if (index < 0) return FALSE;
  const auto slotIndex = static_cast<std::size_t>(index);
  if (gWinSignalActiveRefs[slotIndex].load(std::memory_order_acquire) <= 0) {
    return FALSE;
  }
  gWinSignalCounters[slotIndex].fetch_add(1u, std::memory_order_release);
  const std::uint32_t bit = 1u << slotIndex;
  for (std::size_t s = 0; s < kMaxWinWatchSlots; ++s) {
    if ((gWinSlotMasks[s].load(std::memory_order_acquire) & bit) != 0u) {
      HANDLE ev = gWinSlotEvents[s].load(std::memory_order_acquire);
      if (ev != nullptr) SetEvent(ev);
    }
  }
  return TRUE;
}

inline std::size_t acquireWinWatchSlotLocked(std::uint32_t mask, HANDLE* outEvent) noexcept {
  if (outEvent != nullptr) *outEvent = nullptr;
  for (std::size_t s = 0; s < kMaxWinWatchSlots; ++s) {
    if (gWinSlotOccupied[s]) continue;
    HANDLE ev = gWinSlotEvents[s].load(std::memory_order_acquire);
    if (ev == nullptr) {
      ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
      if (ev == nullptr) return kMaxWinWatchSlots;
      gWinSlotEvents[s].store(ev, std::memory_order_release);
    } else {
      ResetEvent(ev);
    }
    gWinSlotOccupied[s] = true;
    gWinSlotMasks[s].store(mask, std::memory_order_release);
    if (outEvent != nullptr) *outEvent = ev;
    return s;
  }
  return kMaxWinWatchSlots;
}

inline void releaseWinWatchSlotLocked(std::size_t slot) noexcept {
  if (slot >= kMaxWinWatchSlots) return;
  gWinSlotMasks[slot].store(0u, std::memory_order_release);
  gWinSlotOccupied[slot] = false;
}

class WinSignalWatch final : public SignalWatchPal {
public:
  explicit WinSignalWatch(std::uint32_t mask) noexcept : mask_(mask) {
    std::lock_guard<std::mutex> lock(gWinSignalInstallMutex);
    slotIndex_ = acquireWinWatchSlotLocked(mask_, &wakeEvent_);
    if (slotIndex_ >= kMaxWinWatchSlots || wakeEvent_ == nullptr) {
      slotIndex_ = kMaxWinWatchSlots;
      wakeEvent_ = nullptr;
      valid_ = false;
      return;
    }
    valid_ = true;
    for (std::size_t i = 0; i < kWinSignalKinds; ++i) {
      seen_[i] = gWinSignalCounters[i].load(std::memory_order_acquire);
      if ((mask_ & (1u << i)) != 0u) {
        gWinSignalActiveRefs[i].fetch_add(1, std::memory_order_acq_rel);
      }
    }
    if (!gWinHandlerInstalled) {
      if (SetConsoleCtrlHandler(winConsoleSignalHandler, TRUE) != FALSE) {
        gWinHandlerInstalled = true;
      }
    }
  }

  ~WinSignalWatch() noexcept override {
    if (!valid_) return;
    std::lock_guard<std::mutex> lock(gWinSignalInstallMutex);
    releaseWinWatchSlotLocked(slotIndex_);
    for (std::size_t i = 0; i < kWinSignalKinds; ++i) {
      if ((mask_ & (1u << i)) != 0u) {
        gWinSignalActiveRefs[i].fetch_sub(1, std::memory_order_acq_rel);
      }
    }
    bool anyActive = false;
    for (const auto& ref : gWinSignalActiveRefs) {
      if (ref.load(std::memory_order_acquire) > 0) {
        anyActive = true;
        break;
      }
    }
    if (!anyActive && gWinHandlerInstalled) {
      SetConsoleCtrlHandler(winConsoleSignalHandler, FALSE);
      gWinHandlerInstalled = false;
    }
  }

  bool isValid() const noexcept { return valid_; }

  // 无锁主动唤醒阻塞中的 WaitForSingleObject，确保 ownerCleanup 毫秒级退出。
  void wake() noexcept {
    if (wakeEvent_ != nullptr) {
      SetEvent(wakeEvent_);
    }
  }

  std::int32_t next(std::uint32_t timeoutMs, const std::atomic<bool>* stopFlag) noexcept override {
    const auto start = std::chrono::steady_clock::now();
    const auto duration = std::chrono::milliseconds(timeoutMs);
    for (;;) {
      for (std::size_t i = 0; i < kWinSignalKinds; ++i) {
        if ((mask_ & (1u << i)) == 0u) continue;
        const std::uint32_t current = gWinSignalCounters[i].load(std::memory_order_acquire);
        if (current != seen_[i]) {
          ++seen_[i];
          return static_cast<std::int32_t>(1u << i);
        }
      }
      if ((stopFlag != nullptr && stopFlag->load(std::memory_order_acquire)) || timeoutMs == 0u) {
        return 0;
      }
      const auto elapsed = std::chrono::steady_clock::now() - start;
      if (elapsed >= duration) {
        return 0;
      }
      if (wakeEvent_ == nullptr) {
        return 0;
      }
      const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(duration - elapsed).count();
      const std::uint64_t remainingU64 = remaining > 0 ? static_cast<std::uint64_t>(remaining) : 1ULL;
      const DWORD maxWait = (std::numeric_limits<DWORD>::max)() - 1u;
      const DWORD waitMs = static_cast<DWORD>(std::min<std::uint64_t>(remainingU64, static_cast<std::uint64_t>(maxWait)));
      const DWORD waitRc = WaitForSingleObject(wakeEvent_, waitMs);
      if (waitRc == WAIT_TIMEOUT) {
        for (std::size_t i = 0; i < kWinSignalKinds; ++i) {
          if ((mask_ & (1u << i)) == 0u) continue;
          const std::uint32_t current = gWinSignalCounters[i].load(std::memory_order_acquire);
          if (current != seen_[i]) {
            ++seen_[i];
            return static_cast<std::int32_t>(1u << i);
          }
        }
        return 0;
      }
      if (waitRc != WAIT_OBJECT_0) {
        return 0;
      }
    }
  }

private:
  std::uint32_t mask_;
  std::size_t slotIndex_ = kMaxWinWatchSlots;
  HANDLE wakeEvent_ = nullptr;
  bool valid_ = false;
  std::array<std::uint32_t, kWinSignalKinds> seen_{};
};
#endif

}  // namespace detail

ofsn_status_t openPlatformSignalWatch(std::uint32_t signalMask, SignalWatchPal** outWatch) noexcept {
  if (outWatch == nullptr) return OFSN_ERR_NULL_PTR;
  *outWatch = nullptr;
  if (signalMask == 0u || (signalMask & ~15u) != 0u) return OFSN_ERR_INVALID_ARG;
#if defined(_WIN32)
  constexpr std::uint32_t kSupportedMask = 1u | 2u | 8u;
  if ((signalMask & ~kSupportedMask) != 0u) return OFSN_ERR_NOT_SUPPORTED;
  auto* watch = new (std::nothrow) detail::WinSignalWatch(signalMask);
  if (watch == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!watch->isValid()) {
    delete watch;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  *outWatch = watch;
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

void wakePlatformSignalWatch(SignalWatchPal* watch) noexcept {
#if defined(_WIN32)
  if (watch != nullptr) {
    static_cast<detail::WinSignalWatch*>(watch)->wake();
  }
#else
  static_cast<void>(watch);
#endif
}

void destroyPlatformSignalWatch(SignalWatchPal* watch) noexcept {
  delete watch;
}

ofsn_status_t queryPlatformOsRuntimeStats(RawOsRuntimeStats* outStats) noexcept {
  if (outStats == nullptr) return OFSN_ERR_NULL_PTR;
  *outStats = RawOsRuntimeStats{};
#if OFSL_PAL_WINDOWS_HAS_LIBUV
  double uptime = 0.0;
  if (uv_uptime(&uptime) != 0 || !std::isfinite(uptime) || uptime < 0.0) {
    return OFSN_ERR_INTERNAL;
  }
  double load[3]{};
  uv_loadavg(load);
  for (int i = 0; i < 3; ++i) {
    if (!std::isfinite(load[i]) || load[i] < 0.0) load[i] = 0.0;
  }
  char hostBuf[256]{};
  std::size_t hostSize = sizeof(hostBuf);
  if (uv_os_gethostname(hostBuf, &hostSize) != 0) {
    return OFSN_ERR_INTERNAL;
  }
  if (hostSize >= sizeof(hostBuf)) hostSize = sizeof(hostBuf) - 1u;
  hostBuf[hostSize] = '\0';

  const std::uint64_t totalMem = uv_get_total_memory();
  const std::uint64_t freeMem = uv_get_free_memory();

  uv_cpu_info_t* cpus = nullptr;
  int cpuCount = 0;
  if (uv_cpu_info(&cpus, &cpuCount) != 0 || cpuCount < 0) {
    return OFSN_ERR_INTERNAL;
  }
  uv_free_cpu_info(cpus, cpuCount);

  const uv_pid_t pid = uv_os_getpid();
  const uv_pid_t ppid = uv_os_getppid();

  outStats->uptimeSeconds = uptime;
  outStats->loadAvg1 = load[0];
  outStats->loadAvg5 = load[1];
  outStats->loadAvg15 = load[2];
  std::memcpy(outStats->hostname, hostBuf, hostSize + 1u);
  outStats->hostnameLen = hostSize;
  outStats->totalMemoryBytes = totalMem;
  outStats->freeMemoryBytes = freeMem;
  outStats->cpuCount = static_cast<std::uint32_t>(cpuCount);
  outStats->processId = pid > 0 ? static_cast<std::uint32_t>(pid) : 0u;
  outStats->parentProcessId = ppid > 0 ? static_cast<std::uint32_t>(ppid) : 0u;
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_SIGNALS_RUNTIME_PAL_HPP_

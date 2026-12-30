// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_SIGNALS_RUNTIME_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_SIGNALS_RUNTIME_PAL_HPP_

// macOS 信号监听与运行态快照 PAL：sigaction 异步信号安全监听、libuv OS 运行态快照。

#include "../platform_signals_runtime_pal.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <climits>
#include <cmath>
#include <cstring>
#include <mutex>
#include <new>

#if defined(__APPLE__) && defined(__MACH__)
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <poll.h>
#include <unistd.h>
#endif

#if ((defined(OFSL_PLATFORM_USE_LIBUV) && OFSL_PLATFORM_USE_LIBUV) || (defined(OFSL_RUNTIME_USE_LIBUV) && OFSL_RUNTIME_USE_LIBUV)) && !defined(__EMSCRIPTEN__)
#include <uv.h>
#define OFSL_PAL_MACOS_HAS_LIBUV 1
#else
#define OFSL_PAL_MACOS_HAS_LIBUV 0
#endif

namespace ofsl::platform::pal {
namespace detail {

#if defined(__APPLE__) && defined(__MACH__)
constexpr std::size_t kMacSignalKinds = 4;
constexpr std::size_t kMaxMacWatchSlots = 64;
constexpr int kMacSignalNumbers[kMacSignalKinds] = {SIGINT, SIGTERM, SIGHUP, 0};
inline std::array<std::atomic<std::uint32_t>, kMacSignalKinds> gMacSignalCounters{};
inline std::array<std::atomic<int>, kMacSignalKinds> gMacSignalActiveRefs{};
inline std::array<struct sigaction, kMacSignalKinds> gMacPreviousActions{};
// 常驻自管道池：按槽位惰性创建且永不关闭，保证信号处理器内 write 严格 async-signal-safe 且无 FD 复用风险。
inline std::array<std::atomic<int>, kMaxMacWatchSlots> gMacSlotWriteFds{};
inline std::array<std::atomic<std::uint32_t>, kMaxMacWatchSlots> gMacSlotMasks{};
inline std::array<int, kMaxMacWatchSlots> gMacSlotReadFds{};
inline std::array<bool, kMaxMacWatchSlots> gMacSlotInitialized{};
inline std::array<bool, kMaxMacWatchSlots> gMacSlotOccupied{};
inline std::mutex gMacSignalInstallMutex;

extern "C" inline void macSignalHandler(int signo) noexcept {
  const int savedErrno = errno;
  for (std::size_t i = 0; i < kMacSignalKinds; ++i) {
    if (kMacSignalNumbers[i] != 0 && kMacSignalNumbers[i] == signo) {
      gMacSignalCounters[i].fetch_add(1u, std::memory_order_release);
      const std::uint32_t bit = 1u << i;
      const std::uint8_t byte = static_cast<std::uint8_t>(bit);
      for (std::size_t s = 0; s < kMaxMacWatchSlots; ++s) {
        if ((gMacSlotMasks[s].load(std::memory_order_acquire) & bit) != 0u) {
          const int wfd = gMacSlotWriteFds[s].load(std::memory_order_acquire);
          if (wfd >= 0) {
            const ssize_t written = ::write(wfd, &byte, 1u);
            static_cast<void>(written);
          }
        }
      }
    }
  }
  errno = savedErrno;
}

inline void drainMacPipeNonBlocking(int fd) noexcept {
  if (fd < 0) return;
  char scratch[64];
  while (::read(fd, scratch, sizeof(scratch)) > 0) {}
}

inline bool configureMacNonBlockingCloexec(int fd) noexcept {
  const int fdFlags = ::fcntl(fd, F_GETFD, 0);
  const int stFlags = ::fcntl(fd, F_GETFL, 0);
  if (fdFlags < 0 || stFlags < 0) return false;
  return ::fcntl(fd, F_SETFD, fdFlags | FD_CLOEXEC) == 0
      && ::fcntl(fd, F_SETFL, stFlags | O_NONBLOCK) == 0;
}

inline std::size_t acquireMacWatchSlotLocked(std::uint32_t mask, int* outReadFd, int* outWriteFd) noexcept {
  if (outReadFd != nullptr) *outReadFd = -1;
  if (outWriteFd != nullptr) *outWriteFd = -1;
  for (std::size_t s = 0; s < kMaxMacWatchSlots; ++s) {
    if (gMacSlotOccupied[s]) continue;
    if (!gMacSlotInitialized[s]) {
      int fds[2] = {-1, -1};
      if (::pipe(fds) != 0) return kMaxMacWatchSlots;
      if (!configureMacNonBlockingCloexec(fds[0]) || !configureMacNonBlockingCloexec(fds[1])) {
        ::close(fds[0]);
        ::close(fds[1]);
        return kMaxMacWatchSlots;
      }
      gMacSlotReadFds[s] = fds[0];
      gMacSlotWriteFds[s].store(fds[1], std::memory_order_release);
      gMacSlotInitialized[s] = true;
    } else {
      drainMacPipeNonBlocking(gMacSlotReadFds[s]);
    }
    gMacSlotOccupied[s] = true;
    gMacSlotMasks[s].store(mask, std::memory_order_release);
    if (outReadFd != nullptr) *outReadFd = gMacSlotReadFds[s];
    if (outWriteFd != nullptr) *outWriteFd = gMacSlotWriteFds[s].load(std::memory_order_acquire);
    return s;
  }
  return kMaxMacWatchSlots;
}

inline void releaseMacWatchSlotLocked(std::size_t slot) noexcept {
  if (slot >= kMaxMacWatchSlots) return;
  gMacSlotMasks[slot].store(0u, std::memory_order_release);
  gMacSlotOccupied[slot] = false;
}

class MacSignalWatch final : public SignalWatchPal {
public:
  explicit MacSignalWatch(std::uint32_t mask) noexcept : mask_(mask) {
    std::lock_guard<std::mutex> lock(gMacSignalInstallMutex);
    slotIndex_ = acquireMacWatchSlotLocked(mask_, &readFd_, &writeFd_);
    if (slotIndex_ >= kMaxMacWatchSlots || readFd_ < 0 || writeFd_ < 0) {
      slotIndex_ = kMaxMacWatchSlots;
      readFd_ = -1;
      writeFd_ = -1;
      valid_ = false;
      return;
    }
    valid_ = true;
    for (std::size_t i = 0; i < kMacSignalKinds; ++i) {
      seen_[i] = gMacSignalCounters[i].load(std::memory_order_acquire);
      if ((mask_ & (1u << i)) == 0u || kMacSignalNumbers[i] == 0) continue;
      if (gMacSignalActiveRefs[i].fetch_add(1, std::memory_order_acq_rel) != 0) continue;
      struct sigaction action{};
      action.sa_handler = macSignalHandler;
      sigemptyset(&action.sa_mask);
      action.sa_flags = SA_RESTART;
      sigaction(kMacSignalNumbers[i], &action, &gMacPreviousActions[i]);
    }
  }

  ~MacSignalWatch() noexcept override {
    if (!valid_) return;
    std::lock_guard<std::mutex> lock(gMacSignalInstallMutex);
    for (std::size_t i = 0; i < kMacSignalKinds; ++i) {
      if ((mask_ & (1u << i)) == 0u || kMacSignalNumbers[i] == 0) continue;
      if (gMacSignalActiveRefs[i].fetch_sub(1, std::memory_order_acq_rel) != 1) continue;
      sigaction(kMacSignalNumbers[i], &gMacPreviousActions[i], nullptr);
    }
    releaseMacWatchSlotLocked(slotIndex_);
  }

  bool isValid() const noexcept { return valid_; }

  // 无锁向非阻塞自管道写入 1 字节，唤醒阻塞中的 ::poll 以支持 ownerCleanup 毫秒级退出。
  void wake() noexcept {
    if (writeFd_ >= 0) {
      const std::uint8_t byte = 0xFFu;
      const ssize_t written = ::write(writeFd_, &byte, 1u);
      static_cast<void>(written);
    }
  }

  std::int32_t next(std::uint32_t timeoutMs, const std::atomic<bool>* stopFlag) noexcept override {
    const auto start = std::chrono::steady_clock::now();
    const auto duration = std::chrono::milliseconds(timeoutMs);
    for (;;) {
      for (std::size_t i = 0; i < kMacSignalKinds; ++i) {
        if ((mask_ & (1u << i)) == 0u) continue;
        const std::uint32_t current = gMacSignalCounters[i].load(std::memory_order_acquire);
        if (current != seen_[i]) {
          ++seen_[i];
          return static_cast<std::int32_t>(1u << i);
        }
      }
      if ((stopFlag != nullptr && stopFlag->load(std::memory_order_acquire)) || timeoutMs == 0u) {
        return 0;
      }
      const auto elapsed = std::chrono::steady_clock::now() - start;
      if (elapsed >= duration) return 0;
      if (readFd_ < 0) return 0;
      const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(duration - elapsed).count();
      const std::uint64_t remainingU64 = remaining > 0 ? static_cast<std::uint64_t>(remaining) : 1ULL;
      const int waitMs = static_cast<int>(
          std::min<std::uint64_t>(remainingU64, static_cast<std::uint64_t>(INT_MAX)));
      struct pollfd pfd{};
      pfd.fd = readFd_;
      pfd.events = POLLIN;
      const int rc = ::poll(&pfd, 1, waitMs);
      if (rc > 0) {
        drainMacPipeNonBlocking(readFd_);
        continue;
      }
      if (rc < 0 && errno == EINTR) {
        continue;
      }
      for (std::size_t i = 0; i < kMacSignalKinds; ++i) {
        if ((mask_ & (1u << i)) == 0u) continue;
        const std::uint32_t current = gMacSignalCounters[i].load(std::memory_order_acquire);
        if (current != seen_[i]) {
          ++seen_[i];
          return static_cast<std::int32_t>(1u << i);
        }
      }
      return 0;
    }
  }

private:
  std::uint32_t mask_;
  std::size_t slotIndex_ = kMaxMacWatchSlots;
  int readFd_ = -1;
  int writeFd_ = -1;
  bool valid_ = false;
  std::array<std::uint32_t, kMacSignalKinds> seen_{};
};
#endif

}  // namespace detail

ofsn_status_t openPlatformSignalWatch(std::uint32_t signalMask, SignalWatchPal** outWatch) noexcept {
  if (outWatch == nullptr) return OFSN_ERR_NULL_PTR;
  *outWatch = nullptr;
  if (signalMask == 0u || (signalMask & ~15u) != 0u) return OFSN_ERR_INVALID_ARG;
#if defined(__APPLE__) && defined(__MACH__)
  constexpr std::uint32_t kSupportedMask = 1u | 2u | 4u;
  if ((signalMask & ~kSupportedMask) != 0u) return OFSN_ERR_NOT_SUPPORTED;
  auto* watch = new (std::nothrow) detail::MacSignalWatch(signalMask);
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
#if defined(__APPLE__) && defined(__MACH__)
  if (watch != nullptr) {
    static_cast<detail::MacSignalWatch*>(watch)->wake();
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
#if OFSL_PAL_MACOS_HAS_LIBUV
  double uptime = 0.0;
  if (uv_uptime(&uptime) != 0 || !std::isfinite(uptime) || uptime < 0.0) return OFSN_ERR_INTERNAL;
  double load[3]{};
  uv_loadavg(load);
  for (int i = 0; i < 3; ++i) {
    if (!std::isfinite(load[i]) || load[i] < 0.0) load[i] = 0.0;
  }
  char hostBuf[256]{};
  std::size_t hostSize = sizeof(hostBuf);
  if (uv_os_gethostname(hostBuf, &hostSize) != 0) return OFSN_ERR_INTERNAL;
  if (hostSize >= sizeof(hostBuf)) hostSize = sizeof(hostBuf) - 1u;
  hostBuf[hostSize] = '\0';
  uv_cpu_info_t* cpus = nullptr;
  int cpuCount = 0;
  if (uv_cpu_info(&cpus, &cpuCount) != 0 || cpuCount < 0) return OFSN_ERR_INTERNAL;
  uv_free_cpu_info(cpus, cpuCount);
  const uv_pid_t pid = uv_os_getpid();
  const uv_pid_t ppid = uv_os_getppid();
  outStats->uptimeSeconds = uptime;
  outStats->loadAvg1 = load[0];
  outStats->loadAvg5 = load[1];
  outStats->loadAvg15 = load[2];
  std::memcpy(outStats->hostname, hostBuf, hostSize + 1u);
  outStats->hostnameLen = hostSize;
  outStats->totalMemoryBytes = uv_get_total_memory();
  outStats->freeMemoryBytes = uv_get_free_memory();
  outStats->cpuCount = static_cast<std::uint32_t>(cpuCount);
  outStats->processId = pid > 0 ? static_cast<std::uint32_t>(pid) : 0u;
  outStats->parentProcessId = ppid > 0 ? static_cast<std::uint32_t>(ppid) : 0u;
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_SIGNALS_RUNTIME_PAL_HPP_

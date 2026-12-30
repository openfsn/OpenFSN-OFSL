// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// 非阻塞 Timer 唯一核心实现：Native 复用本二进制单元唯一 ofsn_async_executor（vendored libuv），WASM 共用同源状态机与单调时钟步进。

#include "execution_timer_core.h"
#include "../../runtime/ofsn_clock_provider.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <limits>
#include <mutex>
#include <new>

#if defined(OFSL_EXECUTION_USE_LIBUV) && OFSL_EXECUTION_USE_LIBUV
#include "../../runtime/ofsn_async_executor.hpp"
#include <uv.h>
#endif

struct ofsn_timer final {
  std::uint64_t magic = 0;
  std::uint64_t token = 0;
  std::int32_t state = OFSN_EXECUTION_TIMER_TIMER_STATE_IDLE;
  std::uint64_t firedCount = 0;
  std::uint64_t delayMs = 0;
  std::uint64_t intervalMs = 0;
  std::uint64_t nextFireAtNs = 0;
  std::uint64_t generation = 0;
  std::uint64_t appliedGeneration = 0;
  std::uint32_t waiters = 0;
  ofsn_status_t lastCommandStatus = OFSN_OK;
  bool active = false;
#if defined(OFSL_EXECUTION_USE_LIBUV) && OFSL_EXECUTION_USE_LIBUV
  bool uvClosing = false;
  std::uint64_t activeGeneration = 0;
  uv_timer_t* uvHandle = nullptr;
#endif
  ofsn_timer* prev = nullptr;
  ofsn_timer* next = nullptr;
};

namespace ofsl::execution_timer {

ofsn_status_t generatedCanonicalEncodeTimerSnapshot(
    const TimerSnapshot& input, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

constexpr std::uint64_t kTimerMagic = 0x4F46534C54494D52ULL;
constexpr std::uint64_t kNanosPerMs = 1'000'000ULL;
constexpr std::uint64_t kNanosPerSec = 1'000'000'000ULL;
constexpr std::uint64_t kMaxTimerMs = 86'400'000ULL * 365ULL;
constexpr std::size_t kMaxActiveTimers =
    ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoHardMax);

using TimerHandleTable = ofsl::runtime::l0::GenerationalHandleTable<ofsn_timer*, 16U>;

ofsn_timer_t* encodeTimerToken(const std::uint64_t token) noexcept {
  return reinterpret_cast<ofsn_timer_t*>(static_cast<std::uintptr_t>(token));
}

std::uint64_t decodeTimerToken(const ofsn_timer_t* timer) noexcept {
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(timer));
}

std::uint64_t saturatingAddRawNs(std::uint64_t baseNs, std::uint64_t deltaNs) noexcept {
  const std::uint64_t maxVal = (std::numeric_limits<std::uint64_t>::max)();
  if (deltaNs > maxVal - baseNs) return maxVal;
  return baseNs + deltaNs;
}

std::uint64_t saturatingAddMsToNs(std::uint64_t baseNs, std::uint64_t ms) noexcept {
  const std::uint64_t maxVal = (std::numeric_limits<std::uint64_t>::max)();
  if (ms > maxVal / kNanosPerMs) return maxVal;
  return saturatingAddRawNs(baseNs, ms * kNanosPerMs);
}

bool readMonotonicNowNs(std::uint64_t* outNs) noexcept {
  if (outNs == nullptr) return false;
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  // ClockKind::MONOTONIC = 2
  const ofsn_status_t status = ofsn_pal_clock_get_time(2, &seconds, &nanoseconds);
  if (status != OFSN_OK || seconds < 0 || nanoseconds < 0 || nanoseconds >= 1'000'000'000) {
    return false;
  }
  const auto secU64 = static_cast<std::uint64_t>(seconds);
  const auto maxSec = (std::numeric_limits<std::uint64_t>::max)() / kNanosPerSec;
  if (secU64 > maxSec) return false;
  const std::uint64_t rawNs = secU64 * kNanosPerSec + static_cast<std::uint64_t>(nanoseconds);
  static std::atomic<std::uint64_t> highWater{0};
  std::uint64_t prev = highWater.load(std::memory_order_relaxed);
  while (rawNs > prev && !highWater.compare_exchange_weak(prev, rawNs, std::memory_order_relaxed)) {}
  *outNs = rawNs > prev ? rawNs : prev;
  return true;
}

class TimerRuntime final {
public:
  TimerRuntime() noexcept = default;
  // 不在静态析构阶段回收常驻执行器，避免 Windows DLL_PROCESS_DETACH Loader Lock 死锁。
  ~TimerRuntime() noexcept = default;
  TimerRuntime(const TimerRuntime&) = delete;
  TimerRuntime& operator=(const TimerRuntime&) = delete;

  static TimerRuntime* instance() noexcept {
    static TimerRuntime* const runtime = new (std::nothrow) TimerRuntime();
    return runtime;
  }

  ofsn_status_t create(ofsn_timer_t** outHandle) noexcept {
    if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
    *outHandle = nullptr;
#if defined(OFSL_EXECUTION_USE_LIBUV) && OFSL_EXECUTION_USE_LIBUV
    // 委托本二进制单元唯一 ofsn_async_executor 惰性启动常驻 uv_loop_t。
    if (ofsl::runtime::asyncExecutorLoop() == nullptr) return OFSN_ERR_INTERNAL;
#endif
    std::lock_guard<std::mutex> lock(mutex_);
    if (activeCount_ >= kMaxActiveTimers) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto* timer = new (std::nothrow) ofsn_timer{};
    if (timer == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const std::uint64_t token = table_.allocate(timer);
    if (token == 0) {
      delete timer;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    timer->magic = kTimerMagic;
    timer->token = token;
    timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_IDLE;
    timer->active = true;
    linkActiveLocked(timer);
    *outHandle = encodeTimerToken(token);
    return OFSN_OK;
  }

  ofsn_status_t start(ofsn_timer_t* handle, std::uint64_t delayMs, std::uint64_t intervalMs) noexcept {
    if (delayMs > kMaxTimerMs || intervalMs > kMaxTimerMs) return OFSN_ERR_INVALID_ARG;
    std::uint64_t nowNs = 0;
    if (!readMonotonicNowNs(&nowNs)) return OFSN_ERR_INTERNAL;

    std::unique_lock<std::mutex> lock(mutex_);
    ofsn_timer* const timer = resolveActiveLocked(handle);
    if (timer == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED;
    timer->firedCount = 0;
    timer->delayMs = delayMs;
    timer->intervalMs = intervalMs;
    timer->nextFireAtNs = saturatingAddMsToNs(nowNs, delayMs);
    timer->generation += 1;
    timer->lastCommandStatus = OFSN_OK;
    const std::uint64_t targetGen = timer->generation;
#if defined(OFSL_EXECUTION_USE_LIBUV) && OFSL_EXECUTION_USE_LIBUV
    return syncTimerToExecutorLoopLocked(lock, timer, targetGen);
#else
    timer->appliedGeneration = targetGen;
    return OFSN_OK;
#endif
  }

  ofsn_status_t cancel(ofsn_timer_t* handle) noexcept {
    std::unique_lock<std::mutex> lock(mutex_);
    ofsn_timer* const timer = resolveActiveLocked(handle);
    if (timer == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED;
    timer->nextFireAtNs = 0;
    timer->generation += 1;
    timer->lastCommandStatus = OFSN_OK;
    const std::uint64_t targetGen = timer->generation;
#if defined(OFSL_EXECUTION_USE_LIBUV) && OFSL_EXECUTION_USE_LIBUV
    return syncTimerToExecutorLoopLocked(lock, timer, targetGen);
#else
    timer->appliedGeneration = targetGen;
    return OFSN_OK;
#endif
  }

  ofsn_status_t snapshot(ofsn_timer_t* handle, TimerSnapshot* outSnapshot) noexcept {
    if (outSnapshot == nullptr) return OFSN_ERR_NULL_PTR;
    std::uint64_t nowNs = 0;
    if (!readMonotonicNowNs(&nowNs)) return OFSN_ERR_INTERNAL;
    std::lock_guard<std::mutex> lock(mutex_);
    ofsn_timer* const timer = resolveActiveLocked(handle);
    if (timer == nullptr) return OFSN_ERR_NOT_INITIALIZED;
#if !defined(OFSL_EXECUTION_USE_LIBUV) || !OFSL_EXECUTION_USE_LIBUV
    advanceWasmTimerLocked(timer, nowNs);
#endif
    outSnapshot->state = timer->state;
    outSnapshot->firedCount = timer->firedCount;
    outSnapshot->intervalMs = timer->intervalMs;
    if (timer->state == OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED && timer->nextFireAtNs > nowNs) {
      const std::uint64_t diffNs = timer->nextFireAtNs - nowNs;
      outSnapshot->remainingMs = (diffNs + (kNanosPerMs - 1ULL)) / kNanosPerMs;
    } else {
      outSnapshot->remainingMs = 0;
    }
    return OFSN_OK;
  }

  ofsn_status_t destroy(ofsn_timer_t* handle) noexcept {
    std::unique_lock<std::mutex> lock(mutex_);
    ofsn_timer* const timer = resolveActiveLocked(handle);
    if (timer == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    unlinkActiveLocked(timer);
    timer->active = false;
    timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED;
    timer->generation += 1;
    if (timer->token != 0) {
      table_.release(timer->token);
      timer->token = 0;
    }
    // 等待所有并发中的 start()/cancel() 退出，再由唯一执行器关闭 uv_timer_t，彻底杜绝 UAF。
    cv_.wait(lock, [&]() noexcept { return timer->waiters == 0; });
#if defined(OFSL_EXECUTION_USE_LIBUV) && OFSL_EXECUTION_USE_LIBUV
    uv_timer_t* const uvHandle = timer->uvHandle;
    timer->uvHandle = nullptr;
    timer->uvClosing = true;
    lock.unlock();
    if (uvHandle != nullptr) {
      (void)ofsl::runtime::closeHandleOnAsyncExecutorLoop(
          uvHandle, &TimerRuntime::preCloseUvTimer, nullptr);
      delete uvHandle;
    }
#else
    lock.unlock();
#endif
    timer->magic = 0;
    delete timer;
    return OFSN_OK;
  }

  void destroyAll() noexcept {
    for (;;) {
      ofsn_timer_t* victim = nullptr;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        if (activeHead_ != nullptr) {
          victim = encodeTimerToken(activeHead_->token);
        }
      }
      if (victim == nullptr) break;
      static_cast<void>(destroy(victim));
    }
  }

private:
  ofsn_timer* resolveActiveLocked(const ofsn_timer_t* candidate) noexcept {
    if (candidate == nullptr) return nullptr;
    auto** slot = table_.borrow(decodeTimerToken(candidate));
    if (slot == nullptr || *slot == nullptr) return nullptr;
    ofsn_timer* const timer = *slot;
    if (timer->magic != kTimerMagic || !timer->active) return nullptr;
    return timer;
  }

  void linkActiveLocked(ofsn_timer* timer) noexcept {
    timer->prev = activeTail_;
    timer->next = nullptr;
    if (activeTail_ != nullptr) activeTail_->next = timer;
    else activeHead_ = timer;
    activeTail_ = timer;
    activeCount_ += 1;
  }

  void unlinkActiveLocked(ofsn_timer* timer) noexcept {
    if (timer->prev != nullptr) timer->prev->next = timer->next;
    else activeHead_ = timer->next;
    if (timer->next != nullptr) timer->next->prev = timer->prev;
    else activeTail_ = timer->prev;
    timer->prev = nullptr;
    timer->next = nullptr;
    if (activeCount_ > 0) activeCount_ -= 1;
  }

#if defined(OFSL_EXECUTION_USE_LIBUV) && OFSL_EXECUTION_USE_LIBUV
  struct LoopSyncTask final {
    TimerRuntime* runtime = nullptr;
    ofsn_timer* timer = nullptr;
    ofsn_status_t status = OFSN_OK;
  };

  static void preCloseUvTimer(void* opaqueHandle, void*) noexcept {
    if (opaqueHandle != nullptr) {
      (void)uv_timer_stop(static_cast<uv_timer_t*>(opaqueHandle));
    }
  }

  static void onUvTimerFired(uv_timer_t* handle) noexcept {
    if (handle == nullptr) return;
    auto* const timer = static_cast<ofsn_timer*>(handle->data);
    TimerRuntime* const self = TimerRuntime::instance();
    if (self == nullptr || timer == nullptr) return;
    std::uint64_t nowNs = 0;
    const bool hasNow = readMonotonicNowNs(&nowNs);
    std::lock_guard<std::mutex> lock(self->mutex_);
    if (!timer->active || timer->uvClosing
        || timer->state != OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED
        || timer->activeGeneration != timer->generation) {
      return;
    }
    if (timer->firedCount < (std::numeric_limits<std::uint64_t>::max)()) {
      timer->firedCount += 1;
    }
    if (timer->intervalMs == 0) {
      timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_FIRED;
      timer->nextFireAtNs = hasNow ? nowNs : 0;
      (void)uv_timer_stop(handle);
    } else {
      timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED;
      timer->nextFireAtNs = hasNow ? saturatingAddMsToNs(nowNs, timer->intervalMs) : 0;
    }
  }

  static void applyTimerStateOnLoop(void* opaqueLoop, void* userData) noexcept {
    auto* const task = static_cast<LoopSyncTask*>(userData);
    auto* const uvLoop = static_cast<uv_loop_t*>(opaqueLoop);
    if (task == nullptr || task->runtime == nullptr || task->timer == nullptr) return;
    TimerRuntime* const self = task->runtime;
    ofsn_timer* const timer = task->timer;
    std::lock_guard<std::mutex> lock(self->mutex_);
    if (!timer->active || timer->uvClosing) {
      task->status = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (timer->appliedGeneration >= timer->generation) {
      task->status = timer->lastCommandStatus;
      return;
    }
    if (timer->state == OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED) {
      if (timer->uvHandle == nullptr) {
        if (uvLoop == nullptr) {
          timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED;
          timer->lastCommandStatus = OFSN_ERR_INTERNAL;
          timer->appliedGeneration = timer->generation;
          task->status = timer->lastCommandStatus;
          return;
        }
        auto* raw = new (std::nothrow) uv_timer_t{};
        if (raw == nullptr) {
          timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED;
          timer->lastCommandStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
          timer->appliedGeneration = timer->generation;
          task->status = timer->lastCommandStatus;
          return;
        }
        if (uv_timer_init(uvLoop, raw) != 0) {
          delete raw;
          timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED;
          timer->lastCommandStatus = OFSN_ERR_INTERNAL;
          timer->appliedGeneration = timer->generation;
          task->status = timer->lastCommandStatus;
          return;
        }
        raw->data = timer;
        timer->uvHandle = raw;
      }
      (void)uv_timer_stop(timer->uvHandle);
      timer->activeGeneration = timer->generation;
      if (uv_timer_start(timer->uvHandle, &TimerRuntime::onUvTimerFired,
                         timer->delayMs, timer->intervalMs) != 0) {
        timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED;
        timer->lastCommandStatus = OFSN_ERR_INTERNAL;
      } else {
        timer->lastCommandStatus = OFSN_OK;
      }
    } else {
      if (timer->uvHandle != nullptr) {
        (void)uv_timer_stop(timer->uvHandle);
      }
      timer->activeGeneration = timer->generation;
      timer->lastCommandStatus = OFSN_OK;
    }
    timer->appliedGeneration = timer->generation;
    task->status = timer->lastCommandStatus;
  }

  ofsn_status_t syncTimerToExecutorLoopLocked(
      std::unique_lock<std::mutex>& lock,
      ofsn_timer* timer,
      std::uint64_t /*targetGen*/) noexcept {
    // WHY：持锁前先固定 waiters 防止 destroy() 提前释放 timer，再释放 mutex_ 后在 loop 线程同步执行，避免与回调死锁。
    timer->waiters += 1;
    lock.unlock();
    LoopSyncTask task{this, timer, OFSN_OK};
    const ofsn_status_t loopStatus =
        ofsl::runtime::runOnAsyncExecutorLoop(&TimerRuntime::applyTimerStateOnLoop, &task);
    lock.lock();
    timer->waiters -= 1;
    if (timer->waiters == 0) cv_.notify_all();
    if (loopStatus != OFSN_OK) return loopStatus;
    return task.status;
  }
#else
  static void advanceWasmTimerLocked(ofsn_timer* timer, std::uint64_t nowNs) noexcept {
    if (timer->state != OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED) return;
    if (nowNs < timer->nextFireAtNs) return;
    if (timer->intervalMs == 0) {
      timer->firedCount = 1;
      timer->state = OFSN_EXECUTION_TIMER_TIMER_STATE_FIRED;
      timer->nextFireAtNs = nowNs;
      return;
    }
    const std::uint64_t intervalNs = timer->intervalMs * kNanosPerMs;
    const std::uint64_t elapsedNs = nowNs - timer->nextFireAtNs;
    const std::uint64_t extraFires = intervalNs > 0 ? (elapsedNs / intervalNs) : 0;
    const std::uint64_t maxVal = (std::numeric_limits<std::uint64_t>::max)();
    const std::uint64_t increment = (extraFires < maxVal) ? (1ULL + extraFires) : maxVal;
    if (increment > maxVal - timer->firedCount) timer->firedCount = maxVal;
    else timer->firedCount += increment;
    const std::uint64_t modNs = intervalNs > 0 ? (elapsedNs % intervalNs) : 0;
    const std::uint64_t remNs = intervalNs - modNs;
    timer->nextFireAtNs = saturatingAddRawNs(nowNs, remNs);
  }
#endif

  std::mutex mutex_;
  std::condition_variable cv_;
  std::uint64_t activeCount_ = 0;
  TimerHandleTable table_{kMaxActiveTimers, TimerHandleTable::maxPlatformPointerGeneration()};
  ofsn_timer* activeHead_ = nullptr;
  ofsn_timer* activeTail_ = nullptr;
};

TimerRuntime* globalTimerRuntime() noexcept {
  return TimerRuntime::instance();
}

}  // namespace

ofsn_status_t timerCreate(ofsn_timer_t** output) noexcept {
  TimerRuntime* runtime = globalTimerRuntime();
  if (runtime == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return runtime->create(output);
}

ofsn_status_t timerDestroy(ofsn_timer_t* timer) noexcept {
  TimerRuntime* runtime = globalTimerRuntime();
  if (runtime == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return runtime->destroy(timer);
}

ofsn_status_t timerStart(
    ofsn_timer_t* timer, std::uint64_t delayMs, std::uint64_t intervalMs) noexcept {
  TimerRuntime* runtime = globalTimerRuntime();
  if (runtime == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return runtime->start(timer, delayMs, intervalMs);
}

ofsn_status_t timerCancel(ofsn_timer_t* timer) noexcept {
  TimerRuntime* runtime = globalTimerRuntime();
  if (runtime == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return runtime->cancel(timer);
}

ofsn_status_t timerPoll(
    ofsn_timer_t* timer, std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  TimerRuntime* runtime = globalTimerRuntime();
  if (runtime == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  TimerSnapshot snapshot{};
  const ofsn_status_t status = runtime->snapshot(timer, &snapshot);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeTimerSnapshot(snapshot, output, capacity, requiredLength);
}

ofsn_status_t timerGetState(
    ofsn_timer_t* timer, ofsn_execution_timer_timer_state_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  TimerRuntime* runtime = globalTimerRuntime();
  if (runtime == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  TimerSnapshot snapshot{};
  const ofsn_status_t status = runtime->snapshot(timer, &snapshot);
  if (status != OFSN_OK) return status;
  *output = snapshot.state;
  return OFSN_OK;
}

ofsn_status_t timerOwnerCleanupAll() noexcept {
  TimerRuntime* runtime = globalTimerRuntime();
  if (runtime != nullptr) {
    runtime->destroyAll();
  }
  return OFSN_OK;
}

ofsn_status_t ownerCleanup() noexcept {
  return timerOwnerCleanupAll();
}

}  // namespace ofsl::execution_timer

// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/locks
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/signaling
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/once
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/bounded-queue
// 同步核心只提供基础资源语义，生命周期与并发状态由本层统一维护。
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/conformance

#include "synchronization_core.h"

#include "ofsn_exception_status.h"
#include "ofsn_runtime.h"
#include "ofsn_runtime_errors.h"

#include <chrono>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <limits>
#include <map>
#include <mutex>
#include <stdexcept>
#include <thread>
#include <utility>
#include <vector>

namespace ofsl::synchronization {
namespace {

using Nanoseconds = std::chrono::nanoseconds;

struct MutexState final {
  std::mutex mutex;
  std::condition_variable condition;
  std::thread::id owner;
  std::atomic_size_t dependencies = 0;
  bool locked = false;
  bool terminated = false;
  bool closeFailedAtShutdown = false;
  std::size_t waiters = 0;
};

struct ReadWriteLockState final {
  std::mutex mutex;
  std::condition_variable condition;
  std::thread::id writer;
  std::map<std::thread::id, std::uint64_t> readers;
  bool terminated = false;
  bool closeFailedAtShutdown = false;
  std::size_t waiters = 0;
};

struct ConditionState final {
  explicit ConditionState(std::uint64_t mutexValue) : mutex(mutexValue) {}
  std::uint64_t mutex;
  std::condition_variable condition;
  std::mutex metadata;
  std::size_t waiters = 0;
  std::size_t oneSignals = 0;
  std::uint64_t broadcastGeneration = 0;
  bool terminated = false;
};

struct SemaphoreState final {
  SemaphoreState(std::uint64_t initial, std::uint64_t maximum) : count(initial), maximum(maximum) {}
  std::mutex mutex;
  std::condition_variable condition;
  std::uint64_t count;
  std::uint64_t maximum;
  std::size_t waiters = 0;
  bool terminated = false;
};

struct EventState final {
  EventState(bool manualValue, bool signaledValue) : manual(manualValue), signaled(signaledValue) {}
  std::mutex mutex;
  std::condition_variable condition;
  bool manual;
  bool signaled;
  std::size_t waiters = 0;
  bool terminated = false;
};

struct OnceState final {
  enum class Phase { uninitialized, running, completed };
  std::mutex mutex;
  std::condition_variable condition;
  Phase phase = Phase::uninitialized;
  std::thread::id executor;
  std::size_t waiters = 0;
  bool terminated = false;
  bool closeFailedAtShutdown = false;
};

struct QueueItem final {
  std::uint64_t deliveryToken;
  std::uint64_t scalar;
  std::vector<std::uint8_t> bytes;
};

struct BoundedQueueState final {
  BoundedQueueState(std::int32_t kindValue, std::uint64_t capacityValue, std::uint64_t maxPayload)
      : kind(kindValue), capacity(capacityValue), maxPayloadBytes(maxPayload) {}
  std::mutex mutex;
  std::condition_variable notEmpty;
  std::condition_variable notFull;
  std::int32_t kind;
  std::uint64_t capacity;
  std::uint64_t maxPayloadBytes;
  std::uint64_t payloadBytes = 0;
  bool closed = false;
  bool terminated = false;
  std::size_t waiters = 0;
  std::deque<QueueItem> items;
};

template <typename T>
std::shared_ptr<T> findState(std::mutex& mutex, std::map<std::uint64_t, std::shared_ptr<T>>& states,
                             std::uint64_t handle) noexcept {
  std::lock_guard<std::mutex> lock(mutex);
  const auto found = states.find(handle);
  return found == states.end() ? nullptr : found->second;
}

template <typename T>
void destroyState(std::mutex& mutex, std::map<std::uint64_t, std::shared_ptr<T>>& states,
                  std::uint64_t handle) {
  std::lock_guard<std::mutex> lock(mutex);
  if (states.erase(handle) != 1) throw std::invalid_argument("unknown synchronization resource");
}

bool duration(std::int64_t seconds, std::int32_t nanoseconds, Nanoseconds* output) noexcept {
  if (output == nullptr || seconds < 0 || nanoseconds < 0 || nanoseconds >= 1000000000) return false;
  constexpr auto maxSeconds = std::chrono::duration_cast<std::chrono::seconds>(Nanoseconds::max()).count();
  if (seconds > maxSeconds) return false;
  *output = std::chrono::seconds(seconds) + Nanoseconds(nanoseconds);
  return true;
}

template <typename Predicate>
bool waitFor(std::condition_variable& condition, std::unique_lock<std::mutex>& lock,
             Nanoseconds timeout, Predicate predicate) {
  if (timeout == Nanoseconds::zero()) return predicate();
  return condition.wait_for(lock, timeout, std::move(predicate));
}

bool validValueKind(std::int32_t kind) noexcept {
  return kind >= 1 && kind <= 19;
}

}  // namespace

struct SynchronizationCore::Impl final {
  std::mutex registryMutex;
  std::atomic_bool shuttingDown = false;
  std::atomic_uint64_t nextDeliveryToken = 1;
  std::uint64_t nextHandle = 1;
  std::map<std::uint64_t, std::shared_ptr<MutexState>> mutexes;
  std::map<std::uint64_t, std::shared_ptr<ReadWriteLockState>> readWriteLocks;
  std::map<std::uint64_t, std::shared_ptr<ConditionState>> conditions;
  std::map<std::uint64_t, std::shared_ptr<SemaphoreState>> semaphores;
  std::map<std::uint64_t, std::shared_ptr<EventState>> events;
  std::map<std::uint64_t, std::shared_ptr<OnceState>> onceValues;
  std::map<std::uint64_t, std::shared_ptr<BoundedQueueState>> queues;

  std::uint64_t allocateDeliveryToken() noexcept {
    auto value = nextDeliveryToken.fetch_add(1);
    if (value == 0) value = nextDeliveryToken.fetch_add(1);
    return value;
  }

  std::uint64_t allocateHandle() {
    for (std::uint64_t attempts = 0; attempts < std::numeric_limits<std::uint64_t>::max(); ++attempts) {
      const auto value = nextHandle++;
      if (nextHandle == 0) nextHandle = 1;
      if (value != 0 && !contains(value)) return value;
    }
    throw std::bad_alloc();
  }

  bool contains(std::uint64_t value) const {
    return mutexes.contains(value) || readWriteLocks.contains(value) || conditions.contains(value)
        || semaphores.contains(value) || events.contains(value) || onceValues.contains(value)
        || queues.contains(value);
  }
};

SynchronizationCore::SynchronizationCore() : impl_(std::make_unique<Impl>()) {}
SynchronizationCore::~SynchronizationCore() = default;
SynchronizationCore::Impl& SynchronizationCore::impl() noexcept { return *impl_; }

void SynchronizationCore::beginShutdown() noexcept {
  std::lock_guard<std::mutex> registryLock(impl_->registryMutex);
  impl_->shuttingDown.store(true, std::memory_order_release);
  for (const auto& [handle, state] : impl_->mutexes) {
    { std::lock_guard<std::mutex> lock(state->mutex); state->closeFailedAtShutdown = state->locked; state->terminated = true; state->locked = false; state->owner = {}; }
    state->condition.notify_all();
  }
  for (const auto& [handle, state] : impl_->readWriteLocks) {
    { std::lock_guard<std::mutex> lock(state->mutex); state->closeFailedAtShutdown = state->writer != std::thread::id{} || !state->readers.empty(); state->terminated = true; state->writer = {}; state->readers.clear(); }
    state->condition.notify_all();
  }
  for (const auto& [handle, state] : impl_->conditions) {
    { std::lock_guard<std::mutex> lock(state->metadata); state->terminated = true; }
    state->condition.notify_all();
  }
  for (const auto& [handle, state] : impl_->semaphores) {
    { std::lock_guard<std::mutex> lock(state->mutex); state->terminated = true; }
    state->condition.notify_all();
  }
  for (const auto& [handle, state] : impl_->events) {
    { std::lock_guard<std::mutex> lock(state->mutex); state->terminated = true; }
    state->condition.notify_all();
  }
  for (const auto& [handle, state] : impl_->onceValues) {
    { std::lock_guard<std::mutex> lock(state->mutex); state->closeFailedAtShutdown = state->phase == OnceState::Phase::running; state->terminated = true; state->executor = {}; }
    state->condition.notify_all();
  }
  for (const auto& [handle, state] : impl_->queues) {
    { std::lock_guard<std::mutex> lock(state->mutex); state->terminated = true; state->closed = true; }
    state->notEmpty.notify_all();
    state->notFull.notify_all();
  }
}

template <typename T>
std::uint64_t insertState(SynchronizationCore::Impl& impl,
                          std::map<std::uint64_t, std::shared_ptr<T>>& states,
                          std::shared_ptr<T> state) {
  std::lock_guard<std::mutex> lock(impl.registryMutex);
  const auto handle = impl.allocateHandle();
  states.emplace(handle, std::move(state));
  return handle;
}

std::uint64_t SynchronizationCore::mutexCreate() {
  return insertState(*impl_, impl_->mutexes, std::make_shared<MutexState>());
}
void SynchronizationCore::mutexDestroy(std::uint64_t mutex) {
  const auto state = findState(impl_->registryMutex, impl_->mutexes, mutex);
  if (!state) throw std::invalid_argument("unknown mutex");
  {
    std::lock_guard<std::mutex> stateLock(state->mutex);
    if (state->dependencies.load(std::memory_order_acquire) != 0
        || state->closeFailedAtShutdown
        || (state->locked && !impl_->shuttingDown.load(std::memory_order_acquire))) {
      throw ofsl::runtime::BusyError();
    }
  }
  destroyState(impl_->registryMutex, impl_->mutexes, mutex);
}
std::uint64_t SynchronizationCore::readWriteLockCreate() {
  return insertState(*impl_, impl_->readWriteLocks, std::make_shared<ReadWriteLockState>());
}
void SynchronizationCore::readWriteLockDestroy(std::uint64_t handle) {
  const auto state = findState(impl_->registryMutex, impl_->readWriteLocks, handle);
  if (!state) throw std::invalid_argument("unknown read write lock");
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->closeFailedAtShutdown || (!impl_->shuttingDown.load(std::memory_order_acquire) && (state->writer != std::thread::id{} || !state->readers.empty()))) throw ofsl::runtime::BusyError(); }
  destroyState(impl_->registryMutex, impl_->readWriteLocks, handle);
}
std::uint64_t SynchronizationCore::conditionCreate(std::uint64_t mutex) {
  auto state = std::make_shared<ConditionState>(mutex);
  std::lock_guard<std::mutex> lock(impl_->registryMutex);
  const auto parent = impl_->mutexes.find(mutex);
  if (parent == impl_->mutexes.end()) throw std::invalid_argument("unknown mutex");
  const auto handle = impl_->allocateHandle();
  parent->second->dependencies.fetch_add(1, std::memory_order_acq_rel);
  try {
    impl_->conditions.emplace(handle, std::move(state));
  } catch (...) {
    parent->second->dependencies.fetch_sub(1, std::memory_order_acq_rel);
    throw;
  }
  return handle;
}
void SynchronizationCore::conditionDestroy(std::uint64_t handle) {
  const auto state = findState(impl_->registryMutex, impl_->conditions, handle);
  if (!state) throw std::invalid_argument("unknown condition");
  { std::lock_guard<std::mutex> lock(state->metadata); if (state->waiters != 0 && !impl_->shuttingDown.load(std::memory_order_acquire)) throw ofsl::runtime::BusyError(); }
  destroyState(impl_->registryMutex, impl_->conditions, handle);
  const auto parent = findState(impl_->registryMutex, impl_->mutexes, state->mutex);
  if (parent) parent->dependencies.fetch_sub(1, std::memory_order_acq_rel);
}
std::uint64_t SynchronizationCore::semaphoreCreate(std::uint64_t initial, std::uint64_t maximum) {
  if (maximum == 0 || initial > maximum) throw std::invalid_argument("invalid semaphore bounds");
  return insertState(*impl_, impl_->semaphores, std::make_shared<SemaphoreState>(initial, maximum));
}
void SynchronizationCore::semaphoreDestroy(std::uint64_t handle) {
  const auto state = findState(impl_->registryMutex, impl_->semaphores, handle);
  if (!state) throw std::invalid_argument("unknown semaphore");
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->waiters != 0 && !impl_->shuttingDown.load(std::memory_order_acquire)) throw ofsl::runtime::BusyError(); }
  destroyState(impl_->registryMutex, impl_->semaphores, handle);
}
std::uint64_t SynchronizationCore::eventCreate(std::int32_t mode, std::int32_t signaled) {
  if ((mode != 1 && mode != 2) || (signaled != 0 && signaled != 1)) throw std::invalid_argument("invalid event");
  return insertState(*impl_, impl_->events, std::make_shared<EventState>(mode == 2, signaled != 0));
}
void SynchronizationCore::eventDestroy(std::uint64_t handle) {
  const auto state = findState(impl_->registryMutex, impl_->events, handle);
  if (!state) throw std::invalid_argument("unknown event");
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->waiters != 0 && !impl_->shuttingDown.load(std::memory_order_acquire)) throw ofsl::runtime::BusyError(); }
  destroyState(impl_->registryMutex, impl_->events, handle);
}
std::uint64_t SynchronizationCore::onceCreate() {
  return insertState(*impl_, impl_->onceValues, std::make_shared<OnceState>());
}
void SynchronizationCore::onceDestroy(std::uint64_t handle) {
  const auto state = findState(impl_->registryMutex, impl_->onceValues, handle);
  if (!state) throw std::invalid_argument("unknown once");
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->closeFailedAtShutdown || (!impl_->shuttingDown.load(std::memory_order_acquire) && (state->phase == OnceState::Phase::running || state->waiters != 0))) throw ofsl::runtime::BusyError(); }
  destroyState(impl_->registryMutex, impl_->onceValues, handle);
}
std::uint64_t SynchronizationCore::boundedQueueCreate(std::int32_t kind, std::uint64_t capacity,
                                                       std::uint64_t maxPayloadBytes) {
  if (!validValueKind(kind) || capacity == 0 || maxPayloadBytes == 0) throw std::invalid_argument("invalid queue bounds");
  return insertState(*impl_, impl_->queues, std::make_shared<BoundedQueueState>(kind, capacity, maxPayloadBytes));
}
void SynchronizationCore::boundedQueueDestroy(std::uint64_t handle) {
  const auto state = findState(impl_->registryMutex, impl_->queues, handle);
  if (!state) throw std::invalid_argument("unknown queue");
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->waiters != 0 && !impl_->shuttingDown.load(std::memory_order_acquire)) throw ofsl::runtime::BusyError(); }
  destroyState(impl_->registryMutex, impl_->queues, handle);
}

std::int32_t mutexLock(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED;
  auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.mutexes, handle);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex);
  if (state->locked && state->owner == std::this_thread::get_id()) return OFSN_ERR_BUSY;
  ++state->waiters;
  state->condition.wait(lock, [&] { return state->terminated || !state->locked; });
  --state->waiters;
  if (state->terminated) return OFSN_ERR_NOT_INITIALIZED;
  state->locked = true;
  state->owner = std::this_thread::get_id();
  return OFSN_OK;
}

std::int32_t mutexTryLock(SynchronizationCore* context, std::uint64_t handle, std::int64_t seconds,
                          std::int32_t nanoseconds, std::int32_t* acquired) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (!acquired) return OFSN_ERR_NULL_PTR;
  Nanoseconds timeout; if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG;
  auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.mutexes, handle);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex);
  if (state->locked && state->owner == std::this_thread::get_id()) return OFSN_ERR_BUSY;
  ++state->waiters;
  const bool success = waitFor(state->condition, lock, timeout, [&] { return state->terminated || !state->locked; });
  --state->waiters;
  if (state->terminated) return OFSN_ERR_NOT_INITIALIZED;
  if (success) { state->locked = true; state->owner = std::this_thread::get_id(); }
  *acquired = success ? 1 : 0; return OFSN_OK;
}

std::int32_t mutexUnlock(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; auto& impl = context->impl();
  const auto state = findState(impl.registryMutex, impl.mutexes, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (!state->locked || state->owner != std::this_thread::get_id()) return OFSN_ERR_INVALID_ARG; state->locked = false; state->owner = {}; }
  state->condition.notify_one(); return OFSN_OK;
}

std::int32_t readWriteLockLock(SynchronizationCore* context, std::uint64_t handle, std::int32_t mode) noexcept {
  if (!context || (mode != 1 && mode != 2)) return context ? OFSN_ERR_INVALID_ARG : OFSN_ERR_NOT_INITIALIZED;
  auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.readWriteLocks, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex);
  if (state->writer == std::this_thread::get_id() || state->readers.contains(std::this_thread::get_id())) return OFSN_ERR_BUSY;
  ++state->waiters;
  state->condition.wait(lock, [&] { return state->terminated || (state->writer == std::thread::id{} && (mode == 1 || state->readers.empty())); });
  --state->waiters;
  if (state->terminated) return OFSN_ERR_NOT_INITIALIZED;
  if (mode == 1) state->readers[std::this_thread::get_id()] = 1; else state->writer = std::this_thread::get_id();
  return OFSN_OK;
}

std::int32_t readWriteLockTryLock(SynchronizationCore* context, std::uint64_t handle, std::int32_t mode,
                                  std::int64_t seconds, std::int32_t nanoseconds, std::int32_t* acquired) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (!acquired) return OFSN_ERR_NULL_PTR; if (mode != 1 && mode != 2) return OFSN_ERR_INVALID_ARG;
  Nanoseconds timeout; if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG;
  auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.readWriteLocks, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex);
  if (state->writer == std::this_thread::get_id() || state->readers.contains(std::this_thread::get_id())) return OFSN_ERR_BUSY;
  ++state->waiters;
  const bool success = waitFor(state->condition, lock, timeout, [&] { return state->terminated || (state->writer == std::thread::id{} && (mode == 1 || state->readers.empty())); });
  --state->waiters;
  if (state->terminated) return OFSN_ERR_NOT_INITIALIZED;
  if (success) { if (mode == 1) state->readers[std::this_thread::get_id()] = 1; else state->writer = std::this_thread::get_id(); }
  *acquired = success ? 1 : 0; return OFSN_OK;
}

std::int32_t readWriteLockUnlock(SynchronizationCore* context, std::uint64_t handle, std::int32_t mode) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (mode != 1 && mode != 2) return OFSN_ERR_INVALID_ARG;
  auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.readWriteLocks, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (mode == 1) { auto found = state->readers.find(std::this_thread::get_id()); if (found == state->readers.end()) return OFSN_ERR_INVALID_ARG; state->readers.erase(found); } else { if (state->writer != std::this_thread::get_id()) return OFSN_ERR_INVALID_ARG; state->writer = {}; } }
  state->condition.notify_all(); return OFSN_OK;
}

std::int32_t conditionWait(SynchronizationCore* context, std::uint64_t conditionHandle, std::uint64_t mutexHandle,
                           std::int64_t seconds, std::int32_t nanoseconds) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; Nanoseconds timeout; if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG;
  auto& impl = context->impl(); const auto condition = findState(impl.registryMutex, impl.conditions, conditionHandle); const auto mutex = findState(impl.registryMutex, impl.mutexes, mutexHandle);
  if (!condition || !mutex || condition->mutex != mutexHandle) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> associatedLock(mutex->mutex);
  if (mutex->terminated) return OFSN_ERR_NOT_INITIALIZED;
  if (!mutex->locked || mutex->owner != std::this_thread::get_id()) return OFSN_ERR_INVALID_ARG;
  std::unique_lock<std::mutex> conditionLock(condition->metadata);
  const auto generation = condition->broadcastGeneration;
  ++condition->waiters;
  mutex->locked = false;
  mutex->owner = {};
  associatedLock.unlock();
  mutex->condition.notify_one();
  const bool signaled = waitFor(condition->condition, conditionLock, timeout, [&] { return condition->terminated || condition->oneSignals != 0 || condition->broadcastGeneration != generation; });
  if (condition->oneSignals != 0) --condition->oneSignals;
  --condition->waiters;
  if (condition->terminated) return OFSN_ERR_NOT_INITIALIZED;
  conditionLock.unlock();
  std::unique_lock<std::mutex> mutexLock(mutex->mutex);
  mutex->condition.wait(mutexLock, [&] { return mutex->terminated || !mutex->locked; });
  if (mutex->terminated) return OFSN_ERR_NOT_INITIALIZED;
  mutex->locked = true;
  mutex->owner = std::this_thread::get_id();
  return signaled ? OFSN_OK : OFSN_ERR_TIMEOUT;
}

std::int32_t conditionNotify(SynchronizationCore* context, std::uint64_t handle, std::int32_t mode) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (mode != 1 && mode != 2) return OFSN_ERR_INVALID_ARG;
  auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.conditions, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  { std::lock_guard<std::mutex> lock(state->metadata); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (mode == 1) { if (state->oneSignals < state->waiters) ++state->oneSignals; } else { ++state->broadcastGeneration; } }
  if (mode == 1) state->condition.notify_one(); else state->condition.notify_all(); return OFSN_OK;
}

std::int32_t semaphoreAcquire(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.semaphores, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex); ++state->waiters; state->condition.wait(lock, [&] { return state->terminated || state->count != 0; }); --state->waiters; if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; --state->count; return OFSN_OK;
}
std::int32_t semaphoreTryAcquire(SynchronizationCore* context, std::uint64_t handle, std::int64_t seconds, std::int32_t nanoseconds, std::int32_t* acquired) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (!acquired) return OFSN_ERR_NULL_PTR; Nanoseconds timeout; if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG;
  auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.semaphores, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex); ++state->waiters; const bool success = waitFor(state->condition, lock, timeout, [&] { return state->terminated || state->count != 0; }); --state->waiters; if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (success) --state->count; *acquired = success ? 1 : 0; return OFSN_OK;
}
std::int32_t semaphoreRelease(SynchronizationCore* context, std::uint64_t handle, std::uint64_t count) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (count == 0) return OFSN_ERR_INVALID_ARG; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.semaphores, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  { std::lock_guard<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (count > state->maximum - state->count) return OFSN_ERR_INVALID_ARG; state->count += count; }
  if (count == 1) state->condition.notify_one(); else state->condition.notify_all(); return OFSN_OK;
}

std::int32_t eventWait(SynchronizationCore* context, std::uint64_t handle, std::int64_t seconds, std::int32_t nanoseconds) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; Nanoseconds timeout; if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.events, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex); ++state->waiters; const bool success = waitFor(state->condition, lock, timeout, [&] { return state->terminated || state->signaled; }); --state->waiters; if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (!success) return OFSN_ERR_TIMEOUT; if (!state->manual) state->signaled = false; return OFSN_OK;
}
std::int32_t eventSignal(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.events, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; bool manual; { std::lock_guard<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; state->signaled = true; manual = state->manual; } if (manual) state->condition.notify_all(); else state->condition.notify_one(); return OFSN_OK;
}
std::int32_t eventReset(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.events, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; std::lock_guard<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; state->signaled = false; return OFSN_OK;
}

std::int32_t onceBegin(SynchronizationCore* context, std::uint64_t handle, std::int32_t* execute) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (!execute) return OFSN_ERR_NULL_PTR; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.onceValues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; std::lock_guard<std::mutex> lock(state->mutex);
  if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (state->phase == OnceState::Phase::running && state->executor == std::this_thread::get_id()) return OFSN_ERR_BUSY;
  if (state->phase == OnceState::Phase::uninitialized) { state->phase = OnceState::Phase::running; state->executor = std::this_thread::get_id(); *execute = 1; } else { *execute = 0; } return OFSN_OK;
}
std::int32_t onceComplete(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.onceValues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; { std::lock_guard<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (state->phase != OnceState::Phase::running || state->executor != std::this_thread::get_id()) return OFSN_ERR_INVALID_ARG; state->phase = OnceState::Phase::completed; state->executor = {}; } state->condition.notify_all(); return OFSN_OK;
}
std::int32_t onceFail(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.onceValues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; { std::lock_guard<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (state->phase != OnceState::Phase::running || state->executor != std::this_thread::get_id()) return OFSN_ERR_INVALID_ARG; state->phase = OnceState::Phase::uninitialized; state->executor = {}; } state->condition.notify_all(); return OFSN_OK;
}
std::int32_t onceWait(SynchronizationCore* context, std::uint64_t handle, std::int64_t seconds, std::int32_t nanoseconds) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; Nanoseconds timeout; if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.onceValues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; std::unique_lock<std::mutex> lock(state->mutex); if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (state->phase == OnceState::Phase::running && state->executor == std::this_thread::get_id()) return OFSN_ERR_BUSY; ++state->waiters; const bool ready = waitFor(state->condition, lock, timeout, [&] { return state->terminated || state->phase != OnceState::Phase::running; }); --state->waiters; if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (!ready) return OFSN_ERR_TIMEOUT; return state->phase == OnceState::Phase::completed ? OFSN_OK : OFSN_ERR_NOT_INITIALIZED;
}

std::int32_t boundedQueueClose(SynchronizationCore* context, std::uint64_t handle) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.queues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; { std::lock_guard<std::mutex> lock(state->mutex); state->closed = true; } state->notEmpty.notify_all(); state->notFull.notify_all(); return OFSN_OK;
}
std::int32_t boundedQueueGetSize(SynchronizationCore* context, std::uint64_t handle, std::uint64_t* output) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (!output) return OFSN_ERR_NULL_PTR; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.queues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; std::lock_guard<std::mutex> lock(state->mutex); *output = state->items.size(); return OFSN_OK;
}
std::int32_t boundedQueueGetCapacity(SynchronizationCore* context, std::uint64_t handle, std::uint64_t* output) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (!output) return OFSN_ERR_NULL_PTR; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.queues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; *output = state->capacity; return OFSN_OK;
}
std::int32_t boundedQueuePut(SynchronizationCore* context, std::uint64_t handle, std::uint64_t scalar, const std::uint8_t* bytes, std::uint64_t length, std::int64_t seconds, std::int32_t nanoseconds) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED; if (!bytes && length != 0) return OFSN_ERR_NULL_PTR; if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) return OFSN_ERR_RESOURCE_EXHAUSTED; Nanoseconds timeout; if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG; auto& impl = context->impl(); const auto state = findState(impl.registryMutex, impl.queues, handle); if (!state) return OFSN_ERR_NOT_INITIALIZED; if (length > state->maxPayloadBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try { std::vector<std::uint8_t> copied; if (length) copied.assign(bytes, bytes + length); std::unique_lock<std::mutex> lock(state->mutex); ++state->waiters; const bool ready = waitFor(state->notFull, lock, timeout, [&] { return state->terminated || state->closed || (state->items.size() < state->capacity && length <= state->maxPayloadBytes - state->payloadBytes); }); --state->waiters; if (state->terminated) return OFSN_ERR_NOT_INITIALIZED; if (!ready) return OFSN_ERR_TIMEOUT; if (state->closed) return OFSN_ERR_NOT_INITIALIZED; state->payloadBytes += length; state->items.push_back({impl.allocateDeliveryToken(), scalar, std::move(copied)}); lock.unlock(); state->notEmpty.notify_one(); return OFSN_OK; } catch (...) { return ofsl::runtime::statusFromException(std::current_exception()); }
}
std::int32_t boundedQueueTake(SynchronizationCore* context, std::uint64_t handle,
                              std::int64_t seconds, std::int32_t nanoseconds,
                              QueueTakeResult* output, std::uint64_t* token) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED;
  if (!output || !token) return OFSN_ERR_NULL_PTR;
  Nanoseconds timeout;
  if (!duration(seconds, nanoseconds, &timeout)) return OFSN_ERR_INVALID_ARG;
  auto& impl = context->impl();
  const auto state = findState(impl.registryMutex, impl.queues, handle);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  try {
    std::unique_lock<std::mutex> lock(state->mutex);
    ++state->waiters;
    const bool ready = waitFor(state->notEmpty, lock, timeout, [&] {
      return state->closed || !state->items.empty();
    });
    --state->waiters;
    if (state->terminated) return OFSN_ERR_NOT_INITIALIZED;
    if (!ready) return OFSN_ERR_TIMEOUT;
    if (state->items.empty()) {
      *output = QueueTakeResult{0, {}, false};
      *token = 0;
      return OFSN_OK;
    }
    const auto& item = state->items.front();
    *output = QueueTakeResult{item.scalar, item.bytes, true};
    *token = item.deliveryToken;
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

std::int32_t boundedQueueTakeCommit(SynchronizationCore* context, std::uint64_t handle,
                                    std::uint64_t token) noexcept {
  if (!context) return OFSN_ERR_NOT_INITIALIZED;
  if (token == 0) return OFSN_OK;
  auto& impl = context->impl();
  const auto state = findState(impl.registryMutex, impl.queues, handle);
  if (!state) return OFSN_ERR_NOT_INITIALIZED;
  std::unique_lock<std::mutex> lock(state->mutex);
  if (state->terminated) return OFSN_ERR_NOT_INITIALIZED;
  if (state->items.empty() || state->items.front().deliveryToken != token) return OFSN_ERR_BUSY;
  state->payloadBytes -= state->items.front().bytes.size();
  state->items.pop_front();
  lock.unlock();
  state->notFull.notify_one();
  return OFSN_OK;
}

void SynchronizationCore::finishCleanup() noexcept {
  std::lock_guard<std::mutex> registryLock(impl_->registryMutex);
  impl_->mutexes.clear();
  impl_->readWriteLocks.clear();
  impl_->conditions.clear();
  impl_->semaphores.clear();
  impl_->events.clear();
  impl_->onceValues.clear();
  impl_->queues.clear();
  impl_->shuttingDown.store(false, std::memory_order_release);
}

}  // namespace ofsl::synchronization

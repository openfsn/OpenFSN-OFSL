#ifndef OPENFSN_OFSL_CPP_CORE_SYNCHRONIZATION_SYNCHRONIZATION_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_SYNCHRONIZATION_SYNCHRONIZATION_CORE_H_

// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/locks
// 同步资源接口保持 C++ Core 单一实现，禁止宿主侧复制核心逻辑。
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/signaling
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/once
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/bounded-queue

#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <memory>
#include <vector>

namespace ofsl::synchronization {

struct QueueTakeResult final {
  std::uint64_t scalarPayload;
  std::vector<std::uint8_t> bytesPayload;
  bool present;
};

class SynchronizationCore final {
public:
  SynchronizationCore();
  ~SynchronizationCore();
  SynchronizationCore(const SynchronizationCore&) = delete;
  SynchronizationCore& operator=(const SynchronizationCore&) = delete;

  void beginShutdown() noexcept;
  void finishCleanup() noexcept;

  std::uint64_t mutexCreate();
  void mutexDestroy(std::uint64_t mutex);
  std::uint64_t readWriteLockCreate();
  void readWriteLockDestroy(std::uint64_t lock);
  std::uint64_t conditionCreate(std::uint64_t mutex);
  void conditionDestroy(std::uint64_t condition);
  std::uint64_t semaphoreCreate(std::uint64_t initialCount, std::uint64_t maximumCount);
  void semaphoreDestroy(std::uint64_t semaphore);
  std::uint64_t eventCreate(std::int32_t resetMode, std::int32_t initiallySignaled);
  void eventDestroy(std::uint64_t event);
  std::uint64_t onceCreate();
  void onceDestroy(std::uint64_t once);
  std::uint64_t boundedQueueCreate(std::int32_t kind, std::uint64_t capacity,
                                   std::uint64_t maxPayloadBytes);
  void boundedQueueDestroy(std::uint64_t queue);

  struct Impl;
  Impl& impl() noexcept;

private:
  std::unique_ptr<Impl> impl_;
};

std::int32_t mutexLock(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t mutexTryLock(SynchronizationCore*, std::uint64_t, std::int64_t, std::int32_t,
                          std::int32_t*) noexcept;
std::int32_t mutexUnlock(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t readWriteLockLock(SynchronizationCore*, std::uint64_t, std::int32_t) noexcept;
std::int32_t readWriteLockTryLock(SynchronizationCore*, std::uint64_t, std::int32_t,
                                  std::int64_t, std::int32_t, std::int32_t*) noexcept;
std::int32_t readWriteLockUnlock(SynchronizationCore*, std::uint64_t, std::int32_t) noexcept;
std::int32_t conditionWait(SynchronizationCore*, std::uint64_t, std::uint64_t,
                           std::int64_t, std::int32_t) noexcept;
std::int32_t conditionNotify(SynchronizationCore*, std::uint64_t, std::int32_t) noexcept;
std::int32_t semaphoreAcquire(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t semaphoreTryAcquire(SynchronizationCore*, std::uint64_t, std::int64_t,
                                 std::int32_t, std::int32_t*) noexcept;
std::int32_t semaphoreRelease(SynchronizationCore*, std::uint64_t, std::uint64_t) noexcept;
std::int32_t eventWait(SynchronizationCore*, std::uint64_t, std::int64_t, std::int32_t) noexcept;
std::int32_t eventSignal(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t eventReset(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t onceBegin(SynchronizationCore*, std::uint64_t, std::int32_t*) noexcept;
std::int32_t onceComplete(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t onceFail(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t onceWait(SynchronizationCore*, std::uint64_t, std::int64_t, std::int32_t) noexcept;
std::int32_t boundedQueueClose(SynchronizationCore*, std::uint64_t) noexcept;
std::int32_t boundedQueueGetSize(SynchronizationCore*, std::uint64_t, std::uint64_t*) noexcept;
std::int32_t boundedQueueGetCapacity(SynchronizationCore*, std::uint64_t, std::uint64_t*) noexcept;
std::int32_t boundedQueuePut(SynchronizationCore*, std::uint64_t, std::uint64_t,
                             const std::uint8_t*, std::uint64_t, std::int64_t, std::int32_t) noexcept;
std::int32_t boundedQueueTake(SynchronizationCore*, std::uint64_t, std::int64_t,
                              std::int32_t, QueueTakeResult*, std::uint64_t*) noexcept;
std::int32_t boundedQueueTakeCommit(SynchronizationCore*, std::uint64_t,
                                    std::uint64_t) noexcept;

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::synchronization

#endif

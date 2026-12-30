#include "synchronization_resource_lifecycle.h"

// @aiep ofsl-ofstd-v2-0-0-breaking-public-surface-upgrade-plan#feature/ofstd-wave2
// WHY：七类 resource 共享 physical unit 唯一 owner/Core 与跨类型 lifecycle registry。

#include <cstdint>
#include <cstring>
#include <exception>
#include <limits>
#include <vector>

namespace ofsl::synchronization {

ofsn_status_t generatedCanonicalEncodeQueueTakeResult(
    const QueueTakeResult&, std::uint8_t*, std::uint64_t,
    std::uint64_t*) noexcept;

namespace {

using detail::OperationGuard;
using detail::ResourceEnvelope;
using detail::SynchronizationOwner;

template <typename Callback>
ofsn_status_t closeCorePayload(Callback&& callback) noexcept {
  try {
    callback();
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_NOT_INITIALIZED;
  } catch (const ofsl::runtime::BusyError&) {
    return OFSN_ERR_BUSY;
  } catch (const ofsl::runtime::NotSupportedError&) {
    return OFSN_ERR_NOT_SUPPORTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t closeMutex(SynchronizationOwner& owner, std::uint64_t id) noexcept {
  return closeCorePayload([&] { owner.core.mutexDestroy(id); });
}

ofsn_status_t closeReadWriteLock(SynchronizationOwner& owner,
                                 std::uint64_t id) noexcept {
  return closeCorePayload([&] { owner.core.readWriteLockDestroy(id); });
}

ofsn_status_t closeCondition(SynchronizationOwner& owner, std::uint64_t id) noexcept {
  return closeCorePayload([&] { owner.core.conditionDestroy(id); });
}

ofsn_status_t closeSemaphore(SynchronizationOwner& owner, std::uint64_t id) noexcept {
  return closeCorePayload([&] { owner.core.semaphoreDestroy(id); });
}

ofsn_status_t closeEvent(SynchronizationOwner& owner, std::uint64_t id) noexcept {
  return closeCorePayload([&] { owner.core.eventDestroy(id); });
}

ofsn_status_t closeOnce(SynchronizationOwner& owner, std::uint64_t id) noexcept {
  return closeCorePayload([&] { owner.core.onceDestroy(id); });
}

ofsn_status_t closeBoundedQueue(SynchronizationOwner& owner,
                                std::uint64_t id) noexcept {
  return closeCorePayload([&] { owner.core.boundedQueueDestroy(id); });
}

ofsn_status_t beginCreate(OperationGuard* guard) noexcept {
  return detail::acquireOwnerOperation(guard);
}

}  // namespace

ofsn_status_t mutexCreate(ofsn_mutex_t** output) noexcept {
  OperationGuard guard;
  const auto status = beginCreate(&guard);
  if (status != OFSN_OK) return status;
  return detail::createResource(
      output, nullptr, [](SynchronizationCore& core) { return core.mutexCreate(); },
      closeMutex);
}

ofsn_status_t mutexDestroy(ofsn_mutex_t* mutex) noexcept {
  return detail::destroyResource(mutex);
}

ofsn_status_t mutexLock(ofsn_mutex_t* mutex) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::mutexLock(&core, envelopes[0]->payload);
      },
      mutex);
}

ofsn_status_t mutexTryLock(ofsn_mutex_t* mutex, std::int64_t timeoutSeconds,
                           std::int32_t timeoutNanoseconds,
                           std::int32_t* output) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::mutexTryLock(
            &core, envelopes[0]->payload, timeoutSeconds, timeoutNanoseconds, output);
      },
      mutex);
}

ofsn_status_t mutexUnlock(ofsn_mutex_t* mutex) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::mutexUnlock(&core, envelopes[0]->payload);
      },
      mutex);
}

ofsn_status_t readWriteLockCreate(ofsn_read_write_lock_t** output) noexcept {
  OperationGuard guard;
  const auto status = beginCreate(&guard);
  if (status != OFSN_OK) return status;
  return detail::createResource(
      output, nullptr,
      [](SynchronizationCore& core) { return core.readWriteLockCreate(); },
      closeReadWriteLock);
}

ofsn_status_t readWriteLockDestroy(ofsn_read_write_lock_t* lock) noexcept {
  return detail::destroyResource(lock);
}

ofsn_status_t readWriteLockLock(ofsn_read_write_lock_t* lock,
                                ofsn_synchronization_lock_mode_t mode) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::readWriteLockLock(
            &core, envelopes[0]->payload, mode);
      },
      lock);
}

ofsn_status_t readWriteLockTryLock(
    ofsn_read_write_lock_t* lock, ofsn_synchronization_lock_mode_t mode,
    std::int64_t timeoutSeconds, std::int32_t timeoutNanoseconds,
    std::int32_t* output) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::readWriteLockTryLock(
            &core, envelopes[0]->payload, mode, timeoutSeconds,
            timeoutNanoseconds, output);
      },
      lock);
}

ofsn_status_t readWriteLockUnlock(ofsn_read_write_lock_t* lock,
                                  ofsn_synchronization_lock_mode_t mode) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::readWriteLockUnlock(
            &core, envelopes[0]->payload, mode);
      },
      lock);
}

ofsn_status_t conditionCreate(ofsn_mutex_t* mutex,
                              ofsn_condition_t** output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  *output = nullptr;
  OperationGuard guard;
  const auto status = detail::acquireOperation(&guard, mutex);
  if (status != OFSN_OK) return status;
  return detail::createResource(
      output, guard.envelopes[0],
      [&](SynchronizationCore& core) {
        return core.conditionCreate(guard.envelopes[0]->payload);
      },
      closeCondition);
}

ofsn_status_t conditionDestroy(ofsn_condition_t* condition) noexcept {
  return detail::destroyResource(condition);
}

ofsn_status_t conditionWait(ofsn_condition_t* condition, ofsn_mutex_t* mutex,
                            std::int64_t timeoutSeconds,
                            std::int32_t timeoutNanoseconds) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::conditionWait(
            &core, envelopes[0]->payload, envelopes[1]->payload,
            timeoutSeconds, timeoutNanoseconds);
      },
      condition, mutex);
}

ofsn_status_t conditionNotify(ofsn_condition_t* condition,
                              ofsn_synchronization_notify_mode_t mode) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::conditionNotify(
            &core, envelopes[0]->payload, mode);
      },
      condition);
}

ofsn_status_t semaphoreCreate(std::uint64_t initialCount,
                              std::uint64_t maximumCount,
                              ofsn_semaphore_t** output) noexcept {
  OperationGuard guard;
  const auto status = beginCreate(&guard);
  if (status != OFSN_OK) return status;
  return detail::createResource(
      output, nullptr,
      [&](SynchronizationCore& core) {
        return core.semaphoreCreate(initialCount, maximumCount);
      },
      closeSemaphore);
}

ofsn_status_t semaphoreDestroy(ofsn_semaphore_t* semaphore) noexcept {
  return detail::destroyResource(semaphore);
}

ofsn_status_t semaphoreAcquire(ofsn_semaphore_t* semaphore) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::semaphoreAcquire(
            &core, envelopes[0]->payload);
      },
      semaphore);
}

ofsn_status_t semaphoreTryAcquire(ofsn_semaphore_t* semaphore,
                                  std::int64_t timeoutSeconds,
                                  std::int32_t timeoutNanoseconds,
                                  std::int32_t* output) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::semaphoreTryAcquire(
            &core, envelopes[0]->payload, timeoutSeconds,
            timeoutNanoseconds, output);
      },
      semaphore);
}

ofsn_status_t semaphoreRelease(ofsn_semaphore_t* semaphore,
                               std::uint64_t count) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::semaphoreRelease(
            &core, envelopes[0]->payload, count);
      },
      semaphore);
}

ofsn_status_t eventCreate(ofsn_synchronization_event_reset_mode_t resetMode,
                          std::int32_t initiallySignaled,
                          ofsn_event_t** output) noexcept {
  OperationGuard guard;
  const auto status = beginCreate(&guard);
  if (status != OFSN_OK) return status;
  return detail::createResource(
      output, nullptr,
      [&](SynchronizationCore& core) {
        return core.eventCreate(resetMode, initiallySignaled);
      },
      closeEvent);
}

ofsn_status_t eventDestroy(ofsn_event_t* event) noexcept {
  return detail::destroyResource(event);
}

ofsn_status_t eventWait(ofsn_event_t* event, std::int64_t timeoutSeconds,
                        std::int32_t timeoutNanoseconds) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::eventWait(
            &core, envelopes[0]->payload, timeoutSeconds, timeoutNanoseconds);
      },
      event);
}

ofsn_status_t eventSignal(ofsn_event_t* event) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::eventSignal(&core, envelopes[0]->payload);
      },
      event);
}

ofsn_status_t eventReset(ofsn_event_t* event) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::eventReset(&core, envelopes[0]->payload);
      },
      event);
}

ofsn_status_t onceCreate(ofsn_once_t** output) noexcept {
  OperationGuard guard;
  const auto status = beginCreate(&guard);
  if (status != OFSN_OK) return status;
  return detail::createResource(
      output, nullptr, [](SynchronizationCore& core) { return core.onceCreate(); },
      closeOnce);
}

ofsn_status_t onceDestroy(ofsn_once_t* once) noexcept {
  return detail::destroyResource(once);
}

ofsn_status_t onceBegin(ofsn_once_t* once, std::int32_t* output) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::onceBegin(
            &core, envelopes[0]->payload, output);
      },
      once);
}

ofsn_status_t onceComplete(ofsn_once_t* once) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::onceComplete(&core, envelopes[0]->payload);
      },
      once);
}

ofsn_status_t onceFail(ofsn_once_t* once) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::onceFail(&core, envelopes[0]->payload);
      },
      once);
}

ofsn_status_t onceWait(ofsn_once_t* once, std::int64_t timeoutSeconds,
                       std::int32_t timeoutNanoseconds) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::onceWait(
            &core, envelopes[0]->payload, timeoutSeconds, timeoutNanoseconds);
      },
      once);
}

ofsn_status_t boundedQueueCreate(
    ofsn_synchronization_queue_value_kind_t kind, std::uint64_t capacity,
    std::uint64_t maxPayloadBytes, ofsn_bounded_queue_t** output) noexcept {
  OperationGuard guard;
  const auto status = beginCreate(&guard);
  if (status != OFSN_OK) return status;
  return detail::createResource(
      output, nullptr,
      [&](SynchronizationCore& core) {
        return core.boundedQueueCreate(kind, capacity, maxPayloadBytes);
      },
      closeBoundedQueue);
}

ofsn_status_t boundedQueueDestroy(ofsn_bounded_queue_t* queue) noexcept {
  return detail::destroyResource(queue);
}

ofsn_status_t boundedQueueClose(ofsn_bounded_queue_t* queue) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::boundedQueueClose(
            &core, envelopes[0]->payload);
      },
      queue);
}

ofsn_status_t boundedQueueGetSize(ofsn_bounded_queue_t* queue,
                                  std::uint64_t* output) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::boundedQueueGetSize(
            &core, envelopes[0]->payload, output);
      },
      queue);
}

ofsn_status_t boundedQueueGetCapacity(ofsn_bounded_queue_t* queue,
                                      std::uint64_t* output) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::boundedQueueGetCapacity(
            &core, envelopes[0]->payload, output);
      },
      queue);
}

ofsn_status_t boundedQueuePut(
    ofsn_bounded_queue_t* queue, std::uint64_t scalarPayload,
    const std::uint8_t* bytesPayload, std::uint64_t bytesPayloadLength,
    std::int64_t timeoutSeconds, std::int32_t timeoutNanoseconds) noexcept {
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        return ofsl::synchronization::boundedQueuePut(
            &core, envelopes[0]->payload, scalarPayload, bytesPayload,
            bytesPayloadLength, timeoutSeconds, timeoutNanoseconds);
      },
      queue);
}

ofsn_status_t boundedQueueTake(
    ofsn_bounded_queue_t* queue, std::int64_t timeoutSeconds,
    std::int32_t timeoutNanoseconds, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  return detail::withOperation(
      [&](SynchronizationCore& core, const std::vector<ResourceEnvelope*>& envelopes) {
        QueueTakeResult prepared{};
        std::uint64_t token = 0;
        const auto status = ofsl::synchronization::boundedQueueTake(
            &core, envelopes[0]->payload, timeoutSeconds, timeoutNanoseconds,
            &prepared, &token);
        if (status != OFSN_OK) return status;
        std::uint64_t encodedLength = 0;
        auto encodeStatus = generatedCanonicalEncodeQueueTakeResult(
            prepared, nullptr, 0, &encodedLength);
        if (encodeStatus != OFSN_OK) return encodeStatus;
        if (encodedLength > static_cast<std::uint64_t>(
                std::numeric_limits<std::size_t>::max())) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        std::vector<std::uint8_t> encoded(static_cast<std::size_t>(encodedLength));
        std::uint64_t confirmedLength = 0;
        encodeStatus = generatedCanonicalEncodeQueueTakeResult(
            prepared, encoded.data(), encoded.size(), &confirmedLength);
        if (encodeStatus != OFSN_OK || confirmedLength != encodedLength) {
          return encodeStatus == OFSN_OK ? OFSN_ERR_INTERNAL : encodeStatus;
        }
        if (output == nullptr && capacity == 0) {
          *requiredLength = encodedLength;
          return OFSN_OK;
        }
        if (output == nullptr) {
          *requiredLength = encodedLength;
          return OFSN_ERR_NULL_PTR;
        }
        if (capacity < encodedLength) {
          *requiredLength = encodedLength;
          return OFSN_ERR_BUFFER_TOO_SMALL;
        }
        const auto commitStatus = ofsl::synchronization::boundedQueueTakeCommit(
            &core, envelopes[0]->payload, token);
        if (commitStatus != OFSN_OK) return commitStatus;
        if (!encoded.empty()) std::memcpy(output, encoded.data(), encoded.size());
        *requiredLength = encodedLength;
        return OFSN_OK;
      },
      queue);
}

// 清理本实例持有的全部同步原语与有界队列资源；清理后恢复为可继续创建新句柄的状态。
ofsn_status_t ownerCleanup() noexcept {
  auto& owner = detail::generatedOwner();
  std::unique_lock<std::mutex> lock(owner.registryMutex);
  if (owner.destroying) {
    owner.registryChanged.wait(lock, [&owner] {
      return owner.activeOperations == 0 && owner.registryTail == nullptr;
    });
    return OFSN_OK;
  }
  if (owner.cleaningUp) {
    owner.registryChanged.wait(lock, [&owner] {
      return !owner.cleaningUp || owner.destroying;
    });
    if (owner.destroying) {
      owner.registryChanged.wait(lock, [&owner] {
        return owner.activeOperations == 0 && owner.registryTail == nullptr;
      });
    }
    return OFSN_OK;
  }
  owner.cleaningUp = true;
  lock.unlock();
  owner.core.beginShutdown();
  lock.lock();
  owner.registryChanged.wait(lock, [&owner] { return owner.activeOperations == 0; });
  while (owner.registryTail != nullptr) {
    auto* envelope = owner.registryTail;
    owner.registryTail = envelope->previous;
    if (owner.registryTail == nullptr) owner.registryHead = nullptr;
    else owner.registryTail->next = nullptr;
    if (envelope->token != 0) {
      owner.table.release(envelope->token);
      envelope->token = 0;
    }
    if (envelope->state == detail::ResourceEnvelopeState::active
        && envelope->payload != 0 && envelope->closePayload != nullptr) {
      lock.unlock();
      static_cast<void>(envelope->closePayload(owner, envelope->payload));
      lock.lock();
    }
    if (envelope->destroyWrapper != nullptr) {
      envelope->destroyWrapper(envelope->wrapper);
    }
    delete envelope;
  }
  if (!owner.destroying) {
    lock.unlock();
    owner.core.finishCleanup();
    lock.lock();
  }
  owner.cleaningUp = false;
  owner.registryChanged.notify_all();
  return OFSN_OK;
}

}  // namespace ofsl::synchronization

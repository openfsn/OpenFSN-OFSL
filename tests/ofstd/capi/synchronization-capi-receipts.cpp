#include <cstdint>
#include <cstdio>

#include "core-capi-receipt.h"
#include "ofsn_alloc.h"
#include "cpp/c_api/ofsn_synchronization.h"

#define CAPI_CASE(key, call, observation) do { const auto status = (call); receipts.capi(key, status, ofstd::test::ReceiptReporter::statusOk(status, (observation))); } while (false)

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsn_synchronization_t* context = nullptr;
  if (ofsn_synchronization_create(&context) != OFSN_OK || context == nullptr) return 90;
  ofsn_synchronization_mutex_t* mutex = nullptr;
  ofsn_synchronization_read_write_lock_t* lock = nullptr;
  ofsn_synchronization_condition_t* condition = nullptr;
  ofsn_synchronization_semaphore_t* semaphore = nullptr;
  ofsn_synchronization_event_t* event = nullptr;
  ofsn_synchronization_once_t* once = nullptr;
  ofsn_synchronization_bounded_queue_t* queue = nullptr;
  std::int32_t value = 0;
  std::uint64_t quantity = 0;
  auto* bytes = static_cast<std::uint8_t*>(ofsn_alloc(128));
  auto* payload = static_cast<std::uint8_t*>(ofsn_alloc(3));
  if (bytes == nullptr || payload == nullptr) return 90;
  payload[0] = 1;
  payload[1] = 2;
  payload[2] = 3;

  const auto mutexCreate = ofsn_synchronization_mutex_create(context, &mutex);
  receipts.capi("synchronization:function:mutexCreate", mutexCreate, ofstd::test::ReceiptReporter::statusOk(mutexCreate, mutex != nullptr));
  CAPI_CASE("synchronization:function:mutexLock", ofsn_synchronization_mutex_lock(context, mutex), true);
  CAPI_CASE("synchronization:function:mutexUnlock", ofsn_synchronization_mutex_unlock(context, mutex), true);
  CAPI_CASE("synchronization:function:mutexTryLock", ofsn_synchronization_mutex_try_lock(context, mutex, 0, 0, &value), value == 1);
  if (ofsn_synchronization_mutex_unlock(context, mutex) != OFSN_OK) return 91;

  const auto lockCreate = ofsn_synchronization_read_write_lock_create(context, &lock);
  receipts.capi("synchronization:function:readWriteLockCreate", lockCreate, ofstd::test::ReceiptReporter::statusOk(lockCreate, lock != nullptr));
  CAPI_CASE("synchronization:function:readWriteLockLock", ofsn_synchronization_read_write_lock_lock(context, lock, OFSN_SYNCHRONIZATION_LOCK_MODE_READ), true);
  CAPI_CASE("synchronization:function:readWriteLockUnlock", ofsn_synchronization_read_write_lock_unlock(context, lock, OFSN_SYNCHRONIZATION_LOCK_MODE_READ), true);
  CAPI_CASE("synchronization:function:readWriteLockTryLock", ofsn_synchronization_read_write_lock_try_lock(context, lock, OFSN_SYNCHRONIZATION_LOCK_MODE_WRITE, 0, 0, &value), value == 1);
  if (ofsn_synchronization_read_write_lock_unlock(context, lock, OFSN_SYNCHRONIZATION_LOCK_MODE_WRITE) != OFSN_OK) return 92;

  const auto conditionCreate = ofsn_synchronization_condition_create(context, mutex, &condition);
  receipts.capi("synchronization:function:conditionCreate", conditionCreate, ofstd::test::ReceiptReporter::statusOk(conditionCreate, condition != nullptr));
  if (ofsn_synchronization_mutex_lock(context, mutex) != OFSN_OK) return 93;
  const auto conditionWait = ofsn_synchronization_condition_wait(context, condition, mutex, 0, 0);
  receipts.capiNegative("synchronization:function:conditionWait", conditionWait, OFSN_ERR_TIMEOUT);
  if (ofsn_synchronization_mutex_unlock(context, mutex) != OFSN_OK) return 94;
  CAPI_CASE("synchronization:function:conditionNotify", ofsn_synchronization_condition_notify(context, condition, OFSN_SYNCHRONIZATION_NOTIFY_MODE_ALL), true);

  const auto semaphoreCreate = ofsn_synchronization_semaphore_create(context, 1, 2, &semaphore);
  receipts.capi("synchronization:function:semaphoreCreate", semaphoreCreate, ofstd::test::ReceiptReporter::statusOk(semaphoreCreate, semaphore != nullptr));
  CAPI_CASE("synchronization:function:semaphoreAcquire", ofsn_synchronization_semaphore_acquire(context, semaphore), true);
  CAPI_CASE("synchronization:function:semaphoreTryAcquire", ofsn_synchronization_semaphore_try_acquire(context, semaphore, 0, 0, &value), value == 0);
  CAPI_CASE("synchronization:function:semaphoreRelease", ofsn_synchronization_semaphore_release(context, semaphore, 1), true);

  const auto eventCreate = ofsn_synchronization_event_create(context, OFSN_SYNCHRONIZATION_EVENT_RESET_MODE_AUTOMATIC, 1, &event);
  receipts.capi("synchronization:function:eventCreate", eventCreate, ofstd::test::ReceiptReporter::statusOk(eventCreate, event != nullptr));
  CAPI_CASE("synchronization:function:eventWait", ofsn_synchronization_event_wait(context, event, 0, 0), true);
  CAPI_CASE("synchronization:function:eventSignal", ofsn_synchronization_event_signal(context, event), true);
  CAPI_CASE("synchronization:function:eventReset", ofsn_synchronization_event_reset(context, event), true);

  const auto onceCreate = ofsn_synchronization_once_create(context, &once);
  receipts.capi("synchronization:function:onceCreate", onceCreate, ofstd::test::ReceiptReporter::statusOk(onceCreate, once != nullptr));
  CAPI_CASE("synchronization:function:onceBegin", ofsn_synchronization_once_begin(context, once, &value), value == 1);
  CAPI_CASE("synchronization:function:onceFail", ofsn_synchronization_once_fail(context, once), true);
  if (ofsn_synchronization_once_begin(context, once, &value) != OFSN_OK || value != 1) return 95;
  CAPI_CASE("synchronization:function:onceComplete", ofsn_synchronization_once_complete(context, once), true);
  CAPI_CASE("synchronization:function:onceWait", ofsn_synchronization_once_wait(context, once, 0, 0), true);

  const auto queueCreate = ofsn_synchronization_bounded_queue_create(context, OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_BYTES, 2, 32, &queue);
  receipts.capi("synchronization:function:boundedQueueCreate", queueCreate, ofstd::test::ReceiptReporter::statusOk(queueCreate, queue != nullptr));
  CAPI_CASE("synchronization:function:boundedQueueGetSize", ofsn_synchronization_bounded_queue_get_size(context, queue, &quantity), quantity == 0);
  CAPI_CASE("synchronization:function:boundedQueueGetCapacity", ofsn_synchronization_bounded_queue_get_capacity(context, queue, &quantity), quantity == 2);
  CAPI_CASE("synchronization:function:boundedQueuePut", ofsn_synchronization_bounded_queue_put(context, queue, 42, payload, 3, 0, 0), true);
  CAPI_CASE("synchronization:function:boundedQueueTake", ofsn_synchronization_bounded_queue_take(context, queue, 0, 0, bytes, 128, &quantity), quantity > 0);
  CAPI_CASE("synchronization:function:boundedQueueClose", ofsn_synchronization_bounded_queue_close(context, queue), true);

  const auto queueDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_synchronization_bounded_queue_destroy(context, queue);
  });
  const auto queueDestroy = ofstd::test::destroyRaceWinner(queueDestroyRace);
  const auto queueRepeatedDestroy = ofstd::test::destroyRaceLoser(queueDestroyRace);
  receipts.capi("synchronization:function:boundedQueueDestroy", queueDestroy, ofstd::test::ReceiptReporter::statusOk(queueDestroy));
  const auto queueUseAfterDestroy = ofsn_synchronization_bounded_queue_get_size(context, queue, &quantity);
  receipts.lifecycle("synchronization:resource:BoundedQueue",
                     queueDestroy == OFSN_OK && queueRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                     queueDestroy == OFSN_OK && queueUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(queueDestroyRace));
  const auto conditionDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_synchronization_condition_destroy(context, condition);
  });
  const auto conditionDestroy = ofstd::test::destroyRaceWinner(conditionDestroyRace);
  const auto conditionRepeatedDestroy = ofstd::test::destroyRaceLoser(conditionDestroyRace);
  receipts.capi("synchronization:function:conditionDestroy", conditionDestroy, ofstd::test::ReceiptReporter::statusOk(conditionDestroy));
  const auto conditionUseAfterDestroy = ofsn_synchronization_condition_notify(
      context, condition, OFSN_SYNCHRONIZATION_NOTIFY_MODE_ALL);
  receipts.lifecycle("synchronization:resource:Condition",
                     conditionDestroy == OFSN_OK && conditionRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                     conditionDestroy == OFSN_OK && conditionUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(conditionDestroyRace));
  const auto eventDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_synchronization_event_destroy(context, event);
  });
  const auto eventDestroy = ofstd::test::destroyRaceWinner(eventDestroyRace);
  const auto eventRepeatedDestroy = ofstd::test::destroyRaceLoser(eventDestroyRace);
  receipts.capi("synchronization:function:eventDestroy", eventDestroy, ofstd::test::ReceiptReporter::statusOk(eventDestroy));
  const auto eventUseAfterDestroy = ofsn_synchronization_event_wait(context, event, 0, 0);
  receipts.lifecycle("synchronization:resource:Event",
                     eventDestroy == OFSN_OK && eventRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                     eventDestroy == OFSN_OK && eventUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(eventDestroyRace));
  const auto mutexDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_synchronization_mutex_destroy(context, mutex);
  });
  const auto mutexDestroy = ofstd::test::destroyRaceWinner(mutexDestroyRace);
  const auto mutexRepeatedDestroy = ofstd::test::destroyRaceLoser(mutexDestroyRace);
  receipts.capi("synchronization:function:mutexDestroy", mutexDestroy, ofstd::test::ReceiptReporter::statusOk(mutexDestroy));
  const auto mutexUseAfterDestroy = ofsn_synchronization_mutex_lock(context, mutex);
  receipts.lifecycle("synchronization:resource:Mutex",
                     mutexDestroy == OFSN_OK && mutexRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                     mutexDestroy == OFSN_OK && mutexUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(mutexDestroyRace));
  const auto onceDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_synchronization_once_destroy(context, once);
  });
  const auto onceDestroy = ofstd::test::destroyRaceWinner(onceDestroyRace);
  const auto onceRepeatedDestroy = ofstd::test::destroyRaceLoser(onceDestroyRace);
  receipts.capi("synchronization:function:onceDestroy", onceDestroy, ofstd::test::ReceiptReporter::statusOk(onceDestroy));
  const auto onceUseAfterDestroy = ofsn_synchronization_once_wait(context, once, 0, 0);
  receipts.lifecycle("synchronization:resource:Once",
                     onceDestroy == OFSN_OK && onceRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                     onceDestroy == OFSN_OK && onceUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(onceDestroyRace));
  const auto lockDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_synchronization_read_write_lock_destroy(context, lock);
  });
  const auto lockDestroy = ofstd::test::destroyRaceWinner(lockDestroyRace);
  const auto lockRepeatedDestroy = ofstd::test::destroyRaceLoser(lockDestroyRace);
  receipts.capi("synchronization:function:readWriteLockDestroy", lockDestroy, ofstd::test::ReceiptReporter::statusOk(lockDestroy));
  const auto lockUseAfterDestroy = ofsn_synchronization_read_write_lock_lock(
      context, lock, OFSN_SYNCHRONIZATION_LOCK_MODE_READ);
  receipts.lifecycle("synchronization:resource:ReadWriteLock",
                     lockDestroy == OFSN_OK && lockRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                     lockDestroy == OFSN_OK && lockUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(lockDestroyRace));
  const auto semaphoreDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_synchronization_semaphore_destroy(context, semaphore);
  });
  const auto semaphoreDestroy = ofstd::test::destroyRaceWinner(semaphoreDestroyRace);
  const auto semaphoreRepeatedDestroy = ofstd::test::destroyRaceLoser(semaphoreDestroyRace);
  receipts.capi("synchronization:function:semaphoreDestroy", semaphoreDestroy, ofstd::test::ReceiptReporter::statusOk(semaphoreDestroy));
  const auto semaphoreUseAfterDestroy = ofsn_synchronization_semaphore_acquire(context, semaphore);
  receipts.lifecycle("synchronization:resource:Semaphore",
                     semaphoreDestroy == OFSN_OK && semaphoreRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                     semaphoreDestroy == OFSN_OK && semaphoreUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(semaphoreDestroyRace));
  if (ofsn_synchronization_destroy(context) != OFSN_OK) return 97;
  const auto result = receipts.finish("synchronization-capi");
  ofsn_free(bytes);
  ofsn_free(payload);
  return result;
}

#undef CAPI_CASE

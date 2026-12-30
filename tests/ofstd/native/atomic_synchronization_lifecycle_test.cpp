#include "ofsn_atomic.h"
#include "ofsn_synchronization.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <thread>
#include <vector>

namespace {

constexpr ofsn_status_t kOk = OFSN_OK;
constexpr ofsn_status_t kBusy = OFSN_ERR_BUSY;
constexpr ofsn_status_t kDead = OFSN_ERR_NOT_INITIALIZED;

struct TestState final {
  int checks = 0;
  int failures = 0;

  void check(bool condition, const char* label) {
    ++checks;
    if (!condition) {
      ++failures;
      std::cerr << "FAIL " << label << '\n';
    }
  }
};

void atomicLifecycle(TestState& test) {
  ofsn_atomic_value_t* value = nullptr;
  test.check(ofsn_atomic_value_create(OFSN_ATOMIC_TYPE_UINT64, 7, &value) == kOk,
             "atomic one create");
  std::uint64_t loaded = 0;
  test.check(ofsn_atomic_value_load(value, OFSN_ATOMIC_MEMORY_ORDER_RELAXED, &loaded) == kOk
                 && loaded == 7,
             "atomic live load");
  test.check(ofsn_atomic_value_destroy(value) == kOk, "atomic resource destroy");
  test.check(ofsn_atomic_value_destroy(value) == kDead, "atomic resource repeated destroy");
  test.check(ofsn_atomic_value_load(value, OFSN_ATOMIC_MEMORY_ORDER_RELAXED, &loaded) == kDead,
             "atomic tombstone use");

  std::vector<ofsn_atomic_value_t*> values;
  for (std::uint64_t index = 0; index < 64; ++index) {
    ofsn_atomic_value_t* current = nullptr;
    test.check(ofsn_atomic_value_create(OFSN_ATOMIC_TYPE_UINT64, index, &current) == kOk,
               "atomic churn create");
    values.push_back(current);
  }
  for (auto* current : values) {
    test.check(ofsn_atomic_value_destroy(current) == kOk, "atomic churn destroy");
  }
}

void synchronizationLifecycle(TestState& test) {
  ofsn_mutex_t* mutex = nullptr;
  ofsn_condition_t* condition = nullptr;
  test.check(ofsn_mutex_create(&mutex) == kOk,
             "dependent parent create");
  test.check(ofsn_condition_create(mutex, &condition) == kOk,
             "dependent child create");
  test.check(ofsn_mutex_destroy(mutex) == kBusy,
             "dependent parent busy");
  test.check(ofsn_condition_destroy(condition) == kOk,
             "dependent child destroy");
  test.check(ofsn_mutex_destroy(mutex) == kOk,
             "dependent count decrement");

  ofsn_mutex_t* retry = nullptr;
  test.check(ofsn_mutex_create(&retry) == kOk,
             "retry mutex create");
  test.check(ofsn_mutex_lock(retry) == kOk, "retry mutex lock");
  test.check(ofsn_mutex_destroy(retry) == kBusy,
             "resource close failure stays live");
  test.check(ofsn_mutex_unlock(retry) == kOk,
             "failed close remains usable");
  test.check(ofsn_mutex_destroy(retry) == kOk,
             "resource close retry");
  test.check(ofsn_mutex_destroy(retry) == kDead,
             "resource repeated destroy");

  ofsn_bounded_queue_t* queue = nullptr;
  test.check(ofsn_bounded_queue_create(
                 OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_BYTES, 2, 32, &queue) == kOk,
             "queue create");
  std::uint64_t size = 0;
  test.check(ofsn_bounded_queue_size_get(queue, &size) == kOk && size == 0,
             "queue initial size");

  std::atomic<bool> started{false};
  ofsn_status_t waiterStatus = OFSN_ERR_INTERNAL;
  std::thread waiter([&] {
    started.store(true, std::memory_order_release);
    std::uint64_t length = 0;
    waiterStatus = ofsn_bounded_queue_pop(queue, 1, 0, nullptr, 0, &length);
  });
  while (!started.load(std::memory_order_acquire)) std::this_thread::yield();
  test.check(ofsn_bounded_queue_close(queue) == kOk,
             "queue close wakes waiter");
  waiter.join();
  test.check(waiterStatus == kOk, "queue waiter completed");
  test.check(ofsn_bounded_queue_destroy(queue) == kOk,
             "queue destroy after waiter");
  test.check(ofsn_bounded_queue_size_get(queue, &size) == kDead,
             "queue tombstone use");

  ofsn_mutex_t* barrierMutex = nullptr;
  ofsn_condition_t* barrierCondition = nullptr;
  test.check(ofsn_mutex_create(&barrierMutex) == kOk
                 && ofsn_condition_create(barrierMutex, &barrierCondition) == kOk,
             "condition waiter fixture");
  std::atomic<bool> conditionStarted{false};
  ofsn_status_t conditionWaitStatus = OFSN_ERR_INTERNAL;
  std::thread conditionWaiter([&] {
    if (ofsn_mutex_lock(barrierMutex) != kOk) return;
    conditionStarted.store(true, std::memory_order_release);
    conditionWaitStatus = ofsn_condition_wait(barrierCondition, barrierMutex, 5, 0);
    if (conditionWaitStatus == kOk) {
      ofsn_mutex_unlock(barrierMutex);
    }
  });
  while (!conditionStarted.load(std::memory_order_acquire)) std::this_thread::yield();
  std::int32_t acquired = 0;
  for (int attempt = 0; attempt < 1000 && acquired == 0; ++attempt) {
    test.check(ofsn_mutex_try_lock(barrierMutex, 0, 1000000, &acquired) == kOk,
               "condition waiter barrier probe");
  }
  test.check(acquired == 1, "condition waiter registered barrier");
  if (acquired == 1) {
    test.check(ofsn_mutex_unlock(barrierMutex) == kOk,
               "condition waiter barrier release");
  }
  test.check(ofsn_condition_destroy(barrierCondition) == kBusy,
             "registered condition waiter makes destroy busy");
  test.check(ofsn_condition_notify(barrierCondition, OFSN_SYNCHRONIZATION_NOTIFY_MODE_ALL) == kOk,
             "condition notify wakes waiter");
  conditionWaiter.join();
  test.check(conditionWaitStatus == kOk, "condition waiter completed");
  test.check(ofsn_condition_destroy(barrierCondition) == kOk
                 && ofsn_mutex_destroy(barrierMutex) == kOk,
             "condition waiter fixture destroy");

  ofsn_mutex_t* locked = nullptr;
  test.check(ofsn_mutex_create(&locked) == kOk
                 && ofsn_mutex_lock(locked) == kOk,
             "owner failure fixture");
  test.check(ofsn_mutex_destroy(locked) == kBusy,
             "locked mutex destroy is busy");
  test.check(ofsn_mutex_unlock(locked) == kOk
                 && ofsn_mutex_destroy(locked) == kOk,
             "locked mutex cleanup");

  // 验证 ownerCleanup 排空阻塞操作并释放句柄后，同进程仍可继续创建并使用新同步原语。
  ofsn_mutex_t* leakedMutex = nullptr;
  ofsn_condition_t* leakedCondition = nullptr;
  ofsn_bounded_queue_t* leakedQueue = nullptr;
  test.check(ofsn_mutex_create(&leakedMutex) == kOk
                 && ofsn_condition_create(leakedMutex, &leakedCondition) == kOk
                 && ofsn_bounded_queue_create(
                        OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_UINT64, 2, 16, &leakedQueue) == kOk,
             "cleanup fixture create");
  test.check(ofsn_mutex_lock(leakedMutex) == kOk, "cleanup fixture lock mutex");
  std::atomic<bool> cleanupWaiterStarted{false};
  ofsn_status_t cleanupWaiterStatus = OFSN_ERR_INTERNAL;
  std::thread cleanupWaiter([&] {
    cleanupWaiterStarted.store(true, std::memory_order_release);
    std::uint64_t len = 0;
    cleanupWaiterStatus = ofsn_bounded_queue_pop(leakedQueue, 5, 0, nullptr, 0, &len);
  });
  while (!cleanupWaiterStarted.load(std::memory_order_acquire)) std::this_thread::yield();
  std::this_thread::sleep_for(std::chrono::milliseconds(10));
  test.check(ofsn_synchronization_owner_cleanup() == kOk, "ownerCleanup succeeds");
  cleanupWaiter.join();
  test.check(cleanupWaiterStatus == kDead, "ownerCleanup wakes blocked queue waiter");
  test.check(ofsn_mutex_lock(leakedMutex) == kDead, "stale mutex rejected after ownerCleanup");
  test.check(ofsn_condition_notify(leakedCondition, OFSN_SYNCHRONIZATION_NOTIFY_MODE_ALL) == kDead,
             "stale condition rejected after ownerCleanup");
  test.check(ofsn_bounded_queue_size_get(leakedQueue, &size) == kDead,
             "stale queue rejected after ownerCleanup");

  ofsn_mutex_t* reusedMutex = nullptr;
  ofsn_condition_t* reusedCondition = nullptr;
  ofsn_bounded_queue_t* reusedQueue = nullptr;
  test.check(ofsn_mutex_create(&reusedMutex) == kOk && reusedMutex != nullptr,
             "mutex create succeeds after ownerCleanup");
  test.check(ofsn_condition_create(reusedMutex, &reusedCondition) == kOk && reusedCondition != nullptr,
             "condition create succeeds after ownerCleanup");
  test.check(ofsn_mutex_lock(reusedMutex) == kOk, "reused mutex lock succeeds");
  test.check(ofsn_mutex_destroy(reusedMutex) == kBusy,
             "reused locked mutex destroy still enforces BUSY");
  test.check(ofsn_mutex_unlock(reusedMutex) == kOk, "reused mutex unlock succeeds");
  test.check(ofsn_condition_destroy(reusedCondition) == kOk
                 && ofsn_mutex_destroy(reusedMutex) == kOk,
             "reused mutex/condition destroy succeeds");
  test.check(ofsn_bounded_queue_create(
                 OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_BYTES, 2, 16, &reusedQueue) == kOk
                 && reusedQueue != nullptr,
             "bounded queue create succeeds after ownerCleanup");
  const std::vector<std::uint8_t> reusedPayload{9, 8, 7};
  test.check(ofsn_bounded_queue_push(
                 reusedQueue, 1, reusedPayload.data(), reusedPayload.size(), 0, 0) == kOk,
             "reused queue push succeeds");
  std::uint64_t reusedLen = 0;
  test.check(ofsn_bounded_queue_pop(reusedQueue, 0, 0, nullptr, 0, &reusedLen) == kOk
                 && reusedLen > 0,
             "reused queue pop probe succeeds");
  std::vector<std::uint8_t> reusedOut(static_cast<std::size_t>(reusedLen));
  test.check(ofsn_bounded_queue_pop(
                 reusedQueue, 0, 0, reusedOut.data(), reusedOut.size(), &reusedLen) == kOk,
             "reused queue pop read succeeds");
  test.check(ofsn_bounded_queue_close(reusedQueue) == kOk
                 && ofsn_bounded_queue_destroy(reusedQueue) == kOk,
             "reused queue cleanup succeeds");
}

}  // namespace

int main() {
  TestState test;
  atomicLifecycle(test);
  synchronizationLifecycle(test);
  std::cout << "ATOMIC_SYNCHRONIZATION_LIFECYCLE checks=" << test.checks
            << " failures=" << test.failures << '\n';
  return test.failures == 0 ? 0 : 1;
}

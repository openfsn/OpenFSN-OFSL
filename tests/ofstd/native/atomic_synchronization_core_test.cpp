#include "cpp/core/atomic/atomic_core.h"
#include "cpp/core/synchronization/synchronization_core.h"
#include "cpp/runtime/ofsn_runtime_errors.h"

#include <array>
#include <cstdint>
#include <cstdio>
#include <string_view>
#include <thread>
#include <vector>

namespace {

constexpr std::int32_t kOk = 0;
constexpr std::int32_t kInvalidArg = -2;
constexpr std::int32_t kNotInitialized = -4;
constexpr std::int32_t kBusy = -7;
constexpr std::int32_t kTimeout = -8;
constexpr std::int32_t kUInt64 = 5;
constexpr std::int32_t kRelaxed = 1;
constexpr std::int32_t kAcquire = 2;
constexpr std::int32_t kRelease = 3;
constexpr std::int32_t kSequentiallyConsistent = 5;

struct TestState final {
  int checks = 0;
  int failures = 0;
  void check(bool condition, std::string_view label) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "FAIL: %.*s\n", static_cast<int>(label.size()), label.data());
    }
  }

  void checkSynchronization(bool condition, std::string_view label, std::string_view function,
                            std::int32_t status = kOk) {
    check(condition, label);
    const auto outcome = status == kOk ? "success" : "specified-negative";
    std::printf("OFSTD_RECEIPT id=core:synchronization:function:%.*s path=core-direct outcome=%s status=%d caseId=core:synchronization:function:%.*s ok=%d\n",
                static_cast<int>(function.size()), function.data(), outcome, status,
                static_cast<int>(function.size()), function.data(), condition ? 1 : 0);
    std::fflush(stdout);
  }
};

void atomicCases(TestState& test) {
  ofsl::atomic::AtomicCore core;
  const auto value = core.valueCreate(kUInt64, 1);
  std::uint64_t output = 0;
  test.check(ofsl::atomic::valueLoad(&core, value, kAcquire, &output) == kOk && output == 1,
             "atomic acquire load");
  test.check(ofsl::atomic::valueStore(&core, value, 2, kRelease) == kOk, "atomic release store");
  test.check(ofsl::atomic::valueLoad(&core, value, kRelease, &output) == kInvalidArg,
             "atomic invalid load order");
  std::uint64_t observed = 0;
  std::int32_t exchanged = 0;
  test.check(ofsl::atomic::valueCompareExchange(
                  &core, value, 2, 4, kSequentiallyConsistent, kAcquire, &observed, &exchanged) == kOk
                  && exchanged == 1 && observed == 2,
              "atomic compare exchange success");
  test.check(ofsl::atomic::valueCompareExchange(
                 &core, value, 4, 5, kRelease, kAcquire, &observed, &exchanged) == kInvalidArg,
             "atomic compare exchange rejects incomparable failure order");
  test.check(ofsl::atomic::valueFetchCalculate(&core, value, 1, 3, kRelaxed, &output) == kOk
                 && output == 4,
             "atomic fetch add returns prior value");

  constexpr int threadCount = 4;
  constexpr int iterations = 2000;
  std::vector<std::thread> workers;
  for (int threadIndex = 0; threadIndex < threadCount; ++threadIndex) {
    workers.emplace_back([&] {
      std::uint64_t prior = 0;
      for (int iteration = 0; iteration < iterations; ++iteration) {
        if (ofsl::atomic::valueFetchCalculate(&core, value, 1, 1, kRelaxed, &prior) != kOk) {
          return;
        }
      }
    });
  }
  for (auto& worker : workers) worker.join();
  test.check(ofsl::atomic::valueLoad(&core, value, kSequentiallyConsistent, &output) == kOk
                 && output == 7 + threadCount * iterations,
             "atomic concurrent fetch add");
  core.valueDestroy(value);
  test.check(ofsl::atomic::valueLoad(&core, value, kRelaxed, &output) == kNotInitialized,
             "atomic stale token");
}

void lockCases(TestState& test) {
  ofsl::synchronization::SynchronizationCore core;
  const auto mutex = core.mutexCreate();
  test.checkSynchronization(mutex != 0, "mutex create", "mutexCreate");
  test.checkSynchronization(ofsl::synchronization::mutexLock(&core, mutex) == kOk, "mutex lock", "mutexLock");
  test.checkSynchronization(ofsl::synchronization::mutexLock(&core, mutex) == kBusy, "mutex rejects reentry", "mutexLock", kBusy);
  bool busyThrown = false;
  try {
    core.mutexDestroy(mutex);
  } catch (const ofsl::runtime::BusyError&) {
    busyThrown = true;
  }
  test.check(busyThrown, "locked mutex destroy busy");
  test.checkSynchronization(ofsl::synchronization::mutexUnlock(&core, mutex) == kOk, "mutex owner unlock", "mutexUnlock");
  std::int32_t acquired = 0;
  test.checkSynchronization(ofsl::synchronization::mutexTryLock(&core, mutex, 0, 0, &acquired) == kOk && acquired == 1,
                            "mutex try lock", "mutexTryLock");
  test.check(ofsl::synchronization::mutexUnlock(&core, mutex) == kOk, "mutex try unlock");
  core.mutexDestroy(mutex);
  test.checkSynchronization(true, "mutex destroy", "mutexDestroy");

  const auto lock = core.readWriteLockCreate();
  test.checkSynchronization(lock != 0, "read write lock create", "readWriteLockCreate");
  test.checkSynchronization(ofsl::synchronization::readWriteLockLock(&core, lock, 1) == kOk, "read lock", "readWriteLockLock");
  acquired = 1;
  std::thread writer([&] {
    acquired = 1;
    const auto status = ofsl::synchronization::readWriteLockTryLock(&core, lock, 2, 0, 0, &acquired);
    if (status != kOk) acquired = -1;
  });
  writer.join();
  test.checkSynchronization(acquired == 0, "writer excluded by reader", "readWriteLockTryLock");
  test.checkSynchronization(ofsl::synchronization::readWriteLockUnlock(&core, lock, 1) == kOk, "read unlock", "readWriteLockUnlock");
  core.readWriteLockDestroy(lock);
  test.checkSynchronization(true, "read write lock destroy", "readWriteLockDestroy");
}

void signalingCases(TestState& test) {
  ofsl::synchronization::SynchronizationCore core;
  const auto mutex = core.mutexCreate();
  const auto condition = core.conditionCreate(mutex);
  test.checkSynchronization(condition != 0, "condition create", "conditionCreate");
  test.check(ofsl::synchronization::mutexLock(&core, mutex) == kOk, "condition mutex lock");
  test.checkSynchronization(ofsl::synchronization::conditionWait(&core, condition, mutex, 0, 0) == kTimeout,
                            "condition zero timeout", "conditionWait", kTimeout);
  test.check(ofsl::synchronization::mutexUnlock(&core, mutex) == kOk, "condition mutex reacquired");
  test.checkSynchronization(ofsl::synchronization::conditionNotify(&core, condition, 2) == kOk,
                            "condition notify without waiter", "conditionNotify");
  core.conditionDestroy(condition);
  test.checkSynchronization(true, "condition destroy", "conditionDestroy");
  core.mutexDestroy(mutex);

  const auto semaphore = core.semaphoreCreate(1, 2);
  test.checkSynchronization(semaphore != 0, "semaphore create", "semaphoreCreate");
  test.checkSynchronization(ofsl::synchronization::semaphoreAcquire(&core, semaphore) == kOk, "semaphore acquire", "semaphoreAcquire");
  std::int32_t acquired = 1;
  test.checkSynchronization(ofsl::synchronization::semaphoreTryAcquire(&core, semaphore, 0, 0, &acquired) == kOk
                                && acquired == 0,
                            "semaphore nonblocking miss", "semaphoreTryAcquire");
  test.checkSynchronization(ofsl::synchronization::semaphoreRelease(&core, semaphore, 2) == kOk,
                            "semaphore checked release", "semaphoreRelease");
  test.check(ofsl::synchronization::semaphoreRelease(&core, semaphore, 1) == kInvalidArg,
             "semaphore rejects overflow");
  core.semaphoreDestroy(semaphore);
  test.checkSynchronization(true, "semaphore destroy", "semaphoreDestroy");

  const auto event = core.eventCreate(1, 1);
  test.checkSynchronization(event != 0, "event create", "eventCreate");
  test.checkSynchronization(ofsl::synchronization::eventWait(&core, event, 0, 0) == kOk, "auto event consumes signal", "eventWait");
  test.check(ofsl::synchronization::eventWait(&core, event, 0, 0) == kTimeout, "auto event resets");
  test.checkSynchronization(ofsl::synchronization::eventSignal(&core, event) == kOk, "event signal", "eventSignal");
  test.checkSynchronization(ofsl::synchronization::eventReset(&core, event) == kOk, "event reset", "eventReset");
  core.eventDestroy(event);
  test.checkSynchronization(true, "event destroy", "eventDestroy");
}

void onceAndQueueCases(TestState& test) {
  ofsl::synchronization::SynchronizationCore core;
  const auto once = core.onceCreate();
  test.checkSynchronization(once != 0, "once create", "onceCreate");
  std::int32_t execute = 0;
  test.checkSynchronization(ofsl::synchronization::onceBegin(&core, once, &execute) == kOk && execute == 1,
                            "once first executor", "onceBegin");
  test.check(ofsl::synchronization::onceBegin(&core, once, &execute) == kBusy,
             "once rejects executor reentry");
  test.checkSynchronization(ofsl::synchronization::onceFail(&core, once) == kOk, "once fail resets", "onceFail");
  test.check(ofsl::synchronization::onceBegin(&core, once, &execute) == kOk && execute == 1,
             "once retry executor");
  test.checkSynchronization(ofsl::synchronization::onceComplete(&core, once) == kOk, "once complete", "onceComplete");
  test.check(ofsl::synchronization::onceBegin(&core, once, &execute) == kOk && execute == 0,
             "once completed is stable");
  test.checkSynchronization(ofsl::synchronization::onceWait(&core, once, 0, 0) == kOk, "once completed wait", "onceWait");
  core.onceDestroy(once);
  test.checkSynchronization(true, "once destroy", "onceDestroy");

  const auto queue = core.boundedQueueCreate(15, 2, 32);
  test.checkSynchronization(queue != 0, "queue create", "boundedQueueCreate");
  constexpr std::array<std::uint8_t, 3> payload{1, 2, 3};
  test.checkSynchronization(ofsl::synchronization::boundedQueuePut(
                 &core, queue, 42, payload.data(), payload.size(), 0, 0) == kOk,
                            "queue put", "boundedQueuePut");
  std::uint64_t queueSize = 0;
  std::uint64_t queueCapacity = 0;
  test.checkSynchronization(ofsl::synchronization::boundedQueueGetSize(&core, queue, &queueSize) == kOk && queueSize == 1,
                            "queue size", "boundedQueueGetSize");
  test.checkSynchronization(ofsl::synchronization::boundedQueueGetCapacity(&core, queue, &queueCapacity) == kOk && queueCapacity == 2,
                            "queue capacity", "boundedQueueGetCapacity");
  ofsl::synchronization::QueueTakeResult prepared{};
  std::uint64_t token = 0;
  test.checkSynchronization(ofsl::synchronization::boundedQueueTake(
                 &core, queue, 0, 0, &prepared, &token) == kOk
                 && token != 0
                 && prepared.present
                 && prepared.scalarPayload == 42
                 && prepared.bytesPayload == std::vector<std::uint8_t>(payload.begin(), payload.end()),
                            "queue take probe", "boundedQueueTake");
  test.check(ofsl::synchronization::boundedQueueTakeCommit(&core, queue, token) == kOk,
             "queue take commit");
  test.checkSynchronization(ofsl::synchronization::boundedQueueClose(&core, queue) == kOk, "queue close", "boundedQueueClose");
  prepared = {};
  token = 1;
  test.check(ofsl::synchronization::boundedQueueTake(
                 &core, queue, 0, 0, &prepared, &token) == kOk
                 && token == 0
                 && !prepared.present,
             "closed empty queue wakes as absent");
  core.boundedQueueDestroy(queue);
  test.checkSynchronization(true, "queue destroy", "boundedQueueDestroy");
}

}  // namespace

int main() {
  TestState test;
  atomicCases(test);
  lockCases(test);
  signalingCases(test);
  onceAndQueueCases(test);
  std::printf("ATOMIC_SYNCHRONIZATION_CORE checks=%d failures=%d\n", test.checks, test.failures);
  return test.failures == 0 ? 0 : 1;
}

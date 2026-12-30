#include "ofsn_status.h"
#include "ofsn_synchronization.h"
#include "tests/ofstd/v2/native/concurrency_wave2_test_support.h"

#include <array>
#include <cstdint>
#include <iostream>
#include <vector>

namespace {

using ofsl::tests::ofstd::wave2::kOutputLengthSentinel;
using ofsl::tests::ofstd::wave2::kSentinelByte;
using ofsl::tests::ofstd::wave2::remainsSentinel;
using ofsl::tests::ofstd::wave2::runConcurrently;

struct State final {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;

  void expect(bool condition, const char* message) {
    ++checks;
    if (condition) return;
    ++failures;
    std::cerr << "FAIL " << message << '\n';
  }
};

bool timeoutOrOk(ofsn_status_t status) {
  return status == OFSN_OK || status == OFSN_ERR_TIMEOUT;
}

void testConcurrentBoundedQueueTake(State& state) {
  const std::vector<std::uint8_t> payload(512 * 1024, 0x4d);
  ofsn_bounded_queue_t* queue = nullptr;
  state.expect(
      ofsn_bounded_queue_create(
          OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_BYTES, 1, payload.size(), &queue) == OFSN_OK
          && queue != nullptr,
      "并发 BoundedQueue 应创建单元素 resource");
  if (queue == nullptr) return;
  state.expect(
      ofsn_bounded_queue_push(
          queue, 0, payload.data(), payload.size(), 0, 0) == OFSN_OK,
      "并发 BoundedQueue 应预置单个元素");

  std::uint64_t required = 0;
  state.expect(
      ofsn_bounded_queue_pop(queue, 0, 0, nullptr, 0, &required) == OFSN_OK
          && required > 0,
      "并发 BoundedQueue final 前 probe 不得消费");
  if (required == 0) {
    static_cast<void>(ofsn_bounded_queue_destroy(queue));
    return;
  }

  std::array<ofsn_status_t, 2> statuses{OFSN_ERR_INTERNAL, OFSN_ERR_INTERNAL};
  std::array<std::uint64_t, 2> lengths{
      kOutputLengthSentinel, kOutputLengthSentinel};
  std::array<std::vector<std::uint8_t>, 2> outputs{
      std::vector<std::uint8_t>(static_cast<std::size_t>(required), kSentinelByte),
      std::vector<std::uint8_t>(static_cast<std::size_t>(required), kSentinelByte)};
  runConcurrently(
      [&] {
        statuses[0] = ofsn_bounded_queue_pop(
            queue, 0, 0, outputs[0].data(), outputs[0].size(), &lengths[0]);
      },
      [&] {
        statuses[1] = ofsn_bounded_queue_pop(
            queue, 0, 0, outputs[1].data(), outputs[1].size(), &lengths[1]);
      });

  std::uint64_t successful = 0;
  std::uint64_t rejected = 0;
  for (std::size_t index = 0; index < statuses.size(); ++index) {
    if (statuses[index] == OFSN_OK) {
      ++successful;
      state.expect(lengths[index] == required && !remainsSentinel(outputs[index]),
                   "BoundedQueue.take 唯一成功调用应返回预置元素");
      continue;
    }
    if (statuses[index] == OFSN_ERR_BUSY || statuses[index] == OFSN_ERR_TIMEOUT) ++rejected;
    state.expect(statuses[index] == OFSN_ERR_BUSY || statuses[index] == OFSN_ERR_TIMEOUT,
                 "BoundedQueue.take 并发 loser 应为 BUSY 或冻结空队列状态");
    state.expect(remainsSentinel(outputs[index]),
                 "BoundedQueue.take 非OK调用不得改写业务 buffer");
    state.expect(lengths[index] == kOutputLengthSentinel,
                 "BoundedQueue.take 非OK调用不得改写 out_len");
  }
  state.expect(successful == 1 && rejected == 1,
               "BoundedQueue.take 并发 final 必须恰好消费一次");

  std::uint64_t size = 1;
  state.expect(ofsn_bounded_queue_size_get(queue, &size) == OFSN_OK && size == 0,
               "BoundedQueue.take 并发 final 后资源必须为空");
  std::vector<std::uint8_t> emptyOutput(static_cast<std::size_t>(required), kSentinelByte);
  required = emptyOutput.size();
  state.expect(
      ofsn_bounded_queue_pop(
          queue, 0, 0, emptyOutput.data(), emptyOutput.size(), &required) == OFSN_ERR_TIMEOUT
          && remainsSentinel(emptyOutput),
      "BoundedQueue.take 后续空结果不得重复消费或污染 buffer");
  state.expect(ofsn_bounded_queue_close(queue) == OFSN_OK,
               "并发 BoundedQueue 应可在消费后关闭");
  state.expect(ofsn_bounded_queue_destroy(queue) == OFSN_OK,
               "并发 BoundedQueue 应可在线性消费后销毁");
}

}  // 匿名命名空间

int main() {
  State state;
  std::int32_t acquired = 0;

  ofsn_mutex_t* mutex = nullptr;
  state.expect(ofsn_mutex_create(&mutex) == OFSN_OK && mutex != nullptr,
               "Mutex.create 应创建 resource");
  state.expect(ofsn_mutex_lock(mutex) == OFSN_OK, "Mutex.lock 应获得锁");
  state.expect(ofsn_mutex_unlock(mutex) == OFSN_OK, "Mutex.unlock 应释放锁");
  state.expect(ofsn_mutex_try_lock(mutex, 0, 0, &acquired) == OFSN_OK && acquired == 1,
               "Mutex.tryLock 应报告获得状态");
  if (acquired == 1) state.expect(ofsn_mutex_unlock(mutex) == OFSN_OK, "Mutex.tryLock 后应可释放");

  ofsn_read_write_lock_t* lock = nullptr;
  state.expect(ofsn_read_write_lock_create(&lock) == OFSN_OK && lock != nullptr,
               "ReadWriteLock.create 应创建 resource");
  state.expect(ofsn_read_write_lock_lock(lock, OFSN_SYNCHRONIZATION_LOCK_MODE_READ) == OFSN_OK,
               "ReadWriteLock.lock 应支持 READ");
  state.expect(ofsn_read_write_lock_unlock(lock, OFSN_SYNCHRONIZATION_LOCK_MODE_READ) == OFSN_OK,
               "ReadWriteLock.unlock 应匹配 mode");
  acquired = 0;
  state.expect(ofsn_read_write_lock_try_lock(
                   lock, OFSN_SYNCHRONIZATION_LOCK_MODE_WRITE, 0, 0, &acquired) == OFSN_OK
                   && acquired == 1,
               "ReadWriteLock.tryLock 应支持 WRITE");
  if (acquired == 1) {
    state.expect(ofsn_read_write_lock_unlock(lock, OFSN_SYNCHRONIZATION_LOCK_MODE_WRITE) == OFSN_OK,
                 "ReadWriteLock WRITE 应可释放");
  }

  ofsn_condition_t* condition = nullptr;
  state.expect(ofsn_condition_create(mutex, &condition) == OFSN_OK && condition != nullptr,
               "Condition.create 必须绑定 Mutex dependency");
  state.expect(ofsn_mutex_lock(mutex) == OFSN_OK, "Condition.wait 前应持有 Mutex");
  state.expect(timeoutOrOk(ofsn_condition_wait(condition, mutex, 0, 0)),
               "Condition.wait 零超时必须确定性返回");
  state.expect(ofsn_mutex_unlock(mutex) == OFSN_OK, "Condition.wait 后应恢复 Mutex ownership");
  state.expect(ofsn_condition_notify(condition, OFSN_SYNCHRONIZATION_NOTIFY_MODE_ALL) == OFSN_OK,
               "Condition.notify 应支持 ALL");

  ofsn_semaphore_t* semaphore = nullptr;
  state.expect(ofsn_semaphore_create(1, 2, &semaphore) == OFSN_OK && semaphore != nullptr,
               "Semaphore.create 应校验计数范围");
  state.expect(ofsn_semaphore_acquire(semaphore) == OFSN_OK,
               "Semaphore.acquire 应消费 permit");
  acquired = 1;
  state.expect(ofsn_semaphore_try_acquire(semaphore, 0, 0, &acquired) == OFSN_OK
                   && acquired == 0,
               "Semaphore.tryAcquire 无 permit 应返回 false");
  state.expect(ofsn_semaphore_post(semaphore, 1) == OFSN_OK,
               "Semaphore.post 应释放 permit");

  ofsn_event_t* event = nullptr;
  state.expect(ofsn_event_create(
                   OFSN_SYNCHRONIZATION_EVENT_RESET_MODE_MANUAL, 1, &event) == OFSN_OK
                   && event != nullptr,
               "Event.create 应接受 reset mode");
  state.expect(ofsn_event_wait(event, 0, 0) == OFSN_OK,
               "已 signal Event.wait 应成功");
  state.expect(ofsn_event_reset(event) == OFSN_OK, "Event.reset 应清除 signal");
  state.expect(timeoutOrOk(ofsn_event_wait(event, 0, 0)),
               "未 signal Event.wait 零超时应确定性返回");
  state.expect(ofsn_event_signal(event) == OFSN_OK, "Event.signal 应唤醒 waiter");

  ofsn_once_t* once = nullptr;
  state.expect(ofsn_once_create(&once) == OFSN_OK && once != nullptr,
               "Once.create 应创建 resource");
  std::int32_t begin = 0;
  state.expect(ofsn_once_begin(once, &begin) == OFSN_OK && begin == 1,
               "Once.begin 首次应获得执行权");
  state.expect(ofsn_once_fail(once) == OFSN_OK,
               "Once.fail 应回滚失败执行");
  state.expect(ofsn_once_begin(once, &begin) == OFSN_OK && begin == 1,
               "Once.fail 后应可重试");
  state.expect(ofsn_once_complete(once) == OFSN_OK,
               "Once.complete 应完成一次执行");
  state.expect(ofsn_once_wait(once, 0, 0) == OFSN_OK,
               "Once.wait 已完成时应成功");

  ofsn_bounded_queue_t* queue = nullptr;
  const std::vector<std::uint8_t> payload{1, 2, 3};
  state.expect(ofsn_bounded_queue_create(
                   OFSN_SYNCHRONIZATION_QUEUE_VALUE_KIND_BYTES, 2, 8, &queue) == OFSN_OK
                   && queue != nullptr,
               "BoundedQueue.create 应创建 typed queue resource");
  std::uint64_t quantity = 0;
  state.expect(ofsn_bounded_queue_size_get(queue, &quantity) == OFSN_OK && quantity == 0,
               "BoundedQueue.size 初始为零");
  state.expect(ofsn_bounded_queue_capacity_get(queue, &quantity) == OFSN_OK && quantity == 2,
               "BoundedQueue.capacity 应保持构造值");
  state.expect(ofsn_bounded_queue_push(
                   queue, 0, payload.data(), payload.size(), 0, 0) == OFSN_OK,
               "BoundedQueue.push 应复制 typed payload");
  std::uint64_t required = 0;
  state.expect(ofsn_bounded_queue_pop(queue, 0, 0, nullptr, 0, &required) == OFSN_OK
                   && required > 0,
               "BoundedQueue.pop probe 应返回 required length");
  state.expect(ofsn_bounded_queue_size_get(queue, &quantity) == OFSN_OK && quantity == 1,
               "BoundedQueue.pop probe 不得消费");
  std::vector<std::uint8_t> output(required);
  state.expect(ofsn_bounded_queue_pop(
                   queue, 0, 0, output.data(), output.size() - 1, &required)
                   == OFSN_ERR_BUFFER_TOO_SMALL,
               "BoundedQueue.pop undersized 不得消费");
  state.expect(ofsn_bounded_queue_size_get(queue, &quantity) == OFSN_OK && quantity == 1,
               "BoundedQueue.pop B2S 后 size 不变");
  state.expect(ofsn_bounded_queue_pop(
                   queue, 0, 0, output.data(), output.size(), &required) == OFSN_OK,
               "BoundedQueue.pop 第二阶段应写入并消费");
  state.expect(ofsn_bounded_queue_close(queue) == OFSN_OK,
               "BoundedQueue.close 应唤醒并关闭 queue");

  state.expect(ofsn_bounded_queue_destroy(queue) == OFSN_OK, "BoundedQueue.destroy 应释放 resource");
  testConcurrentBoundedQueueTake(state);
  state.expect(ofsn_once_destroy(once) == OFSN_OK, "Once.destroy 应释放 resource");
  state.expect(ofsn_event_destroy(event) == OFSN_OK, "Event.destroy 应释放 resource");
  state.expect(ofsn_semaphore_destroy(semaphore) == OFSN_OK, "Semaphore.destroy 应释放 resource");
  state.expect(ofsn_condition_destroy(condition) == OFSN_OK, "Condition.destroy 应先于 Mutex");
  state.expect(ofsn_read_write_lock_destroy(lock) == OFSN_OK, "ReadWriteLock.destroy 应释放 resource");
  state.expect(ofsn_mutex_destroy(mutex) == OFSN_OK, "Mutex.destroy 应在 dependent 后执行");

  std::cout << "OFSTD_WAVE2_NATIVE unit=synchronization checks=" << state.checks
            << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}

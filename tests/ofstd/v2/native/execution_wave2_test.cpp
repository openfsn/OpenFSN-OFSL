#include "ofsn_execution.h"
#include "ofsn_abi.h"
#include "ofsn_runtime.h"
#include "ofsn_status.h"
#include "tests/ofstd/v2/native/concurrency_wave2_test_support.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <iostream>
#include <thread>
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

std::uint64_t releaseCount = 0;

ofsn_status_t invoke(void*, std::int32_t kind, std::uint64_t scalarPayload,
                     const std::uint8_t* bytesPayload, std::uint64_t bytesPayloadLength,
                     std::int32_t* outputKind, std::uint64_t* outputScalarPayload,
                     std::uint8_t** outputBytesPayload,
                     std::uint64_t* outputBytesPayloadLength) {
  if (outputKind == nullptr || outputScalarPayload == nullptr
      || outputBytesPayload == nullptr || outputBytesPayloadLength == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outputKind = kind;
  *outputScalarPayload = scalarPayload + 1;
  *outputBytesPayloadLength = bytesPayloadLength;
  *outputBytesPayload = nullptr;
  if (bytesPayloadLength == 0) return OFSN_OK;
  auto* copied = static_cast<std::uint8_t*>(ofsn_alloc(bytesPayloadLength));
  if (copied == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  std::memcpy(copied, bytesPayload, static_cast<std::size_t>(bytesPayloadLength));
  *outputBytesPayload = copied;
  return OFSN_OK;
}

void release(void*) {
  ++releaseCount;
}

bool readTwoPhase(ofsn_future_t* future, State& state) {
  std::uint64_t required = 0;
  state.expect(ofsn_future_result_read(future, nullptr, 0, &required) == OFSN_OK
                   && required > 0,
               "Future.result probe 应返回 required length");
  if (required == 0) return false;
  std::vector<std::uint8_t> output(required);
  state.expect(ofsn_future_result_read(
                   future, output.data(), output.size() - 1, &required)
                   == OFSN_ERR_BUFFER_TOO_SMALL,
               "Future.result B2S 不得消费结果");
  return ofsn_future_result_read(
             future, output.data(), output.size(), &required) == OFSN_OK;
}

void expectSingleFinal(
    State& state, const std::array<ofsn_status_t, 2>& statuses,
    const std::array<std::uint64_t, 2>& lengths, std::uint64_t required,
    const std::array<std::vector<std::uint8_t>, 2>& outputs,
    std::initializer_list<ofsn_status_t> allowedLoserStatuses,
    const char* successMessage, const char* statusMessage,
    const char* sentinelMessage, const char* lengthSentinelMessage,
    const char* cardinalityMessage) {
  std::uint64_t successful = 0;
  std::uint64_t rejected = 0;
  for (std::size_t index = 0; index < statuses.size(); ++index) {
    if (statuses[index] == OFSN_OK) {
      ++successful;
      state.expect(lengths[index] == required && !remainsSentinel(outputs[index]),
                   successMessage);
      continue;
    }
    const auto accepted = std::find(
        allowedLoserStatuses.begin(), allowedLoserStatuses.end(), statuses[index])
        != allowedLoserStatuses.end();
    if (accepted) ++rejected;
    state.expect(accepted, statusMessage);
    state.expect(remainsSentinel(outputs[index]), sentinelMessage);
    state.expect(lengths[index] == kOutputLengthSentinel, lengthSentinelMessage);
  }
  state.expect(successful == 1 && rejected == 1, cardinalityMessage);
}

template <typename Call>
void runConcurrentFinal(
    std::uint64_t required, Call&& call,
    std::array<ofsn_status_t, 2>* statuses,
    std::array<std::uint64_t, 2>* lengths,
    std::array<std::vector<std::uint8_t>, 2>* outputs) {
  *statuses = {OFSN_ERR_INTERNAL, OFSN_ERR_INTERNAL};
  *lengths = {kOutputLengthSentinel, kOutputLengthSentinel};
  *outputs = {
      std::vector<std::uint8_t>(static_cast<std::size_t>(required), kSentinelByte),
      std::vector<std::uint8_t>(static_cast<std::size_t>(required), kSentinelByte)};
  runConcurrently(
      [&] { (*statuses)[0] = call(0); },
      [&] { (*statuses)[1] = call(1); });
}

void testConcurrentFinalReads(
    State& state, ofsn_callback_t* callback, ofsn_executor_t* executor) {
  const std::vector<std::uint8_t> payload(512 * 1024, 0x5e);
  std::array<ofsn_status_t, 2> statuses{};
  std::array<std::uint64_t, 2> lengths{};
  std::array<std::vector<std::uint8_t>, 2> outputs{};

  ofsn_cancellation_token_t* futureToken = nullptr;
  ofsn_task_t* futureTask = nullptr;
  ofsn_future_t* concurrentFuture = nullptr;
  state.expect(ofsn_cancellation_token_create(&futureToken) == OFSN_OK,
               "并发 Future token 应创建");
  state.expect(
      ofsn_task_submit(
          executor, callback, futureToken, 21, 210,
          payload.data(), payload.size(), &futureTask) == OFSN_OK
          && futureTask != nullptr,
      "并发 Future 应预置单个任务结果");
  state.expect(ofsn_future_create(futureTask, &concurrentFuture) == OFSN_OK
                   && concurrentFuture != nullptr,
               "并发 Future resource 应创建");
  std::int32_t ran = 0;
  state.expect(ofsn_executor_run_one(executor, &ran) == OFSN_OK && ran == 1,
               "并发 Future 任务应完成");
  state.expect(ofsn_future_wait(concurrentFuture, 0, 0) == OFSN_OK,
               "并发 Future final 前结果应就绪");
  std::uint64_t required = 0;
  state.expect(ofsn_future_result_read(concurrentFuture, nullptr, 0, &required) == OFSN_OK
                   && required > 0,
               "并发 Future final 前 probe 不得消费");
  if (required > 0) {
    runConcurrentFinal(
        required,
        [&](std::size_t index) {
          return ofsn_future_result_read(
              concurrentFuture, outputs[index].data(), outputs[index].size(), &lengths[index]);
        },
        &statuses, &lengths, &outputs);
    expectSingleFinal(
        state, statuses, lengths, required, outputs,
        {OFSN_ERR_BUSY, OFSN_ERR_NOT_INITIALIZED},
        "Future.takeResult 唯一成功调用应返回预置结果",
        "Future.takeResult 并发 loser 应为 BUSY 或冻结已消费状态",
        "Future.takeResult 非OK调用不得改写业务 buffer",
        "Future.takeResult 非OK调用不得改写 out_len",
        "Future.takeResult 并发 final 必须恰好消费一次");

    std::vector<std::uint8_t> emptyOutput(static_cast<std::size_t>(required), kSentinelByte);
    required = emptyOutput.size();
    state.expect(
        ofsn_future_result_read(
            concurrentFuture, emptyOutput.data(), emptyOutput.size(), &required)
                == OFSN_ERR_NOT_INITIALIZED
            && remainsSentinel(emptyOutput),
        "Future.takeResult 后续已消费状态不得重复返回或污染 buffer");
  }
  state.expect(ofsn_future_destroy(concurrentFuture) == OFSN_OK,
               "并发 Future 应可在线性消费后销毁");
  state.expect(ofsn_task_destroy(futureTask) == OFSN_OK,
               "并发 Future Task 应在 Future 后销毁");
  state.expect(ofsn_cancellation_token_destroy(futureToken) == OFSN_OK,
               "并发 Future token 应在 Task 后销毁");

  ofsn_thread_t* concurrentThread = nullptr;
  state.expect(
      ofsn_thread_create(
          callback, 23, 230, payload.data(), payload.size(), &concurrentThread) == OFSN_OK
          && concurrentThread != nullptr,
      "并发 Thread 应预置单个 join 结果");
  required = 0;
  state.expect(ofsn_thread_join(concurrentThread, nullptr, 0, &required) == OFSN_OK
                   && required > 0,
               "并发 Thread.join final 前 probe 不得消费");
  if (required > 0) {
    runConcurrentFinal(
        required,
        [&](std::size_t index) {
          return ofsn_thread_join(
              concurrentThread,
              outputs[index].data(), outputs[index].size(), &lengths[index]);
        },
        &statuses, &lengths, &outputs);
    expectSingleFinal(
        state, statuses, lengths, required, outputs,
        {OFSN_ERR_BUSY, OFSN_ERR_NOT_INITIALIZED},
        "Thread.join 唯一成功调用应返回预置结果",
        "Thread.join 并发 loser 应为 BUSY 或冻结已join状态",
        "Thread.join 非OK调用不得改写业务 buffer",
        "Thread.join 非OK调用不得改写 out_len",
        "Thread.join 并发 final 必须恰好消费一次");

    ofsn_execution_thread_state_t joinedState = 0;
    state.expect(ofsn_thread_state_get(concurrentThread, &joinedState) == OFSN_OK
                     && joinedState == OFSN_EXECUTION_THREAD_STATE_JOINED,
                 "Thread.join 并发 final 后状态应为 JOINED");
    std::vector<std::uint8_t> emptyOutput(static_cast<std::size_t>(required), kSentinelByte);
    required = emptyOutput.size();
    state.expect(
        ofsn_thread_join(
            concurrentThread, emptyOutput.data(), emptyOutput.size(), &required)
                == OFSN_ERR_NOT_INITIALIZED
            && remainsSentinel(emptyOutput),
        "Thread.join 后续已join状态不得重复返回或污染 buffer");
  }
  state.expect(ofsn_thread_destroy(concurrentThread) == OFSN_OK,
               "并发 Thread 应可在线性 join 后销毁");
}

}  // 匿名命名空间

int main() {
  State state;
  const std::vector<std::uint8_t> payload{1, 2, 3};

  ofsn_callback_t* callback = nullptr;
  state.expect(ofsn_callback_create(invoke, release, nullptr, &callback) == OFSN_OK
                   && callback != nullptr,
               "Callback.create 应注册 host callback resource");
  if (callback == nullptr) return 1;

  ofsn_cancellation_token_t* token = nullptr;
  state.expect(ofsn_cancellation_token_create(&token) == OFSN_OK && token != nullptr,
               "CancellationToken.create 应创建 resource");
  std::int32_t requested = 1;
  state.expect(ofsn_cancellation_token_requested_get(token, &requested) == OFSN_OK
                   && requested == 0,
               "CancellationToken.requested 初始为 false");
  state.expect(ofsn_cancellation_token_wait(token, 0, 0) == OFSN_ERR_TIMEOUT,
               "CancellationToken.wait 零超时应返回 TIMEOUT");
  state.expect(ofsn_cancellation_token_cancel(token) == OFSN_OK,
               "CancellationToken.cancel 应线性化请求");
  state.expect(ofsn_cancellation_token_wait(token, 0, 0) == OFSN_OK,
               "已取消 token wait 应立即成功");

  ofsn_executor_t* executor = nullptr;
  state.expect(ofsn_executor_create(4, 0, &executor) == OFSN_OK && executor != nullptr,
               "Executor.create 应创建 bounded resource");
  ofsn_cancellation_token_t* taskToken = nullptr;
  state.expect(ofsn_cancellation_token_create(&taskToken) == OFSN_OK && taskToken != nullptr,
               "Task dependency token 应创建");
  ofsn_task_t* task = nullptr;
  state.expect(ofsn_task_submit(
                   executor, callback, taskToken, 7, 41,
                   payload.data(), payload.size(), &task) == OFSN_OK
                   && task != nullptr,
               "Task.submit 应绑定 Executor/Callback/Token dependencies");
  ofsn_execution_task_state_t taskState = 0;
  state.expect(ofsn_task_state_get(task, &taskState) == OFSN_OK,
               "Task.state 应可查询");
  ofsn_future_t* future = nullptr;
  state.expect(ofsn_future_create(task, &future) == OFSN_OK && future != nullptr,
               "Future.create 应依赖 Task");
  std::int32_t ran = 0;
  state.expect(ofsn_executor_run_one(executor, &ran) == OFSN_OK && ran == 1,
               "Executor.runOne 应执行一个 queued task");
  state.expect(ofsn_future_wait(future, 0, 0) == OFSN_OK,
               "Future.wait 已完成时应成功");
  state.expect(ofsn_future_state_get(future, &taskState) == OFSN_OK
                   && taskState == OFSN_EXECUTION_TASK_STATE_COMPLETED,
               "Future.state 应反映完成状态");
  state.expect(readTwoPhase(future, state),
               "Future.result 第二阶段应写入 canonical WorkResult");

  ofsn_cancellation_token_t* cancelledToken = nullptr;
  ofsn_task_t* cancelledTask = nullptr;
  state.expect(ofsn_cancellation_token_create(&cancelledToken) == OFSN_OK,
               "取消任务 token 应创建");
  state.expect(ofsn_task_submit(
                   executor, callback, cancelledToken, 8, 42,
                   nullptr, 0, &cancelledTask) == OFSN_OK,
               "可取消 Task 应提交");
  state.expect(ofsn_task_cancel(cancelledTask) == OFSN_OK,
               "Task.cancel 应请求取消");
  state.expect(ofsn_task_destroy(cancelledTask) == OFSN_OK,
               "取消 Task 应可销毁");
  state.expect(ofsn_cancellation_token_destroy(cancelledToken) == OFSN_OK,
               "取消 token 应在 Task 后销毁");

  std::uint64_t required = 0;
  testConcurrentFinalReads(state, callback, executor);

  ofsn_thread_t* joinedThread = nullptr;
  state.expect(ofsn_thread_create(
                   callback, 9, 99, payload.data(), payload.size(), &joinedThread) == OFSN_OK
                   && joinedThread != nullptr,
               "Thread.create 应绑定 Callback dependency");
  ofsn_execution_thread_state_t threadState = 0;
  state.expect(ofsn_thread_state_get(joinedThread, &threadState) == OFSN_OK,
               "Thread.state 应可查询");
  std::uint64_t threadIdentifier = 0;
  state.expect(ofsn_thread_identifier_get(joinedThread, &threadIdentifier) == OFSN_OK
                   && threadIdentifier != 0,
               "Thread.identifier 应稳定可读");
  required = 0;
  state.expect(ofsn_thread_join(joinedThread, nullptr, 0, &required) == OFSN_OK
                   && required > 0,
               "Thread.join probe 应返回 required length");
  std::vector<std::uint8_t> threadResult(required);
  state.expect(ofsn_thread_join(
                   joinedThread, threadResult.data(), threadResult.size(), &required) == OFSN_OK,
               "Thread.join 第二阶段应返回 WorkResult");
  state.expect(ofsn_thread_destroy(joinedThread) == OFSN_OK,
               "joined Thread.destroy 应释放 resource");

  ofsn_thread_t* detachedThread = nullptr;
  state.expect(ofsn_thread_create(
                   callback, 10, 100, nullptr, 0, &detachedThread) == OFSN_OK,
               "detached Thread 应创建");
  state.expect(ofsn_thread_detach(detachedThread) == OFSN_OK,
               "Thread.detach 应转移 join ownership");
  state.expect(ofsn_thread_destroy(detachedThread) == OFSN_OK,
               "detached Thread.destroy 应等待 active operation");

  std::uint64_t currentIdentifier = 0;
  state.expect(ofsn_current_thread_identifier_get(&currentIdentifier) == OFSN_OK
                   && currentIdentifier != 0,
               "current thread identifier 应可查询");
  state.expect(ofsn_thread_yield() == OFSN_OK, "Thread.yield 应成功");
  state.expect(ofsn_thread_sleep(0, 0) == OFSN_OK, "Thread.sleep 零时长应成功");
  std::uint32_t hardwareConcurrency = 0;
  state.expect(ofsn_thread_hardware_concurrency_get(&hardwareConcurrency) == OFSN_OK,
               "hardware concurrency 应可查询");
  std::uint64_t capabilityVersion = 0;
  std::int32_t capabilitySupported = 0;
  state.expect(ofsn_execution_capability_get(
                   OFSN_CAPABILITY_EXECUTION,
                   &capabilityVersion, &capabilitySupported) == OFSN_OK
                   && capabilityVersion != 0 && capabilitySupported == 1,
               "Execution capability 应从唯一 ABI registry 查询受支持项");
  state.expect(ofsn_execution_capability_get(
                   99, &capabilityVersion, &capabilitySupported) == OFSN_ERR_INVALID_ARG,
               "ABI registry 外 capability 必须 fail-fast");

  state.expect(ofsn_future_destroy(future) == OFSN_OK,
               "Future.destroy 应先于 Task");
  state.expect(ofsn_task_destroy(task) == OFSN_OK,
               "Task.destroy 应在线性依赖释放后执行");
  state.expect(ofsn_cancellation_token_destroy(taskToken) == OFSN_OK,
               "Task token 应在 Task 后销毁");
  state.expect(ofsn_executor_close(executor) == OFSN_OK,
               "Executor.close 应拒绝后续 submit");
  state.expect(ofsn_executor_destroy(executor) == OFSN_OK,
               "Executor.destroy 应等待 active operation");
  state.expect(ofsn_cancellation_token_destroy(token) == OFSN_OK,
               "CancellationToken.destroy 应释放 resource");
  state.expect(ofsn_callback_destroy(callback) == OFSN_OK,
               "Callback.destroy 应在所有 dependent 后释放");
  state.expect(releaseCount == 1, "Callback release 必须 exact1");

  // 验证 ownerCleanup 清理后，同进程仍可继续创建并使用执行器与相关句柄。
  ofsn_callback_t* leakedCallback = nullptr;
  ofsn_cancellation_token_t* leakedToken = nullptr;
  ofsn_executor_t* leakedExecutor = nullptr;
  state.expect(ofsn_callback_create(invoke, release, nullptr, &leakedCallback) == OFSN_OK
                   && ofsn_cancellation_token_create(&leakedToken) == OFSN_OK
                   && ofsn_executor_create(2, 0, &leakedExecutor) == OFSN_OK,
               "ownerCleanup 前应可创建待清理执行器资源");
  std::atomic<bool> waiterStarted{false};
  ofsn_status_t waiterStatus = OFSN_OK;
  std::thread blockedWaiter([&] {
    waiterStarted.store(true, std::memory_order_release);
    waiterStatus = ofsn_cancellation_token_wait(leakedToken, 5, 0);
  });
  while (!waiterStarted.load(std::memory_order_acquire)) std::this_thread::yield();
  std::this_thread::sleep_for(std::chrono::milliseconds(10));
  state.expect(ofsn_execution_owner_cleanup() == OFSN_OK,
               "ofsn_execution_owner_cleanup 应成功排空并清理");
  blockedWaiter.join();
  state.expect(waiterStatus == OFSN_ERR_NOT_INITIALIZED,
               "ownerCleanup 应唤醒并终止阻塞的 token wait");
  state.expect(releaseCount == 2,
               "ownerCleanup 应释放已注册回调");
  std::int32_t unusedRan = 0;
  state.expect(ofsn_executor_run_one(leakedExecutor, &unusedRan) == OFSN_ERR_NOT_INITIALIZED,
               "ownerCleanup 后旧 executor 句柄必须失效");

  ofsn_callback_t* reusedCallback = nullptr;
  ofsn_cancellation_token_t* reusedToken = nullptr;
  ofsn_executor_t* reusedExecutor = nullptr;
  ofsn_task_t* reusedTask = nullptr;
  ofsn_future_t* reusedFuture = nullptr;
  state.expect(ofsn_callback_create(invoke, release, nullptr, &reusedCallback) == OFSN_OK
                   && reusedCallback != nullptr,
               "ownerCleanup 后应可重新注册 Callback");
  state.expect(ofsn_cancellation_token_create(&reusedToken) == OFSN_OK
                   && reusedToken != nullptr,
               "ownerCleanup 后应可重新创建 CancellationToken");
  state.expect(ofsn_executor_create(2, 0, &reusedExecutor) == OFSN_OK
                   && reusedExecutor != nullptr,
               "ownerCleanup 后应可重新创建 Executor");
  state.expect(ofsn_task_submit(
                   reusedExecutor, reusedCallback, reusedToken, 11, 101,
                   payload.data(), payload.size(), &reusedTask) == OFSN_OK
                   && reusedTask != nullptr,
               "ownerCleanup 后应可重新提交 Task");
  state.expect(ofsn_future_create(reusedTask, &reusedFuture) == OFSN_OK
                   && reusedFuture != nullptr,
               "ownerCleanup 后应可重新创建 Future");
  std::int32_t reusedRan = 0;
  state.expect(ofsn_executor_run_one(reusedExecutor, &reusedRan) == OFSN_OK && reusedRan == 1,
               "ownerCleanup 后新 Executor 应可执行任务");
  state.expect(ofsn_future_wait(reusedFuture, 0, 0) == OFSN_OK,
               "ownerCleanup 后新 Future 应完成");
  state.expect(readTwoPhase(reusedFuture, state),
               "ownerCleanup 后新 Future 应可两阶段读取结果");
  state.expect(ofsn_future_destroy(reusedFuture) == OFSN_OK
                   && ofsn_task_destroy(reusedTask) == OFSN_OK
                   && ofsn_cancellation_token_destroy(reusedToken) == OFSN_OK
                   && ofsn_executor_close(reusedExecutor) == OFSN_OK
                   && ofsn_executor_destroy(reusedExecutor) == OFSN_OK
                   && ofsn_callback_destroy(reusedCallback) == OFSN_OK,
               "ownerCleanup 后新建全部执行器句柄应可正常销毁");
  state.expect(releaseCount == 3,
               "ownerCleanup 后新建 Callback 释放应 exact1");

  std::cout << "OFSTD_WAVE2_NATIVE unit=execution checks=" << state.checks
            << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}

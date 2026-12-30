#include "cpp/c_api/ofsn_execution.h"
#include "ofsn_alloc.h"
#include "tests/ofstd/core/core-capi-receipt.h"

#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <thread>

namespace {

ofsn_status_t invoke(void*, std::int32_t kind, std::uint64_t scalar, const std::uint8_t*, std::uint64_t,
                     std::int32_t* outKind, std::uint64_t* outScalar, std::uint8_t** outBytes,
                     std::uint64_t* outBytesLength) {
  if (outKind == nullptr || outScalar == nullptr || outBytes == nullptr || outBytesLength == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outKind = kind + 1;
  *outScalar = scalar + 1;
  *outBytes = nullptr;
  *outBytesLength = 0;
  return OFSN_OK;
}

bool takeFuture(ofsn_execution_t* context, ofsn_execution_future_t* future) {
  std::uint64_t required = 0;
  if (ofsn_execution_future_take_result(context, future, nullptr, 0, &required) != OFSN_OK || required == 0) return false;
  if (required <= 1) return false;
  auto* undersized = static_cast<std::uint8_t*>(ofsn_alloc(required - 1));
  if (undersized == nullptr) return false;
  std::memset(undersized, 0x5a, required - 1);
  const auto undersizedStatus = ofsn_execution_future_take_result(
      context, future, undersized, required - 1, &required);
  bool atomic = undersizedStatus == OFSN_ERR_BUFFER_TOO_SMALL && undersized[0] == 0x5a;
  ofsn_free(undersized);
  auto* output = static_cast<std::uint8_t*>(ofsn_alloc(required));
  if (output == nullptr) return false;
  const auto status = ofsn_execution_future_take_result(context, future, output, required, &required);
  ofsn_free(output);
  return atomic && status == OFSN_OK;
}

bool joinThread(ofsn_execution_t* context, ofsn_execution_thread_t* thread) {
  std::uint64_t required = 0;
  if (ofsn_execution_thread_join(context, thread, nullptr, 0, &required) != OFSN_OK || required == 0) return false;
  auto* output = static_cast<std::uint8_t*>(ofsn_alloc(required));
  if (output == nullptr) return false;
  const auto status = ofsn_execution_thread_join(context, thread, output, required, &required);
  ofsn_free(output);
  return status == OFSN_OK;
}

bool destroyDetachedThread(ofsn_execution_t* context, ofsn_execution_thread_t* thread) {
  for (int attempt = 0; attempt < 100; ++attempt) {
    if (ofsn_execution_thread_destroy(context, thread) == OFSN_OK) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  return false;
}

}  // namespace

int main() {
  ofstd::test::ReceiptReporter receipt;
  ofsn_execution_t* context = nullptr;
  if (ofsn_execution_create(&context) != OFSN_OK || context == nullptr) return 1;
  auto* input = static_cast<std::uint8_t*>(ofsn_alloc(3));
  if (input == nullptr) return 1;
  std::memcpy(input, "\x01\x02\x03", 3);

  ofsn_execution_callback_t* callback = nullptr;
  auto status = ofsn_execution_callback_register(context, invoke, nullptr, nullptr, &callback);
  receipt.capi("execution:function:callbackRegister", status, status == OFSN_OK && callback != nullptr);
  ofsn_execution_cancellation_token_t* token = nullptr;
  status = ofsn_execution_cancellation_token_create(context, &token);
  receipt.capi("execution:function:cancellationTokenCreate", status, status == OFSN_OK && token != nullptr);
  std::int32_t requested = -1;
  status = ofsn_execution_cancellation_token_is_requested(context, token, &requested);
  receipt.capi("execution:function:cancellationTokenIsRequested", status, status == OFSN_OK && requested == 0);
  status = ofsn_execution_cancellation_token_wait(context, token, 0, 0);
  receipt.capi("execution:function:cancellationTokenWait", status, status == OFSN_ERR_TIMEOUT);
  status = ofsn_execution_cancellation_token_request(context, token);
  receipt.capi("execution:function:cancellationTokenRequest", status, status == OFSN_OK);
  (void)ofsn_execution_cancellation_token_wait(context, token, 0, 0);

  ofsn_execution_executor_t* executor = nullptr;
  status = ofsn_execution_executor_create(context, 4, 0, &executor);
  receipt.capi("execution:function:executorCreate", status, status == OFSN_OK && executor != nullptr);
  ofsn_execution_cancellation_token_t* taskToken = nullptr;
  (void)ofsn_execution_cancellation_token_create(context, &taskToken);
  ofsn_execution_task_t* task = nullptr;
  status = ofsn_execution_task_submit(context, executor, callback, taskToken, 7, 41, input, 3, &task);
  receipt.capi("execution:function:taskSubmit", status, status == OFSN_OK && task != nullptr);
  ofsn_execution_task_state_t taskState = 0;
  status = ofsn_execution_task_get_state(context, task, &taskState);
  receipt.capi("execution:function:taskGetState", status, status == OFSN_OK);
  ofsn_execution_future_t* future = nullptr;
  status = ofsn_execution_future_create(context, task, &future);
  receipt.capi("execution:function:taskGetFuture", status, status == OFSN_OK && future != nullptr);
  std::int32_t ran = 0;
  status = ofsn_execution_executor_run_one(context, executor, &ran);
  receipt.capi("execution:function:executorRunOne", status, status == OFSN_OK && ran == 1);
  status = ofsn_execution_future_wait(context, future, 0, 0);
  receipt.capi("execution:function:futureWait", status, status == OFSN_OK);
  ofsn_execution_task_state_t futureState = 0;
  status = ofsn_execution_future_get_state(context, future, &futureState);
  receipt.capi("execution:function:futureGetState", status, status == OFSN_OK);
  const bool futureTwoPhase = takeFuture(context, future);
  receipt.capi("execution:function:futureTakeResult", OFSN_OK, futureTwoPhase);
  std::printf("OFSTD_RECEIPT id=execution-capi:future-two-phase path=direct-raw outcome=success status=0 caseId=execution-capi:future-two-phase ok=%d\n",
              futureTwoPhase ? 1 : 0);
  const auto futureDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_execution_future_destroy(context, future);
  });
  status = ofstd::test::destroyRaceWinner(futureDestroyRace);
  const auto futureRepeatedDestroy = ofstd::test::destroyRaceLoser(futureDestroyRace);
  receipt.capi("execution:function:futureDestroy", status, status == OFSN_OK);
  const auto futureUseAfterDestroy = ofsn_execution_future_wait(context, future, 0, 0);
  receipt.lifecycle("execution:resource:Future",
                    status == OFSN_OK && futureRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                    status == OFSN_OK && futureUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                    ofstd::test::destroyRaceSucceeded(futureDestroyRace));
  const auto taskDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_execution_task_destroy(context, task);
  });
  status = ofstd::test::destroyRaceWinner(taskDestroyRace);
  const auto taskRepeatedDestroy = ofstd::test::destroyRaceLoser(taskDestroyRace);
  receipt.capi("execution:function:taskDestroy", status, status == OFSN_OK);
  const auto taskUseAfterDestroy = ofsn_execution_task_get_state(context, task, &taskState);
  receipt.lifecycle("execution:resource:Task",
                    status == OFSN_OK && taskRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                    status == OFSN_OK && taskUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                    ofstd::test::destroyRaceSucceeded(taskDestroyRace));
  (void)ofsn_execution_cancellation_token_destroy(context, taskToken);

  ofsn_execution_cancellation_token_t* cancellationTaskToken = nullptr;
  (void)ofsn_execution_cancellation_token_create(context, &cancellationTaskToken);
  ofsn_execution_task_t* cancellationTask = nullptr;
  (void)ofsn_execution_task_submit(context, executor, callback, cancellationTaskToken, 9, 43, input, 3, &cancellationTask);
  status = ofsn_execution_task_request_cancellation(context, cancellationTask);
  receipt.capi("execution:function:taskRequestCancellation", status, status == OFSN_OK);
  (void)ofsn_execution_executor_run_one(context, executor, &ran);
  (void)ofsn_execution_task_destroy(context, cancellationTask);
  (void)ofsn_execution_cancellation_token_destroy(context, cancellationTaskToken);

  ofsn_execution_thread_t* joinedThread = nullptr;
  status = ofsn_execution_thread_create(context, callback, 10, 100, input, 3, &joinedThread);
  receipt.capi("execution:function:threadCreate", status, status == OFSN_OK && joinedThread != nullptr);
  receipt.capi("execution:function:threadJoin", OFSN_OK, joinThread(context, joinedThread));
  ofsn_execution_thread_state_t threadState = 0;
  status = ofsn_execution_thread_get_state(context, joinedThread, &threadState);
  receipt.capi("execution:function:threadGetState", status, status == OFSN_OK);
  std::uint64_t threadIdentifier = 0;
  status = ofsn_execution_thread_get_identifier(context, joinedThread, &threadIdentifier);
  receipt.capi("execution:function:threadGetIdentifier", status, status == OFSN_OK && threadIdentifier != 0);
  const auto threadDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_execution_thread_destroy(context, joinedThread);
  });
  status = ofstd::test::destroyRaceWinner(threadDestroyRace);
  const auto threadRepeatedDestroy = ofstd::test::destroyRaceLoser(threadDestroyRace);
  receipt.capi("execution:function:threadDestroy", status, status == OFSN_OK);
  const auto threadUseAfterDestroy = ofsn_execution_thread_get_state(context, joinedThread, &threadState);
  receipt.lifecycle("execution:resource:Thread",
                    status == OFSN_OK && threadRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                    status == OFSN_OK && threadUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                    ofstd::test::destroyRaceSucceeded(threadDestroyRace));

  ofsn_execution_thread_t* detachedThread = nullptr;
  (void)ofsn_execution_thread_create(context, callback, 11, 101, input, 3, &detachedThread);
  status = ofsn_execution_thread_detach(context, detachedThread);
  receipt.capi("execution:function:threadDetach", status,
               status == OFSN_OK && destroyDetachedThread(context, detachedThread));

  std::uint64_t currentIdentifier = 0;
  status = ofsn_execution_get_current_thread_identifier(context, &currentIdentifier);
  receipt.capi("execution:function:getCurrentThreadIdentifier", status,
               status == OFSN_OK && currentIdentifier != 0);
  status = ofsn_execution_yield_thread(context);
  receipt.capi("execution:function:yieldThread", status, status == OFSN_OK);
  status = ofsn_execution_sleep(context, 0, 0);
  receipt.capi("execution:function:sleep", status, status == OFSN_OK);
  std::uint32_t hardwareConcurrency = 0;
  status = ofsn_execution_get_hardware_concurrency(context, &hardwareConcurrency);
  receipt.capi("execution:function:getHardwareConcurrency", status, status == OFSN_OK);
  std::uint64_t capabilityVersion = 0;
  std::int32_t capabilitySupported = 0;
  status = ofsn_execution_capability_query(context, 10, &capabilityVersion, &capabilitySupported);
  receipt.capi("execution:function:capabilityQuery", status, status == OFSN_OK);

  status = ofsn_execution_executor_shutdown(context, executor);
  receipt.capi("execution:function:executorShutdown", status, status == OFSN_OK);
  const auto executorDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_execution_executor_destroy(context, executor);
  });
  status = ofstd::test::destroyRaceWinner(executorDestroyRace);
  const auto executorRepeatedDestroy = ofstd::test::destroyRaceLoser(executorDestroyRace);
  receipt.capi("execution:function:executorDestroy", status, status == OFSN_OK);
  const auto executorUseAfterDestroy = ofsn_execution_executor_run_one(context, executor, &ran);
  receipt.lifecycle("execution:resource:Executor",
                    status == OFSN_OK && executorRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                    status == OFSN_OK && executorUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                    ofstd::test::destroyRaceSucceeded(executorDestroyRace));
  const auto callbackDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_execution_callback_unregister(context, callback);
  });
  status = ofstd::test::destroyRaceWinner(callbackDestroyRace);
  const auto callbackRepeatDestroy = ofstd::test::destroyRaceLoser(callbackDestroyRace);
  receipt.capi("execution:function:callbackUnregister", status, status == OFSN_OK);
  const auto callbackUseAfterDestroy = ofsn_execution_callback_unregister(context, callback);
  receipt.lifecycle("execution:resource:Callback",
                    status == OFSN_OK && callbackRepeatDestroy == OFSN_ERR_NOT_INITIALIZED,
                    status == OFSN_OK && callbackUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                    ofstd::test::destroyRaceSucceeded(callbackDestroyRace));
  const auto tokenDestroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_execution_cancellation_token_destroy(context, token);
  });
  status = ofstd::test::destroyRaceWinner(tokenDestroyRace);
  const auto tokenRepeatedDestroy = ofstd::test::destroyRaceLoser(tokenDestroyRace);
  receipt.capi("execution:function:cancellationTokenDestroy", status, status == OFSN_OK);
  const auto tokenUseAfterDestroy = ofsn_execution_cancellation_token_is_requested(context, token, &requested);
  receipt.lifecycle("execution:resource:CancellationToken",
                    status == OFSN_OK && tokenRepeatedDestroy == OFSN_ERR_NOT_INITIALIZED,
                    status == OFSN_OK && tokenUseAfterDestroy == OFSN_ERR_NOT_INITIALIZED,
                    ofstd::test::destroyRaceSucceeded(tokenDestroyRace));

  const auto closeStatus = ofsn_execution_destroy(context);
  const auto result = receipt.finish("execution-capi") == 0 && closeStatus == OFSN_OK ? 0 : 1;
  ofsn_free(input);
  return result;
}

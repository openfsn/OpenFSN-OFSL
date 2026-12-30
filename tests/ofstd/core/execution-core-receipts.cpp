#include "cpp/core/execution/execution_core.h"
#include "cpp/runtime/ofsn_status.h"
#include "tests/ofstd/core/core-capi-receipt.h"

#include <chrono>
#include <cstdint>
#include <thread>
#include <vector>

namespace {

class Invoker final : public ofsl::execution::CallbackInvoker {
public:
  ofsl::execution::WorkResult invoke(std::uint64_t, std::int32_t kind, std::uint64_t scalar,
                                     const std::vector<std::uint8_t>& bytes) override {
    return {kind + 1, scalar + 1, bytes};
  }
};

template <typename Function>
bool noThrow(Function&& function) {
  try {
    function();
    return true;
  } catch (...) {
    return false;
  }
}

bool takeFuture(ofsl::execution::ExecutionCore& core, std::uint64_t future) {
  std::uint64_t required = 0;
  if (ofsl::execution::futureTakeResult(&core, future, nullptr, 0, &required) != OFSN_OK || required == 0) return false;
  std::vector<std::uint8_t> output(required);
  return ofsl::execution::futureTakeResult(&core, future, output.data(), output.size(), &required) == OFSN_OK;
}

bool joinThread(ofsl::execution::ExecutionCore& core, std::uint64_t thread) {
  std::uint64_t required = 0;
  if (ofsl::execution::threadJoin(&core, thread, nullptr, 0, &required) != OFSN_OK || required == 0) return false;
  std::vector<std::uint8_t> output(required);
  return ofsl::execution::threadJoin(&core, thread, output.data(), output.size(), &required) == OFSN_OK;
}

}  // namespace

int main() {
  using namespace ofsl::execution;
  ofstd::test::ReceiptReporter receipt;
  Invoker invoker;
  ExecutionCore core(invoker);
  const std::vector<std::uint8_t> input{1, 2, 3};

  const auto callback = core.callbackRegister();
  receipt.core("execution:function:callbackRegister", callback != 0);
  const auto token = core.cancellationTokenCreate();
  receipt.core("execution:function:cancellationTokenCreate", token != 0);

  std::int32_t requested = -1;
  receipt.core("execution:function:cancellationTokenIsRequested",
               cancellationTokenIsRequested(&core, token, &requested) == OFSN_OK && requested == 0);
  receipt.core("execution:function:cancellationTokenWait",
               cancellationTokenWait(&core, token, 0, 0) == OFSN_ERR_TIMEOUT);
  receipt.core("execution:function:cancellationTokenRequest",
               cancellationTokenRequest(&core, token) == OFSN_OK);
  (void)cancellationTokenWait(&core, token, 0, 0);

  const auto executor = core.executorCreate(4, 0);
  receipt.core("execution:function:executorCreate", executor != 0);
  const auto taskToken = core.cancellationTokenCreate();
  const auto task = core.taskSubmit(executor, callback, taskToken, 7, 41, input);
  receipt.core("execution:function:taskSubmit", task != 0);
  std::int32_t taskState = 0;
  receipt.core("execution:function:taskGetState",
               taskGetState(&core, task, &taskState) == OFSN_OK);
  const auto future = core.taskGetFuture(task);
  receipt.core("execution:function:taskGetFuture", future != 0);
  std::int32_t ran = 0;
  receipt.core("execution:function:executorRunOne",
               executorRunOne(&core, executor, &ran) == OFSN_OK && ran == 1);
  receipt.core("execution:function:futureWait", futureWait(&core, future, 0, 0) == OFSN_OK);
  std::int32_t futureState = 0;
  receipt.core("execution:function:futureGetState",
               futureGetState(&core, future, &futureState) == OFSN_OK);
  receipt.core("execution:function:futureTakeResult", takeFuture(core, future));
  receipt.core("execution:function:futureDestroy", noThrow([&] { core.futureDestroy(future); }));
  receipt.core("execution:function:taskDestroy", noThrow([&] { core.taskDestroy(task); }));
  (void)noThrow([&] { core.cancellationTokenDestroy(taskToken); });

  const auto cancellationTaskToken = core.cancellationTokenCreate();
  const auto cancellationTask = core.taskSubmit(executor, callback, cancellationTaskToken, 9, 43, input);
  receipt.core("execution:function:taskRequestCancellation",
               taskRequestCancellation(&core, cancellationTask) == OFSN_OK);
  (void)executorRunOne(&core, executor, &ran);
  (void)noThrow([&] { core.taskDestroy(cancellationTask); });
  (void)noThrow([&] { core.cancellationTokenDestroy(cancellationTaskToken); });

  const auto joinedThread = core.threadCreate(callback, 10, 100, input);
  receipt.core("execution:function:threadCreate", joinedThread != 0);
  receipt.core("execution:function:threadJoin", joinThread(core, joinedThread));
  std::int32_t threadState = 0;
  receipt.core("execution:function:threadGetState",
               threadGetState(&core, joinedThread, &threadState) == OFSN_OK);
  std::uint64_t threadIdentifier = 0;
  receipt.core("execution:function:threadGetIdentifier",
               threadGetIdentifier(&core, joinedThread, &threadIdentifier) == OFSN_OK && threadIdentifier != 0);
  receipt.core("execution:function:threadDestroy", noThrow([&] { core.threadDestroy(joinedThread); }));

  const auto detachedThread = core.threadCreate(callback, 11, 101, input);
  receipt.core("execution:function:threadDetach", threadDetach(&core, detachedThread) == OFSN_OK);
  std::this_thread::sleep_for(std::chrono::milliseconds(5));
  (void)noThrow([&] { core.threadDestroy(detachedThread); });

  std::uint64_t currentIdentifier = 0;
  receipt.core("execution:function:getCurrentThreadIdentifier",
               getCurrentThreadIdentifier(&core, &currentIdentifier) == OFSN_OK && currentIdentifier != 0);
  receipt.core("execution:function:yieldThread", yieldThread(&core) == OFSN_OK);
  receipt.core("execution:function:sleep", sleep(&core, 0, 0) == OFSN_OK);
  std::uint32_t hardwareConcurrency = 0;
  receipt.core("execution:function:getHardwareConcurrency",
               getHardwareConcurrency(&core, &hardwareConcurrency) == OFSN_OK);
  std::uint64_t capabilityVersion = 0;
  std::int32_t capabilitySupported = 0;
  receipt.core("execution:function:capabilityQuery",
               capabilityQuery(&core, 10, &capabilityVersion, &capabilitySupported) == OFSN_OK);

  receipt.core("execution:function:executorShutdown", executorShutdown(&core, executor) == OFSN_OK);
  receipt.core("execution:function:executorDestroy", noThrow([&] { core.executorDestroy(executor); }));
  receipt.core("execution:function:callbackUnregister", noThrow([&] { core.callbackUnregister(callback); }));
  receipt.core("execution:function:cancellationTokenDestroy", noThrow([&] { core.cancellationTokenDestroy(token); }));
  return receipt.finish("execution-core");
}

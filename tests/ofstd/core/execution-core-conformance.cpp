#include "cpp/core/execution/execution_core.h"
#include "cpp/runtime/ofsn_status.h"

#include <cstdint>
#include <cstdio>
#include <stdexcept>
#include <vector>

namespace {

struct TestState final {
  int checks = 0;
  int failures = 0;

  void check(bool condition, const char* label) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "失败：%s\n", label);
    }
  }

  void receipt(const char* id, const char* outcome, std::int32_t status, bool ok) {
    std::printf("OFSTD_RECEIPT id=%s path=core-direct outcome=%s status=%d caseId=%s ok=%d\n",
                id, outcome, status, id, ok ? 1 : 0);
    std::fflush(stdout);
  }
};

class Invoker final : public ofsl::execution::CallbackInvoker {
public:
  bool throwOnInvoke = false;

  ofsl::execution::WorkResult invoke(std::uint64_t, std::int32_t kind,
                                     std::uint64_t scalar,
                                     const std::vector<std::uint8_t>& bytes) override {
    if (throwOnInvoke) throw std::runtime_error("注入 callback 异常");
    auto output = bytes;
    output.push_back(0x7f);
    return {kind + 1, scalar + 1, std::move(output)};
  }
};

void runSuccessfulTask(TestState& test, ofsl::execution::ExecutionCore& core, std::uint64_t executor,
                       std::uint64_t callback, std::uint64_t token) {
  const std::vector<std::uint8_t> bytes{1, 2, 3};
  const auto task = core.taskSubmit(executor, callback, token, 7, 41, bytes);
  const auto future = core.taskGetFuture(task);
  std::int32_t ran = 0;
  test.check(ofsl::execution::executorRunOne(&core, executor, &ran) == OFSN_OK && ran == 1,
             "协作 executor 运行任务");

  std::uint64_t required = 0;
  test.check(ofsl::execution::futureTakeResult(&core, future, nullptr, 0, &required) == OFSN_OK && required > 0,
             "future two-phase probe");
  std::vector<std::uint8_t> undersized(required - 1, 0x5a);
  test.check(ofsl::execution::futureTakeResult(&core, future, undersized.data(), undersized.size(), &required)
                 == OFSN_ERR_BUFFER_TOO_SMALL
                 && !undersized.empty() && undersized.front() == 0x5a,
             "future undersized 保持输出原子性");
  std::vector<std::uint8_t> output(required, 0);
  test.check(ofsl::execution::futureTakeResult(&core, future, output.data(), output.size(), &required) == OFSN_OK,
             "future exact output");
  const bool twoPhaseOk = ofsl::execution::futureTakeResult(&core, future, output.data(), output.size(), &required)
      == OFSN_ERR_NOT_INITIALIZED;
  test.check(twoPhaseOk, "future result 只可取一次");
  test.receipt("execution-core:future-two-phase", "success", OFSN_OK, twoPhaseOk);
  core.futureDestroy(future);
  core.taskDestroy(task);
  bool repeatedDestroy = false;
  try {
    core.taskDestroy(task);
  } catch (const std::invalid_argument&) {
    repeatedDestroy = true;
  }
  test.check(repeatedDestroy, "task 重复 destroy 被拒绝");
}

void runFailureTask(TestState& test, Invoker& invoker, ofsl::execution::ExecutionCore& core,
                    std::uint64_t executor, std::uint64_t callback, std::uint64_t token) {
  invoker.throwOnInvoke = true;
  const auto task = core.taskSubmit(executor, callback, token, 1, 2, {});
  const auto future = core.taskGetFuture(task);
  std::int32_t ran = 0;
  test.check(ofsl::execution::executorRunOne(&core, executor, &ran) == OFSN_OK && ran == 1,
             "异常任务执行完成");
  std::uint64_t required = 0;
  const auto failureStatus = ofsl::execution::futureTakeResult(&core, future, nullptr, 0, &required);
  const bool exceptionMapped = failureStatus == OFSN_ERR_INTERNAL;
  test.check(exceptionMapped, "callback 异常转换为 status");
  test.receipt("execution-core:callback-exception", "specified-negative", failureStatus, exceptionMapped);
  core.futureDestroy(future);
  core.taskDestroy(task);
  invoker.throwOnInvoke = false;
}

}  // namespace

int main() {
  TestState test;
  Invoker invoker;
  ofsl::execution::ExecutionCore core(invoker);
  const auto callback = core.callbackRegister();
  const auto token = core.cancellationTokenCreate();
  const auto executor = core.executorCreate(2, 0);
  test.check(ofsl::execution::executorRunOne(&core, executor, nullptr) == OFSN_ERR_NULL_PTR,
             "executor null out 被拒绝");
  runSuccessfulTask(test, core, executor, callback, token);
  runFailureTask(test, invoker, core, executor, callback, token);
  test.check(ofsl::execution::executorShutdown(&core, executor) == OFSN_OK, "executor shutdown");
  core.executorDestroy(executor);
  core.cancellationTokenDestroy(token);
  core.callbackUnregister(callback);
  std::printf("EXECUTION_CORE_CONFORMANCE checks=%d failures=%d\n", test.checks, test.failures);
  return test.failures == 0 ? 0 : 1;
}

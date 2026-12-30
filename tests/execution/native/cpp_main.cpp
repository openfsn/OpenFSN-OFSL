#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/execution/execution_core.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <functional>
#include <iostream>
#include <map>
#include <mutex>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace jl = ofsl::test::jsonline;

namespace {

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

  template <typename Function>
  void status(Function&& function, ofsn_status_t expected, std::string_view label) {
    try {
      function();
      check(false, label);
    } catch (...) {
      check(ofsl::runtime::statusFromException(std::current_exception()) == expected, label);
    }
  }
};

class MatrixInvoker final : public ofsl::execution::CallbackInvoker {
public:
  using Callback = std::function<ofsl::execution::WorkResult(
      std::int32_t, std::uint64_t, const std::vector<std::uint8_t>&)>;

  void bind(std::uint64_t token, Callback callback) {
    std::lock_guard<std::mutex> lock(mutex_);
    callbacks_[token] = std::move(callback);
  }

  ofsl::execution::WorkResult invoke(std::uint64_t token, std::int32_t kind,
                                     std::uint64_t scalar,
                                     const std::vector<std::uint8_t>& bytes) override {
    Callback callback;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      const auto it = callbacks_.find(token);
      if (it == callbacks_.end()) throw std::invalid_argument("unbound callback");
      callback = it->second;
    }
    return callback(kind, scalar, bytes);
  }

private:
  std::mutex mutex_;
  std::map<std::uint64_t, Callback> callbacks_;
};

// 安全读取环境变量，避免 MSVC /sdl 下 std::getenv 触发 C4996。
bool hasEnvFlag(const char* name) {
#ifdef _MSC_VER
  char* value = nullptr;
  std::size_t length = 0U;
  if (_dupenv_s(&value, &length, name) != 0 || value == nullptr) {
    return false;
  }
  const std::string copy(value);
  std::free(value);
  return !copy.empty();
#else
  return std::getenv(name) != nullptr;
#endif
}

void debugStage(const char* stage) {
  if (hasEnvFlag("OFSL_EXECUTION_DRIVER_DEBUG")) {
    std::fprintf(stderr, "EXECUTION_CPP 调试阶段=%s\n", stage);
  }
}

ofsn_status_t callbackUnregisterStatus(ofsl::execution::ExecutionCore& core,
    std::uint64_t callback) {
  try {
    core.callbackUnregister(callback);
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

void checkDetachedCallbackDrain(TestState& test, bool callbackThrows) {
  using namespace ofsl::execution;
  MatrixInvoker invoker;
  ExecutionCore core(invoker);
  // 较大的真实 payload 扩大 worker 完成与捕获状态释放之间的窗口。
  const std::vector<std::uint8_t> payload(4 * 1024 * 1024, 0x42);
  std::size_t samples = 0;
  ofsn_status_t unregisterStatus = OFSN_OK;
  for (std::size_t index = 0; index < 64; ++index) {
    std::atomic_bool release{false};
    const auto callback = core.callbackRegister();
    invoker.bind(callback, [&release, callbackThrows](std::int32_t kind, std::uint64_t scalar,
        const std::vector<std::uint8_t>&) {
      while (!release.load()) std::this_thread::yield();
      if (callbackThrows) throw std::runtime_error("回归 callback 异常");
      return WorkResult{kind, scalar, {}};
    });
    const auto thread = core.threadCreate(callback, 1, index, payload);
    test.check(threadDetach(&core, thread) == OFSN_OK, "回归线程创建返回后允许 detach");
    release = true;
    core.threadDestroy(thread);
    ++samples;
    unregisterStatus = callbackUnregisterStatus(core, callback);
    if (unregisterStatus != OFSN_OK) break;
  }
  test.check(unregisterStatus == OFSN_OK, callbackThrows
      ? "异常 detached 线程销毁后必须立即允许注销 callback"
      : "detached 线程销毁后必须立即允许注销 callback");
  std::printf("EXECUTION_CALLBACK_DRAIN 异常callback=%d 样本数=%zu 销毁后注销状态=%d BUSY=%d\n",
      callbackThrows, samples, unregisterStatus, OFSN_ERR_BUSY);
}

void checkSharedCallbackDependency(TestState& test) {
  using namespace ofsl::execution;
  MatrixInvoker invoker;
  ExecutionCore core(invoker);
  std::atomic_bool releaseSecond{false};
  const auto callback = core.callbackRegister();
  invoker.bind(callback, [&releaseSecond](std::int32_t kind, std::uint64_t scalar,
      const std::vector<std::uint8_t>&) {
    if (kind == 2) while (!releaseSecond.load()) std::this_thread::yield();
    return WorkResult{kind, scalar, {}};
  });
  const auto first = core.threadCreate(callback, 1, 1, {});
  const auto second = core.threadCreate(callback, 2, 2, {});
  test.check(threadDetach(&core, first) == OFSN_OK, "共享 callback 的第一个线程允许 detach");
  test.check(threadDetach(&core, second) == OFSN_OK, "共享 callback 的第二个线程允许 detach");
  core.threadDestroy(first);
  const auto partialUnregisterStatus = callbackUnregisterStatus(core, callback);
  test.check(partialUnregisterStatus == OFSN_ERR_BUSY,
      "其他线程仍依赖共享 callback 时注销必须返回 BUSY");
  releaseSecond = true;
  core.threadDestroy(second);
  const auto finalUnregisterStatus = callbackUnregisterStatus(core, callback);
  test.check(finalUnregisterStatus == OFSN_OK,
      "共享 callback 的全部线程销毁后允许注销");
  std::printf("EXECUTION_SHARED_CALLBACK 仍有依赖时注销状态=%d 全部销毁后注销状态=%d BUSY=%d\n",
      partialUnregisterStatus, finalUnregisterStatus, OFSN_ERR_BUSY);
}

int runSmoke() {
  using namespace ofsl::execution;
  TestState test;
  MatrixInvoker invoker;
  ExecutionCore core(invoker);
  std::atomic<int> invocations{0};
  const auto callback = core.callbackRegister();
  invoker.bind(callback, [&](std::int32_t kind, std::uint64_t scalar, const std::vector<std::uint8_t>& bytes) {
    ++invocations;
    auto output = bytes;
    output.push_back(0x7f);
    return WorkResult{kind + 1, scalar + 1, std::move(output)};
  });
  const auto token = core.cancellationTokenCreate();
  const auto executor = core.executorCreate(1, 0);
  const std::vector<std::uint8_t> input{1, 2, 3};
  const auto task = core.taskSubmit(executor, callback, token, 7, 41, input);
  test.check(invocations.load() == 0, "submit must be deferred");
  test.status([&] { static_cast<void>(core.taskSubmit(executor, callback, token, 8, 42, input)); },
      OFSN_ERR_BUSY, "bounded executor backpressure");
  const auto future = core.taskGetFuture(task);
  debugStage("future");
  bool callbackStillRegistered = true;
  try {
    core.callbackUnregister(callback);
    callbackStillRegistered = false;
    test.check(false, "callback dependency blocks unregister");
  } catch (...) {
    test.check(ofsl::runtime::statusFromException(std::current_exception()) == OFSN_ERR_BUSY,
        "callback dependency blocks unregister");
  }
  std::int32_t ran = 0;
  test.check(executorRunOne(&core, executor, &ran) == OFSN_OK && ran != 0, "cooperative executor runs one task");
  test.check(futureWait(&core, future, 0, 1000000) == OFSN_OK, "future wait");
  WorkResult futureResult{};
  std::uint64_t futureDelivery = 0;
  test.check(futureTakeResult(&core, future, &futureResult, &futureDelivery) == OFSN_OK
          && futureDelivery == future && futureResult.kind == 8 && futureResult.scalarPayload == 42
          && futureResult.bytesPayload == std::vector<std::uint8_t>({1, 2, 3, 0x7f}),
      "Future prepare 返回 typed 结果");
  WorkResult repeatedFutureResult{};
  std::uint64_t repeatedFutureDelivery = 0;
  test.check(futureTakeResult(&core, future, &repeatedFutureResult, &repeatedFutureDelivery) == OFSN_OK
          && repeatedFutureDelivery == futureDelivery
          && repeatedFutureResult.kind == futureResult.kind
          && repeatedFutureResult.scalarPayload == futureResult.scalarPayload
          && repeatedFutureResult.bytesPayload == futureResult.bytesPayload,
      "Future 重复 prepare 不消费结果");
  test.check(futureTakeResultCommit(&core, future, futureDelivery + 1) == OFSN_ERR_INVALID_ARG,
      "Future 错误 token 不消费结果");
  test.check(futureTakeResult(&core, future, &repeatedFutureResult, &repeatedFutureDelivery) == OFSN_OK,
      "Future 错误 commit 后仍可 prepare");
  test.check(futureTakeResultCommit(&core, future, futureDelivery) == OFSN_OK,
      "Future commit 消费结果");
  test.check(futureTakeResult(&core, future, &repeatedFutureResult, &repeatedFutureDelivery)
          == OFSN_ERR_NOT_INITIALIZED,
      "Future commit 后结果为 one-shot");
  core.futureDestroy(future);
  core.taskDestroy(task);

  test.check(cancellationTokenWait(&core, token, 0, 0) == OFSN_ERR_TIMEOUT, "cancellation wait timeout");
  test.check(cancellationTokenRequest(&core, token) == OFSN_OK, "cancellation request");
  test.check(cancellationTokenWait(&core, token, 0, 0) == OFSN_OK, "cancellation wait observes request");
  std::int32_t requested = 0;
  test.check(cancellationTokenIsRequested(&core, token, &requested) == OFSN_OK && requested != 0,
      "cancellation request is observable");
  const auto cancelledTask = core.taskSubmit(executor, callback, token, 9, 43, input);
  const auto cancelledFuture = core.taskGetFuture(cancelledTask);
  test.check(executorRunOne(&core, executor, &ran) == OFSN_OK && ran != 0, "cancelled task dequeues");
  test.check(futureWait(&core, cancelledFuture, 0, 1000000) == OFSN_OK, "cancelled future wait");
  std::int32_t cancelledState = 0;
  test.check(futureGetState(&core, cancelledFuture, &cancelledState) == OFSN_OK && cancelledState == 6,
      "pre-run cancellation wins");
  core.futureDestroy(cancelledFuture);
  core.taskDestroy(cancelledTask);

  const auto thread = core.threadCreate(callback, 10, 100, input);
  debugStage("thread-join");
  WorkResult threadResult{};
  std::uint64_t threadDelivery = 0;
  test.check(threadJoin(&core, thread, &threadResult, &threadDelivery) == OFSN_OK
          && threadDelivery == thread && threadResult.kind == 11 && threadResult.scalarPayload == 101
          && threadResult.bytesPayload == std::vector<std::uint8_t>({1, 2, 3, 0x7f}),
      "Thread join prepare 返回 typed 结果");
  WorkResult repeatedThreadResult{};
  std::uint64_t repeatedThreadDelivery = 0;
  test.check(threadJoin(&core, thread, &repeatedThreadResult, &repeatedThreadDelivery) == OFSN_OK
          && repeatedThreadDelivery == threadDelivery
          && repeatedThreadResult.kind == threadResult.kind
          && repeatedThreadResult.scalarPayload == threadResult.scalarPayload
          && repeatedThreadResult.bytesPayload == threadResult.bytesPayload,
      "Thread 重复 join prepare 不消费结果");
  test.check(threadJoinCommit(&core, thread, threadDelivery + 1) == OFSN_ERR_INVALID_ARG,
      "Thread 错误 token 不消费结果");
  test.check(threadJoin(&core, thread, &repeatedThreadResult, &repeatedThreadDelivery) == OFSN_OK,
      "Thread 错误 commit 后仍可 prepare");
  test.check(threadJoinCommit(&core, thread, threadDelivery) == OFSN_OK,
      "Thread commit 消费 join 结果");
  test.check(threadJoin(&core, thread, &repeatedThreadResult, &repeatedThreadDelivery)
          == OFSN_ERR_NOT_INITIALIZED,
      "Thread commit 后 join 结果为 one-shot");
  std::uint64_t identifier = 0;
  test.check(threadGetIdentifier(&core, thread, &identifier) == OFSN_OK && identifier != 0, "native thread identifier");
  core.threadDestroy(thread);

  std::atomic_bool detachedStarted{false};
  debugStage("thread-detach");
  std::atomic_bool detachedRelease{false};
  std::atomic_bool detachedFinished{false};
  const auto detachedCallback = core.callbackRegister();
  invoker.bind(detachedCallback, [&](std::int32_t kind, std::uint64_t scalar, const std::vector<std::uint8_t>& bytes) {
    detachedStarted = true;
    while (!detachedRelease.load()) std::this_thread::yield();
    detachedFinished = true;
    return WorkResult{kind, scalar, bytes};
  });
  const auto detachedThread = core.threadCreate(detachedCallback, 12, 102, input);
  debugStage("thread-detach-created");
  while (!detachedStarted.load()) std::this_thread::yield();
  debugStage("thread-detach-started");
  test.check(threadDetach(&core, detachedThread) == OFSN_OK, "thread detach");
  debugStage("thread-detach-detached");
  std::atomic_bool detachedDestroyStarted{false};
  std::atomic_bool detachedDestroyFinished{false};
  std::atomic<ofsn_status_t> detachedDestroyStatus{OFSN_ERR_INTERNAL};
  std::thread detachedDestroyer([&] {
    detachedDestroyStarted = true;
    try {
      core.threadDestroy(detachedThread);
      detachedDestroyStatus = OFSN_OK;
    } catch (...) {
      detachedDestroyStatus = ofsl::runtime::statusFromException(std::current_exception());
    }
    detachedDestroyFinished = true;
  });
  while (!detachedDestroyStarted.load()) std::this_thread::yield();
  std::this_thread::sleep_for(std::chrono::milliseconds(10));
  test.check(!detachedDestroyFinished.load(),
      "detached worker 未 drain 前 destroy 必须等待");
  debugStage("thread-detach-destroy-waiting");
  detachedRelease = true;
  const auto detachedDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
  while (!detachedFinished.load() && std::chrono::steady_clock::now() < detachedDeadline) std::this_thread::yield();
  test.check(detachedFinished.load(), "detached callback completes");
  detachedDestroyer.join();
  test.check(detachedDestroyFinished.load() && detachedDestroyStatus.load() == OFSN_OK,
      "detached worker drain 后 destroy 必须完成");
  debugStage("thread-detach-destroyed");
  core.callbackUnregister(detachedCallback);

  const auto failingCallback = core.callbackRegister();
  debugStage("callback-failure");
  invoker.bind(failingCallback, [](std::int32_t, std::uint64_t, const std::vector<std::uint8_t>&) -> WorkResult {
    throw std::runtime_error("injected callback failure");
  });
  const auto freshToken = core.cancellationTokenCreate();
  const auto failedTask = core.taskSubmit(executor, failingCallback, freshToken, 1, 1, {});
  const auto failedFuture = core.taskGetFuture(failedTask);
  test.check(executorRunOne(&core, executor, &ran) == OFSN_OK && ran != 0, "failing task dequeues");
  test.check(futureWait(&core, failedFuture, 0, 1000000) == OFSN_OK, "failed future wait");
  WorkResult failureResult{};
  std::uint64_t failureDelivery = 0;
  test.check(futureTakeResult(&core, failedFuture, &failureResult, &failureDelivery) == OFSN_ERR_INTERNAL,
      "callback exception maps to internal status");
  core.futureDestroy(failedFuture);
  core.taskDestroy(failedTask);
  core.callbackUnregister(failingCallback);
  core.cancellationTokenDestroy(freshToken);

  std::uint64_t version = 0;
  std::int32_t structured = 0;
  std::int32_t callbacks = 0;
  std::int32_t parallel = 0;
  test.check(capabilityQuery(&core, 10, &version, &structured) == OFSN_OK && structured != 0,
      "structured capability");
  test.check(capabilityQuery(&core, 11, &version, &callbacks) == OFSN_OK && callbacks != 0,
      "callback capability");
  test.check(capabilityQuery(&core, 12, &version, &parallel) == OFSN_OK && parallel != 0,
      "parallel capability");
  std::uint64_t currentThread = 0;
  test.check(getCurrentThreadIdentifier(&core, &currentThread) == OFSN_OK && currentThread != 0,
      "current thread identifier");
  test.check(yieldThread(&core) == OFSN_OK, "yield thread");

  debugStage("shutdown");
  test.check(executorShutdown(&core, executor) == OFSN_OK, "executor shutdown");
  core.executorDestroy(executor);
  if (callbackStillRegistered) core.callbackUnregister(callback);
  core.cancellationTokenDestroy(token);

  debugStage("detached-callback-drain");
  checkDetachedCallbackDrain(test, false);
  checkDetachedCallbackDrain(test, true);
  checkSharedCallbackDependency(test);
  debugStage("complete");
  std::printf("EXECUTION_CPP checks=%d failures=%d\n", test.checks, test.failures);
  return test.failures == 0 ? 0 : 1;
}

std::string dispatchMatrix(ofsl::execution::ExecutionCore& core, const jl::Request& request) {
  if (request.method != "capabilityQuery") {
    return jl::errorResponse("execution", OFSN_ERR_INVALID_ARG, "unknown method");
  }
  std::uint64_t version = 0;
  std::int32_t supported = 0;
  const auto status = ofsl::execution::capabilityQuery(&core, jl::asU32(request.arg("capability")), &version, &supported);
  if (status != OFSN_OK) return jl::errorResponse("execution", status);
  return jl::successJson(jl::object({
      {"version", jl::JsonValue::u64(version)},
      {"supported", jl::JsonValue::booleanValue(supported != 0)},
  }));
}

int runMatrix() {
  MatrixInvoker invoker;
  ofsl::execution::ExecutionCore core(invoker);
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) {
      jl::emitLine(jl::errorResponse("execution", OFSN_ERR_INVALID_ARG, "empty JSON-line"));
      continue;
    }
    try {
      jl::emitLine(dispatchMatrix(core, jl::parseRequest(line)));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("execution"));
    }
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return runSmoke();
}

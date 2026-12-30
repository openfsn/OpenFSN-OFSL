#include "native_execution_stress.hpp"

#include "Execution.hpp"

#include <atomic>
#include <algorithm>
#include <cstdint>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

namespace ofstd_stress {
namespace {

struct ResourceEvidence final {
  std::atomic<std::uint64_t> live{0};
  std::atomic<std::uint64_t> peak{0};

  void created() {
    const auto current = live.fetch_add(1) + 1;
    auto previousPeak = peak.load();
    while (previousPeak < current && !peak.compare_exchange_weak(previousPeak, current)) {}
  }

  void destroyed(std::atomic<std::uint64_t>& failures) {
    const auto previous = live.fetch_sub(1);
    if (previous == 0) {
      live.store(0);
      ++failures;
    }
  }
};

void recordErrorCode(std::vector<ofsn_status_t>& errorCodes, ofsn_status_t code) {
  if (std::find(errorCodes.begin(), errorCodes.end(), code) == errorCodes.end()) {
    errorCodes.push_back(code);
  }
}

void check(
    std::atomic<std::uint64_t>& checks,
    std::atomic<std::uint64_t>& failures,
    bool condition) {
  ++checks;
  if (!condition) ++failures;
}

void expectInvalidArg(
    std::atomic<std::uint64_t>& checks,
    std::atomic<std::uint64_t>& failures,
    std::vector<ofsn_status_t>& errorCodes,
    std::atomic<bool>& errorTuples) {
  try {
    (void)openfsn::execution::Executor::create(0, 0);
    ++checks;
    ++failures;
    errorTuples = false;
  } catch (const openfsn::execution::OFSLError& error) {
    ++checks;
    recordErrorCode(errorCodes, error.code);
    const bool valid = error.code == OFSN_ERR_INVALID_ARG
        && error.name == ofsn_status_name_get(OFSN_ERR_INVALID_ARG)
        && error.message == ofsn_status_message_get(OFSN_ERR_INVALID_ARG);
    if (!valid) {
      ++failures;
      errorTuples = false;
    }
  } catch (...) {
    ++checks;
    ++failures;
    errorTuples = false;
  }
}

template <typename Function>
void expectIdempotentDestroy(
    std::atomic<std::uint64_t>& checks,
    std::atomic<std::uint64_t>& failures,
    std::atomic<bool>& errorTuples,
    Function&& function) {
  ++checks;
  try {
    function();
  } catch (...) {
    ++failures;
    errorTuples = false;
  }
}

}  // namespace

void runExecutionStress(
    std::atomic<std::uint64_t>& checks,
    std::atomic<std::uint64_t>& failures,
    std::atomic<std::uint64_t>& completed,
    std::atomic<std::uint64_t>& liveResources,
    std::atomic<std::uint64_t>& peakResources,
    std::vector<std::uint64_t>& workerCompleted,
    std::vector<ofsn_status_t>& errorCodes,
    std::atomic<bool>& errorTuples,
    std::uint64_t seed,
    std::uint64_t iterations,
    std::uint32_t workers) {
  ResourceEvidence resources;
  try {
    expectInvalidArg(checks, failures, errorCodes, errorTuples);
    const std::vector<std::uint8_t> payload{
      static_cast<std::uint8_t>(seed & 0xffU),
      static_cast<std::uint8_t>((seed >> 8U) & 0xffU),
      3,
    };
    std::atomic<std::uint64_t> invocations{0};
    auto callback = openfsn::execution::Callback::register_([&invocations](std::int32_t kind, std::uint64_t scalar, std::vector<std::uint8_t> bytes) {
      ++invocations;
      return openfsn::execution::WorkResult{kind + 1, scalar + 1, std::move(bytes)};
    });
    resources.created();
    auto executor = openfsn::execution::Executor::create(2, 0);
    resources.created();
    std::mutex executorMutex;
    std::atomic<bool> start{false};
    std::vector<std::thread> threads;
    threads.reserve(workers);
    for (std::uint32_t worker = 0; worker < workers; ++worker) {
      threads.emplace_back([&, worker] {
        while (!start.load(std::memory_order_acquire)) std::this_thread::yield();
        const char* step = "CancellationToken::create";
        try {
          for (std::uint64_t iteration = 0; iteration < iterations; ++iteration) {
            std::lock_guard<std::mutex> lock(executorMutex);
            step = "CancellationToken::create";
            auto token = openfsn::execution::CancellationToken::create();
            resources.created();
            step = "Task::submit";
            auto task = openfsn::execution::Task::submit(executor, callback, token, static_cast<std::int32_t>(worker), iteration, payload);
            resources.created();
            step = "Future::create";
            auto future = openfsn::execution::Future::create(task);
            resources.created();
            step = "Executor::runOne";
            check(checks, failures, executor.runOne());
            step = "Future::wait";
            future.wait(0, 50'000'000);
            step = "Future::takeResult";
            const auto result = future.takeResult();
            step = "future result check";
            check(checks, failures, result.kind == static_cast<std::int32_t>(worker) + 1);
            check(checks, failures, result.scalarPayload == iteration + 1);
            check(checks, failures, result.bytesPayload == payload);
            step = "Future::dispose";
            future.dispose();
            resources.destroyed(failures);
            expectIdempotentDestroy(checks, failures, errorTuples, [&] { future.dispose(); });
            step = "Task::dispose";
            task.dispose();
            resources.destroyed(failures);
            expectIdempotentDestroy(checks, failures, errorTuples, [&] { task.dispose(); });
            step = "CancellationToken::dispose";
            token.dispose();
            resources.destroyed(failures);
            expectIdempotentDestroy(checks, failures, errorTuples, [&] { token.dispose(); });
            step = "Thread::create";
            auto thread = openfsn::execution::Thread::create(callback, static_cast<std::int32_t>(worker), iteration, payload);
            resources.created();
            step = "Thread::join";
            const auto threadResult = thread.join();
            step = "thread result check";
            check(checks, failures, threadResult.kind == static_cast<std::int32_t>(worker) + 1);
            check(checks, failures, threadResult.scalarPayload == iteration + 1);
            check(checks, failures, threadResult.bytesPayload == payload);
            step = "Thread::dispose";
            thread.dispose();
            resources.destroyed(failures);
            expectIdempotentDestroy(checks, failures, errorTuples, [&] { thread.dispose(); });
            ++completed;
            ++workerCompleted[worker];
          }
        } catch (const std::exception& error) {
          std::fprintf(stderr, "native-execution-worker-error worker=%u step=%s message=%s\n", worker, step, error.what());
          ++failures;
          errorTuples = false;
        } catch (...) {
          std::fprintf(stderr, "native-execution-worker-error worker=%u step=%s message=unknown\n", worker, step);
          ++failures;
          errorTuples = false;
        }
      });
    }
    start.store(true, std::memory_order_release);
    for (auto& thread : threads) thread.join();
    executor.close();
    executor.dispose();
    resources.destroyed(failures);
    expectIdempotentDestroy(checks, failures, errorTuples, [&] { executor.dispose(); });
    callback.dispose();
    resources.destroyed(failures);
    expectIdempotentDestroy(checks, failures, errorTuples, [&] { callback.dispose(); });
    check(checks, failures, invocations == static_cast<std::uint64_t>(workers) * iterations * 2);
  } catch (const std::exception& error) {
    std::fprintf(stderr, "native-execution-error message=%s\n", error.what());
    ++failures;
    errorTuples = false;
  } catch (...) {
    std::fprintf(stderr, "native-execution-error message=unknown\n");
    ++failures;
    errorTuples = false;
  }
  liveResources.store(resources.live.load());
  peakResources.store(resources.peak.load());
}

}  // namespace ofstd_stress

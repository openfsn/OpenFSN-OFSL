#include "native_execution_stress.hpp"

#include "Execution.hpp"

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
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
  const auto res = openfsn::execution::Executor::create(0, 0);
  ++checks;
  if (res.ok()) {
    ++failures;
    errorTuples = false;
    return;
  }
  recordErrorCode(errorCodes, res.code());
  const bool valid = res.code() == OFSN_ERR_INVALID_ARG
      && std::strcmp(res.name(), ofsn_status_name_get(OFSN_ERR_INVALID_ARG)) == 0
      && std::strcmp(res.message(), ofsn_status_message_get(OFSN_ERR_INVALID_ARG)) == 0;
  if (!valid) {
    ++failures;
    errorTuples = false;
  }
}

template <typename Function>
void expectIdempotentDestroy(
    std::atomic<std::uint64_t>& checks,
    Function&& function) {
  ++checks;
  function();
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
  expectInvalidArg(checks, failures, errorCodes, errorTuples);
  const std::uint8_t payloadBytes[3] = {
    static_cast<std::uint8_t>(seed & 0xffU),
    static_cast<std::uint8_t>((seed >> 8U) & 0xffU),
    3,
  };
  const openfsn::ByteSpan payload(payloadBytes, sizeof(payloadBytes));
  std::atomic<std::uint64_t> invocations{0};
  auto callbackRes = openfsn::execution::Callback::register_(
      [&invocations](std::int32_t kind, std::uint64_t scalar, openfsn::Bytes bytes) noexcept {
        ++invocations;
        return openfsn::execution::WorkResult{kind + 1, scalar + 1, std::move(bytes)};
      });
  auto executorRes = openfsn::execution::Executor::create(2, 0);
  if (!callbackRes.ok() || !executorRes.ok()) {
    ++failures;
    errorTuples = false;
    liveResources.store(resources.live.load());
    peakResources.store(resources.peak.load());
    return;
  }
  auto callback = std::move(callbackRes.value());
  resources.created();
  auto executor = std::move(executorRes.value());
  resources.created();

  std::mutex executorMutex;
  std::atomic<bool> start{false};
  std::vector<std::thread> threads;
  threads.reserve(workers);
  for (std::uint32_t worker = 0; worker < workers; ++worker) {
    threads.emplace_back([&, worker] {
      while (!start.load(std::memory_order_acquire)) std::this_thread::yield();
      for (std::uint64_t iteration = 0; iteration < iterations; ++iteration) {
        std::lock_guard<std::mutex> lock(executorMutex);
        auto tokenRes = openfsn::execution::CancellationToken::create();
        if (!tokenRes.ok()) {
          std::fprintf(stderr, "native-execution-worker-error worker=%u step=CancellationToken::create message=%s\n", worker, tokenRes.message());
          ++failures;
          errorTuples = false;
          return;
        }
        auto token = std::move(tokenRes.value());
        resources.created();

        auto taskRes = openfsn::execution::Task::submit(
            executor, callback, token, static_cast<std::int32_t>(worker), iteration, payload);
        if (!taskRes.ok()) {
          std::fprintf(stderr, "native-execution-worker-error worker=%u step=Task::submit message=%s\n", worker, taskRes.message());
          ++failures;
          errorTuples = false;
          token.dispose();
          resources.destroyed(failures);
          return;
        }
        auto task = std::move(taskRes.value());
        resources.created();

        auto futureRes = openfsn::execution::Future::create(task);
        if (!futureRes.ok()) {
          std::fprintf(stderr, "native-execution-worker-error worker=%u step=Future::create message=%s\n", worker, futureRes.message());
          ++failures;
          errorTuples = false;
          task.dispose();
          resources.destroyed(failures);
          token.dispose();
          resources.destroyed(failures);
          return;
        }
        auto future = std::move(futureRes.value());
        resources.created();

        const auto ranRes = executor.runOne();
        check(checks, failures, ranRes.ok() && ranRes.value());
        check(checks, failures, future.wait(0, 50'000'000).ok());
        const auto resultRes = future.takeResult();
        check(checks, failures, resultRes.ok());
        if (resultRes.ok()) {
          check(checks, failures, resultRes.value().kind == static_cast<std::int32_t>(worker) + 1);
          check(checks, failures, resultRes.value().scalarPayload == iteration + 1);
          check(checks, failures, resultRes.value().bytesPayload.view() == payload);
        }
        future.dispose();
        resources.destroyed(failures);
        expectIdempotentDestroy(checks, [&] { future.dispose(); });
        task.dispose();
        resources.destroyed(failures);
        expectIdempotentDestroy(checks, [&] { task.dispose(); });
        token.dispose();
        resources.destroyed(failures);
        expectIdempotentDestroy(checks, [&] { token.dispose(); });

        auto threadRes = openfsn::execution::Thread::create(
            callback, static_cast<std::int32_t>(worker), iteration, payload);
        if (!threadRes.ok()) {
          std::fprintf(stderr, "native-execution-worker-error worker=%u step=Thread::create message=%s\n", worker, threadRes.message());
          ++failures;
          errorTuples = false;
          return;
        }
        auto thread = std::move(threadRes.value());
        resources.created();
        const auto threadResultRes = thread.join();
        check(checks, failures, threadResultRes.ok());
        if (threadResultRes.ok()) {
          check(checks, failures, threadResultRes.value().kind == static_cast<std::int32_t>(worker) + 1);
          check(checks, failures, threadResultRes.value().scalarPayload == iteration + 1);
          check(checks, failures, threadResultRes.value().bytesPayload.view() == payload);
        }
        thread.dispose();
        resources.destroyed(failures);
        expectIdempotentDestroy(checks, [&] { thread.dispose(); });
        ++completed;
        ++workerCompleted[worker];
      }
    });
  }
  start.store(true, std::memory_order_release);
  for (auto& thread : threads) thread.join();
  check(checks, failures, executor.close().ok());
  executor.dispose();
  resources.destroyed(failures);
  expectIdempotentDestroy(checks, [&] { executor.dispose(); });
  callback.dispose();
  resources.destroyed(failures);
  expectIdempotentDestroy(checks, [&] { callback.dispose(); });
  check(checks, failures, invocations == static_cast<std::uint64_t>(workers) * iterations * 2);
  liveResources.store(resources.live.load());
  peakResources.store(resources.peak.load());
}

}  // namespace ofstd_stress

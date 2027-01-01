#include "Collections.hpp"
#include "MemoryBuffer.hpp"
#include "Synchronization.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <mutex>
#include <set>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

struct Checks final {
  std::atomic<std::uint64_t> checks{0};
  std::atomic<std::uint64_t> failures{0};
  std::atomic<std::uint64_t> completed{0};
  std::atomic<std::uint64_t> liveResources{0};
  std::atomic<std::uint64_t> peakResources{0};
  std::atomic<bool> errorTuples{true};
  std::vector<std::uint64_t> workerCompleted;
  std::set<ofsn_status_t> errorCodes;
  mutable std::mutex errorMutex;

  explicit Checks(std::uint32_t workers) : workerCompleted(workers, 0) {}

  void check(bool condition) {
    ++checks;
    if (!condition) ++failures;
  }

  void resourceCreated() {
    const auto live = liveResources.fetch_add(1) + 1;
    auto peak = peakResources.load();
    while (peak < live && !peakResources.compare_exchange_weak(peak, live)) {}
  }

  void resourceDestroyed() {
    const auto previous = liveResources.fetch_sub(1);
    if (previous == 0) {
      liveResources.store(0);
      ++failures;
    }
  }

  template <typename Res>
  void expectErrorResult(const Res& res, ofsn_status_t expected, const char* label) {
    ++checks;
    if (res.ok()) {
      std::fprintf(stderr, "native-expected-error-missing label=%s expected=%d\n",
                   label,
                   static_cast<int>(expected));
      ++failures;
      errorTuples = false;
      return;
    }
    checkError(res.code(), res.name(), res.message(), expected);
  }

  template <typename Function>
  void expectIdempotentDestroy(Function&& function, const char*) {
    ++checks;
    function();
  }

  template <typename DisposeFunction, typename ProbeFunction>
  void waitForDestroyed(DisposeFunction&& dispose, ProbeFunction&& probe, const char* label) {
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(250);
    while (std::chrono::steady_clock::now() < deadline) {
      dispose();
      const auto res = probe();
      if (!res.ok()) {
        checkError(res.code(), res.name(), res.message(), OFSN_ERR_NOT_INITIALIZED);
        return;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    std::fprintf(stderr, "native-destroy-not-observed label=%s\n", label);
    ++failures;
    errorTuples = false;
  }

  void checkError(ofsn_status_t code, std::string_view name, std::string_view message, ofsn_status_t expected) {
    ++checks;
    {
      std::lock_guard<std::mutex> lock(errorMutex);
      errorCodes.insert(code);
    }
    const bool valid = code == expected
        && name == ofsn_status_name_get(expected)
        && message == ofsn_status_message_get(expected);
    if (!valid) {
      std::fprintf(stderr,
                   "native-error-tuple-mismatch code=%d expected=%d name=%s expectedName=%s message=%s expectedMessage=%s\n",
                   static_cast<int>(code),
                   static_cast<int>(expected),
                   name.data(),
                   ofsn_status_name_get(expected),
                   message.data(),
                   ofsn_status_message_get(expected));
      ++failures;
      errorTuples = false;
    }
  }

  std::string errorCodesText() const {
    std::lock_guard<std::mutex> lock(errorMutex);
    std::string result;
    for (const auto code : errorCodes) {
      if (!result.empty()) result.push_back(',');
      result += std::to_string(code);
    }
    return result;
  }
};

std::string workerCompletedText(const std::vector<std::uint64_t>& workerCompleted) {
  std::string result;
  for (const auto value : workerCompleted) {
    if (!result.empty()) result.push_back(',');
    result += std::to_string(value);
  }
  return result;
}

struct Liveness final {
  const char* deadlock;
  const char* livelock;
  const char* starvation;
};

Liveness deriveLiveness(
    std::uint64_t completed,
    std::uint64_t expectedCompleted,
    const std::vector<std::uint64_t>& workerCompleted,
    std::uint64_t iterations,
    std::int64_t elapsed,
    std::uint64_t durationBudgetMs) {
  const bool completedAll = completed == expectedCompleted;
  const bool workersCompleted = !workerCompleted.empty()
      && std::all_of(workerCompleted.begin(), workerCompleted.end(),
                     [iterations](const auto value) { return value == iterations; });
  return {
    completedAll && elapsed <= static_cast<std::int64_t>(durationBudgetMs) ? "bounded" : "incomplete",
    completedAll ? "progress" : completed > 0 ? "partial-progress" : "stalled",
    workersCompleted ? "none" : "detected",
  };
}

void runMemoryWorker(
    Checks& checks,
    std::uint64_t seed,
    std::uint64_t iterations,
    std::uint32_t worker,
    std::vector<std::uint64_t>& workerCompleted) {
  const std::uint8_t payloadBytes[4] = {
    static_cast<std::uint8_t>(worker),
    static_cast<std::uint8_t>(seed & 0xffU),
    2,
    3,
  };
  const openfsn::ByteSpan payload(payloadBytes, sizeof(payloadBytes));
  std::uint8_t overflowBytes[17];
  std::fill(std::begin(overflowBytes), std::end(overflowBytes), static_cast<std::uint8_t>(4));
  const openfsn::ByteSpan overflow(overflowBytes, sizeof(overflowBytes));

  for (std::uint64_t iteration = 0; iteration < iterations; ++iteration) {
    auto bufferRes = openfsn::memory_buffer::Buffer::createCopy(payload, 16);
    if (!bufferRes.ok()) {
      ++checks.failures;
      return;
    }
    auto buffer = std::move(bufferRes.value());
    checks.resourceCreated();
    const auto sz = buffer.size();
    checks.check(sz.ok() && sz.value() == payload.size());
    checks.expectErrorResult(buffer.append(overflow), OFSN_ERR_RESOURCE_EXHAUSTED, "memory_buffer/bufferAppend/capacity");
    checks.waitForDestroyed([&] { buffer.dispose(); }, [&] { return buffer.size(); }, "memory_buffer/buffer/destroy");
    checks.resourceDestroyed();
    checks.expectIdempotentDestroy([&] { buffer.dispose(); }, "memory_buffer/buffer/double-destroy");
    ++workerCompleted[worker];
  }
}

void runCollectionsWorker(
    Checks& checks,
    std::uint64_t seed,
    std::uint64_t iterations,
    std::uint32_t worker,
    std::vector<std::uint64_t>& workerCompleted) {
  const openfsn::ByteSpan empty{};
  for (std::uint64_t iteration = 0; iteration < iterations; ++iteration) {
    auto valueRes = openfsn::collections::Value::create(
        openfsn::collections::ValueKind::UINT32, iteration + worker + (seed & 0xffU), empty);
    auto dequeRes = openfsn::collections::Deque::create(openfsn::collections::ValueKind::UINT32, 2, 16);
    if (!valueRes.ok() || !dequeRes.ok()) {
      ++checks.failures;
      return;
    }
    const auto& value = valueRes.value();
    auto deque = std::move(dequeRes.value());
    checks.resourceCreated();
    checks.check(deque.push(openfsn::collections::DequeEnd::BACK, value).ok());
    checks.check(deque.push(openfsn::collections::DequeEnd::FRONT, value).ok());
    checks.expectErrorResult(deque.push(openfsn::collections::DequeEnd::BACK, value), OFSN_ERR_INVALID_ARG, "collections/dequePush/capacity");
    const auto sz = deque.size();
    checks.check(sz.ok() && sz.value() == 2);
    const auto popped = deque.pop(openfsn::collections::DequeEnd::FRONT);
    checks.check(popped.ok() && popped.value().has_value());
    checks.waitForDestroyed([&] { deque.dispose(); }, [&] { return deque.size(); }, "collections/deque/destroy");
    checks.resourceDestroyed();
    checks.expectIdempotentDestroy([&] { deque.dispose(); }, "collections/deque/double-destroy");
    ++workerCompleted[worker];
  }
}

void runSynchronizationStress(Checks& checks, std::uint64_t seed, std::uint64_t iterations, std::uint32_t workers) {
  auto mutexRes = openfsn::synchronization::Mutex::create();
  auto semRes = openfsn::synchronization::Semaphore::create(1, 1);
  auto eventRes = openfsn::synchronization::Event::create(openfsn::synchronization::EventResetMode::MANUAL, false);
  if (!mutexRes.ok() || !semRes.ok() || !eventRes.ok()) {
    ++checks.failures;
    return;
  }
  auto mutex = std::move(mutexRes.value());
  checks.resourceCreated();
  auto semaphore = std::move(semRes.value());
  checks.resourceCreated();
  auto event = std::move(eventRes.value());
  checks.resourceCreated();

  std::vector<openfsn::synchronization::BoundedQueue> queues;
  queues.reserve(workers);
  for (std::uint32_t worker = 0; worker < workers; ++worker) {
    auto qRes = openfsn::synchronization::BoundedQueue::create(
        openfsn::synchronization::QueueValueKind::BYTES, 2, 32);
    if (!qRes.ok()) {
      ++checks.failures;
      return;
    }
    queues.emplace_back(std::move(qRes.value()));
    checks.resourceCreated();
  }
  std::atomic<std::uint64_t> counter{0};
  std::atomic<bool> start{false};
  std::vector<std::thread> threads;
  threads.reserve(workers);
  for (std::uint32_t worker = 0; worker < workers; ++worker) {
    threads.emplace_back([&, worker] {
      while (!start.load(std::memory_order_acquire)) std::this_thread::yield();
      for (std::uint64_t iteration = 0; iteration < iterations; ++iteration) {
        if (!mutex.lock().ok()) { ++checks.failures; return; }
        ++counter;
        if (!mutex.unlock().ok()) { ++checks.failures; return; }
        if (!semaphore.acquire().ok()) { ++checks.failures; return; }
        if (!semaphore.release(1).ok()) { ++checks.failures; return; }
        const std::uint8_t payloadBytes[2] = {
          static_cast<std::uint8_t>(worker),
          static_cast<std::uint8_t>((iteration + seed) & 0xffU),
        };
        const openfsn::ByteSpan payload(payloadBytes, sizeof(payloadBytes));
        auto& queue = queues[worker];
        const auto pushSt = queue.push(iteration, payload, 0, 50'000'000);
        if (!pushSt.ok()) {
          std::fprintf(stderr, "native-sync-worker-error worker=%u iteration=%llu message=%s\n",
                       worker, static_cast<unsigned long long>(iteration), pushSt.message());
          ++checks.failures;
          return;
        }
        const auto itemRes = queue.pop(0, 50'000'000);
        if (!itemRes.ok()) {
          std::fprintf(stderr, "native-sync-worker-error worker=%u iteration=%llu message=%s\n",
                       worker, static_cast<unsigned long long>(iteration), itemRes.message());
          ++checks.failures;
          return;
        }
        checks.check(itemRes.value().bytesPayload.size() == payload.size());
        if (!event.signal().ok() || !event.wait(0, 50'000'000).ok()) {
          ++checks.failures;
          return;
        }
        ++checks.completed;
        ++checks.workerCompleted[worker];
      }
    });
  }
  start.store(true, std::memory_order_release);
  for (auto& thread : threads) thread.join();
  checks.check(counter == static_cast<std::uint64_t>(workers) * iterations);
  for (auto& queue : queues) {
    checks.check(queue.close().ok());
    queue.dispose();
    checks.resourceDestroyed();
    checks.expectIdempotentDestroy([&] { queue.dispose(); }, "synchronization/queue/double-destroy");
  }
  event.dispose();
  checks.resourceDestroyed();
  checks.expectIdempotentDestroy([&] { event.dispose(); }, "synchronization/event/double-destroy");
  semaphore.dispose();
  checks.resourceDestroyed();
  checks.expectIdempotentDestroy([&] { semaphore.dispose(); }, "synchronization/semaphore/double-destroy");
  mutex.dispose();
  checks.resourceDestroyed();
  checks.expectIdempotentDestroy([&] { mutex.dispose(); }, "synchronization/mutex/double-destroy");
}

std::uint64_t argument(std::string_view value, std::uint64_t fallback) {
  std::uint64_t result = 0;
  for (const auto character : value) {
    if (character < '0' || character > '9') return fallback;
    result = result * 10U + static_cast<std::uint64_t>(character - '0');
  }
  return result == 0 ? fallback : result;
}

}  // namespace

int main(int argc, char** argv) {
  std::uint64_t seed = 31031;
  std::uint64_t iterations = 64;
  std::uint32_t workers = 4;
  std::uint64_t durationBudgetMs = 1500;
  for (int index = 1; index < argc; ++index) {
    const std::string_view value(argv[index]);
    if (value.starts_with("--seed=")) seed = argument(value.substr(7), seed);
    else if (value.starts_with("--iterations=")) iterations = argument(value.substr(13), iterations);
    else if (value.starts_with("--workers=")) workers = static_cast<std::uint32_t>(argument(value.substr(10), workers));
    else if (value.starts_with("--duration-ms=")) durationBudgetMs = argument(value.substr(14), durationBudgetMs);
  }
  Checks checks(workers);
  const auto started = std::chrono::steady_clock::now();
  std::vector<std::thread> memoryThreads;
  std::vector<std::thread> collectionsThreads;
  std::vector<std::uint64_t> memoryWorkerCompleted(workers, 0);
  std::vector<std::uint64_t> collectionsWorkerCompleted(workers, 0);
  for (std::uint32_t worker = 0; worker < workers; ++worker) {
    memoryThreads.emplace_back(runMemoryWorker, std::ref(checks), seed, iterations, worker, std::ref(memoryWorkerCompleted));
    collectionsThreads.emplace_back(runCollectionsWorker, std::ref(checks), seed, iterations, worker, std::ref(collectionsWorkerCompleted));
  }
  for (auto& thread : memoryThreads) thread.join();
  for (auto& thread : collectionsThreads) thread.join();
  runSynchronizationStress(checks, seed, iterations, workers);
  const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - started).count();
  const auto expectedCompleted = static_cast<std::uint64_t>(workers) * iterations;
  const auto completed = checks.completed.load();
  const auto liveResources = checks.liveResources.load();
  const auto peakResources = checks.peakResources.load();
  const auto liveness = deriveLiveness(completed, expectedCompleted, checks.workerCompleted, iterations, elapsed, durationBudgetMs);
  checks.check(completed == expectedCompleted);
  checks.check(liveResources == 0);
  checks.check(std::all_of(checks.workerCompleted.begin(), checks.workerCompleted.end(),
                           [iterations](const auto value) { return value == iterations; }));
  checks.check(elapsed <= static_cast<std::int64_t>(durationBudgetMs));
  const auto failures = checks.failures.load();
  const auto workerCompleted = workerCompletedText(checks.workerCompleted);
  const auto memoryCompleted = workerCompletedText(memoryWorkerCompleted);
  const auto collectionsCompleted = workerCompletedText(collectionsWorkerCompleted);
  const auto errorCodes = checks.errorCodesText();
  std::printf("OFSTD_STRESS_NATIVE_RESOURCES seed=%llu workers=%u iterations=%llu completed=%llu expectedCompleted=%llu durationMs=%lld failures=%llu live=%llu peak=%llu memoryCompleted=%s collectionsCompleted=%s workerCompleted=%s errorCodes=%s errorTuples=%s deadlock=%s livelock=%s starvation=%s cleanup=%s\n",
              static_cast<unsigned long long>(seed), workers,
              static_cast<unsigned long long>(iterations), static_cast<unsigned long long>(completed),
              static_cast<unsigned long long>(expectedCompleted), static_cast<long long>(elapsed),
              static_cast<unsigned long long>(failures), static_cast<unsigned long long>(liveResources),
              static_cast<unsigned long long>(peakResources), memoryCompleted.c_str(), collectionsCompleted.c_str(),
              workerCompleted.c_str(), errorCodes.c_str(),
              checks.errorTuples.load() ? "verified" : "failed", liveness.deadlock, liveness.livelock,
              liveness.starvation, liveResources == 0 ? "verified" : "leaked");
  return failures == 0 && checks.errorTuples.load() ? 0 : 1;
}

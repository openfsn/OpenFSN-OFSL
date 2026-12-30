#include "native_execution_stress.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <string>
#include <string_view>
#include <vector>

namespace {

std::uint64_t argument(std::string_view value, std::uint64_t fallback) {
  std::uint64_t result = 0;
  for (const auto character : value) {
    if (character < '0' || character > '9') return fallback;
    result = result * 10U + static_cast<std::uint64_t>(character - '0');
  }
  return result == 0 ? fallback : result;
}

std::string workerCompletedText(const std::vector<std::uint64_t>& workerCompleted) {
  std::string result;
  for (const auto value : workerCompleted) {
    if (!result.empty()) result.push_back(',');
    result += std::to_string(value);
  }
  return result;
}

std::string errorCodesText(std::vector<ofsn_status_t> errorCodes) {
  std::sort(errorCodes.begin(), errorCodes.end());
  std::string result;
  for (const auto code : errorCodes) {
    if (!result.empty()) result.push_back(',');
    result += std::to_string(code);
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
  std::atomic<std::uint64_t> checks{0};
  std::atomic<std::uint64_t> failures{0};
  std::atomic<std::uint64_t> completed{0};
  std::atomic<std::uint64_t> liveResources{0};
  std::atomic<std::uint64_t> peakResources{0};
  std::vector<std::uint64_t> workerCompleted(workers, 0);
  std::vector<ofsn_status_t> errorCodes;
  std::atomic<bool> errorTuples{true};
  const auto started = std::chrono::steady_clock::now();
  ofstd_stress::runExecutionStress(
      checks, failures, completed, liveResources, peakResources, workerCompleted, errorCodes,
      errorTuples, seed, iterations, workers);
  const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - started).count();
  const auto expectedCompleted = static_cast<std::uint64_t>(workers) * iterations;
  const auto actualCompleted = completed.load();
  const auto actualLive = liveResources.load();
  const auto liveness = deriveLiveness(actualCompleted, expectedCompleted, workerCompleted, iterations, elapsed, durationBudgetMs);
  if (actualCompleted != expectedCompleted) ++failures;
  if (actualLive != 0) ++failures;
  if (!std::all_of(workerCompleted.begin(), workerCompleted.end(),
                   [iterations](const auto value) { return value == iterations; })) {
    ++failures;
  }
  if (elapsed > static_cast<std::int64_t>(durationBudgetMs)) ++failures;
  const auto failureCount = failures.load();
  const auto workerCompletedReceipt = workerCompletedText(workerCompleted);
  const auto errorCodesReceipt = errorCodesText(errorCodes);
  std::printf("OFSTD_STRESS_NATIVE_EXECUTION seed=%llu workers=%u iterations=%llu completed=%llu expectedCompleted=%llu durationMs=%lld failures=%llu live=%llu peak=%llu memoryCompleted=0 collectionsCompleted=0 workerCompleted=%s errorCodes=%s errorTuples=%s deadlock=%s livelock=%s starvation=%s cleanup=%s\n",
              static_cast<unsigned long long>(seed), workers,
              static_cast<unsigned long long>(iterations), static_cast<unsigned long long>(actualCompleted),
              static_cast<unsigned long long>(expectedCompleted), static_cast<long long>(elapsed),
              static_cast<unsigned long long>(failureCount), static_cast<unsigned long long>(actualLive),
              static_cast<unsigned long long>(peakResources.load()), workerCompletedReceipt.c_str(),
              errorCodesReceipt.c_str(), errorTuples.load() ? "verified" : "failed", liveness.deadlock,
              liveness.livelock, liveness.starvation, actualLive == 0 ? "verified" : "leaked");
  return failureCount == 0 && errorTuples.load() ? 0 : 1;
}

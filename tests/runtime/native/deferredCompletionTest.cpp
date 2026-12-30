#define _CRT_SECURE_NO_WARNINGS

#include "cpp/runtime/ofsn_deferred_completion.hpp"

#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <new>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>

namespace {

std::string readJsonString(std::string_view input, std::string_view key) {
  const std::string marker = "\"" + std::string(key) + "\":\"";
  const auto start = input.find(marker);
  if (start == std::string_view::npos) return {};
  const auto valueStart = start + marker.size();
  const auto valueEnd = input.find('"', valueStart);
  return valueEnd == std::string_view::npos
    ? std::string{}
    : std::string(input.substr(valueStart, valueEnd - valueStart));
}

std::uint64_t readJsonUInt(std::string_view input, std::string_view key) {
  const std::string marker = "\"" + std::string(key) + "\":";
  const auto start = input.find(marker);
  if (start == std::string_view::npos) return 0;
  const auto valueStart = start + marker.size();
  std::size_t valueEnd = valueStart;
  while (valueEnd < input.size() && input[valueEnd] >= '0' && input[valueEnd] <= '9') ++valueEnd;
  try {
    return std::stoull(std::string(input.substr(valueStart, valueEnd - valueStart)));
  } catch (...) {
    return 0;
  }
}

struct ReleaseCounter final {
  std::atomic<int> count = 0;
};

void release(void* userdata) {
  auto* counter = static_cast<ReleaseCounter*>(userdata);
  counter->count.fetch_add(1, std::memory_order_relaxed);
}

struct Checks final {
  std::atomic<int> failures = 0;

  void expect(bool value) {
    if (!value) failures.fetch_add(1, std::memory_order_relaxed);
  }
};

bool validRaceStatus(ofsn_status_t status) {
  return status == OFSN_OK
    || status == OFSN_ERR_INVALID_ARG
    || status == OFSN_ERR_NOT_INITIALIZED;
}

}  // namespace

int main() {
  Checks checks;
  const auto allocationStatus = ofsl::runtime::invokeWithBadAllocStatus(
      [] { throw std::bad_alloc{}; }, OFSN_ERR_INVALID_ARG);
  checks.expect(allocationStatus == OFSN_ERR_INVALID_ARG);
  bool nonAllocationRethrown = false;
  try {
    (void)ofsl::runtime::invokeWithBadAllocStatus(
        [] { throw std::runtime_error("deferred callback failure"); }, OFSN_ERR_RESOURCE_EXHAUSTED);
  } catch (const std::runtime_error&) {
    nonAllocationRethrown = true;
  }
  checks.expect(nonAllocationRethrown);

  // 安全读取环境变量，避免 MSVC /sdl 下 std::getenv 触发 C4996。
  std::string vectorStorage;
#ifdef _MSC_VER
  {
    char* rawBuf = nullptr;
    std::size_t rawLen = 0U;
    if (_dupenv_s(&rawBuf, &rawLen, "OFSL_DEFERRED_VECTOR") != 0 || rawBuf == nullptr) return 2;
    vectorStorage.assign(rawBuf);
    std::free(rawBuf);
  }
#else
  const char* rawVector = std::getenv("OFSL_DEFERRED_VECTOR");
  if (rawVector == nullptr) return 2;
  vectorStorage.assign(rawVector);
#endif
  const std::string_view vector(vectorStorage);
  const auto vectorId = readJsonString(vector, "id");
  if (vectorId.empty()) return 2;
  const auto ownerBase = readJsonUInt(vector, "ownerBase");
  const auto firstGeneration = readJsonUInt(vector, "firstGeneration");
  const auto nextGeneration = readJsonUInt(vector, "nextGeneration");
  const auto firstKey = readJsonString(vector, "firstKey");
  const auto sharedKey = readJsonString(vector, "sharedKey");
  const auto independentAKey = readJsonString(vector, "independentA");
  const auto independentBKey = readJsonString(vector, "independentB");
  const auto cancelKey = readJsonString(vector, "cancelKey");
  const auto destroyKey = readJsonString(vector, "destroyKey");
  const auto generationKey = readJsonString(vector, "generationKey");
  const auto forgedKey = readJsonString(vector, "forgedKey");
  const auto disposeKey = readJsonString(vector, "disposeKey");
  const auto raceKey = readJsonString(vector, "raceKey");
  const auto raceCancelKey = readJsonString(vector, "raceCancelKey");
  const auto raceDestroyKey = readJsonString(vector, "raceDestroyKey");
  if (ownerBase == 0 || firstGeneration == 0 || nextGeneration == 0
      || firstKey.empty() || sharedKey.empty() || independentAKey.empty()
      || independentBKey.empty() || cancelKey.empty() || destroyKey.empty()
      || generationKey.empty() || forgedKey.empty() || disposeKey.empty()
      || raceKey.empty() || raceCancelKey.empty() || raceDestroyKey.empty()) return 2;

  ReleaseCounter firstRelease;
  ofsl::runtime::DeferredCompletionStore<std::string> store(ownerBase, release, &firstRelease, firstGeneration);
  const auto first = store.begin(firstKey);
  checks.expect(first.status == OFSN_OK);
  const auto request = store.requestTake(first.request);
  checks.expect(request.status == OFSN_OK);
  const auto reentry = store.begin(firstKey, &request.scope).status;
  checks.expect(reentry == OFSN_ERR_BUSY);
  const auto complete = store.complete(request.scope, "ready");
  const auto duplicate = store.complete(request.scope, "late");
  const auto result = store.take(first.waiter);
  const auto late = store.complete(request.scope, "too-late");
  checks.expect(complete == OFSN_OK && duplicate == OFSN_ERR_INVALID_ARG);
  checks.expect(result.status == OFSN_OK && result.value == "ready");
  checks.expect(late == OFSN_ERR_INVALID_ARG && firstRelease.count == 1);

  ReleaseCounter sharedRelease;
  ofsl::runtime::DeferredCompletionStore<std::string> shared(ownerBase + 1, release, &sharedRelease, 3);
  const auto sharedOne = shared.begin(sharedKey);
  const auto sharedTwo = shared.begin(sharedKey);
  const auto sharedThree = shared.begin(sharedKey);
  checks.expect(sharedOne.request.requestToken == sharedTwo.request.requestToken
    && sharedTwo.request.requestToken == sharedThree.request.requestToken);
  const auto sharedCancel = shared.cancel(sharedOne.waiter);
  const auto sharedPoll = shared.poll(sharedTwo.waiter);
  const auto sharedScope = shared.requestTake(sharedTwo.request).scope;
  const auto sharedComplete = shared.complete(sharedScope, "shared");
  const auto sharedTakeTwo = shared.take(sharedTwo.waiter);
  const auto sharedTakeThree = shared.take(sharedThree.waiter);
  checks.expect(sharedCancel == OFSN_OK);
  checks.expect(sharedPoll.status == OFSN_OK && sharedPoll.state == ofsl::runtime::DeferredOperationState::pending);
  checks.expect(sharedComplete == OFSN_OK && sharedTakeTwo.value == "shared" && sharedTakeThree.value == "shared");
  checks.expect(sharedRelease.count == 1);

  ofsl::runtime::DeferredCompletionStore<std::string> independent(ownerBase + 2);
  const auto independentA = independent.begin(independentAKey);
  const auto independentB = independent.begin(independentBKey);
  const auto independentScopeA = independent.requestTake(independentA.request).scope;
  const auto independentScopeB = independent.requestTake(independentB.request).scope;
  const auto independentCompleteA = independent.complete(independentScopeA, independentAKey);
  const auto independentCompleteB = independent.complete(independentScopeB, independentBKey);
  const auto independentResultA = independent.take(independentA.waiter);
  const auto independentResultB = independent.take(independentB.waiter);
  checks.expect(independentA.request.requestToken != independentB.request.requestToken);
  checks.expect(independentCompleteA == OFSN_OK && independentCompleteB == OFSN_OK);
  checks.expect(independentResultA.value == independentAKey && independentResultB.value == independentBKey);

  ReleaseCounter cancelledRelease;
  ofsl::runtime::DeferredCompletionStore<std::string> cancelled(ownerBase + 3, release, &cancelledRelease, 2);
  const auto cancelledRequest = cancelled.begin(cancelKey);
  const auto cancelledScope = cancelled.requestTake(cancelledRequest.request).scope;
  const auto cancelledStatus = cancelled.cancel(cancelledRequest.waiter);
  const auto cancelledLate = cancelled.complete(cancelledScope, "late");

  ReleaseCounter destroyedRelease;
  ofsl::runtime::DeferredCompletionStore<std::string> destroyed(ownerBase + 4, release, &destroyedRelease, 4);
  const auto destroyedRequest = destroyed.begin(destroyKey);
  const auto destroyedScope = destroyed.requestTake(destroyedRequest.request).scope;
  const auto destroyedStatus = destroyed.destroy(destroyedRequest.request);
  const auto destroyedLate = destroyed.complete(destroyedScope, "late");

  ReleaseCounter generationRelease;
  ofsl::runtime::DeferredCompletionStore<std::string> generations(ownerBase + 5, release, &generationRelease, firstGeneration);
  const auto oldGeneration = generations.begin(generationKey);
  const auto oldScope = generations.requestTake(oldGeneration.request).scope;
  const auto generationChange = generations.setGeneration(nextGeneration);
  const auto oldGenerationComplete = generations.complete(oldScope, "old");
  const auto oldGenerationResult = generations.take(oldGeneration.waiter);
  const auto newGenerationRequest = generations.begin(generationKey);
  checks.expect(oldGeneration.request.requestToken != newGenerationRequest.request.requestToken);
  const auto newGenerationScope = generations.requestTake(newGenerationRequest.request).scope;
  const auto newGenerationComplete = generations.complete(newGenerationScope, "new");
  const auto newGenerationResult = generations.take(newGenerationRequest.waiter);
  checks.expect(oldGenerationResult.value == "old" && newGenerationResult.value == "new");

  ofsl::runtime::DeferredCompletionStore<std::string> forged(ownerBase + 6);
  const auto forgedRequest = forged.begin(forgedKey);
  const auto forgedScope = forged.requestTake(forgedRequest.request).scope;
  const auto forgedOwner = forged.complete({ownerBase + 99, forgedScope.generation, forgedScope.requestToken, forgedScope.causalToken}, "bad");
  const auto forgedGeneration = forged.complete({forgedScope.ownerToken, nextGeneration, forgedScope.requestToken, forgedScope.causalToken}, "bad");
  const auto forgedRequestToken = forged.complete({forgedScope.ownerToken, forgedScope.generation, forgedScope.requestToken + 99, forgedScope.causalToken}, "bad");
  const auto forgedCausal = forged.complete({forgedScope.ownerToken, forgedScope.generation, forgedScope.requestToken, forgedScope.causalToken + 99}, "bad");
  const auto forgedDispose = forged.dispose();

  ofsl::runtime::DeferredCompletionStore<std::string> disposed(ownerBase + 7);
  const auto disposedRequest = disposed.begin(disposeKey);
  const auto disposedScope = disposed.requestTake(disposedRequest.request).scope;
  const auto disposeStatus = disposed.dispose();
  const auto disposeLate = disposed.complete(disposedScope, "late");
  const auto disposeAgain = disposed.dispose();

  bool raceValid = true;
  for (int iteration = 0; iteration < 8; ++iteration) {
    ReleaseCounter raceRelease;
    {
      ofsl::runtime::DeferredCompletionStore<std::string> race(ownerBase + 8 + static_cast<std::uint64_t>(iteration), release, &raceRelease);
      const auto raceRequest = race.begin(raceKey);
      const auto raceScope = race.requestTake(raceRequest.request).scope;
      ofsn_status_t completeStatus = OFSN_ERR_INTERNAL;
      ofsn_status_t cancelStatus = OFSN_ERR_INTERNAL;
      ofsn_status_t destroyStatus = OFSN_ERR_INTERNAL;
      std::thread completeThread([&] { completeStatus = race.complete(raceScope, "race"); });
      std::thread cancelThread([&] { cancelStatus = race.cancel(raceRequest.waiter); });
      std::thread destroyThread([&] { destroyStatus = race.destroy(raceRequest.request); });
      completeThread.join();
      cancelThread.join();
      destroyThread.join();
      raceValid = raceValid && validRaceStatus(completeStatus) && validRaceStatus(cancelStatus) && validRaceStatus(destroyStatus);
    }
    raceValid = raceValid && raceRelease.count.load() == 1;
  }

  std::printf(
      "{\"vector\":\"%s\",\"events\":[\"reentry:%d\",\"complete:%d\",\"duplicate:%d\",\"take:%d\",\"late:%d\",\"release:%d\",\"sameKeyShared:%s\",\"sharedCancel:%d\",\"sharedStillPending:%s\",\"sharedComplete:%d\",\"sharedTake:%d,%d\",\"sharedRelease:%d\",\"independentKeys:%s\",\"independentComplete:%d,%d\",\"cancel:%d\",\"cancelLate:%d\",\"cancelRelease:%d\",\"destroy:%d\",\"destroyLate:%d\",\"destroyRelease:%d\",\"generationChange:%d\",\"generationComplete:%d\",\"generationNewComplete:%d\",\"generationRelease:%d\",\"forgedOwner:%d\",\"forgedGeneration:%d\",\"forgedRequest:%d\",\"forgedCausal:%d\",\"forgedRelease:%d\",\"dispose:%d\",\"disposeLate:%d\",\"disposeAgain:%d\",\"race:%s\"]}\n",
      vectorId.c_str(), reentry, complete, duplicate, result.status, late, firstRelease.count.load(),
      "true", sharedCancel, "true", sharedComplete, sharedTakeTwo.status, sharedTakeThree.status,
      sharedRelease.count.load(), independentA.request.requestToken != independentB.request.requestToken ? "true" : "false",
      independentCompleteA, independentCompleteB, cancelledStatus, cancelledLate, cancelledRelease.count.load(),
      destroyedStatus, destroyedLate, destroyedRelease.count.load(), generationChange,
      oldGenerationComplete, newGenerationComplete, generationRelease.count.load(), forgedOwner, forgedGeneration, forgedRequestToken,
      forgedCausal, forgedDispose, disposeStatus, disposeLate, disposeAgain, raceValid ? "true" : "false");
  return checks.failures.load() == 0 && raceValid ? 0 : 1;
}

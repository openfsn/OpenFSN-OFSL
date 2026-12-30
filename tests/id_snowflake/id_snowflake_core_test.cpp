#include "../../cpp/core/id_snowflake/id_snowflake_core.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <set>
#include <string_view>
#include <thread>
#include <vector>

namespace ofsl::id_snowflake {

constexpr std::string_view kRestoredStateWire =
    R"({"datacenterId":3,"epochMs":"1735689600000","initialized":true,"lastSequence":17,"lastTimestampMs":"1735689660000","schemaVersion":1,"workerId":5})";

ofsn_status_t generatedCanonicalDecodeSnowflake64State(
    const std::uint8_t* input, const std::uint64_t inputLength,
    Snowflake64State* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (input != nullptr
      && inputLength == kRestoredStateWire.size()
      && std::memcmp(input, kRestoredStateWire.data(), inputLength) == 0) {
    *output = Snowflake64State{
        1, UINT64_C(1735689600000), 3, 5, true, UINT64_C(1735689660000), 17,
    };
    return OFSN_OK;
  }
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t generatedCanonicalEncodeSnowflake64Parts(
    const Snowflake64Parts&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept {
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t generatedCanonicalEncodeSnowflake64State(
    const Snowflake64State&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept {
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t generatedCanonicalEncodeUUIDParts(
    const UUIDParts&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept {
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t generatedCanonicalDecodeSnowflake128State(
    const std::uint8_t*, std::uint64_t, Snowflake128State*) noexcept {
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t generatedCanonicalEncodeSnowflake128Parts(
    const Snowflake128Parts&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept {
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t generatedCanonicalEncodeSnowflake128State(
    const Snowflake128State&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept {
  return OFSN_ERR_INTERNAL;
}

}  // namespace ofsl::id_snowflake

namespace {

using ofsl::id_snowflake::Snowflake64Core;
using ofsl::id_snowflake::Snowflake64Parts;
using ofsl::id_snowflake::Snowflake64State;

constexpr std::uint64_t kEpoch = UINT64_C(1735689600000);
constexpr std::uint64_t kMaxDelta = (UINT64_C(1) << 41U) - 1U;
constexpr std::uint64_t kMaxTimestamp = kEpoch + kMaxDelta;
constexpr std::uint64_t kTimestamp = kEpoch + 60000U;
constexpr std::uint8_t kDatacenter = 3;
constexpr std::uint8_t kWorker = 5;

struct TestState final {
  int checks = 0;
  int failures = 0;

  void check(const bool condition, const char* const label) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "FAIL: %s\n", label);
    }
  }
};

std::unique_ptr<Snowflake64Core> makeCore(TestState& state) {
  std::unique_ptr<Snowflake64Core> core;
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, kWorker, nullptr, &core) == OFSN_OK,
      "create valid core");
  state.check(core != nullptr, "create returns core");
  return core;
}

void fixedLayoutCases(TestState& state) {
  auto core = makeCore(state);
  Snowflake64State initial{};
  state.check(core->exportState(&initial) == OFSN_OK, "initial state exports");
  state.check(
      initial.schemaVersion == 1 && initial.epochMs == kEpoch
          && initial.datacenterId == kDatacenter && initial.workerId == kWorker
          && !initial.initialized && initial.lastTimestampMs == 0
          && initial.lastSequence == 0,
      "initial state preserves configuration and zero counters");
  std::uint64_t id = 0;
  state.check(core->next(kTimestamp, &id) == OFSN_OK, "first sequence succeeds");
  state.check(id == UINT64_C(251658653696), "first sequence has frozen id");
  state.check(core->next(kTimestamp, &id) == OFSN_OK, "second sequence succeeds");
  state.check(id == UINT64_C(251658653697), "second sequence has frozen id");

  Snowflake64Parts parts{};
  state.check(Snowflake64Core::parse(id, kEpoch, &parts) == OFSN_OK, "parse succeeds");
  state.check(
      parts.timestampMs == kTimestamp && parts.datacenterId == kDatacenter
          && parts.workerId == kWorker && parts.sequence == 1,
      "parse returns all fields");

  std::unique_ptr<Snowflake64Core> zeroCore;
  state.check(
      Snowflake64Core::create(kEpoch, 0, 0, nullptr, &zeroCore) == OFSN_OK,
      "create zero-node core");
  state.check(zeroCore->next(kEpoch, &id) == OFSN_OK, "epoch timestamp succeeds");
  state.check(id == 0, "zero timestamp and nodes produce legal zero id");
  state.check(Snowflake64Core::parse(0, kEpoch, &parts) == OFSN_OK, "zero id parses");
  state.check(
      parts.timestampMs == kEpoch && parts.datacenterId == 0 && parts.workerId == 0
          && parts.sequence == 0,
      "zero id fields are zero");
}

void boundaryAndFailureCases(TestState& state) {
  auto core = makeCore(state);
  std::uint64_t id = UINT64_C(0xa5a5);
  for (std::uint16_t sequence = 0; sequence < 4096; ++sequence) {
    state.check(core->next(kTimestamp, &id) == OFSN_OK, "sequence boundary call succeeds");
  }
  const auto lastId = id;
  Snowflake64State beforeFailure{};
  state.check(core->exportState(&beforeFailure) == OFSN_OK, "state export before exhaustion");
  id = UINT64_C(0xa5a5);
  state.check(core->next(kTimestamp, &id) == OFSN_ERR_RESOURCE_EXHAUSTED, "4097th same-ms call exhausts");
  state.check(id == UINT64_C(0xa5a5), "exhaustion preserves id output");
  Snowflake64State afterFailure{};
  state.check(core->exportState(&afterFailure) == OFSN_OK, "state export after exhaustion");
  state.check(
      afterFailure.initialized == beforeFailure.initialized
          && afterFailure.lastTimestampMs == beforeFailure.lastTimestampMs
          && afterFailure.lastSequence == beforeFailure.lastSequence,
      "exhaustion preserves state");
  state.check(lastId != 0, "last sequence id is nonzero");

  state.check(core->next(kTimestamp - 1, &id) == OFSN_ERR_BUSY, "rollback is busy error");
  state.check(id == UINT64_C(0xa5a5), "rollback preserves id output");
  Snowflake64State afterRollback{};
  state.check(core->exportState(&afterRollback) == OFSN_OK, "state export after rollback");
  state.check(
      afterRollback.initialized == beforeFailure.initialized
          && afterRollback.lastTimestampMs == beforeFailure.lastTimestampMs
          && afterRollback.lastSequence == beforeFailure.lastSequence,
      "rollback preserves state");
  state.check(core->next(kTimestamp + 1, &id) == OFSN_OK, "larger timestamp resets sequence");
  Snowflake64Parts parts{};
  state.check(Snowflake64Core::parse(id, kEpoch, &parts) == OFSN_OK && parts.sequence == 0,
              "larger timestamp starts at sequence zero");

  id = UINT64_C(0x5a5a);
  state.check(core->next(kEpoch - 1, &id) == OFSN_ERR_INVALID_ARG, "timestamp below epoch rejected");
  state.check(id == UINT64_C(0x5a5a), "below epoch preserves id output");
  state.check(core->next(kMaxTimestamp + 1, &id) == OFSN_ERR_INVALID_ARG, "timestamp beyond layout rejected");
  state.check(id == UINT64_C(0x5a5a), "layout overflow preserves id output");

  state.check(Snowflake64Core::parse(UINT64_C(1) << 63U, kEpoch, &parts) == OFSN_ERR_INVALID_ARG,
              "parse rejects sign bit");
  state.check(
      Snowflake64Core::parse(UINT64_MAX >> 1U, UINT64_MAX, &parts) == OFSN_ERR_INVALID_ARG,
      "parse rejects epoch addition overflow");
}

void validationPriorityCases(TestState& state) {
  std::unique_ptr<Snowflake64Core> core;
  state.check(
      Snowflake64Core::create(kEpoch, 32, kWorker, nullptr, &core) == OFSN_ERR_INVALID_ARG,
      "datacenter 32 is rejected");
  state.check(core == nullptr, "invalid datacenter does not create core");
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, 32, nullptr, &core) == OFSN_ERR_INVALID_ARG,
      "worker 32 is rejected");
  state.check(
      Snowflake64Core::create(kEpoch, 32, kWorker, nullptr, nullptr) == OFSN_ERR_NULL_PTR,
      "create output null wins over node validation");

  auto validCore = makeCore(state);
  std::uint64_t id = UINT64_C(0x5a5a);
  state.check(
      validCore->next(kEpoch - 1, nullptr) == OFSN_ERR_NULL_PTR,
      "next output null wins over timestamp validation");
  state.check(
      Snowflake64Core::parse(UINT64_C(1) << 63U, kEpoch, nullptr) == OFSN_ERR_NULL_PTR,
      "parse output null wins over id validation");
  state.check(validCore->exportState(nullptr) == OFSN_ERR_NULL_PTR,
              "export output null is rejected");
  state.check(validCore->next(kTimestamp, &id) == OFSN_OK, "priority fixture seeds state");

  Snowflake64Parts parts{
      UINT64_C(0x1122334455667788), 9, 10, 321,
  };
  const auto beforeParts = parts;
  state.check(
      Snowflake64Core::parse(UINT64_C(1) << 63U, kEpoch, &parts) == OFSN_ERR_INVALID_ARG,
      "parse sign-bit failure is reported");
  state.check(
      parts.timestampMs == beforeParts.timestampMs
          && parts.datacenterId == beforeParts.datacenterId
          && parts.workerId == beforeParts.workerId && parts.sequence == beforeParts.sequence,
      "parse sign-bit failure preserves output");
  const auto beforeOverflowParts = parts;
  state.check(
      Snowflake64Core::parse(UINT64_MAX >> 1U, UINT64_MAX, &parts) == OFSN_ERR_INVALID_ARG,
      "parse overflow failure is reported");
  state.check(
      parts.timestampMs == beforeOverflowParts.timestampMs
          && parts.datacenterId == beforeOverflowParts.datacenterId
          && parts.workerId == beforeOverflowParts.workerId
          && parts.sequence == beforeOverflowParts.sequence,
      "parse overflow failure preserves output");
}

void recoveryBoundaryCases(TestState& state) {
  std::unique_ptr<Snowflake64Core> core;
  Snowflake64State invalid{
      1, kEpoch, kDatacenter, kWorker, true, kTimestamp, 4096,
  };
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, kWorker, &invalid, &core)
          == OFSN_ERR_INVALID_ARG,
      "state sequence 4096 is rejected");

  Snowflake64State saved{
      1, kEpoch, kDatacenter, kWorker, true, kTimestamp, 4094,
  };
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, kWorker, &saved, &core) == OFSN_OK,
      "sequence 4094 state restores");
  std::uint64_t id = UINT64_C(0xa5a5);
  state.check(core->next(kTimestamp, &id) == OFSN_OK, "restored sequence 4095 succeeds");
  Snowflake64Parts parts{};
  state.check(
      Snowflake64Core::parse(id, kEpoch, &parts) == OFSN_OK && parts.sequence == 4095,
      "restored sequence emits 4095");
  Snowflake64State beforeExhaustion{};
  state.check(core->exportState(&beforeExhaustion) == OFSN_OK, "state exports before restored exhaustion");
  id = UINT64_C(0xa5a5);
  state.check(
      core->next(kTimestamp, &id) == OFSN_ERR_RESOURCE_EXHAUSTED,
      "restored sequence 4096 fails closed");
  state.check(id == UINT64_C(0xa5a5), "restored exhaustion preserves output");
  Snowflake64State afterExhaustion{};
  state.check(core->exportState(&afterExhaustion) == OFSN_OK, "state exports after restored exhaustion");
  state.check(
      afterExhaustion.lastTimestampMs == beforeExhaustion.lastTimestampMs
          && afterExhaustion.lastSequence == beforeExhaustion.lastSequence,
      "restored exhaustion preserves state");
}

void stateRecoveryCases(TestState& state) {
  Snowflake64State invalid{};
  invalid.schemaVersion = 2;
  std::unique_ptr<Snowflake64Core> core;
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, kWorker, &invalid, &core)
          == OFSN_ERR_INVALID_ARG,
      "state schema mismatch rejected");
  state.check(core == nullptr, "invalid state does not create core");

  invalid = {};
  invalid.schemaVersion = 1;
  invalid.epochMs = kEpoch + 1;
  invalid.datacenterId = kDatacenter;
  invalid.workerId = kWorker;
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, kWorker, &invalid, &core)
          == OFSN_ERR_INVALID_ARG,
      "state epoch mismatch rejected");

  invalid = {};
  invalid.schemaVersion = 1;
  invalid.epochMs = kEpoch;
  invalid.datacenterId = kDatacenter;
  invalid.workerId = kWorker;
  invalid.initialized = false;
  invalid.lastTimestampMs = kTimestamp;
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, kWorker, &invalid, &core)
          == OFSN_ERR_INVALID_ARG,
      "uninitialized state with timestamp rejected");

  Snowflake64State saved{
      1, kEpoch, kDatacenter, kWorker, true, kTimestamp, 17,
  };
  state.check(
      Snowflake64Core::create(kEpoch, kDatacenter, kWorker, &saved, &core) == OFSN_OK,
      "valid initialized state restores");
  std::uint64_t id = 0;
  state.check(core->next(kTimestamp, &id) == OFSN_OK, "restored same-ms state advances");
  Snowflake64Parts parts{};
  state.check(Snowflake64Core::parse(id, kEpoch, &parts) == OFSN_OK && parts.sequence == 18,
              "restored sequence continues");

  Snowflake64State exported{};
  state.check(core->exportState(&exported) == OFSN_OK, "restored state exports");
  state.check(
      exported.schemaVersion == 1 && exported.epochMs == kEpoch
          && exported.datacenterId == kDatacenter && exported.workerId == kWorker
          && exported.initialized && exported.lastTimestampMs == kTimestamp
          && exported.lastSequence == 18,
      "exported state is canonical");
}

void concurrencyCases(TestState& state) {
  auto core = makeCore(state);
  constexpr std::size_t kThreads = 8;
  constexpr std::size_t kCallsPerThread = 600;
  std::mutex outputMutex;
  std::vector<std::uint64_t> ids;
  std::vector<std::int32_t> statuses;
  ids.reserve(kThreads * kCallsPerThread);
  statuses.reserve(kThreads * kCallsPerThread);
  std::vector<std::thread> threads;
  for (std::size_t thread = 0; thread < kThreads; ++thread) {
    threads.emplace_back([&, thread] {
      std::vector<std::uint64_t> localIds;
      std::vector<std::int32_t> localStatuses;
      localIds.reserve(kCallsPerThread);
      localStatuses.reserve(kCallsPerThread);
      for (std::size_t call = 0; call < kCallsPerThread; ++call) {
        std::uint64_t id = UINT64_C(0xa5a5);
        localStatuses.push_back(core->next(kTimestamp, &id));
        localIds.push_back(id);
      }
      std::lock_guard<std::mutex> lock(outputMutex);
      statuses.insert(statuses.end(), localStatuses.begin(), localStatuses.end());
      ids.insert(ids.end(), localIds.begin(), localIds.end());
      static_cast<void>(thread);
    });
  }
  for (auto& thread : threads) thread.join();

  const auto successes = static_cast<std::size_t>(std::count(statuses.begin(), statuses.end(), OFSN_OK));
  state.check(successes == 4096, "concurrent same-ms calls have exactly 4096 successes");
  state.check(
      std::count(statuses.begin(), statuses.end(), OFSN_ERR_RESOURCE_EXHAUSTED)
          == static_cast<std::ptrdiff_t>(kThreads * kCallsPerThread - 4096),
      "concurrent excess calls all exhaust");
  std::set<std::uint16_t> sequences;
  for (std::size_t index = 0; index < ids.size(); ++index) {
    if (statuses[index] != OFSN_OK) {
      state.check(ids[index] == UINT64_C(0xa5a5), "concurrent failure preserves id output");
      continue;
    }
    Snowflake64Parts parts{};
    state.check(Snowflake64Core::parse(ids[index], kEpoch, &parts) == OFSN_OK,
                "concurrent id parses");
    sequences.insert(parts.sequence);
  }
  state.check(sequences.size() == 4096, "concurrent ids cover each sequence exactly once");
}

void resourceRaceCases(TestState& state) {
  const auto* restoredStateBytes = reinterpret_cast<const std::uint8_t*>(
      ofsl::id_snowflake::kRestoredStateWire.data());
  struct ofsn_snowflake* restoredHandle = nullptr;
  state.check(
      ofsl::id_snowflake::open(
          kEpoch, kDatacenter, kWorker, restoredStateBytes,
          ofsl::id_snowflake::kRestoredStateWire.size(),
          &restoredHandle) == OFSN_OK,
      "canonical struct state opens with restore state");
  std::uint64_t restoredId = UINT64_C(0xa5a5);
  state.check(
      ofsl::id_snowflake::next(restoredHandle, kTimestamp, &restoredId) == OFSN_OK,
      "restored resource continues sequence");
  Snowflake64Parts restoredParts{};
  state.check(
      Snowflake64Core::parse(restoredId, kEpoch, &restoredParts) == OFSN_OK
          && restoredParts.sequence == 18,
      "restored resource emits next sequence");
  state.check(
      ofsl::id_snowflake::close(restoredHandle) == OFSN_OK,
      "restored resource closes");

  const std::uint8_t canonicalNull[] = {'n', 'u', 'l', 'l'};
  struct ofsn_snowflake* nullStateHandle = nullptr;
  state.check(
      ofsl::id_snowflake::open(
          kEpoch, kDatacenter, kWorker, canonicalNull, sizeof(canonicalNull), &nullStateHandle)
          == OFSN_OK,
      "canonical optional null opens without restore state");
  state.check(nullStateHandle != nullptr, "canonical optional null returns handle");
  state.check(
      ofsl::id_snowflake::close(nullStateHandle) == OFSN_OK,
      "canonical optional null handle closes");

  const std::uint8_t nonCanonicalNull[] = {'N', 'U', 'L', 'L'};
  struct ofsn_snowflake* rejectedNullHandle = nullptr;
  state.check(
      ofsl::id_snowflake::open(
          kEpoch, kDatacenter, kWorker,
          nonCanonicalNull, sizeof(nonCanonicalNull), &rejectedNullHandle)
          == OFSN_ERR_INVALID_ARG,
      "noncanonical optional null is rejected");
  state.check(rejectedNullHandle == nullptr, "rejected optional null does not return handle");
  const std::uint8_t spacedNull[] = {' ', 'n', 'u', 'l', 'l'};
  rejectedNullHandle = nullptr;
  state.check(
      ofsl::id_snowflake::open(
          kEpoch, kDatacenter, kWorker, spacedNull, sizeof(spacedNull), &rejectedNullHandle)
          == OFSN_ERR_INVALID_ARG,
      "noncanonical spaced null is rejected");
  state.check(rejectedNullHandle == nullptr, "rejected spaced null does not return handle");

  struct ofsn_snowflake* handle = nullptr;
  state.check(
      ofsl::id_snowflake::open(kEpoch, kDatacenter, kWorker, nullptr, 0, &handle) == OFSN_OK,
      "raw open succeeds");
  state.check(handle != nullptr, "raw open returns handle");
  state.check(
      ofsl::id_snowflake::next(handle, kEpoch - 1, nullptr) == OFSN_ERR_NULL_PTR,
      "resource next output null wins over timestamp validation");

  std::atomic<bool> start{false};
  std::atomic<int> ready{0};
  std::atomic<int> success{0};
  std::atomic<int> notInitialized{0};
  std::atomic<int> busy{0};
  std::vector<std::thread> workers;
  for (int index = 0; index < 8; ++index) {
    workers.emplace_back([&] {
      ++ready;
      while (!start.load(std::memory_order_acquire)) std::this_thread::yield();
      std::uint64_t id = UINT64_C(0xa5a5);
      const auto status = ofsl::id_snowflake::next(handle, kTimestamp + 1, &id);
      if (status == OFSN_OK) ++success;
      else if (status == OFSN_ERR_NOT_INITIALIZED) ++notInitialized;
      else if (status == OFSN_ERR_BUSY) ++busy;
    });
  }
  while (ready.load() != 8) std::this_thread::yield();
  start.store(true, std::memory_order_release);
  const auto closeStatus = ofsl::id_snowflake::close(handle);
  for (auto& worker : workers) worker.join();
  state.check(closeStatus == OFSN_OK, "close race drains in-flight operations");
  state.check(success.load() + notInitialized.load() == 8,
              "close race workers linearize as success or not initialized");
  state.check(busy.load() == 0, "close race never reports rollback busy");
  state.check(ofsl::id_snowflake::close(handle) == OFSN_ERR_NOT_INITIALIZED,
              "double close returns not initialized");
  state.check(ofsl::id_snowflake::close(nullptr) == OFSN_ERR_NOT_INITIALIZED,
              "null close returns not initialized");
  std::uint64_t id = UINT64_C(0x5a5a);
  state.check(
      ofsl::id_snowflake::next(handle, kTimestamp + 2, &id) == OFSN_ERR_NOT_INITIALIZED,
      "closed raw handle rejects next");
  state.check(id == UINT64_C(0x5a5a), "closed raw handle preserves output");
}

void wrongLivePointerCases(TestState& state) {
  struct ForeignOwnerLayout final {
    std::mutex mutex;
    std::condition_variable condition;
    bool destroying = false;
    std::size_t activeOperations = 0;
    std::vector<ofsn_snowflake*> handles;
  } foreignOwner;

  struct ForeignHandleFixture final {
    alignas(std::max_align_t) std::array<std::byte, 128> storage{};

    ofsn_snowflake* handle() noexcept {
      return reinterpret_cast<ofsn_snowflake*>(storage.data());
    }

    Snowflake64Core* releaseCore() noexcept {
      std::uintptr_t address = 0;
      std::memcpy(&address, storage.data() + sizeof(void*), sizeof(address));
      return reinterpret_cast<Snowflake64Core*>(address);
    }
  };

  auto makeWrongHandle = [&](std::unique_ptr<Snowflake64Core> core) {
    ForeignHandleFixture fixture;
    const auto ownerAddress = reinterpret_cast<std::uintptr_t>(&foreignOwner);
    const auto coreAddress = reinterpret_cast<std::uintptr_t>(core.release());
    std::memcpy(fixture.storage.data(), &ownerAddress, sizeof(ownerAddress));
    std::memcpy(fixture.storage.data() + sizeof(void*), &coreAddress, sizeof(coreAddress));
    return fixture;
  };

  auto nextCore = makeCore(state);
  auto nextFixture = makeWrongHandle(std::move(nextCore));
  foreignOwner.handles.push_back(nextFixture.handle());
  std::uint64_t id = UINT64_C(0x5a5a);
  state.check(
      ofsl::id_snowflake::next(nextFixture.handle(), kTimestamp, &id)
          == OFSN_ERR_NOT_INITIALIZED,
      "non-registry live pointer next fails closed");
  state.check(id == UINT64_C(0x5a5a), "non-registry live pointer preserves output");
  delete nextFixture.releaseCore();

  auto closeCore = makeCore(state);
  auto closeFixture = makeWrongHandle(std::move(closeCore));
  foreignOwner.handles.push_back(closeFixture.handle());
  const auto closeStatus = ofsl::id_snowflake::close(closeFixture.handle());
  state.check(
      closeStatus == OFSN_ERR_NOT_INITIALIZED,
      "non-registry live pointer close fails closed");
  if (closeStatus != OFSN_OK) {
    delete closeFixture.releaseCore();
  }
}

void uuidCases(TestState& state) {
  using ofsl::id_snowflake::UUIDParts;
  using ofsl::id_snowflake::UuidCore;

  std::uint64_t required = 0;
  state.check(ofsl::id_snowflake::uuidV4(nullptr, 0, &required) == OFSN_OK && required == 36,
              "uuidV4 probe reports 36 bytes");
  required = 777;
  state.check(ofsl::id_snowflake::uuidV4(nullptr, 36, &required) == OFSN_ERR_NULL_PTR && required == 777,
              "uuidV4 null buffer with nonzero capacity preserves requiredLength");
  required = 777;
  state.check(ofsl::id_snowflake::uuidV7(0, nullptr, 36, &required) == OFSN_ERR_NULL_PTR && required == 777,
              "uuidV7 null buffer with nonzero capacity preserves requiredLength");
  std::array<std::uint8_t, 36> v4a{};
  std::array<std::uint8_t, 36> v4b{};
  state.check(ofsl::id_snowflake::uuidV4(v4a.data(), 35, &required) == OFSN_ERR_BUFFER_TOO_SMALL,
              "uuidV4 rejects 35-byte buffer");
  state.check(ofsl::id_snowflake::uuidV4(v4a.data(), v4a.size(), &required) == OFSN_OK && required == 36,
              "uuidV4 generates first value");
  state.check(ofsl::id_snowflake::uuidV4(v4b.data(), v4b.size(), &required) == OFSN_OK && required == 36,
              "uuidV4 generates second value");
  state.check(v4a != v4b, "uuidV4 calls produce distinct random values");

  UUIDParts parts{};
  state.check(
      UuidCore::parse(reinterpret_cast<const char*>(v4a.data()), v4a.size(), &parts) == OFSN_OK,
      "generated uuidV4 parses");
  state.check(parts.version == 4 && parts.variant == 1 && !parts.timestampMs.has_value(),
              "uuidV4 sets RFC 9562 version=4 variant=1 without timestamp");

  std::array<std::uint8_t, 36> v7{};
  constexpr std::uint64_t kV7Ts = UINT64_C(1735689600000);
  state.check(ofsl::id_snowflake::uuidV7(kV7Ts, v7.data(), v7.size(), &required) == OFSN_OK && required == 36,
              "uuidV7 generates value");
  UUIDParts v7Parts{};
  state.check(
      UuidCore::parse(reinterpret_cast<const char*>(v7.data()), v7.size(), &v7Parts) == OFSN_OK,
      "generated uuidV7 parses");
  state.check(
      v7Parts.version == 7 && v7Parts.variant == 1
          && v7Parts.timestampMs.has_value() && *v7Parts.timestampMs == kV7Ts,
      "uuidV7 round-trips 48-bit timestamp");
  state.check(
      ofsl::id_snowflake::uuidV7(UuidCore::kMaxTimestampMs + 1, v7.data(), v7.size(), &required)
          == OFSN_ERR_INVALID_ARG,
      "uuidV7 rejects 48-bit overflow");

  constexpr std::string_view kUpper = "550E8400-E29B-41D4-A716-446655440000";
  UUIDParts upperParts{};
  state.check(UuidCore::parse(kUpper.data(), kUpper.size(), &upperParts) == OFSN_OK,
              "uppercase UUID parses");
  state.check(upperParts.canonical == "550e8400-e29b-41d4-a716-446655440000",
              "uppercase UUID normalizes to lowercase");
  constexpr std::string_view kMsVariantV7 = "01941f29-7c00-7abc-cdef-0123456789ab";
  UUIDParts msParts{};
  state.check(UuidCore::parse(kMsVariantV7.data(), kMsVariantV7.size(), &msParts) == OFSN_OK
                  && msParts.version == 7 && msParts.variant == 2 && !msParts.timestampMs.has_value(),
              "non-RFC9562 variant v7 omits timestamp");
  state.check(UuidCore::parse("not-a-uuid", 10, &upperParts) == OFSN_ERR_INVALID_ARG,
              "invalid UUID fails closed");
}

void snowflake128Cases(TestState& state) {
  using ofsl::id_snowflake::Snowflake128Core;
  using ofsl::id_snowflake::Snowflake128Parts;
  using ofsl::id_snowflake::Snowflake128State;

  constexpr std::uint32_t kNode128 = 0x123456U;
  constexpr std::uint64_t kMaxDelta128 = ofsl::id_snowflake::kTimestamp128DeltaMaximum;
  std::unique_ptr<Snowflake128Core> core;
  state.check(
      Snowflake128Core::create(kEpoch, ofsl::id_snowflake::kNode128Maximum + 1U, nullptr, &core)
          == OFSN_ERR_INVALID_ARG,
      "128-bit nodeId above 24-bit is rejected");
  state.check(
      Snowflake128Core::create(kEpoch, ofsl::id_snowflake::kNode128Maximum, nullptr, &core)
          == OFSN_OK && core != nullptr,
      "128-bit maximum nodeId succeeds");

  Snowflake128State maxState{};
  state.check(core->exportState(&maxState) == OFSN_OK, "128-bit initial state exports");
  state.check(
      maxState.schemaVersion == 1 && maxState.epochMs == kEpoch
          && maxState.nodeId == ofsl::id_snowflake::kNode128Maximum
          && !maxState.initialized && maxState.lastTimestampMs == 0
          && maxState.lastSequence == 0,
      "128-bit initial state fields match");

  char id1[32]{};
  char id2[32]{};
  state.check(core->next(kTimestamp, id1) == OFSN_OK, "128-bit first next succeeds");
  state.check(core->next(kTimestamp, id2) == OFSN_OK, "128-bit second next succeeds");
  Snowflake128Parts p1{};
  Snowflake128Parts p2{};
  state.check(Snowflake128Core::parse(id1, 32, kEpoch, &p1) == OFSN_OK, "128-bit first id parses");
  state.check(Snowflake128Core::parse(id2, 32, kEpoch, &p2) == OFSN_OK, "128-bit second id parses");
  state.check(
      p1.timestampMs == kTimestamp && p1.nodeId == ofsl::id_snowflake::kNode128Maximum
          && p1.sequence == 0 && p2.sequence == 1,
      "128-bit sequence increments monotonically in same ms");
  state.check(
      std::memcmp(id1, id2, 32) != 0,
      "128-bit consecutive IDs are distinct");

  // 验证 24-bit 序列上限与时钟回拨、48-bit 时间上限。
  Snowflake128State nearExhausted{
      1, kEpoch, kNode128, true, kTimestamp, ofsl::id_snowflake::kSequence128Maximum - 1U,
  };
  std::unique_ptr<Snowflake128Core> boundedCore;
  state.check(
      Snowflake128Core::create(kEpoch, kNode128, &nearExhausted, &boundedCore) == OFSN_OK,
      "128-bit restored near-exhausted state succeeds");
  char maxSeqId[32]{};
  state.check(boundedCore->next(kTimestamp, maxSeqId) == OFSN_OK, "128-bit sequence 0xffffff succeeds");
  Snowflake128Parts maxSeqParts{};
  state.check(
      Snowflake128Core::parse(maxSeqId, 32, kEpoch, &maxSeqParts) == OFSN_OK
          && maxSeqParts.sequence == ofsl::id_snowflake::kSequence128Maximum,
      "128-bit max sequence parses losslessly");
  state.check(
      boundedCore->next(kTimestamp, maxSeqId) == OFSN_ERR_RESOURCE_EXHAUSTED,
      "128-bit 24-bit sequence exhaustion fails closed");
  state.check(
      boundedCore->next(kTimestamp - 1U, maxSeqId) == OFSN_ERR_BUSY,
      "128-bit clock rollback returns busy");
  state.check(
      boundedCore->next(kEpoch - 1U, maxSeqId) == OFSN_ERR_INVALID_ARG,
      "128-bit timestamp below epoch rejected");
  state.check(
      boundedCore->next(kEpoch + kMaxDelta128 + 1U, maxSeqId) == OFSN_ERR_INVALID_ARG,
      "128-bit 48-bit timestamp delta overflow rejected");
  state.check(
      boundedCore->next(kTimestamp + 1U, maxSeqId) == OFSN_OK,
      "128-bit later ms recovers and resets sequence");
  state.check(
      Snowflake128Core::parse(maxSeqId, 32, kEpoch, &maxSeqParts) == OFSN_OK
          && maxSeqParts.sequence == 0,
      "128-bit later ms starts at sequence zero");

  // 验证 parse128 严格校验。
  Snowflake128Parts badParts{};
  state.check(
      Snowflake128Core::parse("0000000000000000000000000000000", 31, kEpoch, &badParts)
          == OFSN_ERR_INVALID_ARG,
      "parse128 rejects 31-char hex");
  state.check(
      Snowflake128Core::parse("0000000000000000000000000000000g", 32, kEpoch, &badParts)
          == OFSN_ERR_INVALID_ARG,
      "parse128 rejects non-hex");
  state.check(
      Snowflake128Core::parse("ffffffffffffffffffffffffffffffff", 32, UINT64_MAX, &badParts)
          == OFSN_ERR_INVALID_ARG,
      "parse128 rejects epoch addition overflow");

  // 验证 anchor 两阶段探测不消耗序列号 + 并发 + ownerCleanup。
  struct ofsn_snowflake* h64 = nullptr;
  struct ofsn_snowflake_id128* h128 = nullptr;
  state.check(
      ofsl::id_snowflake::open(kEpoch, kDatacenter, kWorker, nullptr, 0, &h64) == OFSN_OK,
      "anchor open64 before ownerCleanup succeeds");
  state.check(
      ofsl::id_snowflake::open128(kEpoch, kNode128, nullptr, 0, &h128) == OFSN_OK,
      "anchor open128 succeeds");
  std::uint64_t required = 0;
  state.check(
      ofsl::id_snowflake::next128(h128, kTimestamp, nullptr, 0, &required) == OFSN_OK
          && required == 32,
      "next128 P6 probe reports 32 bytes");
  std::array<std::uint8_t, 31> smallBuf{};
  state.check(
      ofsl::id_snowflake::next128(h128, kTimestamp, smallBuf.data(), smallBuf.size(), &required)
          == OFSN_ERR_BUFFER_TOO_SMALL && required == 32,
      "next128 rejects 31-byte buffer without consuming sequence");
  std::array<std::uint8_t, 32> hexBuf{};
  state.check(
      ofsl::id_snowflake::next128(h128, kTimestamp, hexBuf.data(), hexBuf.size(), &required) == OFSN_OK
          && required == 32,
      "next128 succeeds on full buffer");
  Snowflake128Parts firstAnchorParts{};
  state.check(
      Snowflake128Core::parse(reinterpret_cast<const char*>(hexBuf.data()), 32, kEpoch, &firstAnchorParts)
              == OFSN_OK
          && firstAnchorParts.sequence == 0 && firstAnchorParts.nodeId == kNode128,
      "next128 probe did not consume sequence zero");

  // 多线程并发 next128 唯一性与单调序列全覆盖。
  constexpr std::size_t kThreads128 = 8;
  constexpr std::size_t kCallsPerThread128 = 200;
  std::mutex seqMutex;
  std::set<std::uint32_t> seqSet;
  std::vector<std::thread> threads128;
  for (std::size_t t = 0; t < kThreads128; ++t) {
    threads128.emplace_back([&] {
      std::vector<std::uint32_t> localSeqs;
      localSeqs.reserve(kCallsPerThread128);
      for (std::size_t i = 0; i < kCallsPerThread128; ++i) {
        std::array<std::uint8_t, 32> out{};
        std::uint64_t len = 0;
        if (ofsl::id_snowflake::next128(h128, kTimestamp + 10U, out.data(), out.size(), &len) == OFSN_OK) {
          Snowflake128Parts parts{};
          if (Snowflake128Core::parse(reinterpret_cast<const char*>(out.data()), 32, kEpoch, &parts) == OFSN_OK) {
            localSeqs.push_back(parts.sequence);
          }
        }
      }
      std::lock_guard<std::mutex> lock(seqMutex);
      seqSet.insert(localSeqs.begin(), localSeqs.end());
    });
  }
  for (auto& th : threads128) th.join();
  state.check(
      seqSet.size() == kThreads128 * kCallsPerThread128,
      "concurrent next128 covers unique sequence numbers");

  // 验证 ownerCleanup 统一释放 64-bit 与 128-bit 句柄并拒绝后续复用。
  state.check(ofsl::id_snowflake::ownerCleanup() == OFSN_OK, "ownerCleanup succeeds");
  state.check(ofsl::id_snowflake::ownerCleanup() == OFSN_OK, "ownerCleanup is idempotent");
  std::uint64_t out64 = 0;
  state.check(
      ofsl::id_snowflake::next(h64, kTimestamp + 20U, &out64) == OFSN_ERR_NOT_INITIALIZED,
      "64-bit handle invalidated after ownerCleanup");
  state.check(
      ofsl::id_snowflake::next128(h128, kTimestamp + 20U, hexBuf.data(), hexBuf.size(), &required)
          == OFSN_ERR_NOT_INITIALIZED,
      "128-bit handle invalidated after ownerCleanup");
  state.check(
      ofsl::id_snowflake::close(h64) == OFSN_ERR_NOT_INITIALIZED,
      "64-bit close after ownerCleanup returns not initialized");
  state.check(
      ofsl::id_snowflake::close128(h128) == OFSN_ERR_NOT_INITIALIZED,
      "128-bit close128 after ownerCleanup returns not initialized");
  struct ofsn_snowflake_id128* fresh128 = nullptr;
  state.check(
      ofsl::id_snowflake::open128(kEpoch, 7, nullptr, 0, &fresh128) == OFSN_OK
          && ofsl::id_snowflake::close128(fresh128) == OFSN_OK,
      "open128 and close128 work after ownerCleanup");
}

}  // namespace

int main() {
  TestState state;
  fixedLayoutCases(state);
  boundaryAndFailureCases(state);
  validationPriorityCases(state);
  recoveryBoundaryCases(state);
  stateRecoveryCases(state);
  concurrencyCases(state);
  resourceRaceCases(state);
  wrongLivePointerCases(state);
  uuidCases(state);
  snowflake128Cases(state);
  std::printf("ID_SNOWFLAKE_CORE checks=%d failures=%d\n", state.checks, state.failures);
  return state.failures == 0 ? 0 : 1;
}

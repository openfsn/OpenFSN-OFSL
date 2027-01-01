#include "IDSnowflake.hpp"

#include <cstdint>
#include <iostream>
#include <optional>
#include <string_view>
#include <vector>

namespace {

constexpr std::uint64_t kEpochMs = 1735689600000ULL;
constexpr std::uint64_t kInitialTimestampMs = 1735689660000ULL;
constexpr std::uint64_t kRollbackTimestampMs = 1735689659999ULL;
constexpr std::uint64_t kRecoveryTimestampMs = 1735689660001ULL;
constexpr std::uint64_t kFixedId = 251658653696ULL;
constexpr std::uint64_t kFixedNextId = 251658653697ULL;
constexpr std::uint64_t kSequence4095Id = 251658657791ULL;
constexpr std::uint64_t kRecoveryId = 251662848000ULL;
constexpr std::uint64_t kHighId = 9223372036854775807ULL;
constexpr std::uint64_t kHighTimestampMs = 3934712855551ULL;
constexpr std::uint8_t kDatacenterId = 3U;
constexpr std::uint8_t kWorkerId = 5U;

struct ScenarioEvidence {
  const char* id;
  bool pass;
  std::optional<ofsn_status_t> errorCode;
  const char* errorName;
};

bool failWithError(const std::vector<ScenarioEvidence>& scenarios,
                   const bool resourcesReleased,
                   const ofsn_status_t code,
                   const char* name);

bool checkState(const openfsn::id::snowflake::Snowflake64State& state,
                const std::uint64_t lastTimestampMs,
                const std::uint16_t lastSequence,
                const bool initialized = true) {
  return state.schemaVersion == 1U
      && state.epochMs == kEpochMs
      && state.datacenterId == kDatacenterId
      && state.workerId == kWorkerId
      && state.initialized == initialized
      && state.lastTimestampMs == lastTimestampMs
      && state.lastSequence == lastSequence;
}

template <typename ResultT>
bool matchExpectedError(const ResultT& result,
                        const ofsn_status_t expectedCode,
                        const char* expectedName) {
  return !result.ok()
      && result.code() == expectedCode
      && std::string_view(result.name()) == expectedName;
}

void printResult(const std::vector<ScenarioEvidence>& scenarios,
                 const bool pass,
                 const bool resourcesReleased,
                 const std::optional<ofsn_status_t> errorCode = std::nullopt,
                 const char* errorName = nullptr) {
  std::cout << R"({"schemaVersion":"ofsl.source-free-cpp.example@1","module":"id_snowflake","caseId":"ID-SNOWFLAKE-PARITY-CPP-001","status":")"
            << (pass ? "pass" : "fail")
            << R"(","resourcesReleased":)" << (resourcesReleased ? "true" : "false")
            << R"(,"numericTransport":"uint64")"
            << R"(,"scenarios":[)";
  for (std::size_t index = 0; index < scenarios.size(); ++index) {
    if (index != 0U) std::cout << ',';
    const auto& scenario = scenarios[index];
    std::cout << R"({"id":")" << scenario.id
              << R"(","pass":)" << (scenario.pass ? "true" : "false")
              << R"(,"error":)";
    if (!scenario.errorCode.has_value()) {
      std::cout << "null";
    } else {
      std::cout << R"({"code":)" << *scenario.errorCode
                << R"(,"name":")" << scenario.errorName << R"("})";
    }
    std::cout << '}';
  }
  std::cout << R"(],"error":)";
  if (!errorCode.has_value()) {
    std::cout << "null";
  } else {
    std::cout << R"({"code":)" << *errorCode
              << R"(,"name":")" << (errorName == nullptr ? "OFSL_ERROR" : errorName) << R"("})";
  }
  std::cout << "}\n";
}

bool failWithError(const std::vector<ScenarioEvidence>& scenarios,
                   const bool resourcesReleased,
                   const ofsn_status_t code,
                   const char* name) {
  printResult(scenarios, false, resourcesReleased, code, name);
  return false;
}

}

int main() {
  std::vector<ScenarioEvidence> scenarios;
  bool resourcesReleased = false;
  const auto fail = [&]() -> int {
    printResult(scenarios, false, resourcesReleased);
    return 1;
  };
  const auto failResult = [&](const auto& res) -> int {
    failWithError(scenarios, resourcesReleased, res.code(), res.name());
    return 1;
  };

  auto generatorRes = openfsn::id::snowflake::IDSnowflake::create(
      kEpochMs, kDatacenterId, kWorkerId, openfsn::nullopt);
  if (!generatorRes.ok()) return failResult(generatorRes);
  auto& generator = generatorRes.value();

  const auto firstIdRes = generator.next(kInitialTimestampMs);
  if (!firstIdRes.ok()) return failResult(firstIdRes);
  if (firstIdRes.value() != kFixedId) return fail();

  const auto secondIdRes = generator.next(kInitialTimestampMs);
  if (!secondIdRes.ok()) return failResult(secondIdRes);
  if (secondIdRes.value() != kFixedNextId) return fail();

  const auto activeStateRes = generator.exportState();
  if (!activeStateRes.ok()) return failResult(activeStateRes);
  if (!checkState(activeStateRes.value(), kInitialTimestampMs, 1U)) return fail();

  const auto firstPartsRes = openfsn::id::snowflake::IDSnowflake::parse(firstIdRes.value(), kEpochMs);
  if (!firstPartsRes.ok()) return failResult(firstPartsRes);
  const auto& firstParts = firstPartsRes.value();
  if (firstParts.timestampMs != kInitialTimestampMs
      || firstParts.datacenterId != kDatacenterId
      || firstParts.workerId != kWorkerId
      || firstParts.sequence != 0U) {
    return fail();
  }

  auto restoredRes = openfsn::id::snowflake::IDSnowflake::create(
      kEpochMs, kDatacenterId, kWorkerId, activeStateRes.value());
  if (!restoredRes.ok()) return failResult(restoredRes);
  auto& restored = restoredRes.value();

  const auto recoveredIdRes = restored.next(kRecoveryTimestampMs);
  if (!recoveredIdRes.ok()) return failResult(recoveredIdRes);
  if (recoveredIdRes.value() != kRecoveryId) return fail();

  const auto restoredStateRes = restored.exportState();
  if (!restoredStateRes.ok()) return failResult(restoredStateRes);
  if (!checkState(restoredStateRes.value(), kRecoveryTimestampMs, 0U)) return fail();

  generator.dispose();
  if (!matchExpectedError(generator.exportState(),
                          OFSN_ERR_NOT_INITIALIZED, "OFSN_ERR_NOT_INITIALIZED")) {
    return fail();
  }
  restored.dispose();
  scenarios.push_back({"fixed-create-next-parse-export-restore", true, std::nullopt, nullptr});
  scenarios.push_back({"disposed-resource-is-not-initialized", true,
                        OFSN_ERR_NOT_INITIALIZED, "OFSN_ERR_NOT_INITIALIZED"});

  const auto highPartsRes = openfsn::id::snowflake::IDSnowflake::parse(kHighId, kEpochMs);
  if (!highPartsRes.ok()) return failResult(highPartsRes);
  const auto& highParts = highPartsRes.value();
  if (highParts.timestampMs != kHighTimestampMs
      || highParts.datacenterId != 31U
      || highParts.workerId != 31U
      || highParts.sequence != 4095U) {
    return fail();
  }
  scenarios.push_back({"high-u64-parse-without-number-loss", true, std::nullopt, nullptr});

  auto boundaryRes = openfsn::id::snowflake::IDSnowflake::create(
      kEpochMs, kDatacenterId, kWorkerId, openfsn::nullopt);
  if (!boundaryRes.ok()) return failResult(boundaryRes);
  auto& boundary = boundaryRes.value();
  if (!matchExpectedError(boundary.next(kEpochMs - 1U),
                          OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG")) {
    return fail();
  }
  if (!matchExpectedError(boundary.next(UINT64_MAX),
                          OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG")) {
    return fail();
  }
  const auto boundaryStateRes = boundary.exportState();
  if (!boundaryStateRes.ok()) return failResult(boundaryStateRes);
  if (!checkState(boundaryStateRes.value(), 0U, 0U, false)) return fail();
  boundary.dispose();
  scenarios.push_back({"timestamp-boundaries-fail-closed", true,
                        OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG"});

  const openfsn::id::snowflake::Snowflake64State sequence4094State{
    1U, kEpochMs, kDatacenterId, kWorkerId, true, kInitialTimestampMs, 4094U};
  auto exhaustedRes = openfsn::id::snowflake::IDSnowflake::create(
      kEpochMs, kDatacenterId, kWorkerId, sequence4094State);
  if (!exhaustedRes.ok()) return failResult(exhaustedRes);
  auto& exhausted = exhaustedRes.value();
  const auto sequence4095IdRes = exhausted.next(kInitialTimestampMs);
  if (!sequence4095IdRes.ok()) return failResult(sequence4095IdRes);
  if (sequence4095IdRes.value() != kSequence4095Id) return fail();
  const auto beforeExhaustionRes = exhausted.exportState();
  if (!beforeExhaustionRes.ok()) return failResult(beforeExhaustionRes);
  if (!checkState(beforeExhaustionRes.value(), kInitialTimestampMs, 4095U)) return fail();
  if (!matchExpectedError(exhausted.next(kInitialTimestampMs),
                          OFSN_ERR_RESOURCE_EXHAUSTED, "OFSN_ERR_RESOURCE_EXHAUSTED")) {
    return fail();
  }
  const auto afterExhaustionRes = exhausted.exportState();
  if (!afterExhaustionRes.ok()) return failResult(afterExhaustionRes);
  if (!checkState(afterExhaustionRes.value(), kInitialTimestampMs, 4095U)) return fail();
  const auto sequenceRecoveryIdRes = exhausted.next(kRecoveryTimestampMs);
  if (!sequenceRecoveryIdRes.ok()) return failResult(sequenceRecoveryIdRes);
  if (sequenceRecoveryIdRes.value() != kRecoveryId) return fail();
  exhausted.dispose();
  scenarios.push_back({"sequence-4094-4095-exhaustion-state-recovery", true,
                        OFSN_ERR_RESOURCE_EXHAUSTED, "OFSN_ERR_RESOURCE_EXHAUSTED"});

  auto rollbackRes = openfsn::id::snowflake::IDSnowflake::create(
      kEpochMs, kDatacenterId, kWorkerId, openfsn::nullopt);
  if (!rollbackRes.ok()) return failResult(rollbackRes);
  auto& rollback = rollbackRes.value();
  const auto rollbackFirstRes = rollback.next(kInitialTimestampMs);
  if (!rollbackFirstRes.ok()) return failResult(rollbackFirstRes);
  if (rollbackFirstRes.value() != kFixedId) return fail();
  if (!matchExpectedError(rollback.next(kRollbackTimestampMs),
                          OFSN_ERR_BUSY, "OFSN_ERR_BUSY")) {
    return fail();
  }
  const auto afterRollbackRes = rollback.exportState();
  if (!afterRollbackRes.ok()) return failResult(afterRollbackRes);
  if (!checkState(afterRollbackRes.value(), kInitialTimestampMs, 0U)) return fail();
  const auto rollbackRecoveryRes = rollback.next(kRecoveryTimestampMs);
  if (!rollbackRecoveryRes.ok()) return failResult(rollbackRecoveryRes);
  if (rollbackRecoveryRes.value() != kRecoveryId) return fail();
  rollback.dispose();
  scenarios.push_back({"rollback-error-state-unchanged-valid-time-recovery", true,
                        OFSN_ERR_BUSY, "OFSN_ERR_BUSY"});

  resourcesReleased = true;
  printResult(scenarios, true, resourcesReleased);
  return 0;
}

#include "IDSnowflake.hpp"

#include <cstdint>
#include <exception>
#include <iostream>
#include <optional>
#include <stdexcept>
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

void ensure(const bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

void ensureState(const openfsn::id::snowflake::Snowflake64State& state,
                 const std::uint64_t lastTimestampMs,
                 const std::uint16_t lastSequence,
                 const bool initialized = true) {
  ensure(state.schemaVersion == 1U, "Snowflake64State schemaVersion 非法");
  ensure(state.epochMs == kEpochMs, "Snowflake64State epochMs 非法");
  ensure(state.datacenterId == kDatacenterId && state.workerId == kWorkerId,
         "Snowflake64State 节点非法");
  ensure(state.initialized == initialized, "Snowflake64State initialized 非法");
  ensure(state.lastTimestampMs == lastTimestampMs, "Snowflake64State lastTimestampMs 非法");
  ensure(state.lastSequence == lastSequence, "Snowflake64State lastSequence 非法");
}

template <typename Callback>
void expectError(Callback&& callback, const ofsn_status_t expectedCode, const char* expectedName) {
  bool observed = false;
  try {
    callback();
  } catch (const openfsn::id::snowflake::OFSLError& error) {
    ensure(error.code == expectedCode, "错误码不一致");
    ensure(error.name == expectedName, "错误名称不一致");
    observed = true;
  } catch (const std::exception&) {
    throw std::runtime_error("错误类型不稳定");
  }
  ensure(observed, "预期错误未抛出");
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
              << R"(,"name":")" << (errorName == nullptr ? "OFSLError" : errorName) << R"("})";
  }
  std::cout << "}\n";
}

}

int main() {
  std::vector<ScenarioEvidence> scenarios;
  bool resourcesReleased = false;
  try {
    auto generator = openfsn::id::snowflake::IDSnowflake::create(
        kEpochMs, kDatacenterId, kWorkerId, std::nullopt);
    const auto firstId = generator.next(kInitialTimestampMs);
    ensure(firstId == kFixedId, "固定场景首个 ID 不确定");
    const auto secondId = generator.next(kInitialTimestampMs);
    ensure(secondId == kFixedNextId, "固定场景同毫秒序列不确定");
    const auto activeState = generator.exportState();
    ensureState(activeState, kInitialTimestampMs, 1U);
    const auto firstParts = openfsn::id::snowflake::IDSnowflake::parse(firstId, kEpochMs);
    ensure(firstParts.timestampMs == kInitialTimestampMs
        && firstParts.datacenterId == kDatacenterId
        && firstParts.workerId == kWorkerId
        && firstParts.sequence == 0U,
      "固定场景 parse 结果非法");

    auto restored = openfsn::id::snowflake::IDSnowflake::create(
        kEpochMs, kDatacenterId, kWorkerId, activeState);
    const auto recoveredId = restored.next(kRecoveryTimestampMs);
    ensure(recoveredId == kRecoveryId, "恢复场景 ID 不确定");
    const auto restoredState = restored.exportState();
    ensureState(restoredState, kRecoveryTimestampMs, 0U);
    generator.dispose();
    expectError([&] { generator.exportState(); },
                OFSN_ERR_NOT_INITIALIZED, "OFSN_ERR_NOT_INITIALIZED");
    restored.dispose();
    scenarios.push_back({"fixed-create-next-parse-export-restore", true, std::nullopt, nullptr});
    scenarios.push_back({"disposed-resource-is-not-initialized", true,
                          OFSN_ERR_NOT_INITIALIZED, "OFSN_ERR_NOT_INITIALIZED"});

    const auto highParts = openfsn::id::snowflake::IDSnowflake::parse(kHighId, kEpochMs);
    ensure(highParts.timestampMs == kHighTimestampMs
        && highParts.datacenterId == 31U
        && highParts.workerId == 31U
        && highParts.sequence == 4095U,
      "高位 uint64 parse 结果非法");
    scenarios.push_back({"high-u64-parse-without-number-loss", true, std::nullopt, nullptr});

    auto boundary = openfsn::id::snowflake::IDSnowflake::create(
        kEpochMs, kDatacenterId, kWorkerId, std::nullopt);
    expectError([&] { boundary.next(kEpochMs - 1U); },
                OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG");
    expectError([&] { boundary.next(UINT64_MAX); },
                OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG");
    ensureState(boundary.exportState(), 0U, 0U, false);
    boundary.dispose();
    scenarios.push_back({"timestamp-boundaries-fail-closed", true,
                          OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG"});

    const openfsn::id::snowflake::Snowflake64State sequence4094State{
      1U, kEpochMs, kDatacenterId, kWorkerId, true, kInitialTimestampMs, 4094U};
    auto exhausted = openfsn::id::snowflake::IDSnowflake::create(
        kEpochMs, kDatacenterId, kWorkerId, sequence4094State);
    const auto sequence4095Id = exhausted.next(kInitialTimestampMs);
    ensure(sequence4095Id == kSequence4095Id, "序列 4095 ID 不确定");
    const auto beforeExhaustion = exhausted.exportState();
    ensureState(beforeExhaustion, kInitialTimestampMs, 4095U);
    expectError([&] { exhausted.next(kInitialTimestampMs); },
                OFSN_ERR_RESOURCE_EXHAUSTED, "OFSN_ERR_RESOURCE_EXHAUSTED");
    const auto afterExhaustion = exhausted.exportState();
    ensureState(afterExhaustion, kInitialTimestampMs, 4095U);
    const auto sequenceRecoveryId = exhausted.next(kRecoveryTimestampMs);
    ensure(sequenceRecoveryId == kRecoveryId, "耗尽后恢复 ID 不确定");
    exhausted.dispose();
    scenarios.push_back({"sequence-4094-4095-exhaustion-state-recovery", true,
                          OFSN_ERR_RESOURCE_EXHAUSTED, "OFSN_ERR_RESOURCE_EXHAUSTED"});

    auto rollback = openfsn::id::snowflake::IDSnowflake::create(
        kEpochMs, kDatacenterId, kWorkerId, std::nullopt);
    ensure(rollback.next(kInitialTimestampMs) == kFixedId, "回拨场景初始 ID 不确定");
    expectError([&] { rollback.next(kRollbackTimestampMs); },
                OFSN_ERR_BUSY, "OFSN_ERR_BUSY");
    const auto afterRollback = rollback.exportState();
    ensureState(afterRollback, kInitialTimestampMs, 0U);
    ensure(rollback.next(kRecoveryTimestampMs) == kRecoveryId,
           "回拨后恢复 ID 不确定");
    rollback.dispose();
    scenarios.push_back({"rollback-error-state-unchanged-valid-time-recovery", true,
                          OFSN_ERR_BUSY, "OFSN_ERR_BUSY"});

    resourcesReleased = true;
    printResult(scenarios, true, resourcesReleased);
    return 0;
  } catch (const openfsn::id::snowflake::OFSLError& error) {
    printResult(scenarios, false, resourcesReleased, error.code, error.name.c_str());
    return 1;
  } catch (const std::exception&) {
    printResult(scenarios, false, resourcesReleased);
    return 1;
  }
}

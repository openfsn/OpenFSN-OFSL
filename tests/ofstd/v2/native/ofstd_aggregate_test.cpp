#include "ofsn_abi.h"
#include "ofsn_atomic.h"
#include "ofsn_binary.h"
#include "ofsn_collections.h"
#include "ofsn_deterministic_random.h"
#include "ofsn_execution.h"
#include "ofsn_math.h"
#include "ofsn_memory_buffer.h"
#include "ofsn_numeric.h"
#include "ofsn_random.h"
#include "ofsn_status.h"
#include "ofsn_synchronization.h"
#include "ofsn_time.h"

#include <array>
#include <bit>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

namespace {

struct State final {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;

  void expect(bool condition, const char* message) {
    ++checks;
    if (condition) return;
    ++failures;
    std::cerr << "FAIL " << message << '\n';
  }
};

void testFoundationMoves(State& state, ofsn_version_t* abiVersion,
                         std::array<std::uint8_t, 16>* randomBytes) {
  state.expect(ofsn_version_get(abiVersion) == OFSN_OK && *abiVersion != 0,
               "Foundation ABI version move 应可达");
  ofsn_version_t capabilityVersion = 0;
  std::int32_t supported = 0;
  state.expect(ofsn_capability_query(
                   OFSN_CAPABILITY_FOUNDATION, &capabilityVersion, &supported) == OFSN_OK
                   && capabilityVersion != 0 && supported == 1,
               "Foundation capability move 应可达");
  void* allocation = ofsn_alloc(32);
  state.expect(allocation != nullptr, "Foundation allocator move 应可达");
  ofsn_free(allocation);
  state.expect(ofsn_random_fill(randomBytes->data(), randomBytes->size()) == OFSN_OK,
               "Foundation SecureRandom move 应可达");
  state.expect(ofsn_status_message_get(OFSN_OK) != nullptr,
               "Foundation status message move 应可达");
  state.expect(ofsn_status_name_get(OFSN_OK) != nullptr,
               "Foundation status name move 应可达");
}

void testCrossUnitValues(State& state, ofsn_version_t abiVersion,
                         const std::array<std::uint8_t, 16>& randomBytes) {
  std::uint64_t numericValue = 0;
  state.expect(ofsn_numeric_convert(
                   OFSN_NUMERIC_TYPE_UINT64, abiVersion,
                   OFSN_NUMERIC_TYPE_UINT64, &numericValue) == OFSN_OK
                   && numericValue == abiVersion,
               "Foundation值应可传入Numeric且不丢失");

  std::uint64_t binaryLength = 0;
  state.expect(ofsn_binary_numeric_write(
                   OFSN_BINARY_TYPE_UINT64, numericValue, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN,
                   nullptr, 0, &binaryLength) == OFSN_OK
                   && binaryLength == sizeof(std::uint64_t),
               "Numeric值应可传入Binary两阶段输出");
  std::vector<std::uint8_t> binary(binaryLength);
  state.expect(ofsn_binary_numeric_write(
                   OFSN_BINARY_TYPE_UINT64, numericValue, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN,
                   binary.data(), binary.size(), &binaryLength) == OFSN_OK,
               "Binary应写出跨unit值载体");

  std::uint64_t copiedLength = 0;
  state.expect(ofsn_memory_bytes_copy(
                   binary.data(), binary.size(), nullptr, 0, &copiedLength) == OFSN_OK
                   && copiedLength == binary.size(),
               "Binary bytes应可传入Memory probe");
  std::vector<std::uint8_t> copied(copiedLength);
  state.expect(ofsn_memory_bytes_copy(
                   binary.data(), binary.size(), copied.data(), copied.size(), &copiedLength)
                   == OFSN_OK
                   && copied == binary,
               "Memory应保持跨unit bytes值");

  std::uint64_t decoded = 0;
  std::uint64_t nextOffset = 0;
  state.expect(ofsn_binary_numeric_read(
                   copied.data(), copied.size(), 0, OFSN_BINARY_TYPE_UINT64,
                   OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, &decoded, &nextOffset) == OFSN_OK
                   && decoded == numericValue && nextOffset == copied.size(),
               "Memory bytes应可回传Binary并恢复Numeric值");

  std::uint64_t valueCarrierLength = 0;
  state.expect(ofsn_collections_value_create(
                   OFSN_COLLECTIONS_VALUE_KIND_UINT64, decoded,
                   nullptr, 0, nullptr, 0, &valueCarrierLength) == OFSN_OK
                   && valueCarrierLength > 0,
               "Binary恢复值应可传入Collections typed value");
  std::vector<std::uint8_t> valueCarrier(valueCarrierLength);
  state.expect(ofsn_collections_value_create(
                   OFSN_COLLECTIONS_VALUE_KIND_UINT64, decoded,
                   nullptr, 0, valueCarrier.data(), valueCarrier.size(), &valueCarrierLength)
                   == OFSN_OK,
               "Collections应写出host-owned value carrier");

  std::uint64_t randomCopyLength = 0;
  state.expect(ofsn_memory_bytes_copy(
                   randomBytes.data(), randomBytes.size(), nullptr, 0, &randomCopyLength) == OFSN_OK
                   && randomCopyLength == randomBytes.size(),
               "Foundation random bytes应以值传递进入Memory");
}

void testRemainingUnitReachability(State& state) {
  std::uint64_t mathResult = 0;
  state.expect(ofsn_math_unary_execute(
                   OFSN_MATH_OPERATION_FLOOR, OFSN_MATH_TYPE_FLOAT64,
                   std::bit_cast<std::uint64_t>(1.5), &mathResult) == OFSN_OK
                   && mathResult == std::bit_cast<std::uint64_t>(1.0),
               "Math unit 应在OFSTD composition可达");

  const std::string duration{"{\"nanoseconds\":0,\"seconds\":\"1\"}"};
  std::uint64_t durationLength = 0;
  state.expect(ofsn_duration_normalize(
                   reinterpret_cast<const std::uint8_t*>(duration.data()), duration.size(),
                   nullptr, 0, &durationLength) == OFSN_OK
                   && durationLength > 0,
               "Time unit 应在OFSTD composition可达");

  ofsn_random_sequence_t* sequence = nullptr;
  state.expect(ofsn_random_sequence_create(
                   5489,
                   OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1,
                   &sequence) == OFSN_OK
                   && sequence != nullptr,
               "DeterministicRandom unit 应在OFSTD composition可达");
  if (sequence != nullptr) {
    state.expect(ofsn_random_sequence_destroy(sequence) == OFSN_OK,
                 "DeterministicRandom composition resource应局部销毁");
  }

  ofsn_atomic_value_t* atomic = nullptr;
  state.expect(ofsn_atomic_value_create(OFSN_ATOMIC_TYPE_UINT64, 7, &atomic) == OFSN_OK
                   && atomic != nullptr,
               "Atomic unit 应在OFSTD composition可达");
  if (atomic != nullptr) {
    std::uint64_t value = 0;
    state.expect(ofsn_atomic_value_load(
                     atomic, OFSN_ATOMIC_MEMORY_ORDER_RELAXED, &value) == OFSN_OK
                     && value == 7,
                 "Atomic composition handle只在所属unit内使用");
    state.expect(ofsn_atomic_value_destroy(atomic) == OFSN_OK,
                 "Atomic composition resource应局部销毁");
  }

  ofsn_event_t* event = nullptr;
  state.expect(ofsn_event_create(
                   OFSN_SYNCHRONIZATION_EVENT_RESET_MODE_MANUAL, 1, &event) == OFSN_OK
                   && event != nullptr,
               "Synchronization unit 应在OFSTD composition可达");
  if (event != nullptr) {
    state.expect(ofsn_event_destroy(event) == OFSN_OK,
                 "Synchronization composition resource应局部销毁");
  }

  std::uint64_t capabilityVersion = 0;
  std::int32_t supported = 0;
  state.expect(ofsn_execution_capability_get(
                   OFSN_CAPABILITY_EXECUTION, &capabilityVersion, &supported) == OFSN_OK
                   && capabilityVersion != 0 && supported == 1,
               "Execution stateless capability应在OFSTD composition可达");
}

}  // 匿名命名空间

int main() {
  State state;
  ofsn_version_t abiVersion = 0;
  std::array<std::uint8_t, 16> randomBytes{};
  testFoundationMoves(state, &abiVersion, &randomBytes);
  testCrossUnitValues(state, abiVersion, randomBytes);
  testRemainingUnitReachability(state);
  std::cout << "OFSTD_AGGREGATE_NATIVE units=11 foundationMoves=7 crossUnitValues=1 checks="
            << state.checks << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}

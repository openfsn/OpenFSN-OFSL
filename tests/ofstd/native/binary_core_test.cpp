#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>

#include "tests/ofstd/native/binary_core_oracle.h"

static_assert(oracle::fixtureValid());
static_assert(oracle::kNumericCases.size() == 10);
static_assert(oracle::kLengthTypes.size() == 4);

#if defined(OFSL_BINARY_HARNESS_PROBE)

int main() {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;
  const auto expect = [&](bool condition) {
    ++checks;
    if (!condition) {
      ++failures;
    }
  };
  expect(oracle::fixtureValid());
  expect(oracle::kNumericCases.front().little[0] == 0xff);
  expect(oracle::wire(UINT64_C(0x1234), 2, oracle::kLittleEndian)[0] == 0x34);
  expect(oracle::wire(UINT64_C(0x1234), 2, oracle::kBigEndian)[0] == 0x12);
  expect(oracle::widthFor(oracle::kFloat64) == 8);
  std::printf("BINARY_CORE_HARNESS_PROBE checks=%llu failures=%llu\n",
              static_cast<unsigned long long>(checks),
              static_cast<unsigned long long>(failures));
  return failures == 0 ? 0 : 1;
}

#else

#include "cpp/core/binary/binary_core.h"
#include "tests/ofstd/native/binary_core_test_support.h"

namespace {

using ofsl::binary::BinaryCore;
using ofsl::binary::inspectLengthPrefixedBytes;
using ofsl::binary::readLengthPrefixedBytes;
using ofsl::binary::readNumeric;
using ofsl::binary::writeLengthPrefixedBytes;
using ofsl::binary::writeNumeric;
using binary_test::TestState;
using binary_test::encodeLength;
using binary_test::equalBytes;
using binary_test::expectWriteFailure;
using binary_test::kSentinel;
using binary_test::runFloatBoundarySet;
using binary_test::runIntegerBoundarySet;
using binary_test::runSection;
using binary_test::verifyFramingCase;
using binary_test::verifyInvalidLengthType;
using binary_test::verifyNumericCase;

constexpr const char* kFixtureIdentity = "SPEC-OFSTD-Binary@1.3 / wire-oracle-v1";
constexpr std::uint64_t kMinimumNumericChecks = 400;
constexpr std::uint64_t kMinimumFramingChecks = 300;
constexpr std::uint64_t kMinimumTwoPhaseChecks = 35;
constexpr std::uint64_t kMinimumAddressChecks = 8;
constexpr std::uint64_t kMinimumNullChecks = 18;
constexpr std::uint64_t kMinimumNormalChecks = 800;
constexpr std::uint64_t kMinimumHookChecks = 30;
void runNumericMatrix(TestState& state, BinaryCore& core) {
  for (const auto& value : oracle::kNumericCases) {
    for (const auto order : oracle::kOrders) {
      verifyNumericCase(state, core, value, order);
    }
  }
}

void runNumericNegativeCases(TestState& state, BinaryCore& core) {
  runFloatBoundarySet(state, core, oracle::kFloat32Boundaries, oracle::kFloat32);
  runFloatBoundarySet(state, core, oracle::kFloat64Boundaries, oracle::kFloat64);

  runIntegerBoundarySet(state, core);

  expectWriteFailure(state, core, 777, 0, oracle::kLittleEndian,
                     oracle::kInvalidArg, "unknown numeric type");
  expectWriteFailure(state, core, oracle::kUInt16, 1, 777, oracle::kInvalidArg,
                     "unknown byte order");
  expectWriteFailure(state, core, oracle::kUInt8, 1, 777, oracle::kInvalidArg,
                     "one-byte order is still validated");
  expectWriteFailure(state, core, oracle::kInt8, UINT64_C(0x00000000000000ff),
                     oracle::kLittleEndian, oracle::kInvalidArg,
                     "dirty signed payload");
  expectWriteFailure(state, core, oracle::kUInt8, UINT64_C(0x100),
                     oracle::kLittleEndian, oracle::kInvalidArg,
                     "dirty unsigned payload");
  expectWriteFailure(state, core, oracle::kFloat32, UINT64_C(0x100000000),
                     oracle::kLittleEndian, oracle::kInvalidArg,
                     "dirty float32 high bits");
  expectWriteFailure(state, core, oracle::kFloat32, UINT64_C(0x7f800000),
                     oracle::kLittleEndian, oracle::kInvalidArg, "float32 infinity");
  expectWriteFailure(state, core, oracle::kFloat32, UINT64_C(0x7fc00001),
                     oracle::kLittleEndian, oracle::kInvalidArg, "float32 nan");
  expectWriteFailure(state, core, oracle::kFloat64, UINT64_C(0xfff0000000000000),
                     oracle::kBigEndian, oracle::kInvalidArg, "float64 infinity");
  expectWriteFailure(state, core, oracle::kFloat64, UINT64_C(0x7ff8000000000001),
                     oracle::kBigEndian, oracle::kInvalidArg, "float64 nan");

  const auto expectFloatReadFailure = [&](std::int32_t type, std::uint64_t bits) {
    const auto width = oracle::widthFor(type);
    const auto input = oracle::wire(bits, width, oracle::kLittleEndian);
    std::uint64_t payload = kSentinel;
    std::uint64_t next = kSentinel;
    state.status(readNumeric(&core, input.data(), width, 0, type,
                             oracle::kLittleEndian, &payload, &next),
                 oracle::kInvalidArg, "non-finite read rejected");
    state.expect(payload == kSentinel && next == kSentinel,
                 "numeric failure");
  };
  expectFloatReadFailure(oracle::kFloat32, UINT64_C(0x7f800000));
  expectFloatReadFailure(oracle::kFloat32, UINT64_C(0x7fc00001));
  expectFloatReadFailure(oracle::kFloat64, UINT64_C(0x7ff0000000000000));
  expectFloatReadFailure(oracle::kFloat64, UINT64_C(0x7ff8000000000001));

  std::array<std::uint8_t, 8> input{};
  std::uint64_t payload = kSentinel;
  std::uint64_t next = kSentinel;
  state.status(readNumeric(&core, input.data(), input.size(), 0, 777,
                           oracle::kLittleEndian, &payload, &next),
               oracle::kInvalidArg, "unknown read type");
  state.expect(payload == kSentinel && next == kSentinel,
               "numeric failure");
  state.status(readNumeric(&core, input.data(), input.size(), 0, oracle::kUInt8,
                           777, &payload, &next),
               oracle::kInvalidArg, "unknown read order");
  state.status(readNumeric(&core, input.data(), 1, 0, oracle::kUInt16,
                           oracle::kLittleEndian, &payload, &next),
               oracle::kInvalidArg, "truncated numeric read");
  state.status(readNumeric(&core, input.data(), input.size(), UINT64_MAX,
                           oracle::kUInt8, oracle::kLittleEndian, &payload, &next),
               oracle::kInvalidArg, "numeric offset overflow");
  state.expect(payload == kSentinel && next == kSentinel,
               "numeric failure");
}

void runFramingMatrix(TestState& state, BinaryCore& core) {
  for (const auto lengthType : oracle::kLengthTypes) {
    for (const auto order : oracle::kOrders) {
      for (const auto payloadSize : oracle::kPayloadLengths) {
        verifyFramingCase(state, core, lengthType, order, payloadSize);
      }
    }
  }
}

void runFramingNegativeCases(TestState& state, BinaryCore& core) {
  std::array<std::uint8_t, 16> input{};
  std::uint64_t first = kSentinel;
  std::uint64_t second = kSentinel;
  std::uint64_t third = kSentinel;
  for (const auto invalidType : oracle::kSignedTypes) {
    verifyInvalidLengthType(state, core, input.data(), invalidType);
  }
  for (const auto invalidType : std::array<std::int32_t, 3>{
           oracle::kFloat32, oracle::kFloat64, 777}) {
    verifyInvalidLengthType(state, core, input.data(), invalidType);
  }
  state.status(inspectLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                          oracle::kUInt8, 777, &first, &second,
                                          &third),
               oracle::kInvalidArg, "invalid framing byte order");
  state.status(inspectLengthPrefixedBytes(&core, input.data(), 1, 0,
                                          oracle::kUInt16, oracle::kLittleEndian,
                                          &first, &second, &third),
               oracle::kInvalidArg, "truncated length prefix");
  encodeLength(input.data(), UINT32_MAX, oracle::kUInt32, oracle::kLittleEndian);
  state.status(inspectLengthPrefixedBytes(&core, input.data(), 1, 0,
                                          oracle::kUInt32, oracle::kLittleEndian,
                                          &first, &second, &third),
               oracle::kInvalidArg, "prefix bounds precede decoded cap");
  input[0] = 4;
  state.status(inspectLengthPrefixedBytes(&core, input.data(), 3, 0,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          &first, &second, &third),
               oracle::kInvalidArg, "truncated payload");
  std::uint64_t required = kSentinel;
  state.status(readLengthPrefixedBytes(&core, input.data(), 3, 0,
                                       oracle::kUInt8, oracle::kLittleEndian,
                                       nullptr, 0, &required),
               oracle::kInvalidArg, "read path reports truncated payload");
  state.expect(required == kSentinel, "truncated read keeps required");
  state.status(inspectLengthPrefixedBytes(&core, input.data(), input.size(), UINT64_MAX,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          &first, &second, &third),
               oracle::kInvalidArg, "framing offset overflow");
  state.expect(first == kSentinel && second == kSentinel && third == kSentinel,
               "framing negatives keep outputs");

  encodeLength(input.data(), UINT32_MAX, oracle::kUInt32, oracle::kLittleEndian);
  state.status(inspectLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                          oracle::kUInt32, oracle::kLittleEndian,
                                          &first, &second, &third),
               oracle::kResourceExhausted, "payload policy limit precedes truncation");
  state.status(readLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                       oracle::kUInt32, oracle::kLittleEndian,
                                       nullptr, 0, &required),
               oracle::kResourceExhausted, "read path enforces payload cap");
  state.expect(required == kSentinel, "capped read keeps required");

  std::array<std::uint8_t, 256> tooLong{};
  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, tooLong.data(), tooLong.size(),
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        nullptr, 0, &required),
               oracle::kInvalidArg, "length does not fit prefix");
  state.expect(required == kSentinel, "invalid prefix capacity keeps required");

  const auto huge = UINT64_C(0x100000000);
  state.status(writeLengthPrefixedBytes(&core, input.data(), huge,
                                        oracle::kUInt64, oracle::kLittleEndian,
                                        nullptr, 0, &required),
               oracle::kResourceExhausted, "framing policy limit");
  state.expect(required == kSentinel, "policy rejection keeps required");

  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, input.data(), UINT16_MAX,
                                        oracle::kUInt16, oracle::kLittleEndian,
                                        nullptr, 0, &required),
               oracle::kOk, "probe does not dereference borrowed payload");
  state.expect(required == UINT64_C(65537), "large valid probe length");

  for (const auto boundary : std::array<std::array<std::uint64_t, 3>, 2>{{
           {{oracle::kUInt8, UINT8_MAX, UINT64_C(256)}},
           {{oracle::kUInt16, UINT16_MAX, UINT64_C(65536)}}}}) {
    required = kSentinel;
    state.status(writeLengthPrefixedBytes(&core, input.data(), boundary[1],
                                          static_cast<std::int32_t>(boundary[0]),
                                          oracle::kLittleEndian, nullptr, 0, &required),
                 oracle::kOk, "prefix exact maximum probe");
    state.expect(required == boundary[1] + oracle::widthFor(
                     static_cast<std::int32_t>(boundary[0])), "prefix exact maximum");
    required = kSentinel;
    state.status(writeLengthPrefixedBytes(&core, input.data(), boundary[2],
                                          static_cast<std::int32_t>(boundary[0]),
                                          oracle::kLittleEndian, nullptr, 0, &required),
                 oracle::kInvalidArg, "prefix maximum plus one");
    state.expect(required == kSentinel, "prefix overflow keeps required");
  }
  for (const auto lengthType : std::array<std::int32_t, 2>{
           oracle::kUInt32, oracle::kUInt64}) {
    const auto width = oracle::widthFor(lengthType);
    const auto atCap = UINT64_C(0xffffffff) - width;
    required = kSentinel;
    state.status(writeLengthPrefixedBytes(&core, input.data(), atCap, lengthType,
                                          oracle::kLittleEndian, nullptr, 0, &required),
                 oracle::kOk, "policy exact cap probe");
    state.expect(required == UINT32_MAX, "policy exact cap length");
    required = kSentinel;
    state.status(writeLengthPrefixedBytes(&core, input.data(), atCap + 1U, lengthType,
                                          oracle::kLittleEndian, nullptr, 0, &required),
                 oracle::kResourceExhausted, "policy cap plus one");
    state.expect(required == kSentinel, "policy cap rejection atomic");

    encodeLength(input.data(), atCap, lengthType, oracle::kLittleEndian);
    first = second = third = kSentinel;
    state.status(inspectLengthPrefixedBytes(&core, input.data(), UINT32_MAX, 0,
                                            lengthType, oracle::kLittleEndian,
                                            &first, &second, &third),
                 oracle::kOk, "inspect exact policy cap");
    state.expect(first == width && second == atCap && third == UINT32_MAX,
                 "inspect exact policy outputs");
    required = kSentinel;
    state.status(readLengthPrefixedBytes(&core, input.data(), UINT32_MAX, 0,
                                         lengthType, oracle::kLittleEndian,
                                         nullptr, 0, &required),
                 oracle::kOk, "read exact policy cap probe");
    state.expect(required == atCap, "read exact policy cap length");
  }
}

void runTwoPhaseAndOverlapCases(TestState& state, BinaryCore& core) {
  std::array<std::uint8_t, 16> frame{};
  frame[0] = 3;
  frame[1] = 0x11;
  frame[2] = 0x22;
  frame[3] = 0x33;
  std::uint64_t required = kSentinel;

  std::array<std::uint8_t, 2> numericOutput{{0x81, 0x82}};
  state.status(writeNumeric(&core, oracle::kUInt32, 1, oracle::kLittleEndian,
                            numericOutput.data(), numericOutput.size(), &required),
               oracle::kBufferTooSmall, "numeric B2S");
  state.expect(required == 4 && numericOutput == std::array<std::uint8_t, 2>{{0x81, 0x82}},
               "numeric B2S is atomic");
  required = kSentinel;
  state.status(writeNumeric(&core, oracle::kUInt8, 1, oracle::kLittleEndian,
                            nullptr, 1, &required),
               oracle::kNullPtr, "numeric null output with capacity");
  state.expect(required == kSentinel, "numeric null output keeps required");

  state.status(readLengthPrefixedBytes(&core, frame.data(), 4, 0, oracle::kUInt8,
                                       oracle::kLittleEndian, nullptr, 0, &required),
               oracle::kOk, "read bytes probe is success");
  state.expect(required == 3, "read bytes probe exact length");
  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, frame.data() + 1, 3,
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        nullptr, 0, &required),
               oracle::kOk, "write bytes probe is success");
  state.expect(required == 4, "write bytes probe exact length");

  std::array<std::uint8_t, 3> shortOutput{{0x71, 0x72, 0x73}};
  required = kSentinel;
  state.status(readLengthPrefixedBytes(&core, frame.data(), 4, 0, oracle::kUInt8,
                                       oracle::kLittleEndian, shortOutput.data(), 2,
                                       &required),
               oracle::kBufferTooSmall, "read bytes short capacity");
  state.expect(required == 3, "read bytes short reports exact length");
  state.expect(shortOutput == std::array<std::uint8_t, 3>{{0x71, 0x72, 0x73}},
               "read bytes short does not write");
  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, frame.data() + 1, 3,
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        shortOutput.data(), 3, &required),
               oracle::kBufferTooSmall, "write bytes short capacity");
  state.expect(required == 4, "write bytes short reports exact length");
  state.expect(shortOutput == std::array<std::uint8_t, 3>{{0x71, 0x72, 0x73}},
               "write bytes short does not write");

  const auto beforeOverlapB2s = frame;
  required = kSentinel;
  state.status(readLengthPrefixedBytes(&core, frame.data(), 4, 0, oracle::kUInt8,
                                       oracle::kLittleEndian, frame.data() + 1, 2,
                                       &required),
               oracle::kBufferTooSmall, "read overlap is irrelevant before copy");
  state.expect(required == 3 && frame == beforeOverlapB2s,
               "read overlap B2S is atomic");
  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, frame.data() + 1, 3,
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        frame.data(), 3, &required),
               oracle::kBufferTooSmall, "write overlap is irrelevant before copy");
  state.expect(required == 4 && frame == beforeOverlapB2s,
               "write overlap B2S is atomic");

  required = kSentinel;
  state.status(readLengthPrefixedBytes(&core, frame.data(), 4, 0, oracle::kUInt8,
                                       oracle::kLittleEndian, nullptr, 3, &required),
               oracle::kNullPtr, "read bytes null output with capacity");
  state.expect(required == kSentinel, "null read output keeps required");
  state.status(writeLengthPrefixedBytes(&core, frame.data() + 1, 3,
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        nullptr, 4, &required),
               oracle::kNullPtr, "write bytes null output with capacity");
  state.expect(required == kSentinel, "null write output keeps required");

  std::uint64_t first = kSentinel;
  std::uint64_t second = kSentinel;
  std::uint64_t third = kSentinel;
  state.status(inspectLengthPrefixedBytes(&core, nullptr, 0, 0, oracle::kUInt8,
                                          oracle::kLittleEndian, &first, &second, &third),
               oracle::kInvalidArg, "empty null input reaches prefix bounds");
  state.status(readLengthPrefixedBytes(&core, nullptr, 0, 0, oracle::kUInt8,
                                       oracle::kLittleEndian, nullptr, 0, &required),
               oracle::kInvalidArg, "empty null input read reaches bounds");
  state.expect(first == kSentinel && second == kSentinel && third == kSentinel &&
                   required == kSentinel, "empty null input bounds are atomic");

  std::array<std::uint8_t, 1> emptyFrame{{0}};
  required = kSentinel;
  state.status(readLengthPrefixedBytes(&core, emptyFrame.data(), 1, 0,
                                       oracle::kUInt8, oracle::kLittleEndian,
                                       nullptr, 0, &required),
               oracle::kOk, "empty read probe");
  state.expect(required == 0, "empty read required zero");
  std::uint8_t emptyOutput = 0xcc;
  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, nullptr, 0, oracle::kUInt8,
                                        oracle::kLittleEndian, &emptyOutput, 1,
                                        &required),
               oracle::kOk, "empty write accepts null input");
  state.expect(required == 1 && emptyOutput == 0, "empty write emits prefix");

  const auto verifyRejectedOverlap = [&](std::uint8_t* output, std::uint64_t capacity,
                                         const char* label) {
    const auto before = frame;
    std::uint64_t localRequired = kSentinel;
    state.status(readLengthPrefixedBytes(&core, frame.data(), 4, 0,
                                         oracle::kUInt8, oracle::kLittleEndian,
                                         output, capacity, &localRequired),
                 oracle::kInvalidArg, label);
    state.expect(localRequired == kSentinel, "overlap rejection keeps required");
    state.expect(frame == before, "overlap rejection keeps storage");
  };
  verifyRejectedOverlap(frame.data() + 1, 3, "read exact overlap rejected");
  verifyRejectedOverlap(frame.data(), 3, "read partial overlap before rejected");
  verifyRejectedOverlap(frame.data() + 2, 3, "read partial overlap after rejected");
  std::array<std::uint8_t, 8> readBefore{{0, 0, 3, 0x11, 0x22, 0x33, 0, 0}};
  const auto readBeforeSnapshot = readBefore;
  required = kSentinel;
  state.status(readLengthPrefixedBytes(&core, readBefore.data() + 2, 4, 0,
                                       oracle::kUInt8, oracle::kLittleEndian,
                                       readBefore.data(), 3, &required),
               oracle::kInvalidArg, "read output-before-input overlap rejected");
  state.expect(required == kSentinel && readBefore == readBeforeSnapshot,
               "read output-before-input overlap atomic");

  std::array<std::uint8_t, 8> adjacentRead{{3, 0x11, 0x22, 0x33, 0, 0, 0, 0}};
  required = kSentinel;
  state.status(readLengthPrefixedBytes(&core, adjacentRead.data(), 4, 0,
                                       oracle::kUInt8, oracle::kLittleEndian,
                                       adjacentRead.data() + 4, 3, &required),
               oracle::kOk, "read adjacent interval accepted");
  state.expect(required == 3 && adjacentRead[4] == 0x11 &&
                   adjacentRead[6] == 0x33,
               "read adjacent copy");

  const auto verifyWriteOverlap = [&](std::uint8_t* output, const char* label) {
    std::array<std::uint8_t, 8> storage{{0x11, 0x22, 0x33, 0, 0, 0, 0, 0}};
    const auto before = storage;
    std::uint64_t localRequired = kSentinel;
    const auto offset = static_cast<std::size_t>(output - frame.data());
    auto* mappedOutput = storage.data() + offset;
    state.status(writeLengthPrefixedBytes(&core, storage.data(), 3,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          mappedOutput, 4, &localRequired),
                 oracle::kInvalidArg, label);
    state.expect(localRequired == kSentinel, "write overlap keeps required");
    state.expect(storage == before, "write overlap keeps storage");
  };
  verifyWriteOverlap(frame.data(), "write exact overlap rejected");
  verifyWriteOverlap(frame.data() + 1, "write partial overlap after rejected");
  std::array<std::uint8_t, 8> writeBefore{{0, 0, 0x11, 0x22, 0x33, 0, 0, 0}};
  const auto writeBeforeSnapshot = writeBefore;
  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, writeBefore.data() + 2, 3,
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        writeBefore.data(), 4, &required),
               oracle::kInvalidArg, "write output-before-input overlap rejected");
  state.expect(required == kSentinel && writeBefore == writeBeforeSnapshot,
               "write output-before-input overlap atomic");

  std::array<std::uint8_t, 8> adjacentWrite{{0x11, 0x22, 0x33, 0, 0, 0, 0, 0}};
  required = kSentinel;
  state.status(writeLengthPrefixedBytes(&core, adjacentWrite.data(), 3,
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        adjacentWrite.data() + 3, 4, &required),
               oracle::kOk, "write adjacent interval accepted");
  state.expect(required == 4 && adjacentWrite[3] == 3 &&
                   adjacentWrite[4] == 0x11 && adjacentWrite[6] == 0x33,
               "write adjacent frame");
}

void runAddressAndBorrowCases(TestState& state, BinaryCore& core) {
  const auto nearEnd = reinterpret_cast<const std::uint8_t*>(
      std::numeric_limits<std::uintptr_t>::max() - 1U);
  std::uint64_t payload = kSentinel;
  std::uint64_t next = kSentinel;
  state.status(readNumeric(&core, nearEnd, 8, 0, oracle::kUInt64,
                           oracle::kLittleEndian, &payload, &next),
               oracle::kResourceExhausted, "read address interval overflow");
  state.expect(payload == kSentinel && next == kSentinel,
               "read address rejection atomic");
  state.status(readNumeric(&core, nearEnd, 8, UINT64_MAX, oracle::kUInt64,
                           oracle::kLittleEndian, &payload, &next),
               oracle::kResourceExhausted, "representability precedes bounds");

  auto* nearOutput = reinterpret_cast<std::uint8_t*>(
      std::numeric_limits<std::uintptr_t>::max() - 1U);
  std::uint64_t required = kSentinel;
  state.status(writeNumeric(&core, oracle::kUInt64, 1, oracle::kLittleEndian,
                            nearOutput, 8, &required),
               oracle::kResourceExhausted, "write address interval overflow");
  state.expect(required == kSentinel, "write address rejection atomic");

  state.status(readNumeric(&core, nearEnd, 8, 0, 777, oracle::kLittleEndian,
                           &payload, &next),
               oracle::kInvalidArg, "invalid tag precedes address check");
  if constexpr (sizeof(std::size_t) < sizeof(std::uint64_t)) {
    const auto overSize = static_cast<std::uint64_t>(
                              std::numeric_limits<std::size_t>::max()) +
                          UINT64_C(1);
    state.status(writeLengthPrefixedBytes(&core, nearEnd, overSize,
                                          oracle::kUInt64, oracle::kLittleEndian,
                                          nullptr, 0, &required),
                 oracle::kResourceExhausted, "size_t conversion fail closed");
  } else {
    state.expect(true, "size_t covers uint64_t on this target");
  }

  const auto allocationBaseline = allocation_probe::count;
  std::array<std::uint8_t, 8> output{};
  required = kSentinel;
  state.status(writeNumeric(&core, oracle::kUInt64, UINT64_C(0x1234),
                            oracle::kLittleEndian, output.data(), output.size(),
                            &required),
               oracle::kOk, "allocation probe operation succeeds");
  state.expect(allocation_probe::count == allocationBaseline,
               "binary core performs no C++ allocation");
}

void runNullAndAtomicityCases(TestState& state, BinaryCore& core) {
  std::array<std::uint8_t, 8> input{};
  std::array<std::uint8_t, 8> output{};
  std::uint64_t first = kSentinel;
  std::uint64_t second = kSentinel;
  std::uint64_t third = kSentinel;

  state.status(readNumeric(nullptr, input.data(), input.size(), 0, oracle::kUInt8,
                           oracle::kLittleEndian, &first, &second),
               oracle::kNotInitialized, "read numeric null context");
  state.status(writeNumeric(nullptr, oracle::kUInt8, 1, oracle::kLittleEndian,
                            output.data(), 1, &first),
               oracle::kNotInitialized, "write numeric null context");
  state.status(inspectLengthPrefixedBytes(nullptr, input.data(), input.size(), 0,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          &first, &second, &third),
               oracle::kNotInitialized, "inspect null context");
  state.status(readLengthPrefixedBytes(nullptr, input.data(), input.size(), 0,
                                       oracle::kUInt8, oracle::kLittleEndian,
                                       output.data(), output.size(), &first),
               oracle::kNotInitialized, "read bytes null context");
  state.status(writeLengthPrefixedBytes(nullptr, input.data(), input.size(),
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        output.data(), output.size(), &first),
               oracle::kNotInitialized, "write bytes null context");
  state.expect(first == kSentinel && second == kSentinel && third == kSentinel,
               "null context leaves outputs untouched");

  state.status(readNumeric(&core, input.data(), input.size(), 0, oracle::kUInt8,
                           oracle::kLittleEndian, nullptr, &second),
               oracle::kNullPtr, "read numeric null payload output");
  state.status(readNumeric(&core, nullptr, 1, 0, 777, oracle::kLittleEndian,
                           nullptr, &second),
               oracle::kNullPtr, "explicit out null precedes input and tag");
  state.status(readNumeric(&core, input.data(), input.size(), 0, oracle::kUInt8,
                           oracle::kLittleEndian, &first, nullptr),
               oracle::kNullPtr, "read numeric null next output");
  state.status(inspectLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          nullptr, &second, &third),
               oracle::kNullPtr, "inspect null payload offset output");
  state.status(inspectLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          &first, nullptr, &third),
               oracle::kNullPtr, "inspect null payload length output");
  state.status(inspectLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          &first, &second, nullptr),
               oracle::kNullPtr, "inspect null next output");
  state.status(inspectLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          nullptr, nullptr, nullptr),
               oracle::kNullPtr, "inspect all outputs null");
  state.expect(first == kSentinel && second == kSentinel && third == kSentinel,
               "null explicit outputs are atomic");

  state.status(writeNumeric(&core, oracle::kUInt8, 1, oracle::kLittleEndian,
                            output.data(), 1, nullptr),
               oracle::kNullPtr, "numeric write null required output");
  state.status(readLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                       oracle::kUInt8, oracle::kLittleEndian,
                                       output.data(), output.size(), nullptr),
               oracle::kNullPtr, "read bytes null required output");
  state.status(writeLengthPrefixedBytes(&core, input.data(), input.size(),
                                        oracle::kUInt8, oracle::kLittleEndian,
                                        output.data(), output.size(), nullptr),
               oracle::kNullPtr, "write bytes null required output");
  state.status(readNumeric(&core, nullptr, 1, 0, oracle::kUInt8,
                           oracle::kLittleEndian, &first, &second),
               oracle::kNullPtr, "read numeric null input");
  state.status(readNumeric(&core, nullptr, 1, 0, 777, oracle::kLittleEndian,
                           &first, &second),
               oracle::kNullPtr, "input shape precedes invalid tag");
  state.status(writeNumeric(&core, 777, 1, oracle::kLittleEndian, nullptr, 1,
                            &first),
               oracle::kNullPtr, "output shape precedes invalid tag");
  state.status(readNumeric(nullptr, nullptr, 1, 0, oracle::kUInt8,
                           oracle::kLittleEndian, nullptr, nullptr),
               oracle::kNotInitialized, "context error has priority");
  state.status(inspectLengthPrefixedBytes(&core, nullptr, 1, 0, oracle::kUInt8,
                                          oracle::kLittleEndian, &first, &second,
                                          &third),
               oracle::kNullPtr, "inspect null input");
  state.status(writeLengthPrefixedBytes(&core, nullptr, 1, oracle::kUInt8,
                                        oracle::kLittleEndian, output.data(),
                                        output.size(), &first),
               oracle::kNullPtr, "write bytes null nonempty input");
  state.status(readLengthPrefixedBytes(&core, input.data(), input.size(), 0,
                                       oracle::kUInt8, oracle::kLittleEndian,
                                       nullptr, 1, &first),
               oracle::kNullPtr, "read bytes null output positive capacity");
  state.expect(first == kSentinel && second == kSentinel && third == kSentinel,
               "null failures keep sentinels");
}

#if defined(OFSL_BINARY_CORE_TEST_HOOKS)
void runHookInjectionCases(TestState& state, BinaryCore& core) {
  constexpr std::int32_t kFailureNone = 0;
  constexpr std::int32_t kFailureInternal = 1;
  constexpr std::int32_t kFailurePostcondition = 2;
  std::array<std::uint8_t, 4> frame{{2, 0x41, 0x42, 0}};
  std::uint64_t first = kSentinel;
  std::uint64_t second = kSentinel;
  std::uint64_t third = kSentinel;

  ofsl::binary::test::setFailureMode(kFailureNone);
  ofsl::binary::test::resetOutputCommitCount();
  state.status(inspectLengthPrefixedBytes(&core, frame.data(), 3, 0,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          &first, &second, &third),
               oracle::kOk, "hook baseline inspect");
  state.expect(first == 1 && second == 2 && third == 3,
               "hook baseline outputs");
  state.expect(ofsl::binary::test::outputCommitCount() == 1,
               "hook baseline commits once");

  const auto expectBytesFailure = [&](auto invoke, const char* label) {
    std::array<std::uint8_t, 8> output{};
    output.fill(0xa6);
    const auto before = output;
    std::uint64_t required = kSentinel;
    ofsl::binary::test::resetOutputCommitCount();
    state.status(invoke(output.data(), &required), oracle::kInternal, label);
    state.expect(output == before && required == kSentinel,
                 "injected bytes failure is atomic");
    state.expect(ofsl::binary::test::outputCommitCount() == 0,
                 "injected bytes failure has no commit");
  };

  for (const auto mode : std::array<std::int32_t, 2>{kFailureInternal,
                                                     kFailurePostcondition}) {
    first = second = third = kSentinel;
    ofsl::binary::test::setFailureMode(mode);
    ofsl::binary::test::resetOutputCommitCount();
    state.status(inspectLengthPrefixedBytes(&core, frame.data(), 3, 0,
                                            oracle::kUInt8, oracle::kLittleEndian,
                                            &first, &second, &third),
                 oracle::kInternal, "injected inspect failure");
    state.expect(first == kSentinel && second == kSentinel && third == kSentinel,
                 "injected inspect failure is atomic");
    state.expect(ofsl::binary::test::outputCommitCount() == 0,
                 "injected inspect failure has no commit");

    std::uint64_t payload = kSentinel;
    std::uint64_t next = kSentinel;
    ofsl::binary::test::resetOutputCommitCount();
    state.status(readNumeric(&core, frame.data(), frame.size(), 0,
                             oracle::kUInt8, oracle::kLittleEndian,
                             &payload, &next),
                 oracle::kInternal, "injected numeric failure");
    state.expect(payload == kSentinel && next == kSentinel,
                 "injected numeric failure is atomic");
    state.expect(ofsl::binary::test::outputCommitCount() == 0,
                 "injected numeric failure has no commit");

    expectBytesFailure(
        [&](std::uint8_t* output, std::uint64_t* required) {
          return writeNumeric(&core, oracle::kUInt8, 1, oracle::kLittleEndian,
                              output, 1, required);
        }, "injected writeNumeric failure");
    expectBytesFailure(
        [&](std::uint8_t* output, std::uint64_t* required) {
          return readLengthPrefixedBytes(&core, frame.data(), 3, 0,
                                         oracle::kUInt8, oracle::kLittleEndian,
                                         output, 2, required);
        }, "injected readLength failure");
    expectBytesFailure(
        [&](std::uint8_t* output, std::uint64_t* required) {
          return writeLengthPrefixedBytes(&core, frame.data() + 1, 2,
                                          oracle::kUInt8, oracle::kLittleEndian,
                                          output, 3, required);
        }, "injected writeLength failure");
  }
  ofsl::binary::test::setFailureMode(kFailureNone);
  state.expect(state.checks >= kMinimumHookChecks, "hook check minimum");
}
#endif

}  // namespace

int main() {
  TestState state;
  BinaryCore core{};

#if defined(OFSL_BINARY_CORE_TEST_HOOKS)
  runHookInjectionCases(state, core);
  std::printf("BINARY_CORE_HOOK_NATIVE checks=%llu failures=%llu\n",
              static_cast<unsigned long long>(state.checks),
              static_cast<unsigned long long>(state.failures));
#else
  const auto allocationBaseline = allocation_probe::count;
  (void)kFixtureIdentity;
  runSection(state, kMinimumNumericChecks, "numeric section minimum", [&] {
    runNumericMatrix(state, core);
    runNumericNegativeCases(state, core);
  });
  runSection(state, kMinimumFramingChecks, "framing section minimum", [&] {
    runFramingMatrix(state, core);
    runFramingNegativeCases(state, core);
  });
  runSection(state, kMinimumTwoPhaseChecks, "two-phase section minimum", [&] {
    runTwoPhaseAndOverlapCases(state, core);
  });
  runSection(state, kMinimumAddressChecks, "address section minimum", [&] {
    runAddressAndBorrowCases(state, core);
  });
  runSection(state, kMinimumNullChecks, "null section minimum", [&] {
    runNullAndAtomicityCases(state, core);
  });
  state.expect(state.checks >= kMinimumNormalChecks, "normal check minimum");
  const auto allocationDelta = allocation_probe::count - allocationBaseline;
  std::printf("BINARY_CORE_NORMAL_NATIVE checks=%llu failures=%llu allocations=%llu\n",
              static_cast<unsigned long long>(state.checks),
              static_cast<unsigned long long>(state.failures),
              static_cast<unsigned long long>(allocationDelta));
#endif
  return state.failures == 0 ? 0 : 1;
}

#endif

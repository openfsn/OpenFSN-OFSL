#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "cpp/core/binary/binary_core.h"
#include "tests/ofstd/native/binary_core_oracle.h"

namespace allocation_probe {
inline std::uint64_t count = 0;
}

void* operator new(std::size_t size) {
  ++allocation_probe::count;
  if (void* pointer = std::malloc(size); pointer != nullptr) return pointer;
  std::abort();
}

void* operator new[](std::size_t size) {
  ++allocation_probe::count;
  if (void* pointer = std::malloc(size); pointer != nullptr) return pointer;
  std::abort();
}

void operator delete(void* pointer) noexcept { std::free(pointer); }
void operator delete[](void* pointer) noexcept { std::free(pointer); }
void operator delete(void* pointer, std::size_t) noexcept { std::free(pointer); }
void operator delete[](void* pointer, std::size_t) noexcept { std::free(pointer); }

#if defined(OFSL_BINARY_CORE_TEST_HOOKS)
namespace ofsl::binary::test {
void setFailureMode(std::int32_t mode) noexcept;
void resetOutputCommitCount() noexcept;
std::uint64_t outputCommitCount() noexcept;
}  // namespace ofsl::binary::test
#endif

namespace binary_test {

constexpr std::uint64_t kSentinel = UINT64_C(0xfeedfacecafebeef);

struct TestState {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;

  void expect(bool condition, const char* label) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "FAIL %s\n", label);
    }
  }

  void status(std::int32_t actual, std::int32_t expected, const char* label) {
    expect(actual == expected, label);
  }
};

inline bool equalBytes(const std::uint8_t* left, const std::uint8_t* right,
                       std::size_t length) {
  return std::memcmp(left, right, length) == 0;
}

inline void verifyNumericCase(TestState& state, ofsl::binary::BinaryCore& core,
                              const oracle::NumericCase& value,
                              std::int32_t order) {
  const auto expected = oracle::wire(value.payload, value.width, order);
  std::array<std::uint8_t, 12> input{};
  input[0] = 0x51;
  std::memcpy(input.data() + 1, expected.data(), value.width);
  input[static_cast<std::size_t>(value.width) + 1U] = 0xa7;
  std::uint64_t payload = kSentinel;
  std::uint64_t next = kSentinel;
  state.status(ofsl::binary::readNumeric(&core, input.data(), value.width + 2U, 1,
                                         value.type, order, &payload, &next),
               oracle::kOk, "numeric");
  state.expect(payload == value.payload, "numeric");
  state.expect(next == static_cast<std::uint64_t>(value.width) + 1U, "numeric");
  state.expect(input[0] == 0x51 && input[value.width + 1U] == 0xa7, "numeric");
  std::uint64_t required = kSentinel;
  state.status(ofsl::binary::writeNumeric(&core, value.type, value.payload, order,
                                          nullptr, 0, &required),
               oracle::kOk, "numeric");
  state.expect(required == value.width, "numeric");
  std::array<std::uint8_t, 10> output{};
  output.fill(0xcc);
  required = kSentinel;
  state.status(ofsl::binary::writeNumeric(&core, value.type, value.payload, order,
                                          output.data() + 1, value.width, &required),
               oracle::kOk, "numeric");
  state.expect(required == value.width, "numeric");
  state.expect(equalBytes(output.data() + 1, expected.data(), value.width), "numeric");
  state.expect(output[0] == 0xcc && output[value.width + 1U] == 0xcc, "numeric");
}

template <typename Action>
void runSection(TestState& state, std::uint64_t minimum, const char* label,
                Action action) {
  const auto before = state.checks;
  action();
  state.expect(state.checks - before >= minimum, label);
}

template <std::size_t N>
void runFloatBoundarySet(TestState& state, ofsl::binary::BinaryCore& core,
                         const std::array<std::uint64_t, N>& values,
                         std::int32_t type) {
  const auto width = oracle::widthFor(type);
  for (const auto value : values) {
    for (const auto order : oracle::kOrders) {
      const auto expected = oracle::wire(value, width, order);
      std::array<std::uint8_t, 8> output{};
      std::uint64_t required = kSentinel;
      state.status(ofsl::binary::writeNumeric(&core, type, value, order, output.data(),
                                              width, &required),
                   oracle::kOk, "float");
      state.expect(required == width, "float");
      state.expect(equalBytes(output.data(), expected.data(), width), "float");
      std::uint64_t decoded = kSentinel;
      std::uint64_t next = kSentinel;
      state.status(ofsl::binary::readNumeric(&core, output.data(), width, 0, type,
                                             order, &decoded, &next),
                   oracle::kOk, "float");
      state.expect(decoded == value, "float");
      state.expect(next == width, "float");
    }
  }
}

inline void expectWriteFailure(TestState& state, ofsl::binary::BinaryCore& core,
                               std::int32_t type, std::uint64_t payload,
                               std::int32_t order, std::int32_t expectedStatus,
                               const char* label) {
  std::array<std::uint8_t, 8> output{};
  output.fill(0x5a);
  const auto before = output;
  std::uint64_t required = kSentinel;
  state.status(ofsl::binary::writeNumeric(&core, type, payload, order, output.data(),
                                          output.size(), &required),
               expectedStatus, label);
  state.expect(required == kSentinel, "numeric failure");
  state.expect(output == before, "numeric failure");
}

inline void runIntegerBoundarySet(TestState& state, ofsl::binary::BinaryCore& core) {
  for (const auto& boundary : oracle::kIntegerBoundaries) {
    const auto width = oracle::widthFor(boundary.type);
    for (const auto value : std::array<std::uint64_t, 3>{
             boundary.zero, boundary.minimum, boundary.maximum}) {
      for (const auto order : oracle::kOrders) {
        std::array<std::uint8_t, 8> output{};
        std::uint64_t required = kSentinel;
        state.status(ofsl::binary::writeNumeric(&core, boundary.type, value, order,
                                                output.data(), width, &required),
                     oracle::kOk, "integer boundary");
        state.expect(required == width, "integer boundary");
        std::uint64_t decoded = kSentinel;
        std::uint64_t next = kSentinel;
        state.status(ofsl::binary::readNumeric(&core, output.data(), width, 0,
                                               boundary.type, order, &decoded, &next),
                     oracle::kOk, "integer boundary");
        state.expect(decoded == value && next == width, "integer boundary");
      }
    }
    if (width < 8) {
      expectWriteFailure(state, core, boundary.type, boundary.dirty,
                         oracle::kLittleEndian, oracle::kInvalidArg,
                         "dirty narrow integer");
    }
  }
}

inline void encodeLength(std::uint8_t* target, std::uint64_t length,
                         std::int32_t lengthType, std::int32_t order) {
  const auto width = oracle::widthFor(lengthType);
  const auto encoded = oracle::wire(length, width, order);
  std::memcpy(target, encoded.data(), width);
}

inline void verifyFramingCase(TestState& state, ofsl::binary::BinaryCore& core,
                              std::int32_t lengthType, std::int32_t order,
                              std::uint64_t payloadSize) {
  constexpr std::array<std::uint8_t, 3> payload{{0x10, 0x20, 0x30}};
  const auto width = oracle::widthFor(lengthType);
  std::array<std::uint8_t, 16> frame{};
  frame[0] = 0x91;
  encodeLength(frame.data() + 1, payloadSize, lengthType, order);
  std::memcpy(frame.data() + 1 + width, payload.data(),
              static_cast<std::size_t>(payloadSize));
  frame[1 + width + payloadSize] = 0xe2;
  const auto frameLength = width + payloadSize + 2U;
  std::uint64_t payloadOffset = kSentinel;
  std::uint64_t payloadLength = kSentinel;
  std::uint64_t nextOffset = kSentinel;
  state.status(ofsl::binary::inspectLengthPrefixedBytes(
                   &core, frame.data(), frameLength, 1, lengthType, order,
                   &payloadOffset, &payloadLength, &nextOffset),
               oracle::kOk, "framing");
  state.expect(payloadOffset == width + 1U && payloadLength == payloadSize &&
                   nextOffset == width + payloadSize + 1U,
               "framing");
  std::uint64_t required = kSentinel;
  state.status(ofsl::binary::readLengthPrefixedBytes(
                   &core, frame.data(), frameLength, 1, lengthType, order,
                   nullptr, 0, &required),
               oracle::kOk, "framing");
  state.expect(required == payloadSize, "framing");
  std::array<std::uint8_t, 5> copied{};
  copied.fill(0xa5);
  state.status(ofsl::binary::readLengthPrefixedBytes(
                   &core, frame.data(), frameLength, 1, lengthType, order,
                   copied.data() + 1, payloadSize, &required),
               oracle::kOk, "framing");
  state.expect(equalBytes(copied.data() + 1, payload.data(),
                          static_cast<std::size_t>(payloadSize)),
               "framing");
  state.expect(copied[0] == 0xa5 && copied[4] == 0xa5, "framing");
  required = kSentinel;
  state.status(ofsl::binary::writeLengthPrefixedBytes(
                   &core, payload.data(), payloadSize, lengthType, order,
                   nullptr, 0, &required),
               oracle::kOk, "framing");
  state.expect(required == width + payloadSize, "framing");
  std::array<std::uint8_t, 13> output{};
  output.fill(0x66);
  state.status(ofsl::binary::writeLengthPrefixedBytes(
                   &core, payload.data(), payloadSize, lengthType, order,
                   output.data() + 1, required, &required),
               oracle::kOk, "framing");
  const auto expectedPrefix = oracle::wire(payloadSize, width, order);
  state.expect(equalBytes(output.data() + 1, expectedPrefix.data(), width), "framing");
  state.expect(equalBytes(output.data() + 1 + width, payload.data(),
                          static_cast<std::size_t>(payloadSize)),
               "framing");
  state.expect(output[0] == 0x66 && output[width + payloadSize + 1U] == 0x66,
               "framing");
}

inline void verifyInvalidLengthType(TestState& state, ofsl::binary::BinaryCore& core,
                                    const std::uint8_t* input,
                                    std::int32_t lengthType) {
  std::uint64_t first = kSentinel;
  std::uint64_t second = kSentinel;
  std::uint64_t third = kSentinel;
  state.status(ofsl::binary::inspectLengthPrefixedBytes(
                   &core, input, 8, 0, lengthType, oracle::kLittleEndian,
                   &first, &second, &third),
               oracle::kInvalidArg, "invalid length type");
  state.expect(first == kSentinel && second == kSentinel && third == kSentinel,
               "invalid length type inspect atomic");
  std::uint64_t required = kSentinel;
  state.status(ofsl::binary::readLengthPrefixedBytes(
                   &core, input, 8, 0, lengthType, oracle::kLittleEndian,
                   nullptr, 0, &required),
               oracle::kInvalidArg, "invalid length type read");
  state.expect(required == kSentinel, "invalid length type read atomic");
  state.status(ofsl::binary::writeLengthPrefixedBytes(
                   &core, input, 1, lengthType, oracle::kLittleEndian,
                   nullptr, 0, &required),
               oracle::kInvalidArg, "invalid length type write");
  state.expect(required == kSentinel, "invalid length type write atomic");
}

}  // namespace binary_test

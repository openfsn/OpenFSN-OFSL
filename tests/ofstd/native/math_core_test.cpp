#include <array>
#include <cfloat>
#include <cfenv>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <string_view>

#if defined(__FAST_MATH__)
#error 受管Math Core测试禁止fast-math
#endif

static_assert(sizeof(float) == 4);
static_assert(sizeof(double) == 8);
static_assert(std::numeric_limits<float>::radix == 2);
static_assert(std::numeric_limits<double>::radix == 2);
static_assert(std::numeric_limits<float>::digits == 24);
static_assert(std::numeric_limits<double>::digits == 53);
static_assert(std::numeric_limits<float>::min_exponent == -125);
static_assert(std::numeric_limits<float>::max_exponent == 128);
static_assert(std::numeric_limits<double>::min_exponent == -1021);
static_assert(std::numeric_limits<double>::max_exponent == 1024);
static_assert(std::numeric_limits<float>::is_iec559);
static_assert(std::numeric_limits<double>::is_iec559);
static_assert(std::numeric_limits<float>::has_denorm == std::denorm_present);
static_assert(std::numeric_limits<double>::has_denorm == std::denorm_present);
static_assert(FLT_EVAL_METHOD == 0);

#if defined(__clang__)
#pragma STDC FENV_ACCESS ON
#pragma clang fp contract(off)
#elif defined(_MSC_VER)
#pragma fenv_access(on)
#pragma fp_contract(off)
#elif defined(__GNUC__)
#pragma STDC FENV_ACCESS ON
#endif

#if defined(OFSL_MATH_HARNESS_PROBE)

namespace {

struct ProbeState {
  std::uint32_t checks = 0;
  std::uint32_t failures = 0;
};

constexpr std::array<std::uint64_t, 4> kProbeRawKeys = {
    0x3fb504f3ULL,
    0x3ff6a09e667f3bcdULL,
    0x1a3504f3ULL,
    0x1e60000000000000ULL,
};

bool probeExpect(ProbeState& state, bool condition) {
  ++state.checks;
  if (!condition) ++state.failures;
  return condition;
}

}  // namespace

int main() {
  ProbeState state{};
  const auto knownPassDetected = probeExpect(state, true);
  const auto knownFailureDetected = !probeExpect(state, false);
  const auto rawConstantsValid = probeExpect(state,
      kProbeRawKeys.size() == 4
      && kProbeRawKeys[0] == 0x3fb504f3ULL
      && kProbeRawKeys[1] == 0x3ff6a09e667f3bcdULL
      && kProbeRawKeys[2] == 0x1a3504f3ULL
      && kProbeRawKeys[3] == 0x1e60000000000000ULL);
  const auto accountingValid = probeExpect(state, state.checks == 3 && state.failures == 1);
  const auto passed = knownPassDetected && knownFailureDetected && rawConstantsValid && accountingValid
      && state.checks == 4 && state.failures == 1;
  std::printf("MATH_CORE_HARNESS_PROBE checks=%u failures=%u\n", state.checks, passed ? 0U : 1U);
  return passed ? 0 : 1;
}

#else

#include "cpp/core/math/math_core.h"

#if defined(OFSL_MATH_CORE_TEST_HOOKS)
namespace ofsl::math::test {

void resetOutputCommitCount() noexcept;
std::uint32_t outputCommitCount() noexcept;
void setFailureMode(std::int32_t mode) noexcept;

}  // namespace ofsl::math::test
#endif

namespace {

constexpr std::string_view kReferenceRevision = "SPEC-OFSTD-Math@1.2 / raw-oracle-v1";
constexpr std::int32_t kOk = 0;
constexpr std::int32_t kNullPtr = -1;
constexpr std::int32_t kInvalidArg = -2;
constexpr std::int32_t kNotInitialized = -4;
constexpr std::int32_t kInternal = -999;
constexpr std::int32_t kFloat32 = 1;
constexpr std::int32_t kFloat64 = 2;
constexpr std::int32_t kFloor = 1;
constexpr std::int32_t kCeiling = 2;
constexpr std::int32_t kTruncate = 3;
constexpr std::int32_t kNearestEven = 4;
constexpr std::int32_t kSquareRoot = 5;
constexpr std::int32_t kFailNone = 0;
constexpr std::int32_t kFailEstablish = 1;
constexpr std::int32_t kFailRestore = 2;
constexpr std::int32_t kFailPostcondition = 3;
constexpr std::uint64_t kSentinel = 0xd1ceba5e5a17c0deULL;

struct UnaryCase {
  const char* label;
  std::int32_t operation;
  std::int32_t type;
  std::uint64_t value;
  std::uint64_t expected;
};

constexpr auto kZeroCases = std::to_array<UnaryCase>({
    {"f32-floor-positive-zero", kFloor, kFloat32, 0x00000000ULL, 0x00000000ULL},
    {"f32-floor-negative-zero", kFloor, kFloat32, 0x80000000ULL, 0x80000000ULL},
    {"f32-ceiling-positive-zero", kCeiling, kFloat32, 0x00000000ULL, 0x00000000ULL},
    {"f32-ceiling-negative-zero", kCeiling, kFloat32, 0x80000000ULL, 0x80000000ULL},
    {"f32-truncate-positive-zero", kTruncate, kFloat32, 0x00000000ULL, 0x00000000ULL},
    {"f32-truncate-negative-zero", kTruncate, kFloat32, 0x80000000ULL, 0x80000000ULL},
    {"f32-nearest-even-positive-zero", kNearestEven, kFloat32, 0x00000000ULL, 0x00000000ULL},
    {"f32-nearest-even-negative-zero", kNearestEven, kFloat32, 0x80000000ULL, 0x80000000ULL},
    {"f32-sqrt-positive-zero", kSquareRoot, kFloat32, 0x00000000ULL, 0x00000000ULL},
    {"f32-sqrt-negative-zero", kSquareRoot, kFloat32, 0x80000000ULL, 0x80000000ULL},
    {"f64-floor-positive-zero", kFloor, kFloat64, 0x0000000000000000ULL, 0x0000000000000000ULL},
    {"f64-floor-negative-zero", kFloor, kFloat64, 0x8000000000000000ULL, 0x8000000000000000ULL},
    {"f64-ceiling-positive-zero", kCeiling, kFloat64, 0x0000000000000000ULL, 0x0000000000000000ULL},
    {"f64-ceiling-negative-zero", kCeiling, kFloat64, 0x8000000000000000ULL, 0x8000000000000000ULL},
    {"f64-truncate-positive-zero", kTruncate, kFloat64, 0x0000000000000000ULL, 0x0000000000000000ULL},
    {"f64-truncate-negative-zero", kTruncate, kFloat64, 0x8000000000000000ULL, 0x8000000000000000ULL},
    {"f64-nearest-even-positive-zero", kNearestEven, kFloat64, 0x0000000000000000ULL, 0x0000000000000000ULL},
    {"f64-nearest-even-negative-zero", kNearestEven, kFloat64, 0x8000000000000000ULL, 0x8000000000000000ULL},
    {"f64-sqrt-positive-zero", kSquareRoot, kFloat64, 0x0000000000000000ULL, 0x0000000000000000ULL},
    {"f64-sqrt-negative-zero", kSquareRoot, kFloat64, 0x8000000000000000ULL, 0x8000000000000000ULL},
});

constexpr auto kRawOracleCases = std::to_array<UnaryCase>({
    {"f32-floor-positive", kFloor, kFloat32, 0x3fe00000ULL, 0x3f800000ULL},
    {"f32-floor-negative", kFloor, kFloat32, 0xbfa00000ULL, 0xc0000000ULL},
    {"f32-floor-positive-subnormal", kFloor, kFloat32, 0x00000001ULL, 0x00000000ULL},
    {"f32-floor-negative-subnormal", kFloor, kFloat32, 0x80000001ULL, 0xbf800000ULL},
    {"f32-ceiling-positive", kCeiling, kFloat32, 0x3fa00000ULL, 0x40000000ULL},
    {"f32-ceiling-negative", kCeiling, kFloat32, 0xbfe00000ULL, 0xbf800000ULL},
    {"f32-ceiling-positive-subnormal", kCeiling, kFloat32, 0x00000001ULL, 0x3f800000ULL},
    {"f32-ceiling-negative-subnormal", kCeiling, kFloat32, 0x80000001ULL, 0x80000000ULL},
    {"f32-truncate-positive", kTruncate, kFloat32, 0x3fe00000ULL, 0x3f800000ULL},
    {"f32-truncate-negative", kTruncate, kFloat32, 0xbfe00000ULL, 0xbf800000ULL},
    {"f32-truncate-positive-subnormal", kTruncate, kFloat32, 0x00000001ULL, 0x00000000ULL},
    {"f32-truncate-negative-subnormal", kTruncate, kFloat32, 0x80000001ULL, 0x80000000ULL},
    {"f32-nearest-even-half-positive", kNearestEven, kFloat32, 0x3f000000ULL, 0x00000000ULL},
    {"f32-nearest-even-half-negative", kNearestEven, kFloat32, 0xbf000000ULL, 0x80000000ULL},
    {"f32-nearest-even-one-point-five", kNearestEven, kFloat32, 0x3fc00000ULL, 0x40000000ULL},
    {"f32-nearest-even-two-point-five", kNearestEven, kFloat32, 0x40200000ULL, 0x40000000ULL},
    {"f32-nearest-even-negative-one-point-five", kNearestEven, kFloat32, 0xbfc00000ULL, 0xc0000000ULL},
    {"f32-nearest-even-negative-two-point-five", kNearestEven, kFloat32, 0xc0200000ULL, 0xc0000000ULL},
    {"f32-sqrt-four", kSquareRoot, kFloat32, 0x40800000ULL, 0x40000000ULL},
    {"f32-sqrt-two", kSquareRoot, kFloat32, 0x40000000ULL, 0x3fb504f3ULL},
    {"f32-sqrt-min-subnormal", kSquareRoot, kFloat32, 0x00000001ULL, 0x1a3504f3ULL},
    {"f32-sqrt-maximum", kSquareRoot, kFloat32, 0x7f7fffffULL, 0x5f7fffffULL},
    {"f64-floor-positive", kFloor, kFloat64, 0x3ffc000000000000ULL, 0x3ff0000000000000ULL},
    {"f64-floor-negative", kFloor, kFloat64, 0xbff4000000000000ULL, 0xc000000000000000ULL},
    {"f64-floor-positive-subnormal", kFloor, kFloat64, 0x0000000000000001ULL, 0x0000000000000000ULL},
    {"f64-floor-negative-subnormal", kFloor, kFloat64, 0x8000000000000001ULL, 0xbff0000000000000ULL},
    {"f64-ceiling-positive", kCeiling, kFloat64, 0x3ff4000000000000ULL, 0x4000000000000000ULL},
    {"f64-ceiling-negative", kCeiling, kFloat64, 0xbffc000000000000ULL, 0xbff0000000000000ULL},
    {"f64-ceiling-positive-subnormal", kCeiling, kFloat64, 0x0000000000000001ULL, 0x3ff0000000000000ULL},
    {"f64-ceiling-negative-subnormal", kCeiling, kFloat64, 0x8000000000000001ULL, 0x8000000000000000ULL},
    {"f64-truncate-positive", kTruncate, kFloat64, 0x3ffc000000000000ULL, 0x3ff0000000000000ULL},
    {"f64-truncate-negative", kTruncate, kFloat64, 0xbffc000000000000ULL, 0xbff0000000000000ULL},
    {"f64-truncate-positive-subnormal", kTruncate, kFloat64, 0x0000000000000001ULL, 0x0000000000000000ULL},
    {"f64-truncate-negative-subnormal", kTruncate, kFloat64, 0x8000000000000001ULL, 0x8000000000000000ULL},
    {"f64-nearest-even-half-positive", kNearestEven, kFloat64, 0x3fe0000000000000ULL, 0x0000000000000000ULL},
    {"f64-nearest-even-half-negative", kNearestEven, kFloat64, 0xbfe0000000000000ULL, 0x8000000000000000ULL},
    {"f64-nearest-even-one-point-five", kNearestEven, kFloat64, 0x3ff8000000000000ULL, 0x4000000000000000ULL},
    {"f64-nearest-even-two-point-five", kNearestEven, kFloat64, 0x4004000000000000ULL, 0x4000000000000000ULL},
    {"f64-nearest-even-negative-one-point-five", kNearestEven, kFloat64, 0xbff8000000000000ULL, 0xc000000000000000ULL},
    {"f64-nearest-even-negative-two-point-five", kNearestEven, kFloat64, 0xc004000000000000ULL, 0xc000000000000000ULL},
    {"f64-sqrt-four", kSquareRoot, kFloat64, 0x4010000000000000ULL, 0x4000000000000000ULL},
    {"f64-sqrt-two", kSquareRoot, kFloat64, 0x4000000000000000ULL, 0x3ff6a09e667f3bcdULL},
    {"f64-sqrt-min-subnormal", kSquareRoot, kFloat64, 0x0000000000000001ULL, 0x1e60000000000000ULL},
    {"f64-sqrt-maximum", kSquareRoot, kFloat64, 0x7fefffffffffffffULL, 0x5fefffffffffffffULL},
});

static_assert(kZeroCases.size() == 20);
static_assert(kRawOracleCases.size() == 44);
static_assert(kRawOracleCases[19].expected == 0x3fb504f3ULL);
static_assert(kRawOracleCases[41].expected == 0x3ff6a09e667f3bcdULL);
static_assert(kRawOracleCases[21].expected == 0x5f7fffffULL);
static_assert(kRawOracleCases[43].expected == 0x5fefffffffffffffULL);

struct TestState {
  std::uint32_t checks = 0;
  std::uint32_t failures = 0;
};

void expect(TestState& state, bool condition, const char* label) {
  ++state.checks;
  if (!condition) {
    ++state.failures;
    std::fprintf(stderr, "FAIL %s\n", label);
  }
}

void expectFenvRestored(TestState& state, const char* label) {
  expect(state, std::fegetround() == FE_UPWARD, label);
}

void runCheckedCall(
    TestState& state,
    ofsl::math::MathCore* context,
    const char* label,
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t value,
    std::int32_t expectedStatus,
    std::uint64_t expectedPayload) {
  const auto savedRound = std::fegetround();
  expect(state, savedRound != -1, "fenv-read-before-call");
  expect(state, std::fesetround(FE_UPWARD) == 0, "fenv-set-upward-before-call");
  std::uint64_t output = kSentinel;
  const auto status = ofsl::math::unary(context, operation, type, value, &output);
  expect(state, status == expectedStatus, label);
  expectFenvRestored(state, "fenv-must-restore-upward");
  if (expectedStatus == kOk) {
    expect(state, output == expectedPayload, "success-raw-oracle");
  } else {
    expect(state, output == kSentinel, "failure-must-not-write-sentinel");
  }
  expect(state, std::fesetround(savedRound) == 0, "fenv-restore-test-state");
}

void runRawOracleCases(TestState& state, ofsl::math::MathCore* context) {
  for (const auto& item : kZeroCases) {
    runCheckedCall(state, context, item.label, item.operation, item.type, item.value, kOk, item.expected);
  }
  for (const auto& item : kRawOracleCases) {
    runCheckedCall(state, context, item.label, item.operation, item.type, item.value, kOk, item.expected);
  }
}

void runNegativeAtomicityCases(TestState& state, ofsl::math::MathCore* context) {
  constexpr auto cases = std::to_array<UnaryCase>({
      {"unknown-type", kFloor, 3, 0x3ff0000000000000ULL, 0},
      {"unknown-operation", 6, kFloat64, 0x3ff0000000000000ULL, 0},
      {"f32-dirty-high", kFloor, kFloat32, 0x000000013f800000ULL, 0},
      {"f32-infinity", kFloor, kFloat32, 0x000000007f800000ULL, 0},
      {"f32-nan", kFloor, kFloat32, 0x000000007fc00000ULL, 0},
      {"f64-infinity", kFloor, kFloat64, 0x7ff0000000000000ULL, 0},
      {"f64-nan", kFloor, kFloat64, 0x7ff8000000000000ULL, 0},
      {"negative-square-root-f32", kSquareRoot, kFloat32, 0xc0800000ULL, 0},
      {"negative-square-root-f64", kSquareRoot, kFloat64, 0xc010000000000000ULL, 0},
  });
  for (const auto& item : cases) {
    runCheckedCall(state, context, item.label, item.operation, item.type, item.value, kInvalidArg, item.expected);
  }

  const auto nullContextRound = std::fegetround();
  expect(state, nullContextRound != -1, "null-context-fenv-read");
  expect(state, std::fesetround(FE_UPWARD) == 0, "null-context-fenv-set-upward");
  std::uint64_t output = kSentinel;
  expect(state, ofsl::math::unary(nullptr, kFloor, kFloat64, 0x3ff0000000000000ULL, &output) == kNotInitialized,
      "null-context-must-be-not-initialized");
  expectFenvRestored(state, "null-context-fenv-must-stay-upward");
  expect(state, output == kSentinel, "null-context-must-not-write-sentinel");
  expect(state, std::fesetround(nullContextRound) == 0, "null-context-fenv-restore-test-state");

  const auto nullOutRound = std::fegetround();
  expect(state, nullOutRound != -1, "null-out-fenv-read");
  expect(state, std::fesetround(FE_UPWARD) == 0, "null-out-fenv-set-upward");
  expect(state, ofsl::math::unary(context, kFloor, kFloat64, 0x3ff0000000000000ULL, nullptr) == kNullPtr,
      "null-out-must-be-null-pointer");
  expectFenvRestored(state, "null-out-fenv-must-stay-upward");
  expect(state, std::fesetround(nullOutRound) == 0, "null-out-fenv-restore-test-state");
}

void runFenvCases(TestState& state, ofsl::math::MathCore* context) {
  runCheckedCall(state, context, "upward-cannot-change-nearest-even", kNearestEven, kFloat64,
      0x4004000000000000ULL, kOk, 0x4000000000000000ULL);
  runCheckedCall(state, context, "upward-cannot-change-sqrt", kSquareRoot, kFloat32,
      0x40000000ULL, kOk, 0x3fb504f3ULL);
}

#if defined(OFSL_MATH_CORE_TEST_HOOKS)
void runInstrumentedCall(
    TestState& state,
    ofsl::math::MathCore* context,
    const char* label,
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t value,
    std::int32_t expectedStatus,
    std::uint64_t expectedPayload,
    std::uint32_t expectedCommits) {
  const auto savedRound = std::fegetround();
  expect(state, savedRound != -1, "instrumented-fenv-read-before-call");
  expect(state, std::fesetround(FE_UPWARD) == 0, "instrumented-fenv-set-upward-before-call");
  ofsl::math::test::resetOutputCommitCount();
  std::uint64_t output = kSentinel;
  const auto status = ofsl::math::unary(context, operation, type, value, &output);
  expect(state, status == expectedStatus, label);
  expectFenvRestored(state, "instrumented-fenv-must-restore-upward");
  if (expectedStatus == kOk) {
    expect(state, output == expectedPayload, "instrumented-success-raw-oracle");
  } else {
    expect(state, output == kSentinel, "instrumented-failure-must-not-write-sentinel");
  }
  expect(state, ofsl::math::test::outputCommitCount() == expectedCommits, "instrumented-commit-count");
  expect(state, std::fesetround(savedRound) == 0, "instrumented-fenv-restore-test-state");
}

void runInstrumentedNullOut(
    TestState& state,
    ofsl::math::MathCore* context) {
  const auto savedRound = std::fegetround();
  expect(state, savedRound != -1, "instrumented-null-out-fenv-read");
  expect(state, std::fesetround(FE_UPWARD) == 0, "instrumented-null-out-fenv-set-upward");
  ofsl::math::test::resetOutputCommitCount();
  expect(state, ofsl::math::unary(context, kFloor, kFloat64, 0x3ff0000000000000ULL, nullptr) == kNullPtr,
      "instrumented-null-out-must-be-null-pointer");
  expectFenvRestored(state, "instrumented-null-out-fenv-must-stay-upward");
  expect(state, ofsl::math::test::outputCommitCount() == 0, "instrumented-null-out-must-not-commit");
  expect(state, std::fesetround(savedRound) == 0, "instrumented-null-out-fenv-restore-test-state");
}

void runHookInjectionCases(TestState& state, ofsl::math::MathCore* context) {
  runInstrumentedCall(state, context, "instrumented-success-f32", kFloor, kFloat32,
      0x3fe00000ULL, kOk, 0x3f800000ULL, 1);
  runInstrumentedCall(state, context, "instrumented-success-f64", kSquareRoot, kFloat64,
      0x4000000000000000ULL, kOk, 0x3ff6a09e667f3bcdULL, 1);
  runInstrumentedCall(state, context, "instrumented-invalid-must-not-commit", kFloor, kFloat32,
      0x000000013f800000ULL, kInvalidArg, 0, 0);
  runInstrumentedCall(state, nullptr, "instrumented-null-context-must-not-commit", kFloor, kFloat64,
      0x3ff0000000000000ULL, kNotInitialized, 0, 0);
  runInstrumentedNullOut(state, context);
  ofsl::math::test::setFailureMode(kFailEstablish);
  runInstrumentedCall(state, context, "fenv-establish-failure-must-not-commit", kFloor, kFloat64,
      0x3ff0000000000000ULL, kInternal, 0, 0);
  ofsl::math::test::setFailureMode(kFailRestore);
  runInstrumentedCall(state, context, "fenv-restore-failure-must-not-commit", kFloor, kFloat64,
      0x3ff0000000000000ULL, kInternal, 0, 0);
  ofsl::math::test::setFailureMode(kFailPostcondition);
  runInstrumentedCall(state, context, "postcondition-failure-must-not-commit", kFloor, kFloat64,
      0x3ff0000000000000ULL, kInternal, 0, 0);
  ofsl::math::test::setFailureMode(kFailNone);
}
#endif

void runSingleBehaviorCases(TestState& state, ofsl::math::MathCore* context) {
  runCheckedCall(state, context, "single-behavior-f32", kFloor, kFloat32, 0x3fe00000ULL, kOk, 0x3f800000ULL);
  runCheckedCall(state, context, "single-behavior-f64", kSquareRoot, kFloat64,
      0x4000000000000000ULL, kOk, 0x3ff6a09e667f3bcdULL);
}

}  // namespace

constexpr std::uint32_t kExpectedNormalChecks = 473;
constexpr std::uint32_t kExpectedHookChecks = 55;

#if defined(OFSL_MATH_CORE_TEST_HOOKS)
int main() {
  TestState state{};
  ofsl::math::MathCore context{};
  runHookInjectionCases(state, &context);
  const auto passed = state.checks == kExpectedHookChecks && state.failures == 0;
  std::printf("MATH_CORE_HOOK_NATIVE checks=%u failures=%u\n", state.checks, state.failures);
  return passed ? 0 : 1;
}
#else
int main() {
  static_assert(kReferenceRevision == "SPEC-OFSTD-Math@1.2 / raw-oracle-v1");
  TestState state{};
  ofsl::math::MathCore context{};
  runRawOracleCases(state, &context);
  runNegativeAtomicityCases(state, &context);
  runFenvCases(state, &context);
  runSingleBehaviorCases(state, &context);
  const auto passed = state.checks == kExpectedNormalChecks && state.failures == 0;
  std::printf("MATH_CORE_NORMAL_NATIVE checks=%u failures=%u\n", state.checks, state.failures);
  return passed ? 0 : 1;
}
#endif

#endif

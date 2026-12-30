#include "math_core.h"

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/math-contract-core

#include <bit>
#include <cfloat>
#include <cfenv>
#include <cmath>
#include <cstdint>
#include <limits>

#if defined(__FAST_MATH__) || defined(_M_FP_FAST)
#error 受管Math Core禁止fast-math
#endif

#if defined(__clang__)
#pragma STDC FENV_ACCESS ON
#pragma clang fp contract(off)
#elif defined(_MSC_VER)
#pragma fenv_access(on)
#pragma fp_contract(off)
#elif defined(__GNUC__)
#pragma STDC FENV_ACCESS ON
#endif

namespace ofsl::math {
namespace {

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
constexpr std::int32_t kRoundToNearestEven = 4;
constexpr std::int32_t kSquareRoot = 5;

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

#if defined(OFSL_MATH_CORE_TEST_HOOKS)
thread_local std::int32_t g_failureMode = 0;
thread_local std::uint32_t g_outputCommitCount = 0;

bool shouldFailEstablish() noexcept {
  return g_failureMode == 1;
}

bool shouldReportRestoreFailure() noexcept {
  return g_failureMode == 2;
}

bool shouldFailPostcondition() noexcept {
  return g_failureMode == 3;
}

void noteOutputCommit() noexcept {
  ++g_outputCommitCount;
}
#else
bool shouldFailEstablish() noexcept {
  return false;
}

bool shouldReportRestoreFailure() noexcept {
  return false;
}

bool shouldFailPostcondition() noexcept {
  return false;
}

void noteOutputCommit() noexcept {}
#endif

bool isSupportedType(std::int32_t type) noexcept {
  return type == kFloat32 || type == kFloat64;
}

bool isSupportedOperation(std::int32_t operation) noexcept {
  return operation >= kFloor && operation <= kSquareRoot;
}

bool isCanonicalPayload(std::int32_t type, std::uint64_t payload) noexcept {
  if (type == kFloat32) {
    if ((payload >> 32U) != 0) return false;
    return std::isfinite(std::bit_cast<float>(static_cast<std::uint32_t>(payload)));
  }
  if (type == kFloat64) return std::isfinite(std::bit_cast<double>(payload));
  return false;
}

class FenvScope final {
 public:
  bool establish() noexcept {
    callerRounding_ = std::fegetround();
    if (callerRounding_ == -1) return false;
    if (std::fegetenv(&savedEnvironment_) != 0) return false;
    snapshotReady_ = true;
    if (shouldFailEstablish()) return false;
    if (std::fesetround(FE_TONEAREST) != 0) {
      restoreSnapshot();
      return false;
    }
    active_ = true;
    return true;
  }

  bool restore() noexcept {
    if (!active_) return true;
    const auto restored = restoreSnapshot();
    active_ = false;
    return restored && !shouldReportRestoreFailure();
  }

  ~FenvScope() {
    if (active_) static_cast<void>(restoreSnapshot());
  }

  FenvScope() = default;
  FenvScope(const FenvScope&) = delete;
  FenvScope& operator=(const FenvScope&) = delete;

 private:
  bool restoreSnapshot() noexcept {
    if (!snapshotReady_) return false;
    const auto restoreStatus = std::fesetenv(&savedEnvironment_);
    snapshotReady_ = false;
    return restoreStatus == 0 && std::fegetround() == callerRounding_;
  }

  fenv_t savedEnvironment_{};
  std::int32_t callerRounding_ = -1;
  bool snapshotReady_ = false;
  bool active_ = false;
};

template <typename Float>
std::uint64_t payloadOf(Float value) noexcept {
  if constexpr (sizeof(Float) == sizeof(float)) {
    return std::bit_cast<std::uint32_t>(value);
  } else {
    return std::bit_cast<std::uint64_t>(value);
  }
}

template <typename Float>
bool calculate(std::int32_t operation, Float input, Float& result) noexcept {
  if (input == static_cast<Float>(0)) {
    result = input;
    return true;
  }
  switch (operation) {
    case kFloor:
      result = std::floor(input);
      return true;
    case kCeiling:
      result = std::ceil(input);
      return true;
    case kTruncate:
      result = std::trunc(input);
      return true;
    case kRoundToNearestEven:
      result = std::nearbyint(input);
      return true;
    case kSquareRoot:
      result = std::sqrt(input);
      return true;
    default:
      return false;
  }
}

template <typename Float>
std::int32_t calculateAndCommit(
    std::int32_t operation,
    Float input,
    std::uint64_t* output) noexcept {
  FenvScope fenv;
  if (!fenv.establish()) return kInternal;

  Float calculated{};
  const auto calculatedSuccessfully = calculate(operation, input, calculated);
  const auto candidate = payloadOf(calculated);
  const auto postcondition = calculatedSuccessfully
      && std::isfinite(calculated)
      && isCanonicalPayload(sizeof(Float) == sizeof(float) ? kFloat32 : kFloat64, candidate)
      && !shouldFailPostcondition();
  const auto restored = fenv.restore();
  if (!restored) return kInternal;
  if (!postcondition) return kInternal;

  *output = candidate;
  noteOutputCommit();
  return kOk;
}

template <typename Float>
std::int32_t validateDomainAndCalculate(
    std::int32_t operation,
    Float input,
    std::uint64_t* output) noexcept {
  if (operation == kSquareRoot && input < static_cast<Float>(0)) return kInvalidArg;
  return calculateAndCommit(operation, input, output);
}

}  // namespace

std::int32_t unary(
    MathCore* context,
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (output == nullptr) return kNullPtr;
  if (!isSupportedType(type)) return kInvalidArg;
  if (!isSupportedOperation(operation)) return kInvalidArg;
  if (!isCanonicalPayload(type, input)) return kInvalidArg;

  if (type == kFloat32) {
    return validateDomainAndCalculate(
        operation,
        std::bit_cast<float>(static_cast<std::uint32_t>(input)),
        output);
  }
  return validateDomainAndCalculate(operation, std::bit_cast<double>(input), output);
}

#if defined(OFSL_MATH_CORE_TEST_HOOKS)
namespace test {

void setFailureMode(std::int32_t mode) noexcept {
  g_failureMode = mode >= 0 && mode <= 3 ? mode : 0;
}

void resetOutputCommitCount() noexcept {
  g_outputCommitCount = 0;
}

std::uint32_t outputCommitCount() noexcept {
  return g_outputCommitCount;
}

}  // namespace test
#endif

}  // namespace ofsl::math

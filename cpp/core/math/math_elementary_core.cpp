// @aiep ofsl-ofstd-plan-0039-v2-14-encoding-math-collections-calendar#feature/plan0039-math-lane
#include "math_core.h"
#include "ofsl_musl_libm.h"

#include <bit>
#include <cfenv>
#include <cfloat>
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
constexpr std::int32_t kInternal = -999;

constexpr std::int32_t kFloat32 = 1;
constexpr std::int32_t kFloat64 = 2;

// 单目初等函数枚举值（与 ofsn_math.h 保持一致）。
constexpr std::int32_t kSin = 1;
constexpr std::int32_t kCos = 2;
constexpr std::int32_t kTan = 3;
constexpr std::int32_t kAsin = 4;
constexpr std::int32_t kAcos = 5;
constexpr std::int32_t kAtan = 6;
constexpr std::int32_t kExp = 7;
constexpr std::int32_t kExpm1 = 8;
constexpr std::int32_t kLog = 9;
constexpr std::int32_t kLog1p = 10;
constexpr std::int32_t kLog2 = 11;
constexpr std::int32_t kLog10 = 12;
constexpr std::int32_t kCbrt = 13;
constexpr std::int32_t kSinh = 14;
constexpr std::int32_t kCosh = 15;
constexpr std::int32_t kTanh = 16;
constexpr std::int32_t kAsinh = 17;
constexpr std::int32_t kAcosh = 18;
constexpr std::int32_t kAtanh = 19;

// 双目初等函数枚举值（与 ofsn_math.h 保持一致）。
constexpr std::int32_t kAtan2 = 1;
constexpr std::int32_t kPow = 2;
constexpr std::int32_t kHypot = 3;

// 三端统一的规范安静 NaN、无穷大与单位值 IEEE-754 位模式。
constexpr std::uint64_t kCanonicalFloat32NaN = 0x000000007fc00000ULL;
constexpr std::uint64_t kCanonicalFloat64NaN = 0x7ff8000000000000ULL;
constexpr std::uint64_t kFloat32PosInf = 0x000000007f800000ULL;
constexpr std::uint64_t kFloat64PosInf = 0x7ff0000000000000ULL;
constexpr std::uint64_t kFloat32PosOne = 0x000000003f800000ULL;
constexpr std::uint64_t kFloat64PosOne = 0x3ff0000000000000ULL;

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

// 在运算期间临时切换为 FE_TONEAREST，并在退出时无损恢复调用方浮点环境。
class FenvScope final {
 public:
  bool establish() noexcept {
    callerRounding_ = std::fegetround();
    if (callerRounding_ == -1) return false;
    if (std::fegetenv(&savedEnvironment_) != 0) return false;
    snapshotReady_ = true;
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
    return restored;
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

struct DecodedFloat {
  double value;
  bool isNaN;
  bool isInf;
  bool isZero;
  bool isAbsOne;
};

bool isSupportedType(std::int32_t type) noexcept {
  return type == kFloat32 || type == kFloat64;
}

bool isSupportedUnaryOperation(std::int32_t operation) noexcept {
  return operation >= kSin && operation <= kAtanh;
}

bool isSupportedBinaryOperation(std::int32_t operation) noexcept {
  return operation >= kAtan2 && operation <= kHypot;
}

bool isValidPayloadWidth(std::int32_t type, std::uint64_t payload) noexcept {
  if (type == kFloat32) return (payload >> 32U) == 0ULL;
  return type == kFloat64;
}

bool isFloat64NaN(std::uint64_t bits) noexcept {
  return (bits & 0x7fffffffffffffffULL) > 0x7ff0000000000000ULL;
}

bool isFloat64Inf(std::uint64_t bits) noexcept {
  return (bits & 0x7fffffffffffffffULL) == 0x7ff0000000000000ULL;
}

bool isFloat64Zero(std::uint64_t bits) noexcept {
  return (bits & 0x7fffffffffffffffULL) == 0ULL;
}

bool isFloat64AbsOne(std::uint64_t bits) noexcept {
  return (bits & 0x7fffffffffffffffULL) == 0x3ff0000000000000ULL;
}

bool isFloat32NaN(std::uint32_t bits) noexcept {
  return (bits & 0x7fffffffU) > 0x7f800000U;
}

bool isFloat32Inf(std::uint32_t bits) noexcept {
  return (bits & 0x7fffffffU) == 0x7f800000U;
}

bool isFloat32Zero(std::uint32_t bits) noexcept {
  return (bits & 0x7fffffffU) == 0U;
}

bool isFloat32AbsOne(std::uint32_t bits) noexcept {
  return (bits & 0x7fffffffU) == 0x3f800000U;
}

std::uint64_t canonicalNaNPayload(std::int32_t type) noexcept {
  return type == kFloat32 ? kCanonicalFloat32NaN : kCanonicalFloat64NaN;
}

std::uint64_t posInfPayload(std::int32_t type) noexcept {
  return type == kFloat32 ? kFloat32PosInf : kFloat64PosInf;
}

std::uint64_t posOnePayload(std::int32_t type) noexcept {
  return type == kFloat32 ? kFloat32PosOne : kFloat64PosOne;
}

DecodedFloat decodeFloat(std::int32_t type, std::uint64_t payload) noexcept {
  if (type == kFloat32) {
    const auto bits32 = static_cast<std::uint32_t>(payload);
    const bool nan = isFloat32NaN(bits32);
    // 先按位判定 NaN，避免 sNaN 提升到 double 时产生额外浮点异常标记。
    const double value = nan ? 0.0 : static_cast<double>(std::bit_cast<float>(bits32));
    return {value, nan, isFloat32Inf(bits32), isFloat32Zero(bits32), isFloat32AbsOne(bits32)};
  }
  const bool nan = isFloat64NaN(payload);
  const double value = nan ? 0.0 : std::bit_cast<double>(payload);
  return {value, nan, isFloat64Inf(payload), isFloat64Zero(payload), isFloat64AbsOne(payload)};
}

std::uint64_t encodeDoubleResult(std::int32_t type, double result) noexcept {
  const auto bits64 = std::bit_cast<std::uint64_t>(result);
  if (isFloat64NaN(bits64)) return canonicalNaNPayload(type);
  if (type == kFloat32) {
    const float rounded = static_cast<float>(result);
    const auto bits32 = std::bit_cast<std::uint32_t>(rounded);
    if (isFloat32NaN(bits32)) return kCanonicalFloat32NaN;
    return static_cast<std::uint64_t>(bits32);
  }
  return bits64;
}

double invokeMuslUnary(std::int32_t operation, double x) noexcept {
  switch (operation) {
    case kSin: return ofsl_musl_sin(x);
    case kCos: return ofsl_musl_cos(x);
    case kTan: return ofsl_musl_tan(x);
    case kAsin: return ofsl_musl_asin(x);
    case kAcos: return ofsl_musl_acos(x);
    case kAtan: return ofsl_musl_atan(x);
    case kExp: return ofsl_musl_exp(x);
    case kExpm1: return ofsl_musl_expm1(x);
    case kLog: return ofsl_musl_log(x);
    case kLog1p: return ofsl_musl_log1p(x);
    case kLog2: return ofsl_musl_log2(x);
    case kLog10: return ofsl_musl_log10(x);
    case kCbrt: return ofsl_musl_cbrt(x);
    case kSinh: return ofsl_musl_sinh(x);
    case kCosh: return ofsl_musl_cosh(x);
    case kTanh: return ofsl_musl_tanh(x);
    case kAsinh: return ofsl_musl_asinh(x);
    case kAcosh: return ofsl_musl_acosh(x);
    case kAtanh: return ofsl_musl_atanh(x);
    default: return std::bit_cast<double>(kCanonicalFloat64NaN);
  }
}

std::uint64_t evaluateBinaryPayload(
    std::int32_t operation,
    std::int32_t type,
    const DecodedFloat& left,
    const DecodedFloat& right) noexcept {
  switch (operation) {
    case kAtan2:
      if (left.isNaN || right.isNaN) return canonicalNaNPayload(type);
      return encodeDoubleResult(type, ofsl_musl_atan2(left.value, right.value));
    case kPow:
      // ECMA-262 Math.pow：先判指数 NaN 与 ±0（pow(NaN, ±0) 为 +1），再判底数 NaN 与 |±1|^(±Inf)。
      if (right.isNaN) return canonicalNaNPayload(type);
      if (right.isZero) return posOnePayload(type);
      if (left.isNaN) return canonicalNaNPayload(type);
      if (left.isAbsOne && right.isInf) return canonicalNaNPayload(type);
      return encodeDoubleResult(type, ofsl_musl_pow(left.value, right.value));
    case kHypot:
      // ECMA-262 Math.hypot：任意参数为 ±Inf 时固定返回 +Inf，优先于另一参数的 NaN。
      if (left.isInf || right.isInf) return posInfPayload(type);
      if (left.isNaN || right.isNaN) return canonicalNaNPayload(type);
      if (left.isZero && right.isZero) return 0ULL;
      return encodeDoubleResult(type, ofsl_musl_hypot(left.value, right.value));
    default:
      return canonicalNaNPayload(type);
  }
}

}  // namespace

std::int32_t elementaryUnary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t value_payload,
    std::uint64_t* out_payload) noexcept {
  if (out_payload == nullptr) return kNullPtr;
  if (!isSupportedType(type)) return kInvalidArg;
  if (!isSupportedUnaryOperation(operation)) return kInvalidArg;
  if (!isValidPayloadWidth(type, value_payload)) return kInvalidArg;

  FenvScope fenv;
  if (!fenv.establish()) return kInternal;

  const auto input = decodeFloat(type, value_payload);
  const std::uint64_t candidate = input.isNaN
      ? canonicalNaNPayload(type)
      : encodeDoubleResult(type, invokeMuslUnary(operation, input.value));

  if (!fenv.restore()) return kInternal;
  *out_payload = candidate;
  return kOk;
}

std::int32_t elementaryBinary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t left_payload,
    std::uint64_t right_payload,
    std::uint64_t* out_payload) noexcept {
  if (out_payload == nullptr) return kNullPtr;
  if (!isSupportedType(type)) return kInvalidArg;
  if (!isSupportedBinaryOperation(operation)) return kInvalidArg;
  if (!isValidPayloadWidth(type, left_payload)) return kInvalidArg;
  if (!isValidPayloadWidth(type, right_payload)) return kInvalidArg;

  FenvScope fenv;
  if (!fenv.establish()) return kInternal;

  const auto left = decodeFloat(type, left_payload);
  const auto right = decodeFloat(type, right_payload);
  const std::uint64_t candidate = evaluateBinaryPayload(operation, type, left, right);

  if (!fenv.restore()) return kInternal;
  *out_payload = candidate;
  return kOk;
}

}  // namespace ofsl::math

// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/duration-instant

#include "time_core.h"

// 宿主只提供原始时钟读数；所有公开语义在本文件统一收敛。

#include "../../runtime/ofsn_clock_provider.h"
#include "../../runtime/ofsn_random.h"
#include "../../runtime/ofsn_status.h"

#include <array>
#include <cstdint>
#include <cstring>
#include <limits>

namespace ofsl::time {
namespace {

constexpr std::int64_t kNanosPerSecond = 1'000'000'000;
constexpr std::int32_t kWall = 1;
constexpr std::int32_t kMonotonic = 2;
constexpr std::int32_t kSecond = 1;
constexpr std::int32_t kMillisecond = 2;
constexpr std::int32_t kMicrosecond = 3;
constexpr std::int32_t kNanosecond = 4;
constexpr std::int32_t kTowardZero = 1;
constexpr std::int32_t kFloor = 2;
constexpr std::int32_t kCeiling = 3;
constexpr std::int32_t kExact = 4;

bool checkedAdd(std::int64_t left, std::int64_t right, std::int64_t* output) noexcept {
  if ((right > 0 && left > std::numeric_limits<std::int64_t>::max() - right)
      || (right < 0 && left < std::numeric_limits<std::int64_t>::min() - right)) {
    return false;
  }
  *output = left + right;
  return true;
}

bool checkedSubtract(std::int64_t left, std::int64_t right, std::int64_t* output) noexcept {
  if ((right < 0 && left > std::numeric_limits<std::int64_t>::max() + right)
      || (right > 0 && left < std::numeric_limits<std::int64_t>::min() + right)) {
    return false;
  }
  *output = left - right;
  return true;
}

bool checkedMultiplyPositive(std::int64_t value, std::int64_t factor, std::int64_t* output) noexcept {
  if (value > 0 && value > std::numeric_limits<std::int64_t>::max() / factor) return false;
  if (value < 0 && value < std::numeric_limits<std::int64_t>::min() / factor) return false;
  *output = value * factor;
  return true;
}

std::int32_t normalize(
    std::int64_t inputSeconds, std::int64_t inputNanoseconds,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept {
  auto quotient = inputNanoseconds / kNanosPerSecond;
  auto remainder = inputNanoseconds % kNanosPerSecond;
  std::int64_t normalizedSeconds = 0;
  if (!checkedAdd(inputSeconds, quotient, &normalizedSeconds)) return OFSN_ERR_INVALID_ARG;
  if (remainder < 0) {
    if (!checkedAdd(normalizedSeconds, -1, &normalizedSeconds)) return OFSN_ERR_INVALID_ARG;
    remainder += kNanosPerSecond;
  }
  *seconds = normalizedSeconds;
  *nanoseconds = static_cast<std::int32_t>(remainder);
  return OFSN_OK;
}

std::int32_t compareCanonical(
    std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::int64_t rightSeconds, std::int32_t rightNanoseconds) noexcept {
  if (leftSeconds != rightSeconds) return leftSeconds < rightSeconds ? -1 : 1;
  if (leftNanoseconds != rightNanoseconds) return leftNanoseconds < rightNanoseconds ? -1 : 1;
  return 0;
}

std::int32_t validateInstant(
    TimeCore* context, std::int32_t kind, std::int32_t nanoseconds,
    std::uint64_t domainHi, std::uint64_t domainLo) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (nanoseconds < 0 || nanoseconds >= kNanosPerSecond) return OFSN_ERR_INVALID_ARG;
  if (kind == kWall) return domainHi == 0 && domainLo == 0 ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  if (kind != kMonotonic || (domainHi == 0 && domainLo == 0)) return OFSN_ERR_INVALID_ARG;
  std::uint64_t expectedHi = 0;
  std::uint64_t expectedLo = 0;
  const auto status = context->ensureDomain(&expectedHi, &expectedLo);
  if (status != OFSN_OK) return status;
  return context->domainMatches(domainHi, domainLo) ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

std::uint64_t littleEndianWord(const std::uint8_t* bytes) noexcept {
  std::uint64_t value = 0;
  for (std::uint32_t index = 0; index < 8; ++index) {
    value |= static_cast<std::uint64_t>(bytes[index]) << (index * 8U);
  }
  return value;
}

}  // namespace

std::int32_t TimeCore::ensureDomain(std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept {
  if (domainHi == nullptr || domainLo == nullptr) return OFSN_ERR_NULL_PTR;
  if (!domainReady_) {
    std::array<std::uint8_t, 16> bytes{};
    auto status = ofsn_random_fill(bytes.data(), bytes.size());
    if (status != OFSN_OK) return status;
    auto candidateHi = littleEndianWord(bytes.data());
    auto candidateLo = littleEndianWord(bytes.data() + 8);
    if (candidateHi == 0 && candidateLo == 0) {
      status = ofsn_random_fill(bytes.data(), bytes.size());
      if (status != OFSN_OK) return status;
      candidateHi = littleEndianWord(bytes.data());
      candidateLo = littleEndianWord(bytes.data() + 8);
      if (candidateHi == 0 && candidateLo == 0) return OFSN_ERR_INTERNAL;
    }
    domainHi_ = candidateHi;
    domainLo_ = candidateLo;
    domainReady_ = true;
  }
  *domainHi = domainHi_;
  *domainLo = domainLo_;
  return OFSN_OK;
}

bool TimeCore::domainMatches(std::uint64_t domainHi, std::uint64_t domainLo) const noexcept {
  return domainReady_ && domainHi_ == domainHi && domainLo_ == domainLo;
}

bool TimeCore::acceptMonotonic(std::int64_t seconds, std::int32_t nanoseconds) noexcept {
  if (monotonicReady_ && compareCanonical(seconds, nanoseconds, lastMonotonicSeconds_, lastMonotonicNanoseconds_) < 0) {
    return false;
  }
  lastMonotonicSeconds_ = seconds;
  lastMonotonicNanoseconds_ = nanoseconds;
  monotonicReady_ = true;
  return true;
}

std::int32_t durationNormalize(
    TimeCore* context, std::int64_t inputSeconds, std::int32_t inputNanoseconds,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (seconds == nullptr || nanoseconds == nullptr) return OFSN_ERR_NULL_PTR;
  std::int64_t candidateSeconds = 0;
  std::int32_t candidateNanoseconds = 0;
  const auto status = normalize(inputSeconds, inputNanoseconds, &candidateSeconds, &candidateNanoseconds);
  if (status != OFSN_OK) return status;
  *seconds = candidateSeconds;
  *nanoseconds = candidateNanoseconds;
  return OFSN_OK;
}

std::int32_t durationCompare(
    TimeCore* context,
    std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::int32_t* order) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (order == nullptr) return OFSN_ERR_NULL_PTR;
  std::int64_t normalizedLeftSeconds = 0;
  std::int64_t normalizedRightSeconds = 0;
  std::int32_t normalizedLeftNanoseconds = 0;
  std::int32_t normalizedRightNanoseconds = 0;
  auto status = normalize(leftSeconds, leftNanoseconds, &normalizedLeftSeconds, &normalizedLeftNanoseconds);
  if (status != OFSN_OK) return status;
  status = normalize(rightSeconds, rightNanoseconds, &normalizedRightSeconds, &normalizedRightNanoseconds);
  if (status != OFSN_OK) return status;
  *order = compareCanonical(
      normalizedLeftSeconds, normalizedLeftNanoseconds,
      normalizedRightSeconds, normalizedRightNanoseconds);
  return OFSN_OK;
}

std::int32_t durationAdd(
    TimeCore* context,
    std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (seconds == nullptr || nanoseconds == nullptr) return OFSN_ERR_NULL_PTR;
  std::int64_t normalizedLeftSeconds = 0;
  std::int64_t normalizedRightSeconds = 0;
  std::int32_t normalizedLeftNanoseconds = 0;
  std::int32_t normalizedRightNanoseconds = 0;
  auto status = normalize(leftSeconds, leftNanoseconds, &normalizedLeftSeconds, &normalizedLeftNanoseconds);
  if (status != OFSN_OK) return status;
  status = normalize(rightSeconds, rightNanoseconds, &normalizedRightSeconds, &normalizedRightNanoseconds);
  if (status != OFSN_OK) return status;
  std::int64_t sumSeconds = 0;
  if (!checkedAdd(normalizedLeftSeconds, normalizedRightSeconds, &sumSeconds)) return OFSN_ERR_INVALID_ARG;
  std::int64_t candidateSeconds = 0;
  std::int32_t candidateNanoseconds = 0;
  status = normalize(
      sumSeconds, static_cast<std::int64_t>(normalizedLeftNanoseconds) + normalizedRightNanoseconds,
      &candidateSeconds, &candidateNanoseconds);
  if (status != OFSN_OK) return status;
  *seconds = candidateSeconds;
  *nanoseconds = candidateNanoseconds;
  return OFSN_OK;
}

std::int32_t durationSubtract(
    TimeCore* context,
    std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (seconds == nullptr || nanoseconds == nullptr) return OFSN_ERR_NULL_PTR;
  std::int64_t normalizedLeftSeconds = 0;
  std::int64_t normalizedRightSeconds = 0;
  std::int32_t normalizedLeftNanoseconds = 0;
  std::int32_t normalizedRightNanoseconds = 0;
  auto status = normalize(leftSeconds, leftNanoseconds, &normalizedLeftSeconds, &normalizedLeftNanoseconds);
  if (status != OFSN_OK) return status;
  status = normalize(rightSeconds, rightNanoseconds, &normalizedRightSeconds, &normalizedRightNanoseconds);
  if (status != OFSN_OK) return status;
  std::int64_t differenceSeconds = 0;
  if (!checkedSubtract(normalizedLeftSeconds, normalizedRightSeconds, &differenceSeconds)) return OFSN_ERR_INVALID_ARG;
  std::int64_t candidateSeconds = 0;
  std::int32_t candidateNanoseconds = 0;
  status = normalize(
      differenceSeconds, static_cast<std::int64_t>(normalizedLeftNanoseconds) - normalizedRightNanoseconds,
      &candidateSeconds, &candidateNanoseconds);
  if (status != OFSN_OK) return status;
  *seconds = candidateSeconds;
  *nanoseconds = candidateNanoseconds;
  return OFSN_OK;
}

std::int32_t durationConvert(
    TimeCore* context, std::int64_t inputSeconds, std::int32_t inputNanoseconds,
    std::int32_t unit, std::int32_t rounding, std::int64_t* value) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  if (rounding < kTowardZero || rounding > kExact) return OFSN_ERR_INVALID_ARG;
  std::int64_t unitsPerSecond = 0;
  std::int64_t nanosPerUnit = 0;
  switch (unit) {
    case kSecond: unitsPerSecond = 1; nanosPerUnit = kNanosPerSecond; break;
    case kMillisecond: unitsPerSecond = 1'000; nanosPerUnit = 1'000'000; break;
    case kMicrosecond: unitsPerSecond = 1'000'000; nanosPerUnit = 1'000; break;
    case kNanosecond: unitsPerSecond = kNanosPerSecond; nanosPerUnit = 1; break;
    default: return OFSN_ERR_INVALID_ARG;
  }
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  auto status = normalize(inputSeconds, inputNanoseconds, &seconds, &nanoseconds);
  if (status != OFSN_OK) return status;
  std::int64_t base = 0;
  if (!checkedMultiplyPositive(seconds, unitsPerSecond, &base)) return OFSN_ERR_INVALID_ARG;
  const auto whole = static_cast<std::int64_t>(nanoseconds) / nanosPerUnit;
  if (!checkedAdd(base, whole, &base)) return OFSN_ERR_INVALID_ARG;
  const auto remainder = static_cast<std::int64_t>(nanoseconds) % nanosPerUnit;
  if (remainder != 0) {
    if (rounding == kExact) return OFSN_ERR_INVALID_ARG;
    const bool increment = rounding == kCeiling || (rounding == kTowardZero && seconds < 0);
    if (increment && !checkedAdd(base, 1, &base)) return OFSN_ERR_INVALID_ARG;
  }
  *value = base;
  return OFSN_OK;
}

std::int32_t instantCompare(
    TimeCore* context,
    std::int32_t leftKind, std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::uint64_t leftDomainHi, std::uint64_t leftDomainLo,
    std::int32_t rightKind, std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::uint64_t rightDomainHi, std::uint64_t rightDomainLo,
    std::int32_t* order) noexcept {
  if (order == nullptr) return OFSN_ERR_NULL_PTR;
  auto status = validateInstant(context, leftKind, leftNanoseconds, leftDomainHi, leftDomainLo);
  if (status != OFSN_OK) return status;
  status = validateInstant(context, rightKind, rightNanoseconds, rightDomainHi, rightDomainLo);
  if (status != OFSN_OK) return status;
  if (leftKind != rightKind || leftDomainHi != rightDomainHi || leftDomainLo != rightDomainLo) {
    return OFSN_ERR_INVALID_ARG;
  }
  *order = compareCanonical(leftSeconds, leftNanoseconds, rightSeconds, rightNanoseconds);
  return OFSN_OK;
}

std::int32_t instantAddDuration(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    std::int64_t durationSeconds, std::int32_t durationNanoseconds,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept {
  if (kind == nullptr || seconds == nullptr || nanoseconds == nullptr || domainHi == nullptr || domainLo == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  auto status = validateInstant(context, instantKind, instantNanoseconds, instantDomainHi, instantDomainLo);
  if (status != OFSN_OK) return status;
  std::int64_t candidateSeconds = 0;
  std::int32_t candidateNanoseconds = 0;
  status = durationAdd(
      context, instantSeconds, instantNanoseconds, durationSeconds, durationNanoseconds,
      &candidateSeconds, &candidateNanoseconds);
  if (status != OFSN_OK) return status;
  *kind = instantKind;
  *seconds = candidateSeconds;
  *nanoseconds = candidateNanoseconds;
  *domainHi = instantDomainHi;
  *domainLo = instantDomainLo;
  return OFSN_OK;
}

std::int32_t instantSubtractDuration(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    std::int64_t durationSeconds, std::int32_t durationNanoseconds,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept {
  if (kind == nullptr || seconds == nullptr || nanoseconds == nullptr || domainHi == nullptr || domainLo == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  auto status = validateInstant(context, instantKind, instantNanoseconds, instantDomainHi, instantDomainLo);
  if (status != OFSN_OK) return status;
  std::int64_t candidateSeconds = 0;
  std::int32_t candidateNanoseconds = 0;
  status = durationSubtract(
      context, instantSeconds, instantNanoseconds, durationSeconds, durationNanoseconds,
      &candidateSeconds, &candidateNanoseconds);
  if (status != OFSN_OK) return status;
  *kind = instantKind;
  *seconds = candidateSeconds;
  *nanoseconds = candidateNanoseconds;
  *domainHi = instantDomainHi;
  *domainLo = instantDomainLo;
  return OFSN_OK;
}

std::int32_t instantDifference(
    TimeCore* context,
    std::int32_t leftKind, std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::uint64_t leftDomainHi, std::uint64_t leftDomainLo,
    std::int32_t rightKind, std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::uint64_t rightDomainHi, std::uint64_t rightDomainLo,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept {
  if (seconds == nullptr || nanoseconds == nullptr) return OFSN_ERR_NULL_PTR;
  std::int32_t ignoredOrder = 0;
  auto status = instantCompare(
      context,
      leftKind, leftSeconds, leftNanoseconds, leftDomainHi, leftDomainLo,
      rightKind, rightSeconds, rightNanoseconds, rightDomainHi, rightDomainLo,
      &ignoredOrder);
  if (status != OFSN_OK) return status;
  return durationSubtract(
      context, leftSeconds, leftNanoseconds, rightSeconds, rightNanoseconds, seconds, nanoseconds);
}

std::int32_t clockGetTime(
    TimeCore* context, std::int32_t kind,
    std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (seconds == nullptr || nanoseconds == nullptr || domainHi == nullptr || domainLo == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (kind != kWall && kind != kMonotonic) return OFSN_ERR_INVALID_ARG;
  std::int32_t supported = 0;
  std::int64_t resolutionSeconds = 0;
  std::int32_t resolutionNanoseconds = 0;
  const auto infoStatus = ofsn_pal_clock_get_info(
      kind, &supported, &resolutionSeconds, &resolutionNanoseconds);
  if (infoStatus != OFSN_OK || supported == 0) return OFSN_ERR_NOT_SUPPORTED;

  std::int64_t rawSeconds = 0;
  std::int32_t rawNanoseconds = 0;
  const auto readStatus = ofsn_pal_clock_get_time(kind, &rawSeconds, &rawNanoseconds);
  if (readStatus == OFSN_ERR_NOT_SUPPORTED) return OFSN_ERR_NOT_SUPPORTED;
  if (readStatus != OFSN_OK) return OFSN_ERR_INTERNAL;
  std::int64_t candidateSeconds = 0;
  std::int32_t candidateNanoseconds = 0;
  auto status = normalize(rawSeconds, rawNanoseconds, &candidateSeconds, &candidateNanoseconds);
  if (status != OFSN_OK) return OFSN_ERR_INTERNAL;
  std::uint64_t candidateDomainHi = 0;
  std::uint64_t candidateDomainLo = 0;
  if (kind == kMonotonic) {
    status = context->ensureDomain(&candidateDomainHi, &candidateDomainLo);
    if (status != OFSN_OK) return status;
    if (!context->acceptMonotonic(candidateSeconds, candidateNanoseconds)) return OFSN_ERR_INTERNAL;
  }
  *seconds = candidateSeconds;
  *nanoseconds = candidateNanoseconds;
  *domainHi = candidateDomainHi;
  *domainLo = candidateDomainLo;
  return OFSN_OK;
}

std::int32_t clockGetInfo(
    TimeCore* context, std::int32_t kind,
    std::int32_t* supported, std::int64_t* resolutionSeconds,
    std::int32_t* resolutionNanoseconds, std::uint64_t* version) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (supported == nullptr || resolutionSeconds == nullptr || resolutionNanoseconds == nullptr || version == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (kind != kWall && kind != kMonotonic) return OFSN_ERR_INVALID_ARG;
  std::int32_t candidateSupported = 0;
  std::int64_t rawResolutionSeconds = 0;
  std::int32_t rawResolutionNanoseconds = 0;
  const auto infoStatus = ofsn_pal_clock_get_info(
      kind, &candidateSupported, &rawResolutionSeconds, &rawResolutionNanoseconds);
  std::int64_t candidateResolutionSeconds = 0;
  std::int32_t candidateResolutionNanoseconds = 0;
  if (infoStatus != OFSN_OK || candidateSupported == 0
      || normalize(rawResolutionSeconds, rawResolutionNanoseconds,
                   &candidateResolutionSeconds, &candidateResolutionNanoseconds) != OFSN_OK
      || (candidateResolutionSeconds == 0 && candidateResolutionNanoseconds == 0)) {
    candidateSupported = 0;
    candidateResolutionSeconds = 0;
    candidateResolutionNanoseconds = 0;
  } else {
    candidateSupported = 1;
  }
  *supported = candidateSupported;
  *resolutionSeconds = candidateResolutionSeconds;
  *resolutionNanoseconds = candidateResolutionNanoseconds;
  *version = OFSN_OFSTD_VERSION;
  return OFSN_OK;
}

namespace {

constexpr std::int64_t kSecondsPerDay = 86'400;
// 覆盖 ISO-8601 四位年份范围 [0000-01-01T00:00:00Z, 9999-12-31T23:59:59Z]。
constexpr std::int64_t kMinIsoSeconds = -62'167'219'200LL;
constexpr std::int64_t kMaxIsoSeconds = 253'402'300'799LL;

struct CivilDate final {
  std::int64_t year = 0;
  std::uint32_t month = 1;
  std::uint32_t day = 1;
};

bool isLeapYear(std::int64_t year) noexcept {
  return (year % 4 == 0) && (year % 100 != 0 || year % 400 == 0);
}

std::uint32_t daysInMonth(std::int64_t year, std::uint32_t month) noexcept {
  static constexpr std::array<std::uint32_t, 12> kDays = {
      31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month < 1 || month > 12) return 0;
  if (month == 2 && isLeapYear(year)) return 29;
  return kDays[month - 1];
}

// 采用 Howard Hinnant 无时区确定性日历算法，保证 Native 与 WASM 跨宿主一致。
CivilDate civilFromDays(std::int64_t daysSinceEpoch) noexcept {
  const auto shifted = daysSinceEpoch + 719'468;
  const auto era = (shifted >= 0 ? shifted : shifted - 146'096) / 146'097;
  const auto doe = static_cast<std::uint64_t>(shifted - era * 146'097);
  const auto yoe = (doe - doe / 1'460 + doe / 36'524 - doe / 146'096) / 365;
  auto year = static_cast<std::int64_t>(yoe) + era * 400;
  const auto doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const auto mp = (5 * doy + 2) / 153;
  const auto day = static_cast<std::uint32_t>(doy - (153 * mp + 2) / 5 + 1);
  const auto month = static_cast<std::uint32_t>(mp < 10 ? mp + 3 : mp - 9);
  year += (month <= 2) ? 1 : 0;
  return CivilDate{year, month, day};
}

std::int64_t daysFromCivil(std::int64_t year, std::uint32_t month, std::uint32_t day) noexcept {
  year -= (month <= 2) ? 1 : 0;
  const auto era = (year >= 0 ? year : year - 399) / 400;
  const auto yoe = static_cast<std::uint64_t>(year - era * 400);
  const auto doy = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1;
  const auto doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146'097 + static_cast<std::int64_t>(doe) - 719'468;
}

bool parseAsciiDigits(const char* text, std::size_t count, std::uint32_t* outValue) noexcept {
  std::uint32_t value = 0;
  for (std::size_t index = 0; index < count; ++index) {
    const auto ch = text[index];
    if (ch < '0' || ch > '9') return false;
    value = value * 10U + static_cast<std::uint32_t>(ch - '0');
  }
  *outValue = value;
  return true;
}

void writeFixedDigits(char* destination, std::uint32_t value, std::size_t width) noexcept {
  for (std::size_t index = width; index > 0; --index) {
    destination[index - 1] = static_cast<char>('0' + (value % 10U));
    value /= 10U;
  }
}

}  // namespace

std::int32_t instantFormatIso8601(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0) return OFSN_ERR_NULL_PTR;
  // 先拒绝非 WALL 时钟，避免 validateInstant 对 MONOTONIC 触发无谓的 domain 懒初始化与 CSPRNG 调用。
  if (instantKind != kWall) return OFSN_ERR_INVALID_ARG;
  const auto valid = validateInstant(
      context, instantKind, instantNanoseconds, instantDomainHi, instantDomainLo);
  if (valid != OFSN_OK) return valid;
  if (instantSeconds < kMinIsoSeconds || instantSeconds > kMaxIsoSeconds) {
    return OFSN_ERR_INVALID_ARG;
  }

  auto days = instantSeconds / kSecondsPerDay;
  auto secondsOfDay = instantSeconds % kSecondsPerDay;
  if (secondsOfDay < 0) {
    --days;
    secondsOfDay += kSecondsPerDay;
  }
  const auto civil = civilFromDays(days);
  if (civil.year < 0 || civil.year > 9'999) return OFSN_ERR_INVALID_ARG;

  const auto hour = static_cast<std::uint32_t>(secondsOfDay / 3'600);
  const auto minute = static_cast<std::uint32_t>((secondsOfDay % 3'600) / 60);
  const auto second = static_cast<std::uint32_t>(secondsOfDay % 60);

  char buffer[32]{};
  writeFixedDigits(buffer + 0, static_cast<std::uint32_t>(civil.year), 4);
  buffer[4] = '-';
  writeFixedDigits(buffer + 5, civil.month, 2);
  buffer[7] = '-';
  writeFixedDigits(buffer + 8, civil.day, 2);
  buffer[10] = 'T';
  writeFixedDigits(buffer + 11, hour, 2);
  buffer[13] = ':';
  writeFixedDigits(buffer + 14, minute, 2);
  buffer[16] = ':';
  writeFixedDigits(buffer + 17, second, 2);

  std::size_t length = 19;
  if (instantNanoseconds > 0) {
    buffer[length++] = '.';
    char fraction[9]{};
    writeFixedDigits(fraction, static_cast<std::uint32_t>(instantNanoseconds), 9);
    std::size_t fractionLength = 9;
    while (fractionLength > 1 && fraction[fractionLength - 1] == '0') {
      --fractionLength;
    }
    std::memcpy(buffer + length, fraction, fractionLength);
    length += fractionLength;
  }
  buffer[length++] = 'Z';

  *requiredLength = static_cast<std::uint64_t>(length);
  if (output == nullptr && capacity == 0) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < length) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(output, buffer, length);
  return OFSN_OK;
}

std::int32_t instantParseIso8601(
    TimeCore* context,
    const char* text, std::uint64_t textLength,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (kind == nullptr || seconds == nullptr || nanoseconds == nullptr
      || domainHi == nullptr || domainLo == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (text == nullptr && textLength != 0) return OFSN_ERR_NULL_PTR;
  if (text == nullptr || textLength < 20 || textLength > 64) return OFSN_ERR_INVALID_ARG;

  const auto length = static_cast<std::size_t>(textLength);
  if (text[4] != '-' || text[7] != '-'
      || (text[10] != 'T' && text[10] != 't')
      || text[13] != ':' || text[16] != ':') {
    return OFSN_ERR_INVALID_ARG;
  }

  std::uint32_t year = 0;
  std::uint32_t month = 0;
  std::uint32_t day = 0;
  std::uint32_t hour = 0;
  std::uint32_t minute = 0;
  std::uint32_t second = 0;
  if (!parseAsciiDigits(text + 0, 4, &year)
      || !parseAsciiDigits(text + 5, 2, &month)
      || !parseAsciiDigits(text + 8, 2, &day)
      || !parseAsciiDigits(text + 11, 2, &hour)
      || !parseAsciiDigits(text + 14, 2, &minute)
      || !parseAsciiDigits(text + 17, 2, &second)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto maxDay = daysInMonth(static_cast<std::int64_t>(year), month);
  if (maxDay == 0 || day < 1 || day > maxDay || hour > 23 || minute > 59 || second > 59) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::size_t cursor = 19;
  std::int32_t parsedNanoseconds = 0;
  if (cursor < length && text[cursor] == '.') {
    ++cursor;
    std::size_t digits = 0;
    std::uint32_t scale = 100'000'000U;
    std::uint32_t value = 0;
    while (cursor < length && text[cursor] >= '0' && text[cursor] <= '9') {
      if (digits >= 9) return OFSN_ERR_INVALID_ARG;
      value += static_cast<std::uint32_t>(text[cursor] - '0') * scale;
      scale /= 10U;
      ++digits;
      ++cursor;
    }
    if (digits == 0) return OFSN_ERR_INVALID_ARG;
    parsedNanoseconds = static_cast<std::int32_t>(value);
  }

  if (cursor >= length) return OFSN_ERR_INVALID_ARG;
  std::int64_t offsetSeconds = 0;
  if (text[cursor] == 'Z' || text[cursor] == 'z') {
    if (cursor + 1 != length) return OFSN_ERR_INVALID_ARG;
  } else if (text[cursor] == '+' || text[cursor] == '-') {
    if (cursor + 6 != length || text[cursor + 3] != ':') return OFSN_ERR_INVALID_ARG;
    std::uint32_t offsetHour = 0;
    std::uint32_t offsetMinute = 0;
    if (!parseAsciiDigits(text + cursor + 1, 2, &offsetHour)
        || !parseAsciiDigits(text + cursor + 4, 2, &offsetMinute)
        || offsetHour > 23 || offsetMinute > 59) {
      return OFSN_ERR_INVALID_ARG;
    }
    offsetSeconds = static_cast<std::int64_t>(offsetHour) * 3'600
        + static_cast<std::int64_t>(offsetMinute) * 60;
    if (text[cursor] == '-') offsetSeconds = -offsetSeconds;
  } else {
    return OFSN_ERR_INVALID_ARG;
  }

  const auto utcSeconds = daysFromCivil(static_cast<std::int64_t>(year), month, day) * kSecondsPerDay
      + static_cast<std::int64_t>(hour) * 3'600
      + static_cast<std::int64_t>(minute) * 60
      + static_cast<std::int64_t>(second)
      - offsetSeconds;

  *kind = kWall;
  *seconds = utcSeconds;
  *nanoseconds = parsedNanoseconds;
  *domainHi = 0;
  *domainLo = 0;
  return OFSN_OK;
}

}  // namespace ofsl::time

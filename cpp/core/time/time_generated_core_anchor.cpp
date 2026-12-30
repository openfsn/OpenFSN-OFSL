#include "time_core.h"

// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/duration-instant
// WHY：raw C carrier seam 保持稳定，唯一生成 adapter 负责 typed value 投影。
#include "../../c_api/ofsn_time.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_runtime_errors.h"
#include "../../runtime/ofsn_status.h"

#include <exception>
#include <mutex>

namespace ofsl::time {

ofsn_status_t generatedCanonicalDecodeDuration(
    const std::uint8_t*, std::uint64_t, Duration*) noexcept;
ofsn_status_t generatedCanonicalEncodeDuration(
    const Duration&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeInstant(
    const std::uint8_t*, std::uint64_t, Instant*) noexcept;
ofsn_status_t generatedCanonicalEncodeInstant(
    const Instant&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeClockInfo(
    const ClockInfo&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

TimeCore& generatedCore() noexcept {
  static TimeCore core;
  return core;
}

std::mutex& generatedCoreMutex() noexcept {
  static std::mutex mutex;
  return mutex;
}

template <typename Callback>
ofsn_status_t invokeCore(Callback&& callback) noexcept {
  try {
    std::lock_guard<std::mutex> lock(generatedCoreMutex());
    return callback(generatedCore());
  } catch (...) {
    return static_cast<ofsn_status_t>(
        ofsl::runtime::statusFromException(std::current_exception()));
  }
}

}  // namespace

ofsn_status_t durationNormalize(
    const std::uint8_t* value, std::uint64_t valueLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Duration input;
  const auto decoded = generatedCanonicalDecodeDuration(value, valueLength, &input);
  if (decoded != OFSN_OK) return decoded;
  return invokeCore([&](TimeCore& core) {
    Duration candidate;
    const auto status = durationNormalize(
        &core, input.seconds, input.nanoseconds,
        &candidate.seconds, &candidate.nanoseconds);
    return status == OFSN_OK
        ? generatedCanonicalEncodeDuration(candidate, output, capacity, requiredLength)
        : status;
  });
}

ofsn_status_t durationCompare(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* order) noexcept {
  if (order == nullptr) return OFSN_ERR_NULL_PTR;
  Duration typedLeft;
  Duration typedRight;
  auto status = generatedCanonicalDecodeDuration(left, leftLength, &typedLeft);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeDuration(right, rightLength, &typedRight);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    return durationCompare(
        &core, typedLeft.seconds, typedLeft.nanoseconds,
        typedRight.seconds, typedRight.nanoseconds, order);
  });
}

ofsn_status_t durationAdd(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Duration typedLeft;
  Duration typedRight;
  auto status = generatedCanonicalDecodeDuration(left, leftLength, &typedLeft);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeDuration(right, rightLength, &typedRight);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    Duration candidate;
    const auto result = durationAdd(
        &core, typedLeft.seconds, typedLeft.nanoseconds,
        typedRight.seconds, typedRight.nanoseconds,
        &candidate.seconds, &candidate.nanoseconds);
    return result == OFSN_OK
        ? generatedCanonicalEncodeDuration(candidate, output, capacity, requiredLength)
        : result;
  });
}

ofsn_status_t durationSubtract(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Duration typedLeft;
  Duration typedRight;
  auto status = generatedCanonicalDecodeDuration(left, leftLength, &typedLeft);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeDuration(right, rightLength, &typedRight);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    Duration candidate;
    const auto result = durationSubtract(
        &core, typedLeft.seconds, typedLeft.nanoseconds,
        typedRight.seconds, typedRight.nanoseconds,
        &candidate.seconds, &candidate.nanoseconds);
    return result == OFSN_OK
        ? generatedCanonicalEncodeDuration(candidate, output, capacity, requiredLength)
        : result;
  });
}

ofsn_status_t durationConvert(
    const std::uint8_t* value, std::uint64_t valueLength,
    ofsn_time_time_unit_t unit, ofsn_time_time_rounding_t rounding,
    std::int64_t* result) noexcept {
  if (result == nullptr) return OFSN_ERR_NULL_PTR;
  Duration input;
  const auto status = generatedCanonicalDecodeDuration(value, valueLength, &input);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    return durationConvert(
        &core, input.seconds, input.nanoseconds, unit, rounding, result);
  });
}

ofsn_status_t instantCompare(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* order) noexcept {
  if (order == nullptr) return OFSN_ERR_NULL_PTR;
  Instant typedLeft;
  Instant typedRight;
  auto status = generatedCanonicalDecodeInstant(left, leftLength, &typedLeft);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeInstant(right, rightLength, &typedRight);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    return instantCompare(
        &core,
        typedLeft.kind, typedLeft.seconds, typedLeft.nanoseconds,
        typedLeft.domainHi, typedLeft.domainLo,
        typedRight.kind, typedRight.seconds, typedRight.nanoseconds,
        typedRight.domainHi, typedRight.domainLo, order);
  });
}

ofsn_status_t instantAddDuration(
    const std::uint8_t* instant, std::uint64_t instantLength,
    const std::uint8_t* duration, std::uint64_t durationLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Instant typedInstant;
  Duration typedDuration;
  auto status = generatedCanonicalDecodeInstant(instant, instantLength, &typedInstant);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeDuration(duration, durationLength, &typedDuration);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    Instant candidate;
    const auto result = instantAddDuration(
        &core,
        typedInstant.kind, typedInstant.seconds, typedInstant.nanoseconds,
        typedInstant.domainHi, typedInstant.domainLo,
        typedDuration.seconds, typedDuration.nanoseconds,
        &candidate.kind, &candidate.seconds, &candidate.nanoseconds,
        &candidate.domainHi, &candidate.domainLo);
    return result == OFSN_OK
        ? generatedCanonicalEncodeInstant(candidate, output, capacity, requiredLength)
        : result;
  });
}

ofsn_status_t instantSubtractDuration(
    const std::uint8_t* instant, std::uint64_t instantLength,
    const std::uint8_t* duration, std::uint64_t durationLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Instant typedInstant;
  Duration typedDuration;
  auto status = generatedCanonicalDecodeInstant(instant, instantLength, &typedInstant);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeDuration(duration, durationLength, &typedDuration);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    Instant candidate;
    const auto result = instantSubtractDuration(
        &core,
        typedInstant.kind, typedInstant.seconds, typedInstant.nanoseconds,
        typedInstant.domainHi, typedInstant.domainLo,
        typedDuration.seconds, typedDuration.nanoseconds,
        &candidate.kind, &candidate.seconds, &candidate.nanoseconds,
        &candidate.domainHi, &candidate.domainLo);
    return result == OFSN_OK
        ? generatedCanonicalEncodeInstant(candidate, output, capacity, requiredLength)
        : result;
  });
}

ofsn_status_t instantDifference(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Instant typedLeft;
  Instant typedRight;
  auto status = generatedCanonicalDecodeInstant(left, leftLength, &typedLeft);
  if (status != OFSN_OK) return status;
  status = generatedCanonicalDecodeInstant(right, rightLength, &typedRight);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    Duration candidate;
    const auto result = instantDifference(
        &core,
        typedLeft.kind, typedLeft.seconds, typedLeft.nanoseconds,
        typedLeft.domainHi, typedLeft.domainLo,
        typedRight.kind, typedRight.seconds, typedRight.nanoseconds,
        typedRight.domainHi, typedRight.domainLo,
        &candidate.seconds, &candidate.nanoseconds);
    return result == OFSN_OK
        ? generatedCanonicalEncodeDuration(candidate, output, capacity, requiredLength)
        : result;
  });
}

ofsn_status_t clockGetTime(
    ofsn_time_clock_kind_t kind,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return invokeCore([&](TimeCore& core) {
    Instant candidate;
    candidate.kind = kind;
    const auto status = clockGetTime(
        &core, kind, &candidate.seconds, &candidate.nanoseconds,
        &candidate.domainHi, &candidate.domainLo);
    return status == OFSN_OK
        ? generatedCanonicalEncodeInstant(candidate, output, capacity, requiredLength)
        : status;
  });
}

ofsn_status_t clockGetInfo(
    ofsn_time_clock_kind_t kind,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return invokeCore([&](TimeCore& core) {
    ClockInfo candidate;
    std::int32_t supported = 0;
    const auto status = clockGetInfo(
        &core, kind, &supported, &candidate.resolution.seconds,
        &candidate.resolution.nanoseconds, &candidate.version);
    candidate.supported = supported != 0;
    return status == OFSN_OK
        ? generatedCanonicalEncodeClockInfo(candidate, output, capacity, requiredLength)
        : status;
  });
}

ofsn_status_t instantFormatIso8601(
    const std::uint8_t* instant, std::uint64_t instantLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  Instant typedInstant;
  const auto status = generatedCanonicalDecodeInstant(instant, instantLength, &typedInstant);
  if (status != OFSN_OK) return status;
  return invokeCore([&](TimeCore& core) {
    return instantFormatIso8601(
        &core,
        typedInstant.kind, typedInstant.seconds, typedInstant.nanoseconds,
        typedInstant.domainHi, typedInstant.domainLo,
        output, capacity, requiredLength);
  });
}

ofsn_status_t instantParseIso8601(
    const char* text, std::uint64_t textLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return invokeCore([&](TimeCore& core) {
    Instant candidate;
    const auto status = instantParseIso8601(
        &core, text, textLength,
        &candidate.kind, &candidate.seconds, &candidate.nanoseconds,
        &candidate.domainHi, &candidate.domainLo);
    return status == OFSN_OK
        ? generatedCanonicalEncodeInstant(candidate, output, capacity, requiredLength)
        : status;
  });
}

ofsn_status_t generatedCanonicalDecodeIsoDurationParts(
    const std::uint8_t*, std::uint64_t, IsoDurationParts*) noexcept;
ofsn_status_t generatedCanonicalEncodeIsoDurationParts(
    const IsoDurationParts&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

ofsn_status_t calendarAddMonths(
    const char* isoDateTimeUtc, std::uint64_t isoDateTimeUtcLength,
    std::int32_t deltaMonths,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return invokeCore([&](TimeCore& core) {
    return calendarAddMonths(
        &core, isoDateTimeUtc, isoDateTimeUtcLength, deltaMonths, output, capacity, requiredLength);
  });
}

ofsn_status_t calendarAddYears(
    const char* isoDateTimeUtc, std::uint64_t isoDateTimeUtcLength,
    std::int32_t deltaYears,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return invokeCore([&](TimeCore& core) {
    return calendarAddYears(
        &core, isoDateTimeUtc, isoDateTimeUtcLength, deltaYears, output, capacity, requiredLength);
  });
}

ofsn_status_t isoDurationParse(
    const char* durationText, std::uint64_t durationTextLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return invokeCore([&](TimeCore& core) {
    IsoDurationParts parts{};
    const auto status = isoDurationParse(&core, durationText, durationTextLength, &parts);
    return status == OFSN_OK
        ? generatedCanonicalEncodeIsoDurationParts(parts, output, capacity, requiredLength)
        : status;
  });
}

ofsn_status_t isoDurationFormat(
    const std::uint8_t* parts, std::uint64_t partsLength,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  IsoDurationParts typed{};
  const auto decoded = generatedCanonicalDecodeIsoDurationParts(parts, partsLength, &typed);
  if (decoded != OFSN_OK) return decoded;
  return invokeCore([&](TimeCore& core) {
    return isoDurationFormat(&core, typed, output, capacity, requiredLength);
  });
}

}  // namespace ofsl::time

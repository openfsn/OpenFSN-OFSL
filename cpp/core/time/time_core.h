#ifndef OPENFSN_OFSL_CPP_CORE_TIME_TIME_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_TIME_TIME_CORE_H_

// Time 唯一 Core：集中保持时间归一化、clock domain 与失败原子性。

// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/duration-instant
// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/clock-provider

#include <cstdint>

#include "../../runtime/ofsn_abi.h"

namespace ofsl::time {

struct Duration final {
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
};

struct Instant final {
  std::int32_t kind = 0;
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  std::uint64_t domainHi = 0;
  std::uint64_t domainLo = 0;
};

struct ClockInfo final {
  bool supported = false;
  Duration resolution;
  std::uint64_t version = 0;
};

class TimeCore final {
public:
  std::int32_t ensureDomain(std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept;
  bool domainMatches(std::uint64_t domainHi, std::uint64_t domainLo) const noexcept;
  bool acceptMonotonic(std::int64_t seconds, std::int32_t nanoseconds) noexcept;

private:
  bool domainReady_ = false;
  std::uint64_t domainHi_ = 0;
  std::uint64_t domainLo_ = 0;
  bool monotonicReady_ = false;
  std::int64_t lastMonotonicSeconds_ = 0;
  std::int32_t lastMonotonicNanoseconds_ = 0;
};

std::int32_t durationNormalize(
    TimeCore* context, std::int64_t inputSeconds, std::int32_t inputNanoseconds,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept;
std::int32_t durationCompare(
    TimeCore* context,
    std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::int32_t* order) noexcept;
std::int32_t durationAdd(
    TimeCore* context,
    std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept;
std::int32_t durationSubtract(
    TimeCore* context,
    std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept;
std::int32_t durationConvert(
    TimeCore* context, std::int64_t inputSeconds, std::int32_t inputNanoseconds,
    std::int32_t unit, std::int32_t rounding, std::int64_t* value) noexcept;

std::int32_t instantCompare(
    TimeCore* context,
    std::int32_t leftKind, std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::uint64_t leftDomainHi, std::uint64_t leftDomainLo,
    std::int32_t rightKind, std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::uint64_t rightDomainHi, std::uint64_t rightDomainLo,
    std::int32_t* order) noexcept;
std::int32_t instantAddDuration(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    std::int64_t durationSeconds, std::int32_t durationNanoseconds,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept;
std::int32_t instantSubtractDuration(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    std::int64_t durationSeconds, std::int32_t durationNanoseconds,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept;
std::int32_t instantDifference(
    TimeCore* context,
    std::int32_t leftKind, std::int64_t leftSeconds, std::int32_t leftNanoseconds,
    std::uint64_t leftDomainHi, std::uint64_t leftDomainLo,
    std::int32_t rightKind, std::int64_t rightSeconds, std::int32_t rightNanoseconds,
    std::uint64_t rightDomainHi, std::uint64_t rightDomainLo,
    std::int64_t* seconds, std::int32_t* nanoseconds) noexcept;

std::int32_t clockGetTime(
    TimeCore* context, std::int32_t kind,
    std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept;
std::int32_t clockGetInfo(
    TimeCore* context, std::int32_t kind,
    std::int32_t* supported, std::int64_t* resolutionSeconds,
    std::int32_t* resolutionNanoseconds, std::uint64_t* version) noexcept;
std::int32_t instantFormatIso8601(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t instantParseIso8601(
    TimeCore* context,
    const char* text, std::uint64_t textLength,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept;

}  // namespace ofsl::time

#include "../ofstd/ofstd_storage.h"

namespace ofsl::time {

// v2.14.0 日历、RFC-3339 与嵌入式 IANA 时区入口（由 time_calendar_core.cpp 绑定 Plan0039 锚点）。
struct DateTime final {
  std::int32_t year = 0;
  std::int32_t month = 1;
  std::int32_t day = 1;
  std::int32_t hour = 0;
  std::int32_t minute = 0;
  std::int32_t second = 0;
  std::int32_t nanosecond = 0;
  std::int32_t offsetSeconds = 0;
  std::int32_t weekday = 1;
  std::int32_t dayOfYear = 1;
  bool isDst = false;
  ofsl::ofstd::TextStorage abbreviation;
};

struct TimeZoneInfo final {
  ofsl::ofstd::TextStorage name;
  std::int32_t offsetSeconds = 0;
  bool isDst = false;
  ofsl::ofstd::TextStorage abbreviation;
};

std::int32_t calendarIsLeapYear(
    TimeCore* context, std::int32_t year, std::int32_t* isLeap) noexcept;
std::int32_t calendarDaysInMonth(
    TimeCore* context, std::int32_t year, std::int32_t month, std::int32_t* days) noexcept;
std::int32_t calendarFromInstant(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    const char* timeZone, std::uint64_t timeZoneLength,
    DateTime* outDateTime) noexcept;
std::int32_t calendarToInstant(
    TimeCore* context,
    std::int32_t year, std::int32_t month, std::int32_t day,
    std::int32_t hour, std::int32_t minute, std::int32_t second, std::int32_t nanosecond,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::int32_t disambiguation,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept;
std::int32_t calendarFormatRfc3339(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t calendarParseRfc3339(
    TimeCore* context,
    const char* text, std::uint64_t textLength,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept;
std::int32_t timeZoneInfo(
    TimeCore* context,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    TimeZoneInfo* outInfo) noexcept;
std::int32_t timeZoneList(
    TimeCore* context,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t timeZoneExists(
    TimeCore* context,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::int32_t* exists) noexcept;

// ISO-8601 Duration 结构化分量与公历月/年算术增量接口。
struct IsoDurationParts final {
  bool negative = false;
  std::uint32_t years = 0;
  std::uint32_t months = 0;
  std::uint32_t weeks = 0;
  std::uint32_t days = 0;
  std::uint32_t hours = 0;
  std::uint32_t minutes = 0;
  std::uint64_t seconds = 0;
  std::uint32_t nanoseconds = 0;
};

std::int32_t calendarAddMonths(
    TimeCore* context,
    const char* isoDateTimeUtc, std::uint64_t isoDateTimeUtcLength,
    std::int32_t deltaMonths,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t calendarAddYears(
    TimeCore* context,
    const char* isoDateTimeUtc, std::uint64_t isoDateTimeUtcLength,
    std::int32_t deltaYears,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t isoDurationParse(
    TimeCore* context,
    const char* durationText, std::uint64_t durationTextLength,
    IsoDurationParts* outParts) noexcept;
std::int32_t isoDurationFormat(
    TimeCore* context,
    const IsoDurationParts& parts,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

}  // namespace ofsl::time

#endif

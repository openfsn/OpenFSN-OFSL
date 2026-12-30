// @aiep ofsl-ofstd-plan-0039-v2-14-encoding-math-collections-calendar#feature/plan0039-calendar-lane

#include "time_core.h"

// 基于 Layer 0 静态库 ofsl_cctz 与嵌入式压缩 IANA tzdata 2026f 实现日历、RFC-3339 与时区语义。

#include "../../c_api/ofsn_time.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_status.h"
#include "ofsl_embedded_tzdata.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::time {

ofsn_status_t generatedCanonicalDecodeInstant(
    const std::uint8_t*, std::uint64_t, Instant*) noexcept;
ofsn_status_t generatedCanonicalEncodeInstant(
    const Instant&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeDateTime(
    const DateTime&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeTimeZoneInfo(
    const TimeZoneInfo&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

constexpr std::int64_t kNanosPerSecond = 1'000'000'000LL;
constexpr std::int64_t kSecondsPerDay = 86'400LL;
constexpr std::int32_t kMinGregorianYear = -999'999;
constexpr std::int32_t kMaxGregorianYear = 999'999;
constexpr std::int32_t kMinRfc3339Year = 0;
constexpr std::int32_t kMaxRfc3339Year = 9'999;
constexpr std::int32_t kWallClock = 1;

bool isValidGregorianYear(std::int32_t year) noexcept {
  return year >= kMinGregorianYear && year <= kMaxGregorianYear;
}

bool isGregorianLeapYear(std::int32_t year) noexcept {
  return (year % 4 == 0) && (year % 100 != 0 || year % 400 == 0);
}

std::int32_t gregorianDaysInMonth(std::int32_t year, std::int32_t month) noexcept {
  static constexpr std::int32_t kMonthDays[12] = {
      31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month < 1 || month > 12) return 0;
  if (month == 2 && isGregorianLeapYear(year)) return 29;
  return kMonthDays[month - 1];
}

// 仅接受合法 WALL Instant（非 MONOTONIC 且非零 domain 均无效，且不触发随机域初始化）。
std::int32_t validateWallInstant(
    std::int32_t kind,
    std::int32_t nanoseconds,
    std::uint64_t domainHi,
    std::uint64_t domainLo) noexcept {
  if (kind != kWallClock) return OFSN_ERR_INVALID_ARG;
  if (nanoseconds < 0 || nanoseconds >= kNanosPerSecond) return OFSN_ERR_INVALID_ARG;
  if (domainHi != 0 || domainLo != 0) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

bool equalsLiteral(const char* text, std::size_t length, const char* literal) noexcept {
  const std::size_t literalLen = std::strlen(literal);
  return text != nullptr && length == literalLen && std::memcmp(text, literal, literalLen) == 0;
}

bool isUtcSlashOrAliasZ(const char* timeZone, std::size_t timeZoneLength) noexcept {
  return equalsLiteral(timeZone, timeZoneLength, "UTC")
      || equalsLiteral(timeZone, timeZoneLength, "Etc/UTC")
      || equalsLiteral(timeZone, timeZoneLength, "Etc/GMT");
}

bool parseAsciiDigits(const char* text, std::size_t count, std::uint32_t* outValue) noexcept {
  std::uint32_t value = 0;
  for (std::size_t index = 0; index < count; ++index) {
    const char ch = text[index];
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

std::int64_t daysFromCivil(std::int64_t year, std::uint32_t month, std::uint32_t day) noexcept {
  year -= (month <= 2U) ? 1 : 0;
  const auto era = (year >= 0 ? year : year - 399) / 400;
  const auto yoe = static_cast<std::uint64_t>(year - era * 400);
  const auto doy = (153U * (month > 2U ? month - 3U : month + 9U) + 2U) / 5U + day - 1U;
  const auto doe = yoe * 365ULL + yoe / 4ULL - yoe / 100ULL + doy;
  return era * 146'097LL + static_cast<std::int64_t>(doe) - 719'468LL;
}

std::size_t canonicalJsonStringLength(const char* text, std::size_t length) noexcept {
  // IANA 时区名均为 ASCII 安全字符，仍保留完整 JSON 转义长度计算以确保规范输出。
  std::size_t total = 2U;
  for (std::size_t index = 0; index < length; ++index) {
    const auto byte = static_cast<unsigned char>(text[index]);
    if (byte == '"' || byte == '\\' || byte == '\b' || byte == '\f'
        || byte == '\n' || byte == '\r' || byte == '\t') {
      total += 2U;
    } else if (byte < 0x20U) {
      total += 6U;
    } else {
      total += 1U;
    }
  }
  return total;
}

std::size_t writeCanonicalJsonString(std::uint8_t* dst, const char* text, std::size_t length) noexcept {
  static constexpr char kHex[] = "0123456789abcdef";
  std::size_t pos = 0U;
  dst[pos++] = static_cast<std::uint8_t>('"');
  for (std::size_t index = 0; index < length; ++index) {
    const auto byte = static_cast<unsigned char>(text[index]);
    switch (byte) {
      case '"':
        dst[pos++] = static_cast<std::uint8_t>('\\');
        dst[pos++] = static_cast<std::uint8_t>('"');
        break;
      case '\\':
        dst[pos++] = static_cast<std::uint8_t>('\\');
        dst[pos++] = static_cast<std::uint8_t>('\\');
        break;
      case '\b':
        dst[pos++] = static_cast<std::uint8_t>('\\');
        dst[pos++] = static_cast<std::uint8_t>('b');
        break;
      case '\f':
        dst[pos++] = static_cast<std::uint8_t>('\\');
        dst[pos++] = static_cast<std::uint8_t>('f');
        break;
      case '\n':
        dst[pos++] = static_cast<std::uint8_t>('\\');
        dst[pos++] = static_cast<std::uint8_t>('n');
        break;
      case '\r':
        dst[pos++] = static_cast<std::uint8_t>('\\');
        dst[pos++] = static_cast<std::uint8_t>('r');
        break;
      case '\t':
        dst[pos++] = static_cast<std::uint8_t>('\\');
        dst[pos++] = static_cast<std::uint8_t>('t');
        break;
      default:
        if (byte < 0x20U) {
          dst[pos++] = static_cast<std::uint8_t>('\\');
          dst[pos++] = static_cast<std::uint8_t>('u');
          dst[pos++] = static_cast<std::uint8_t>('0');
          dst[pos++] = static_cast<std::uint8_t>('0');
          dst[pos++] = static_cast<std::uint8_t>(kHex[(byte >> 4U) & 0x0fU]);
          dst[pos++] = static_cast<std::uint8_t>(kHex[byte & 0x0fU]);
        } else {
          dst[pos++] = static_cast<std::uint8_t>(byte);
        }
        break;
    }
  }
  dst[pos++] = static_cast<std::uint8_t>('"');
  return pos;
}

}  // namespace

std::int32_t calendarIsLeapYear(
    TimeCore* context, std::int32_t year, std::int32_t* isLeap) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (isLeap == nullptr) return OFSN_ERR_NULL_PTR;
  if (!isValidGregorianYear(year)) return OFSN_ERR_INVALID_ARG;
  *isLeap = isGregorianLeapYear(year) ? 1 : 0;
  return OFSN_OK;
}

std::int32_t calendarDaysInMonth(
    TimeCore* context, std::int32_t year, std::int32_t month, std::int32_t* days) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (days == nullptr) return OFSN_ERR_NULL_PTR;
  if (!isValidGregorianYear(year)) return OFSN_ERR_INVALID_ARG;
  const std::int32_t result = gregorianDaysInMonth(year, month);
  if (result == 0) return OFSN_ERR_INVALID_ARG;
  *days = result;
  return OFSN_OK;
}

std::int32_t calendarFromInstant(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    const char* timeZone, std::uint64_t timeZoneLength,
    DateTime* outDateTime) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (outDateTime == nullptr) return OFSN_ERR_NULL_PTR;
  if (timeZone == nullptr && timeZoneLength != 0U) return OFSN_ERR_NULL_PTR;

  const auto validInstant = validateWallInstant(
      instantKind, instantNanoseconds, instantDomainHi, instantDomainLo);
  if (validInstant != OFSN_OK) return validInstant;

  if (timeZone == nullptr || timeZoneLength == 0U) return OFSN_ERR_INVALID_ARG;
  ofsl::tzdata::ResolvedCivilTime civil{};
  if (!ofsl::tzdata::ResolveInstantToCivil(
          timeZone, static_cast<std::size_t>(timeZoneLength), instantSeconds, &civil)) {
    return OFSN_ERR_INVALID_ARG;
  }

  return ofsl::runtime::invokeWithExceptionStatus([&] {
    DateTime candidate{};
    candidate.year = civil.year;
    candidate.month = civil.month;
    candidate.day = civil.day;
    candidate.hour = civil.hour;
    candidate.minute = civil.minute;
    candidate.second = civil.second;
    candidate.nanosecond = instantNanoseconds;
    candidate.offsetSeconds = civil.offset_seconds;
    candidate.weekday = civil.weekday;
    candidate.dayOfYear = civil.day_of_year;
    candidate.isDst = civil.is_dst;
    candidate.abbreviation.assign(civil.abbreviation, civil.abbreviation_len);
    *outDateTime = std::move(candidate);
  });
}

std::int32_t calendarToInstant(
    TimeCore* context,
    std::int32_t year, std::int32_t month, std::int32_t day,
    std::int32_t hour, std::int32_t minute, std::int32_t second, std::int32_t nanosecond,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::int32_t disambiguation,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (kind == nullptr || seconds == nullptr || nanoseconds == nullptr
      || domainHi == nullptr || domainLo == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (timeZone == nullptr && timeZoneLength != 0U) return OFSN_ERR_NULL_PTR;

  if (!isValidGregorianYear(year)) return OFSN_ERR_INVALID_ARG;
  const std::int32_t maxDay = gregorianDaysInMonth(year, month);
  if (maxDay == 0 || day < 1 || day > maxDay) return OFSN_ERR_INVALID_ARG;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (nanosecond < 0 || nanosecond >= kNanosPerSecond) return OFSN_ERR_INVALID_ARG;
  if (disambiguation < OFSN_TIME_TIME_ZONE_DISAMBIGUATION_COMPATIBLE
      || disambiguation > OFSN_TIME_TIME_ZONE_DISAMBIGUATION_REJECT) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (timeZone == nullptr || timeZoneLength == 0U) return OFSN_ERR_INVALID_ARG;

  ofsl::tzdata::ResolvedCivilLookup lookup{};
  if (!ofsl::tzdata::ResolveCivilToInstant(
          timeZone, static_cast<std::size_t>(timeZoneLength),
          year, month, day, hour, minute, second, &lookup)) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::int64_t resolvedSeconds = lookup.pre_seconds;
  if (lookup.kind == ofsl::tzdata::CivilLookupKind::kSkipped) {
    // 核实 CCTZ civil_lookup：SKIPPED 时 pre >= trans > post（pre 按跳前偏移，如 03:30 EDT；post 按跳后偏移，如 01:30 EST）。
    switch (disambiguation) {
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_COMPATIBLE:
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_LATEST:
        resolvedSeconds = lookup.pre_seconds;
        break;
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_EARLIEST:
        resolvedSeconds = lookup.post_seconds;
        break;
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_REJECT:
        return OFSN_ERR_INVALID_ARG;
      default:
        return OFSN_ERR_INVALID_ARG;
    }
  } else if (lookup.kind == ofsl::tzdata::CivilLookupKind::kRepeated) {
    // 核实 CCTZ civil_lookup：REPEATED 时 pre < trans <= post（pre 为较早夏令时，post 为较晚标准时）。
    switch (disambiguation) {
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_COMPATIBLE:
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_EARLIEST:
        resolvedSeconds = lookup.pre_seconds;
        break;
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_LATEST:
        resolvedSeconds = lookup.post_seconds;
        break;
      case OFSN_TIME_TIME_ZONE_DISAMBIGUATION_REJECT:
        return OFSN_ERR_INVALID_ARG;
      default:
        return OFSN_ERR_INVALID_ARG;
    }
  }

  *kind = kWallClock;
  *seconds = resolvedSeconds;
  *nanoseconds = nanosecond;
  *domainHi = 0U;
  *domainLo = 0U;
  return OFSN_OK;
}

std::int32_t calendarFormatRfc3339(
    TimeCore* context,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (timeZone == nullptr && timeZoneLength != 0U) return OFSN_ERR_NULL_PTR;

  const auto validInstant = validateWallInstant(
      instantKind, instantNanoseconds, instantDomainHi, instantDomainLo);
  if (validInstant != OFSN_OK) return validInstant;

  if (timeZone == nullptr || timeZoneLength == 0U) return OFSN_ERR_INVALID_ARG;
  ofsl::tzdata::ResolvedCivilTime civil{};
  if (!ofsl::tzdata::ResolveInstantToCivil(
          timeZone, static_cast<std::size_t>(timeZoneLength), instantSeconds, &civil)) {
    return OFSN_ERR_INVALID_ARG;
  }

  // RFC-3339 严格限定四位公历年份 [0000, 9999]。
  if (civil.year < kMinRfc3339Year || civil.year > kMaxRfc3339Year) {
    return OFSN_ERR_INVALID_ARG;
  }

  const bool useZ = isUtcSlashOrAliasZ(timeZone, static_cast<std::size_t>(timeZoneLength));
  if (!useZ && (civil.offset_seconds % 60 != 0)) {
    // 历史地方平太阳时（LMT）含非整分偏移秒，RFC-3339 ±HH:MM 无法无损表达。
    return OFSN_ERR_INVALID_ARG;
  }

  char buffer[48]{};
  writeFixedDigits(buffer + 0, static_cast<std::uint32_t>(civil.year), 4U);
  buffer[4] = '-';
  writeFixedDigits(buffer + 5, static_cast<std::uint32_t>(civil.month), 2U);
  buffer[7] = '-';
  writeFixedDigits(buffer + 8, static_cast<std::uint32_t>(civil.day), 2U);
  buffer[10] = 'T';
  writeFixedDigits(buffer + 11, static_cast<std::uint32_t>(civil.hour), 2U);
  buffer[13] = ':';
  writeFixedDigits(buffer + 14, static_cast<std::uint32_t>(civil.minute), 2U);
  buffer[16] = ':';
  writeFixedDigits(buffer + 17, static_cast<std::uint32_t>(civil.second), 2U);

  std::size_t length = 19U;
  if (instantNanoseconds > 0) {
    buffer[length++] = '.';
    char fraction[9]{};
    writeFixedDigits(fraction, static_cast<std::uint32_t>(instantNanoseconds), 9U);
    std::size_t fractionLength = 9U;
    while (fractionLength > 1U && fraction[fractionLength - 1U] == '0') {
      --fractionLength;
    }
    std::memcpy(buffer + length, fraction, fractionLength);
    length += fractionLength;
  }

  if (useZ) {
    buffer[length++] = 'Z';
  } else {
    const bool negative = civil.offset_seconds < 0;
    const std::int32_t absOffset = negative ? -civil.offset_seconds : civil.offset_seconds;
    const std::uint32_t offsetHours = static_cast<std::uint32_t>(absOffset / 3'600);
    const std::uint32_t offsetMinutes = static_cast<std::uint32_t>((absOffset % 3'600) / 60);
    buffer[length++] = negative ? '-' : '+';
    writeFixedDigits(buffer + length, offsetHours, 2U);
    length += 2U;
    buffer[length++] = ':';
    writeFixedDigits(buffer + length, offsetMinutes, 2U);
    length += 2U;
  }

  *requiredLength = static_cast<std::uint64_t>(length);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < length) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(output, buffer, length);
  return OFSN_OK;
}

std::int32_t calendarParseRfc3339(
    TimeCore* context,
    const char* text, std::uint64_t textLength,
    std::int32_t* kind, std::int64_t* seconds, std::int32_t* nanoseconds,
    std::uint64_t* domainHi, std::uint64_t* domainLo) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (kind == nullptr || seconds == nullptr || nanoseconds == nullptr
      || domainHi == nullptr || domainLo == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (text == nullptr && textLength != 0U) return OFSN_ERR_NULL_PTR;
  if (text == nullptr || textLength < 20U || textLength > 64U) return OFSN_ERR_INVALID_ARG;

  const std::size_t length = static_cast<std::size_t>(textLength);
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
  if (!parseAsciiDigits(text + 0, 4U, &year)
      || !parseAsciiDigits(text + 5, 2U, &month)
      || !parseAsciiDigits(text + 8, 2U, &day)
      || !parseAsciiDigits(text + 11, 2U, &hour)
      || !parseAsciiDigits(text + 14, 2U, &minute)
      || !parseAsciiDigits(text + 17, 2U, &second)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::int32_t maxDay = gregorianDaysInMonth(
      static_cast<std::int32_t>(year), static_cast<std::int32_t>(month));
  if (maxDay == 0 || day < 1U || day > static_cast<std::uint32_t>(maxDay)
      || hour > 23U || minute > 59U || second > 59U) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::size_t cursor = 19U;
  std::int32_t parsedNanoseconds = 0;
  if (cursor < length && text[cursor] == '.') {
    ++cursor;
    std::size_t digits = 0U;
    std::uint32_t scale = 100'000'000U;
    std::uint32_t value = 0U;
    while (cursor < length && text[cursor] >= '0' && text[cursor] <= '9') {
      if (digits >= 9U) return OFSN_ERR_INVALID_ARG;
      value += static_cast<std::uint32_t>(text[cursor] - '0') * scale;
      scale /= 10U;
      ++digits;
      ++cursor;
    }
    if (digits == 0U) return OFSN_ERR_INVALID_ARG;
    parsedNanoseconds = static_cast<std::int32_t>(value);
  }

  if (cursor >= length) return OFSN_ERR_INVALID_ARG;
  std::int64_t offsetSeconds = 0;
  if (text[cursor] == 'Z' || text[cursor] == 'z') {
    if (cursor + 1U != length) return OFSN_ERR_INVALID_ARG;
  } else if (text[cursor] == '+' || text[cursor] == '-') {
    if (cursor + 6U != length || text[cursor + 3U] != ':') return OFSN_ERR_INVALID_ARG;
    std::uint32_t offsetHour = 0U;
    std::uint32_t offsetMinute = 0U;
    if (!parseAsciiDigits(text + cursor + 1U, 2U, &offsetHour)
        || !parseAsciiDigits(text + cursor + 4U, 2U, &offsetMinute)
        || offsetHour > 23U || offsetMinute > 59U) {
      return OFSN_ERR_INVALID_ARG;
    }
    offsetSeconds = static_cast<std::int64_t>(offsetHour) * 3'600LL
        + static_cast<std::int64_t>(offsetMinute) * 60LL;
    if (text[cursor] == '-') offsetSeconds = -offsetSeconds;
  } else {
    return OFSN_ERR_INVALID_ARG;
  }

  const std::int64_t utcSeconds = daysFromCivil(static_cast<std::int64_t>(year), month, day) * kSecondsPerDay
      + static_cast<std::int64_t>(hour) * 3'600LL
      + static_cast<std::int64_t>(minute) * 60LL
      + static_cast<std::int64_t>(second)
      - offsetSeconds;

  *kind = kWallClock;
  *seconds = utcSeconds;
  *nanoseconds = parsedNanoseconds;
  *domainHi = 0U;
  *domainLo = 0U;
  return OFSN_OK;
}

std::int32_t timeZoneInfo(
    TimeCore* context,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::int32_t instantKind, std::int64_t instantSeconds, std::int32_t instantNanoseconds,
    std::uint64_t instantDomainHi, std::uint64_t instantDomainLo,
    TimeZoneInfo* outInfo) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  if (timeZone == nullptr && timeZoneLength != 0U) return OFSN_ERR_NULL_PTR;

  const auto validInstant = validateWallInstant(
      instantKind, instantNanoseconds, instantDomainHi, instantDomainLo);
  if (validInstant != OFSN_OK) return validInstant;

  if (timeZone == nullptr || timeZoneLength == 0U) return OFSN_ERR_INVALID_ARG;
  ofsl::tzdata::ResolvedZoneInfo resolved{};
  if (!ofsl::tzdata::QueryTimeZoneInfo(
          timeZone, static_cast<std::size_t>(timeZoneLength), instantSeconds, &resolved)) {
    return OFSN_ERR_INVALID_ARG;
  }

  return ofsl::runtime::invokeWithExceptionStatus([&] {
    TimeZoneInfo candidate{};
    candidate.name.assign(timeZone, static_cast<std::size_t>(timeZoneLength));
    candidate.offsetSeconds = resolved.offset_seconds;
    candidate.isDst = resolved.is_dst;
    candidate.abbreviation.assign(resolved.abbreviation, resolved.abbreviation_len);
    *outInfo = std::move(candidate);
  });
}

std::int32_t timeZoneList(
    TimeCore* context,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;

  const std::size_t count = ofsl::tzdata::ZoneCount();
  std::size_t totalLength = 2U;  // '[' 与 ']'
  for (std::size_t index = 0U; index < count; ++index) {
    const char* name = nullptr;
    std::size_t nameLen = 0U;
    if (!ofsl::tzdata::ZoneNameAt(index, &name, &nameLen)) {
      return OFSN_ERR_INTERNAL;
    }
    if (index > 0U) totalLength += 1U;
    totalLength += canonicalJsonStringLength(name, nameLen);
  }

  *requiredLength = static_cast<std::uint64_t>(totalLength);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < totalLength) return OFSN_ERR_BUFFER_TOO_SMALL;

  std::size_t cursor = 0U;
  output[cursor++] = static_cast<std::uint8_t>('[');
  for (std::size_t index = 0U; index < count; ++index) {
    const char* name = nullptr;
    std::size_t nameLen = 0U;
    if (!ofsl::tzdata::ZoneNameAt(index, &name, &nameLen)) {
      return OFSN_ERR_INTERNAL;
    }
    if (index > 0U) output[cursor++] = static_cast<std::uint8_t>(',');
    cursor += writeCanonicalJsonString(output + cursor, name, nameLen);
  }
  output[cursor++] = static_cast<std::uint8_t>(']');
  return OFSN_OK;
}

std::int32_t timeZoneExists(
    TimeCore* context,
    const char* timeZone, std::uint64_t timeZoneLength,
    std::int32_t* exists) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (exists == nullptr) return OFSN_ERR_NULL_PTR;
  if (timeZone == nullptr && timeZoneLength != 0U) return OFSN_ERR_NULL_PTR;

  if (timeZone == nullptr || timeZoneLength == 0U) {
    *exists = 0;
    return OFSN_OK;
  }
  *exists = ofsl::tzdata::HasZoneName(timeZone, static_cast<std::size_t>(timeZoneLength)) ? 1 : 0;
  return OFSN_OK;
}

// 以下 9 个无 TimeCore 参数入口与生成胶水 time_c_api.part-000.cpp 声明精确对齐。

ofsn_status_t calendarIsLeapYear(std::int32_t year, std::int32_t* out_value) noexcept {
  TimeCore core;
  return calendarIsLeapYear(&core, year, out_value);
}

ofsn_status_t calendarDaysInMonth(
    std::int32_t year, std::int32_t month, std::int32_t* out_value) noexcept {
  TimeCore core;
  return calendarDaysInMonth(&core, year, month, out_value);
}

ofsn_status_t calendarFromInstant(
    const std::uint8_t* instant, std::uint64_t instant_len,
    const char* time_zone, std::uint64_t time_zone_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (time_zone == nullptr && time_zone_len != 0U) return OFSN_ERR_NULL_PTR;

  Instant typedInstant{};
  const auto decoded = generatedCanonicalDecodeInstant(instant, instant_len, &typedInstant);
  if (decoded != OFSN_OK) return decoded;

  TimeCore core;
  DateTime dt{};
  const auto status = calendarFromInstant(
      &core,
      typedInstant.kind, typedInstant.seconds, typedInstant.nanoseconds,
      typedInstant.domainHi, typedInstant.domainLo,
      time_zone, time_zone_len, &dt);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeDateTime(dt, out_buf, out_cap, out_len);
}

ofsn_status_t calendarToInstant(
    std::int32_t year, std::int32_t month, std::int32_t day,
    std::int32_t hour, std::int32_t minute, std::int32_t second, std::int32_t nanosecond,
    const char* time_zone, std::uint64_t time_zone_len,
    ofsn_time_time_zone_disambiguation_t disambiguation,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (time_zone == nullptr && time_zone_len != 0U) return OFSN_ERR_NULL_PTR;

  TimeCore core;
  Instant resolved{};
  const auto status = calendarToInstant(
      &core,
      year, month, day, hour, minute, second, nanosecond,
      time_zone, time_zone_len, disambiguation,
      &resolved.kind, &resolved.seconds, &resolved.nanoseconds,
      &resolved.domainHi, &resolved.domainLo);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeInstant(resolved, out_buf, out_cap, out_len);
}

ofsn_status_t calendarFormatRfc3339(
    const std::uint8_t* instant, std::uint64_t instant_len,
    const char* time_zone, std::uint64_t time_zone_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (time_zone == nullptr && time_zone_len != 0U) return OFSN_ERR_NULL_PTR;

  Instant typedInstant{};
  const auto decoded = generatedCanonicalDecodeInstant(instant, instant_len, &typedInstant);
  if (decoded != OFSN_OK) return decoded;

  TimeCore core;
  return calendarFormatRfc3339(
      &core,
      typedInstant.kind, typedInstant.seconds, typedInstant.nanoseconds,
      typedInstant.domainHi, typedInstant.domainLo,
      time_zone, time_zone_len,
      out_buf, out_cap, out_len);
}

ofsn_status_t calendarParseRfc3339(
    const char* text, std::uint64_t text_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;

  TimeCore core;
  Instant parsed{};
  const auto status = calendarParseRfc3339(
      &core, text, text_len,
      &parsed.kind, &parsed.seconds, &parsed.nanoseconds,
      &parsed.domainHi, &parsed.domainLo);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeInstant(parsed, out_buf, out_cap, out_len);
}

ofsn_status_t timeZoneInfo(
    const char* time_zone, std::uint64_t time_zone_len,
    const std::uint8_t* instant, std::uint64_t instant_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (time_zone == nullptr && time_zone_len != 0U) return OFSN_ERR_NULL_PTR;

  Instant typedInstant{};
  const auto decoded = generatedCanonicalDecodeInstant(instant, instant_len, &typedInstant);
  if (decoded != OFSN_OK) return decoded;

  TimeCore core;
  TimeZoneInfo info{};
  const auto status = timeZoneInfo(
      &core,
      time_zone, time_zone_len,
      typedInstant.kind, typedInstant.seconds, typedInstant.nanoseconds,
      typedInstant.domainHi, typedInstant.domainLo,
      &info);
  if (status != OFSN_OK) return status;
  return generatedCanonicalEncodeTimeZoneInfo(info, out_buf, out_cap, out_len);
}

ofsn_status_t timeZoneList(
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  TimeCore core;
  return timeZoneList(&core, out_buf, out_cap, out_len);
}

ofsn_status_t timeZoneExists(
    const char* time_zone, std::uint64_t time_zone_len, std::int32_t* out_value) noexcept {
  TimeCore core;
  return timeZoneExists(&core, time_zone, time_zone_len, out_value);
}

}  // namespace ofsl::time

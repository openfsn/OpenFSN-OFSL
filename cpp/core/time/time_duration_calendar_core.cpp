// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// time 增量核心实现：公历月/年算术偏移（含闰年与月末钳制）及 ISO 8601 Duration 解析与格式化。

#include "time_core.h"

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>

namespace ofsl::time {
namespace {

constexpr std::uint32_t kNanosPerSecondU32 = 1'000'000'000U;

bool isLeapYear(std::int32_t year) noexcept {
  return (year % 4 == 0) && (year % 100 != 0 || year % 400 == 0);
}

std::int32_t daysInMonth(std::int32_t year, std::int32_t month) noexcept {
  static constexpr std::int32_t kDays[12] = {
      31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month < 1 || month > 12) return 0;
  if (month == 2 && isLeapYear(year)) return 29;
  return kDays[month - 1];
}

bool parseFixedDigits(const char* ptr, std::size_t count, std::int32_t* outValue) noexcept {
  std::int32_t acc = 0;
  for (std::size_t i = 0U; i < count; ++i) {
    const char ch = ptr[i];
    if (ch < '0' || ch > '9') return false;
    acc = acc * 10 + static_cast<std::int32_t>(ch - '0');
  }
  *outValue = acc;
  return true;
}

void writeFixedDigits(char* dst, std::uint32_t value, std::size_t width) noexcept {
  for (std::size_t i = width; i > 0U; --i) {
    dst[i - 1U] = static_cast<char>('0' + (value % 10U));
    value /= 10U;
  }
}

struct ParsedIsoUtc final {
  std::int32_t year = 0;
  std::int32_t month = 1;
  std::int32_t day = 1;
  std::int32_t hour = 0;
  std::int32_t minute = 0;
  std::int32_t second = 0;
  char fracDigits[9]{};
  std::size_t fracLen = 0U;
};

// 严格解析 ISO-8601 UTC 日期时间（YYYY-MM-DDTHH:MM:SS[.f{1..9}]Z 或 +00:00）。
bool parseIsoDateTimeUtc(const char* text, std::uint64_t textLen, ParsedIsoUtc& out) noexcept {
  if (text == nullptr || textLen < 20ULL || textLen > 64ULL) return false;
  const std::size_t n = static_cast<std::size_t>(textLen);
  if (text[4] != '-' || text[7] != '-' || text[10] != 'T'
      || text[13] != ':' || text[16] != ':') {
    return false;
  }
  if (!parseFixedDigits(text + 0, 4, &out.year)
      || !parseFixedDigits(text + 5, 2, &out.month)
      || !parseFixedDigits(text + 8, 2, &out.day)
      || !parseFixedDigits(text + 11, 2, &out.hour)
      || !parseFixedDigits(text + 14, 2, &out.minute)
      || !parseFixedDigits(text + 17, 2, &out.second)) {
    return false;
  }
  if (out.year < 0 || out.year > 9999) return false;
  if (out.month < 1 || out.month > 12) return false;
  if (out.day < 1 || out.day > daysInMonth(out.year, out.month)) return false;
  if (out.hour < 0 || out.hour > 23) return false;
  if (out.minute < 0 || out.minute > 59) return false;
  if (out.second < 0 || out.second > 59) return false;

  std::size_t pos = 19U;
  out.fracLen = 0U;
  if (pos < n && text[pos] == '.') {
    ++pos;
    const std::size_t fracStart = pos;
    while (pos < n && text[pos] >= '0' && text[pos] <= '9') {
      if (out.fracLen >= 9U) return false;
      out.fracDigits[out.fracLen++] = text[pos++];
    }
    if (pos == fracStart) return false;
  }

  // 严格要求 UTC 结尾（Z 或 +00:00），拒绝任何非零偏移或尾随垃圾。
  if (pos + 1U == n && text[pos] == 'Z') {
    return true;
  }
  if (pos + 6U == n && text[pos] == '+' && std::memcmp(text + pos, "+00:00", 6U) == 0) {
    return true;
  }
  return false;
}

std::int32_t formatIsoDateTimeUtc(
    const ParsedIsoUtc& dt,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  char buf[40]{};
  writeFixedDigits(buf + 0, static_cast<std::uint32_t>(dt.year), 4U);
  buf[4] = '-';
  writeFixedDigits(buf + 5, static_cast<std::uint32_t>(dt.month), 2U);
  buf[7] = '-';
  writeFixedDigits(buf + 8, static_cast<std::uint32_t>(dt.day), 2U);
  buf[10] = 'T';
  writeFixedDigits(buf + 11, static_cast<std::uint32_t>(dt.hour), 2U);
  buf[13] = ':';
  writeFixedDigits(buf + 14, static_cast<std::uint32_t>(dt.minute), 2U);
  buf[16] = ':';
  writeFixedDigits(buf + 17, static_cast<std::uint32_t>(dt.second), 2U);
  std::size_t len = 19U;
  if (dt.fracLen > 0U) {
    buf[len++] = '.';
    std::memcpy(buf + len, dt.fracDigits, dt.fracLen);
    len += dt.fracLen;
  }
  buf[len++] = 'Z';

  *requiredLength = static_cast<std::uint64_t>(len);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(output, buf, len);
  return OFSN_OK;
}

bool appendUint64(char* buf, std::size_t bufCap, std::size_t& pos, std::uint64_t val) noexcept {
  char tmp[24];
  std::size_t n = 0U;
  do {
    tmp[n++] = static_cast<char>('0' + (val % 10ULL));
    val /= 10ULL;
  } while (val != 0ULL);
  if (pos + n > bufCap) return false;
  while (n > 0U) {
    buf[pos++] = tmp[--n];
  }
  return true;
}

bool appendChar(char* buf, std::size_t bufCap, std::size_t& pos, char ch) noexcept {
  if (pos >= bufCap) return false;
  buf[pos++] = ch;
  return true;
}

bool parseU64Digits(
    const char* text, std::size_t len, std::size_t& pos, std::uint64_t* outValue) noexcept {
  if (pos >= len || text[pos] < '0' || text[pos] > '9') return false;
  std::uint64_t acc = 0U;
  while (pos < len && text[pos] >= '0' && text[pos] <= '9') {
    const std::uint64_t d = static_cast<std::uint64_t>(text[pos] - '0');
    if (acc > ((std::numeric_limits<std::uint64_t>::max)() - d) / 10ULL) return false;
    acc = acc * 10ULL + d;
    ++pos;
  }
  *outValue = acc;
  return true;
}

}  // namespace

std::int32_t calendarAddMonths(
    TimeCore* context,
    const char* isoDateTimeUtc, std::uint64_t isoDateTimeUtcLength,
    std::int32_t deltaMonths,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  ParsedIsoUtc dt{};
  if (!parseIsoDateTimeUtc(isoDateTimeUtc, isoDateTimeUtcLength, dt)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::int64_t totalMonths =
      static_cast<std::int64_t>(dt.year) * 12LL
      + static_cast<std::int64_t>(dt.month - 1)
      + static_cast<std::int64_t>(deltaMonths);
  const std::int64_t newYear = totalMonths >= 0
      ? (totalMonths / 12LL)
      : ((totalMonths - 11LL) / 12LL);
  const std::int32_t newMonth = static_cast<std::int32_t>(totalMonths - newYear * 12LL) + 1;
  if (newYear < 0 || newYear > 9999 || newMonth < 1 || newMonth > 12) {
    return OFSN_ERR_INVALID_ARG;
  }
  dt.year = static_cast<std::int32_t>(newYear);
  dt.month = newMonth;
  const std::int32_t maxDay = daysInMonth(dt.year, dt.month);
  if (dt.day > maxDay) dt.day = maxDay;
  return formatIsoDateTimeUtc(dt, output, capacity, requiredLength);
}

std::int32_t calendarAddYears(
    TimeCore* context,
    const char* isoDateTimeUtc, std::uint64_t isoDateTimeUtcLength,
    std::int32_t deltaYears,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  ParsedIsoUtc dt{};
  if (!parseIsoDateTimeUtc(isoDateTimeUtc, isoDateTimeUtcLength, dt)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::int64_t newYear = static_cast<std::int64_t>(dt.year) + static_cast<std::int64_t>(deltaYears);
  if (newYear < 0 || newYear > 9999) {
    return OFSN_ERR_INVALID_ARG;
  }
  dt.year = static_cast<std::int32_t>(newYear);
  const std::int32_t maxDay = daysInMonth(dt.year, dt.month);
  if (dt.day > maxDay) dt.day = maxDay;
  return formatIsoDateTimeUtc(dt, output, capacity, requiredLength);
}

std::int32_t isoDurationParse(
    TimeCore* context,
    const char* durationText, std::uint64_t durationTextLength,
    IsoDurationParts* outParts) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (outParts == nullptr) return OFSN_ERR_NULL_PTR;
  *outParts = IsoDurationParts{};
  if (durationText == nullptr || durationTextLength < 2ULL || durationTextLength > 256ULL) {
    return OFSN_ERR_INVALID_ARG;
  }

  const std::size_t n = static_cast<std::size_t>(durationTextLength);
  std::size_t pos = 0U;
  bool neg = false;
  if (durationText[pos] == '+' || durationText[pos] == '-') {
    neg = (durationText[pos] == '-');
    ++pos;
  }
  if (pos >= n || durationText[pos] != 'P') return OFSN_ERR_INVALID_ARG;
  ++pos;
  if (pos >= n) return OFSN_ERR_INVALID_ARG;

  bool inTime = false;
  bool anyComponent = false;
  bool anyTimeComponent = false;
  int dateStage = 0;  // 0:none, 1:Y, 2:M, 3:W, 4:D
  int timeStage = 0;  // 0:none, 1:H, 2:M, 3:S

  const std::uint64_t maxU32 = static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)());

  while (pos < n) {
    if (durationText[pos] == 'T') {
      if (inTime) return OFSN_ERR_INVALID_ARG;
      inTime = true;
      ++pos;
      if (pos >= n) return OFSN_ERR_INVALID_ARG;
      continue;
    }

    std::uint64_t num = 0U;
    if (!parseU64Digits(durationText, n, pos, &num)) return OFSN_ERR_INVALID_ARG;

    bool hasFrac = false;
    std::uint32_t nanos = 0U;
    if (pos < n && (durationText[pos] == '.' || durationText[pos] == ',')) {
      hasFrac = true;
      ++pos;
      std::uint32_t scale = 100'000'000U;
      std::size_t fracDigits = 0U;
      while (pos < n && durationText[pos] >= '0' && durationText[pos] <= '9') {
        if (fracDigits >= 9U) return OFSN_ERR_INVALID_ARG;
        nanos += static_cast<std::uint32_t>(durationText[pos] - '0') * scale;
        scale /= 10U;
        ++fracDigits;
        ++pos;
      }
      if (fracDigits == 0U) return OFSN_ERR_INVALID_ARG;
    }

    if (pos >= n) return OFSN_ERR_INVALID_ARG;
    const char unit = durationText[pos++];

    if (!inTime) {
      if (hasFrac) return OFSN_ERR_INVALID_ARG;
      if (num > maxU32) return OFSN_ERR_INVALID_ARG;
      if (unit == 'Y') {
        if (dateStage >= 1) return OFSN_ERR_INVALID_ARG;
        dateStage = 1;
        outParts->years = static_cast<std::uint32_t>(num);
      } else if (unit == 'M') {
        if (dateStage >= 2) return OFSN_ERR_INVALID_ARG;
        dateStage = 2;
        outParts->months = static_cast<std::uint32_t>(num);
      } else if (unit == 'W') {
        if (dateStage >= 3) return OFSN_ERR_INVALID_ARG;
        dateStage = 3;
        outParts->weeks = static_cast<std::uint32_t>(num);
      } else if (unit == 'D') {
        if (dateStage >= 4) return OFSN_ERR_INVALID_ARG;
        dateStage = 4;
        outParts->days = static_cast<std::uint32_t>(num);
      } else {
        return OFSN_ERR_INVALID_ARG;
      }
      anyComponent = true;
    } else {
      if (unit == 'H') {
        if (hasFrac || timeStage >= 1 || num > maxU32) return OFSN_ERR_INVALID_ARG;
        timeStage = 1;
        outParts->hours = static_cast<std::uint32_t>(num);
      } else if (unit == 'M') {
        if (hasFrac || timeStage >= 2 || num > maxU32) return OFSN_ERR_INVALID_ARG;
        timeStage = 2;
        outParts->minutes = static_cast<std::uint32_t>(num);
      } else if (unit == 'S') {
        if (timeStage >= 3) return OFSN_ERR_INVALID_ARG;
        timeStage = 3;
        outParts->seconds = num;
        outParts->nanoseconds = nanos;
      } else {
        return OFSN_ERR_INVALID_ARG;
      }
      anyComponent = true;
      anyTimeComponent = true;
    }
  }

  if (!anyComponent || (inTime && !anyTimeComponent)) {
    return OFSN_ERR_INVALID_ARG;
  }

  const bool allZero = outParts->years == 0U && outParts->months == 0U
      && outParts->weeks == 0U && outParts->days == 0U
      && outParts->hours == 0U && outParts->minutes == 0U
      && outParts->seconds == 0ULL && outParts->nanoseconds == 0U;
  outParts->negative = allZero ? false : neg;
  return OFSN_OK;
}

std::int32_t isoDurationFormat(
    TimeCore* context,
    const IsoDurationParts& parts,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (parts.nanoseconds >= kNanosPerSecondU32) return OFSN_ERR_INVALID_ARG;

  const bool allZero = parts.years == 0U && parts.months == 0U
      && parts.weeks == 0U && parts.days == 0U
      && parts.hours == 0U && parts.minutes == 0U
      && parts.seconds == 0ULL && parts.nanoseconds == 0U;

  char buf[160]{};
  std::size_t pos = 0U;
  if (allZero) {
    std::memcpy(buf, "PT0S", 4U);
    pos = 4U;
  } else {
    if (parts.negative && !appendChar(buf, sizeof(buf), pos, '-')) return OFSN_ERR_INTERNAL;
    if (!appendChar(buf, sizeof(buf), pos, 'P')) return OFSN_ERR_INTERNAL;
    if (parts.years != 0U) {
      if (!appendUint64(buf, sizeof(buf), pos, parts.years) || !appendChar(buf, sizeof(buf), pos, 'Y')) {
        return OFSN_ERR_INTERNAL;
      }
    }
    if (parts.months != 0U) {
      if (!appendUint64(buf, sizeof(buf), pos, parts.months) || !appendChar(buf, sizeof(buf), pos, 'M')) {
        return OFSN_ERR_INTERNAL;
      }
    }
    if (parts.weeks != 0U) {
      if (!appendUint64(buf, sizeof(buf), pos, parts.weeks) || !appendChar(buf, sizeof(buf), pos, 'W')) {
        return OFSN_ERR_INTERNAL;
      }
    }
    if (parts.days != 0U) {
      if (!appendUint64(buf, sizeof(buf), pos, parts.days) || !appendChar(buf, sizeof(buf), pos, 'D')) {
        return OFSN_ERR_INTERNAL;
      }
    }

    const bool hasTime = parts.hours != 0U || parts.minutes != 0U
        || parts.seconds != 0ULL || parts.nanoseconds != 0U;
    if (hasTime) {
      if (!appendChar(buf, sizeof(buf), pos, 'T')) return OFSN_ERR_INTERNAL;
      if (parts.hours != 0U) {
        if (!appendUint64(buf, sizeof(buf), pos, parts.hours) || !appendChar(buf, sizeof(buf), pos, 'H')) {
          return OFSN_ERR_INTERNAL;
        }
      }
      if (parts.minutes != 0U) {
        if (!appendUint64(buf, sizeof(buf), pos, parts.minutes) || !appendChar(buf, sizeof(buf), pos, 'M')) {
          return OFSN_ERR_INTERNAL;
        }
      }
      if (parts.seconds != 0ULL || parts.nanoseconds != 0U) {
        if (!appendUint64(buf, sizeof(buf), pos, parts.seconds)) return OFSN_ERR_INTERNAL;
        if (parts.nanoseconds != 0U) {
          char frac[9]{};
          writeFixedDigits(frac, parts.nanoseconds, 9U);
          std::size_t fracLen = 9U;
          while (fracLen > 0U && frac[fracLen - 1U] == '0') --fracLen;
          if (!appendChar(buf, sizeof(buf), pos, '.')) return OFSN_ERR_INTERNAL;
          if (pos + fracLen > sizeof(buf)) return OFSN_ERR_INTERNAL;
          std::memcpy(buf + pos, frac, fracLen);
          pos += fracLen;
        }
        if (!appendChar(buf, sizeof(buf), pos, 'S')) return OFSN_ERR_INTERNAL;
      }
    }
  }

  *requiredLength = static_cast<std::uint64_t>(pos);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < static_cast<std::uint64_t>(pos)) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(output, buf, pos);
  return OFSN_OK;
}

}  // namespace ofsl::time

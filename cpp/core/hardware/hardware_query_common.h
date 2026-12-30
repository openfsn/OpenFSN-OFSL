#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_QUERY_COMMON_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_QUERY_COMMON_H_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "../ofstd/ofstd_canonical_json.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_clock_provider.h"
#include "../../runtime/ofsn_status.h"

#include <algorithm>
#include <array>
#include <charconv>
#include <cstdint>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <iterator>
#include <vector>

namespace ofsl::hardware {

enum class Source : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

struct QueryOptions final {
  std::uint32_t maxAgeMs = 0;
};

enum class DeviceCategory : std::int32_t {
  CPU = 1,
  RAM = 2,
  GPU = 3,
  DISPLAY = 4,
  DISK = 5,
  NETWORK = 6,
  INPUT = 7,
  AUDIO = 8,
  CAMERA = 9,
  SENSOR = 10,
  POWER = 11,
  BATTERY = 12,
  OTHER = 13,
};

struct ListOptions final {
  std::optional<QueryOptions> query;
  std::uint32_t maxItems = 256;
};

enum class Visibility : std::int32_t {
  PUBLIC = 1,
  AUTHORIZED = 2,
  REDACTED = 3,
  UNAVAILABLE = 4,
};

enum class Coverage : std::int32_t {
  COMPLETE = 1,
  PARTIAL = 2,
};

enum class IssueReason : std::int32_t {
  UNSUPPORTED = 1,
  PERMISSION_REQUIRED = 2,
  REDACTED = 3,
  OS_ERROR = 4,
  PARTIAL = 5,
  STALE_REJECTED = 6,
  INVALID_SOURCE = 7,
};

enum class IssueSeverity : std::int32_t {
  INFO = 1,
  WARNING = 2,
  ERROR = 3,
};

struct FieldIssue final {
  std::string field;
  std::int32_t code = 0;
  IssueReason reason = IssueReason::INVALID_SOURCE;
  IssueSeverity severity = IssueSeverity::ERROR;
  std::string message;
};

struct PlatformQueryMeta final {
  Source source = Source::UNKNOWN;
  Visibility visibility = Visibility::UNAVAILABLE;
  std::string observedAtUtc;
  std::uint32_t ageMs = 0;
  Coverage coverage = Coverage::PARTIAL;
  std::vector<FieldIssue> issues;
};

class PlatformClockError final : public std::runtime_error {
public:
  PlatformClockError(ofsn_status_t status, const char* message)
      : std::runtime_error(message), status_(status) {}

  [[nodiscard]] ofsn_status_t status() const noexcept { return status_; }

private:
  ofsn_status_t status_;
};

namespace common {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonFieldDescriptor;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::CanonicalJsonValue;

inline constexpr std::uint32_t kMaxQueryAgeMs = 60'000;
inline constexpr ofsl::ofstd::JsonBudget kPlatformJsonBudget{65'536, 8'192, 4, 64};

inline constexpr std::int64_t kSourceValues[] = {1, 2, 3, 4, 5, 6, 7};
inline constexpr std::int64_t kDeviceCategoryValues[] = {
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13};
inline constexpr std::int64_t kVisibilityValues[] = {1, 2, 3, 4};
inline constexpr std::int64_t kCoverageValues[] = {1, 2};
inline constexpr std::int64_t kIssueReasonValues[] = {1, 2, 3, 4, 5, 6, 7};
inline constexpr std::int64_t kIssueSeverityValues[] = {1, 2, 3};

inline constexpr CanonicalJsonTypeDescriptor kOptionalStringDescriptor{
    CanonicalJsonTypeKind::optional,
    "optional",
    &ofsl::ofstd::kCanonicalJsonStringDescriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUInt32Descriptor{
    CanonicalJsonTypeKind::optional,
    "optional",
    &ofsl::ofstd::kCanonicalJsonUInt32Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kOptionalUInt64Descriptor{
    CanonicalJsonTypeKind::optional,
    "optional",
    &ofsl::ofstd::kCanonicalJsonUInt64Descriptor};
inline constexpr CanonicalJsonTypeDescriptor kSourceDescriptor{
    CanonicalJsonTypeKind::enumeration,
    "Source",
    nullptr,
    nullptr,
    nullptr,
    nullptr,
    0,
    kSourceValues,
    std::size(kSourceValues)};
inline constexpr CanonicalJsonTypeDescriptor kDeviceCategoryDescriptor{
    CanonicalJsonTypeKind::enumeration,
    "DeviceCategory",
    nullptr,
    nullptr,
    nullptr,
    nullptr,
    0,
    kDeviceCategoryValues,
    std::size(kDeviceCategoryValues)};
inline constexpr CanonicalJsonTypeDescriptor kVisibilityDescriptor{
    CanonicalJsonTypeKind::enumeration,
    "Visibility",
    nullptr,
    nullptr,
    nullptr,
    nullptr,
    0,
    kVisibilityValues,
    std::size(kVisibilityValues)};
inline constexpr CanonicalJsonTypeDescriptor kCoverageDescriptor{
    CanonicalJsonTypeKind::enumeration,
    "Coverage",
    nullptr,
    nullptr,
    nullptr,
    nullptr,
    0,
    kCoverageValues,
    std::size(kCoverageValues)};
inline constexpr CanonicalJsonTypeDescriptor kIssueReasonDescriptor{
    CanonicalJsonTypeKind::enumeration,
    "IssueReason",
    nullptr,
    nullptr,
    nullptr,
    nullptr,
    0,
    kIssueReasonValues,
    std::size(kIssueReasonValues)};
inline constexpr CanonicalJsonTypeDescriptor kIssueSeverityDescriptor{
    CanonicalJsonTypeKind::enumeration,
    "IssueSeverity",
    nullptr,
    nullptr,
    nullptr,
    nullptr,
    0,
    kIssueSeverityValues,
    std::size(kIssueSeverityValues)};

inline constexpr CanonicalJsonFieldDescriptor kQueryFields[] = {
    {"maxAgeMs", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kQueryDescriptor{
    CanonicalJsonTypeKind::structure,
    "QueryOptions",
    nullptr,
    nullptr,
    nullptr,
    kQueryFields,
    std::size(kQueryFields)};
inline constexpr CanonicalJsonTypeDescriptor kOptionalQueryDescriptor{
    CanonicalJsonTypeKind::optional,
    "optional",
    &kQueryDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kListOptionsFields[] = {
    {"query", &kOptionalQueryDescriptor},
    {"maxItems", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kListOptionsDescriptor{
    CanonicalJsonTypeKind::structure,
    "ListOptions",
    nullptr,
    nullptr,
    nullptr,
    kListOptionsFields,
    std::size(kListOptionsFields)};

inline constexpr CanonicalJsonFieldDescriptor kIssueFields[] = {
    {"field", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"code", &ofsl::ofstd::kCanonicalJsonInt32Descriptor},
    {"reason", &kIssueReasonDescriptor},
    {"severity", &kIssueSeverityDescriptor},
    {"message", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kIssueDescriptor{
    CanonicalJsonTypeKind::structure,
    "FieldIssue",
    nullptr,
    nullptr,
    nullptr,
    kIssueFields,
    std::size(kIssueFields)};
inline constexpr CanonicalJsonTypeDescriptor kIssuesDescriptor{
    CanonicalJsonTypeKind::array,
    "PlatformQueryMetaIssues",
    &kIssueDescriptor};
inline constexpr CanonicalJsonFieldDescriptor kMetaFields[] = {
    {"source", &kSourceDescriptor},
    {"visibility", &kVisibilityDescriptor},
    {"observedAtUtc", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"ageMs", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor},
    {"coverage", &kCoverageDescriptor},
    {"issues", &kIssuesDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kMetaDescriptor{
    CanonicalJsonTypeKind::structure,
    "PlatformQueryMeta",
    nullptr,
    nullptr,
    nullptr,
    kMetaFields,
    std::size(kMetaFields)};

inline bool validSource(const Source source) noexcept {
  switch (source) {
    case Source::WINDOWS:
    case Source::LINUX:
    case Source::MACOS:
    case Source::IOS:
    case Source::ANDROID:
    case Source::WEB:
    case Source::UNKNOWN:
      return true;
  }
  return false;
}

inline bool validDeviceCategory(const DeviceCategory category) noexcept {
  const auto value = static_cast<std::int32_t>(category);
  return value >= static_cast<std::int32_t>(DeviceCategory::CPU)
      && value <= static_cast<std::int32_t>(DeviceCategory::OTHER);
}

inline bool validVisibility(const Visibility visibility) noexcept {
  return visibility == Visibility::PUBLIC
      || visibility == Visibility::AUTHORIZED
      || visibility == Visibility::REDACTED
      || visibility == Visibility::UNAVAILABLE;
}

inline bool validCoverage(const Coverage coverage) noexcept {
  return coverage == Coverage::COMPLETE || coverage == Coverage::PARTIAL;
}

inline bool validIssueReason(const IssueReason reason) noexcept {
  const auto value = static_cast<std::int32_t>(reason);
  return value >= static_cast<std::int32_t>(IssueReason::UNSUPPORTED)
      && value <= static_cast<std::int32_t>(IssueReason::INVALID_SOURCE);
}

inline bool validIssueSeverity(const IssueSeverity severity) noexcept {
  const auto value = static_cast<std::int32_t>(severity);
  return value >= static_cast<std::int32_t>(IssueSeverity::INFO)
      && value <= static_cast<std::int32_t>(IssueSeverity::ERROR);
}

inline void validateText(const std::string& value, const std::string_view field) {
  if (value.empty()) throw std::invalid_argument(std::string(field) + " 不能为空");
  const ByteStorage bytes(value.begin(), value.end());
  ofsl::ofstd::validateUtf8(bytes, true);
}

inline QueryOptions normalizeQuery(const std::optional<QueryOptions> query) {
  const auto normalized = query.value_or(QueryOptions{});
  if (normalized.maxAgeMs > kMaxQueryAgeMs) {
    throw std::invalid_argument("platform query maxAgeMs 超出范围");
  }
  return normalized;
}

inline ListOptions normalizeListOptions(const std::optional<ListOptions> options) {
  const auto normalized = options.value_or(ListOptions{});
  static_cast<void>(normalizeQuery(normalized.query));
  if (normalized.maxItems < 1 || normalized.maxItems > 4'096) {
    throw std::invalid_argument("platform list maxItems 超出范围");
  }
  return normalized;
}

inline bool isNullQuery(const ByteStorage& query) {
  static constexpr std::array<std::uint8_t, 4> kNull = {'n', 'u', 'l', 'l'};
  return query.size() == kNull.size() && std::equal(query.begin(), query.end(), kNull.begin());
}

inline bool hasOnlyQueryFields(const CanonicalJsonValue& value) {
  for (const auto& member : value.members) {
    if (member.first != "maxAgeMs") return false;
  }
  return true;
}

inline bool hasOnlyListFields(const CanonicalJsonValue& value) {
  for (const auto& member : value.members) {
    if (member.first != "query" && member.first != "maxItems") return false;
  }
  return true;
}

inline QueryOptions decodeQueryValue(const CanonicalJsonValue& value) {
  if (value.kind != CanonicalJsonValue::Kind::object || !hasOnlyQueryFields(value)) {
    throw std::invalid_argument("platform query 字段非法");
  }
  const auto& maxAge = ofsl::ofstd::canonicalJsonMember(value, "maxAgeMs");
  if (maxAge.kind != CanonicalJsonValue::Kind::unsigned_integer
      || maxAge.unsignedValue > std::numeric_limits<std::uint32_t>::max()) {
    throw std::invalid_argument("platform query maxAgeMs 类型非法");
  }
  return normalizeQuery(QueryOptions{static_cast<std::uint32_t>(maxAge.unsignedValue)});
}

inline ListOptions decodeListOptionsValue(const CanonicalJsonValue& value) {
  if (value.kind == CanonicalJsonValue::Kind::null_value) {
    return normalizeListOptions(std::nullopt);
  }
  if (value.kind != CanonicalJsonValue::Kind::object || !hasOnlyListFields(value)) {
    throw std::invalid_argument("platform list options 字段非法");
  }
  const auto& query = ofsl::ofstd::canonicalJsonMember(value, "query");
  const auto& maxItems = ofsl::ofstd::canonicalJsonMember(value, "maxItems");
  std::optional<QueryOptions> normalizedQuery;
  if (query.kind != CanonicalJsonValue::Kind::null_value) {
    normalizedQuery = decodeQueryValue(query);
  }
  if (maxItems.kind != CanonicalJsonValue::Kind::unsigned_integer
      || maxItems.unsignedValue > std::numeric_limits<std::uint32_t>::max()) {
    throw std::invalid_argument("platform list maxItems 类型非法");
  }
  return normalizeListOptions(ListOptions{
      normalizedQuery,
      static_cast<std::uint32_t>(maxItems.unsignedValue),
  });
}

inline QueryOptions decodeQuery(const ByteStorage& query) {
  if (query.empty()) throw std::invalid_argument("platform query 不能为空");
  if (isNullQuery(query)) return normalizeQuery(std::nullopt);
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(query, kQueryDescriptor, kPlatformJsonBudget);
  return decodeQueryValue(value);
}

inline ListOptions decodeListOptions(const ByteStorage& options) {
  if (options.empty()) throw std::invalid_argument("platform list options 不能为空");
  if (isNullQuery(options)) return normalizeListOptions(std::nullopt);
  const auto value = ofsl::ofstd::decodeCanonicalJsonValue(
      options, kListOptionsDescriptor, kPlatformJsonBudget);
  return decodeListOptionsValue(value);
}

inline CanonicalJsonValue toCanonical(const FieldIssue& issue) {
  return CanonicalJsonValue::object({
      {"code", CanonicalJsonValue::signedInteger(issue.code)},
      {"field", CanonicalJsonValue::string(issue.field)},
      {"message", CanonicalJsonValue::string(issue.message)},
      {"reason", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(issue.reason))},
      {"severity", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(issue.severity))},
  });
}

inline CanonicalJsonValue toCanonical(const PlatformQueryMeta& meta) {
  std::vector<CanonicalJsonValue> issues;
  issues.reserve(meta.issues.size());
  for (const auto& issue : meta.issues) issues.push_back(toCanonical(issue));
  return CanonicalJsonValue::object({
      {"ageMs", CanonicalJsonValue::unsignedInteger(meta.ageMs)},
      {"coverage", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(meta.coverage))},
      {"issues", CanonicalJsonValue::array(std::move(issues))},
      {"observedAtUtc", CanonicalJsonValue::string(meta.observedAtUtc)},
      {"source", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(meta.source))},
      {"visibility", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(meta.visibility))},
  });
}

inline bool validObservedAtUtc(const std::string_view value) noexcept {
  if (value.size() != 24 || value[4] != '-' || value[7] != '-'
      || value[10] != 'T' || value[13] != ':' || value[16] != ':'
      || value[19] != '.' || value[23] != 'Z') return false;
  const auto isDigit = [](const char character) { return character >= '0' && character <= '9'; };
  for (std::size_t index = 0; index < value.size(); ++index) {
    if (index == 4 || index == 7 || index == 10 || index == 13 || index == 16
        || index == 19 || index == 23) continue;
    if (!isDigit(value[index])) return false;
  }
  const auto number = [&](const std::size_t start, const std::size_t length) {
    std::uint32_t result = 0;
    for (std::size_t index = 0; index < length; ++index) {
      result = result * 10 + static_cast<std::uint32_t>(value[start + index] - '0');
    }
    return result;
  };
  const auto year = number(0, 4);
  const auto month = number(5, 2);
  const auto day = number(8, 2);
  const auto hour = number(11, 2);
  const auto minute = number(14, 2);
  const auto second = number(17, 2);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  constexpr std::array<std::uint32_t, 12> kDaysInMonth = {
      31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  const auto leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
  const auto daysInMonth = kDaysInMonth[month - 1] + (month == 2 && leap ? 1U : 0U);
  return day >= 1 && day <= daysInMonth;
}

inline void validateMeta(const PlatformQueryMeta& meta) {
  if (!validSource(meta.source)) throw std::invalid_argument("platform source 非法");
  if (!validVisibility(meta.visibility)) throw std::invalid_argument("platform visibility 非法");
  if (!validObservedAtUtc(meta.observedAtUtc)) {
    throw std::invalid_argument("platform observedAtUtc 非 RFC3339 毫秒格式");
  }
  if (meta.ageMs != 0) throw std::invalid_argument("platform ageMs 必须为 0");
  if (!validCoverage(meta.coverage)) throw std::invalid_argument("platform coverage 非法");
  for (const auto& issue : meta.issues) {
    validateText(issue.field, "issue.field");
    validateText(issue.message, "issue.message");
    if (!validIssueReason(issue.reason) || !validIssueSeverity(issue.severity)) {
      throw std::invalid_argument("platform issue 枚举非法");
    }
  }
}

inline FieldIssue unsupportedIssue(const std::string_view field, const std::string_view message) {
  return FieldIssue{
      std::string(field),
      OFSN_ERR_NOT_SUPPORTED,
      IssueReason::UNSUPPORTED,
      IssueSeverity::WARNING,
      std::string(message),
  };
}

struct CivilDate final {
  std::int64_t year;
  std::uint32_t month;
  std::uint32_t day;
};

// WHY：Core 只做确定性的 UTC 格式化，不依赖任一宿主的本地时间 API。
inline CivilDate civilDateFromDays(std::int64_t daysSinceEpoch) noexcept {
  daysSinceEpoch += 719468;
  const auto era = (daysSinceEpoch >= 0 ? daysSinceEpoch : daysSinceEpoch - 146096) / 146097;
  const auto dayOfEra = static_cast<std::uint32_t>(daysSinceEpoch - era * 146097);
  const auto yearOfEra = (dayOfEra - dayOfEra / 1460 + dayOfEra / 36524 - dayOfEra / 146096) / 365;
  const auto year = static_cast<std::int64_t>(yearOfEra) + era * 400;
  const auto dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100);
  const auto monthPart = (5 * dayOfYear + 2) / 153;
  const auto day = dayOfYear - (153 * monthPart + 2) / 5 + 1;
  const auto month = monthPart < 10 ? monthPart + 3 : monthPart - 9;
  return {year + (month <= 2 ? 1 : 0), month, day};
}

inline void appendPadded(std::string& output, const std::uint32_t value, const std::size_t width) {
  char buffer[16]{};
  const auto converted = std::to_chars(buffer, buffer + sizeof(buffer), value, 10);
  if (converted.ec != std::errc{}) throw std::invalid_argument("UTC 时间格式化失败");
  const auto length = static_cast<std::size_t>(converted.ptr - buffer);
  if (length < width) output.append(width - length, '0');
  output.append(buffer, length);
}

inline std::string observedAtUtc(const std::int64_t seconds, std::int32_t nanoseconds) {
  auto adjustedSeconds = seconds;
  if (nanoseconds < 0) {
    if (adjustedSeconds == std::numeric_limits<std::int64_t>::min()) {
      throw std::invalid_argument("UTC 时间超出范围");
    }
    --adjustedSeconds;
    nanoseconds += 1'000'000'000;
  }
  if (nanoseconds >= 1'000'000'000) throw std::invalid_argument("UTC 纳秒非法");
  auto days = adjustedSeconds / 86'400;
  auto daySeconds = adjustedSeconds % 86'400;
  if (daySeconds < 0) {
    --days;
    daySeconds += 86'400;
  }
  const auto date = civilDateFromDays(days);
  if (date.year < 0 || date.year > 9'999) throw std::invalid_argument("UTC 年份超出 RFC3339 范围");
  const auto hour = static_cast<std::uint32_t>(daySeconds / 3'600);
  daySeconds %= 3'600;
  const auto minute = static_cast<std::uint32_t>(daySeconds / 60);
  const auto second = static_cast<std::uint32_t>(daySeconds % 60);
  std::string output;
  output.reserve(24);
  appendPadded(output, static_cast<std::uint32_t>(date.year), 4);
  output.push_back('-');
  appendPadded(output, date.month, 2);
  output.push_back('-');
  appendPadded(output, date.day, 2);
  output.push_back('T');
  appendPadded(output, hour, 2);
  output.push_back(':');
  appendPadded(output, minute, 2);
  output.push_back(':');
  appendPadded(output, second, 2);
  output.push_back('.');
  appendPadded(output, static_cast<std::uint32_t>(nanoseconds / 1'000'000), 3);
  output.push_back('Z');
  return output;
}

inline std::string currentObservedAtUtc() {
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  const auto status = ofsn_pal_clock_get_time(1, &seconds, &nanoseconds);
  if (status != OFSN_OK) throw PlatformClockError(status, "platform UTC 时钟观测失败");
  return observedAtUtc(seconds, nanoseconds);
}

}  // namespace common
}  // namespace ofsl::hardware

namespace openfsn::hardware {
using Coverage = ::ofsl::hardware::Coverage;
using DeviceCategory = ::ofsl::hardware::DeviceCategory;
using FieldIssue = ::ofsl::hardware::FieldIssue;
using IssueReason = ::ofsl::hardware::IssueReason;
using IssueSeverity = ::ofsl::hardware::IssueSeverity;
using PlatformQueryMeta = ::ofsl::hardware::PlatformQueryMeta;
using QueryOptions = ::ofsl::hardware::QueryOptions;
using ListOptions = ::ofsl::hardware::ListOptions;
using Source = ::ofsl::hardware::Source;
using Visibility = ::ofsl::hardware::Visibility;
}  // namespace openfsn::hardware

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_QUERY_COMMON_H_

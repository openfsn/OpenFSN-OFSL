// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
// intl 国际化与 Unicode 安全审计 Core 公开契约类型与 C ABI 入口声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_INTL_INTL_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_INTL_INTL_CORE_H_

#include "../../c_api/ofsn_intl.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::intl {

// Unicode 规范化形式枚举。
enum class IntlNormalizationForm : std::int32_t {
  NFC = 1,
  NFD = 2,
  NFKC = 3,
  NFKD = 4,
};

// 数字格式化风格枚举。
enum class IntlNumberStyle : std::int32_t {
  DECIMAL = 1,
  CURRENCY = 2,
  PERCENT = 3,
  COMPACT_SHORT = 4,
  COMPACT_LONG = 5,
};

// 日期与时间格式化风格枚举。
enum class IntlDateTimeStyle : std::int32_t {
  FULL = 1,
  LONG = 2,
  MEDIUM = 3,
  SHORT = 4,
  ISO8601 = 5,
};

// 相对时间单位枚举。
enum class IntlRelativeUnit : std::int32_t {
  SECOND = 1,
  MINUTE = 2,
  HOUR = 3,
  DAY = 4,
  WEEK = 5,
  MONTH = 6,
  YEAR = 7,
};

// 列表连接风格枚举。
enum class IntlListStyle : std::int32_t {
  CONJUNCTION = 1,
  DISJUNCTION = 2,
  UNIT = 3,
};

// 复数规则类别枚举。
enum class IntlPluralType : std::int32_t {
  CARDINAL = 1,
  ORDINAL = 2,
};

// CLDR 复数规则输出分类枚举。
enum class IntlPluralCategory : std::int32_t {
  ZERO = 1,
  ONE = 2,
  TWO = 3,
  FEW = 4,
  MANY = 5,
  OTHER = 6,
};

// 字符串排序比较敏感度枚举。
enum class IntlCollationSensitivity : std::int32_t {
  BASE = 1,
  ACCENT = 2,
  CASE = 3,
  VARIANT = 4,
};

// 文本分段粒度枚举。
enum class IntlSegmentGranularity : std::int32_t {
  GRAPHEME = 1,
  WORD = 2,
  SENTENCE = 3,
};

// 规范化 BCP-47 区域标签解析结果。
struct CanonicalLocaleInfo final {
  ofsl::ofstd::TextStorage tag;
  ofsl::ofstd::TextStorage language;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> script;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> region;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> variants;
};

// Unicode 安全审计结果（SEC-11）。
struct UnicodeSecurityAuditResult final {
  bool safe = false;
  bool hasInvalidUtf8 = false;
  bool hasBidiControl = false;
  bool hasZeroWidthChar = false;
  bool hasControlChar = false;
  bool hasNfkcChange = false;
  ofsl::ofstd::TextStorage nfkcNormalized;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> findings;
};

// 数字格式化选项。
struct NumberFormatOptions final {
  IntlNumberStyle style = IntlNumberStyle::DECIMAL;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> currency;
  bool useGrouping = true;
  ofsl::ofstd::Optional<std::uint32_t> minimumFractionDigits;
  ofsl::ofstd::Optional<std::uint32_t> maximumFractionDigits;
};

// 日期时间格式化选项。
struct DateTimeFormatOptions final {
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> timeZone;
  ofsl::ofstd::Optional<IntlDateTimeStyle> dateStyle;
  ofsl::ofstd::Optional<IntlDateTimeStyle> timeStyle;
  ofsl::ofstd::Optional<bool> hour12;
};

// 相对时间格式化选项。
struct RelativeTimeFormatOptions final {
  bool numericAlways = true;
  bool shortStyle = false;
};

// 字符串排序比较选项。
struct CollatorOptions final {
  IntlCollationSensitivity sensitivity = IntlCollationSensitivity::VARIANT;
  bool numeric = false;
  bool ignorePunctuation = false;
};

// 文本分段单元结果。
struct TextSegmentItem final {
  ofsl::ofstd::TextStorage segment;
  std::uint32_t byteIndex = 0U;
  std::uint32_t byteLength = 0U;
  bool isWordLike = false;
};

ofsn_status_t canonicalizeLocale(
    const char* locale,
    std::uint64_t locale_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t normalize(
    const char* text,
    std::uint64_t text_len,
    ofsn_intl_intl_normalization_form_t form,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t auditUnicodeSecurity(
    const std::uint8_t* raw_bytes,
    std::uint64_t raw_bytes_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t stripBidiControls(
    const char* text,
    std::uint64_t text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t formatNumber(
    double value,
    const char* locale,
    std::uint64_t locale_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t formatDateTime(
    std::int64_t unix_epoch_ms,
    const char* locale,
    std::uint64_t locale_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t formatRelativeTime(
    std::int64_t value,
    ofsn_intl_intl_relative_unit_t unit,
    const char* locale,
    std::uint64_t locale_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t formatList(
    const std::uint8_t* items,
    std::uint64_t items_len,
    const char* locale,
    std::uint64_t locale_len,
    ofsn_intl_intl_list_style_t style,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t selectPluralRule(
    double value,
    const char* locale,
    std::uint64_t locale_len,
    ofsn_intl_intl_plural_type_t plural_type,
    ofsn_intl_intl_plural_category_t* out_value) noexcept;

ofsn_status_t compareStrings(
    const char* left,
    std::uint64_t left_len,
    const char* right,
    std::uint64_t right_len,
    const char* locale,
    std::uint64_t locale_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t segmentText(
    const char* text,
    std::uint64_t text_len,
    const char* locale,
    std::uint64_t locale_len,
    ofsn_intl_intl_segment_granularity_t granularity,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::intl

#endif  // OPENFSN_OFSL_CPP_CORE_INTL_INTL_CORE_H_

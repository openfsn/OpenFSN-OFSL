// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
// intl 格式化与复数规则实现：零 ICU4C，复用 ofsl_cctz 内嵌 IANA tzdata 与内置静态 CLDR 规则表（线程安全、六端一致）。

#include "intl_internal.hpp"
#include "ofsl_embedded_tzdata.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace ofsl::intl {
namespace {

using detail::LocaleId;
using detail::appendUnsignedDec;
using detail::appendUtf8Cp;
using detail::copyOutText;
using detail::decodeOptionalOptionsObject;
using detail::isAsciiAlpha;
using detail::isAsciiDigit;
using detail::isAsciiAlnum;
using detail::kMaxIntlTextBytes;
using detail::kMaxListItems;
using detail::parseBcp47Locale;
using detail::readOptionalBoolMember;
using detail::readOptionalIntMember;
using detail::readOptionalTextMember;
using detail::resolveLocaleId;
using detail::textEqualsLiteral;
using detail::toAsciiUpper;
using detail::validateStrictUtf8;

struct NumberLocaleSpec final {
  const char* groupSep;
  const char* decimalSep;
  bool currencyPrefix;
  bool currencySpace;
  bool percentSpace;
  bool compactCjk;  // 中日韩以 万/亿 分级
};

constexpr NumberLocaleSpec kNumberSpecs[] = {
    {",", ".", true, false, false, false},          // En
    {",", ".", true, false, false, true},           // Zh
    {",", ".", true, false, false, true},           // Ja
    {",", ".", true, false, false, true},           // Ko
    {".", ",", false, true, true, false},           // De
    {"\xC2\xA0", ",", false, true, true, false},    // Fr
    {".", ",", false, true, true, false},           // Es
    {"\xC2\xA0", ",", false, true, true, false},    // Ru
    {",", ".", false, true, false, false},          // Ar
    {".", ",", true, true, false, false},           // Pt
    {".", ",", false, true, false, false},          // It
    {".", ",", true, true, false, false},           // Nl
    {"\xC2\xA0", ",", false, true, false, false},   // Pl
    {"\xC2\xA0", ",", false, true, true, false},    // Cs
    {".", ",", false, true, false, false},          // Vi
};

const char* currencySymbolFor(const ofsl::ofstd::TextStorage& code, std::uint32_t* const outDefaultFrac) noexcept {
  *outDefaultFrac = 2U;
  if (textEqualsLiteral(code, "USD")) return "$";
  if (textEqualsLiteral(code, "EUR")) return "\xE2\x82\xAC";
  if (textEqualsLiteral(code, "GBP")) return "\xC2\xA3";
  if (textEqualsLiteral(code, "CNY")) return "\xC2\xA5";
  if (textEqualsLiteral(code, "JPY")) { *outDefaultFrac = 0U; return "\xC2\xA5"; }
  if (textEqualsLiteral(code, "KRW")) { *outDefaultFrac = 0U; return "\xE2\x82\xA9"; }
  if (textEqualsLiteral(code, "INR")) return "\xE2\x82\xB9";
  if (textEqualsLiteral(code, "RUB")) return "\xE2\x82\xBD";
  if (textEqualsLiteral(code, "HKD")) return "HK$";
  if (textEqualsLiteral(code, "TWD")) return "NT$";
  return nullptr;
}

// 区域无关十进制固定精度格式化（屏蔽宿主 LC_NUMERIC 差异）。
void formatUnsignedFixedDecimal(
    const double absVal,
    const std::uint32_t minFrac,
    const std::uint32_t maxFrac,
    const bool useGrouping,
    const char* const groupSep,
    const char* const decimalSep,
    ofsl::ofstd::TextStorage& out) {
  char stackRaw[512]{};
  const int written = std::snprintf(stackRaw, sizeof(stackRaw), "%.*f", static_cast<int>(maxFrac), absVal);
  if (written <= 0) {
    out.push_back('0');
    return;
  }
  const char* rawPtr = stackRaw;
  std::size_t rawLen = static_cast<std::size_t>(written);
  ofsl::ofstd::TextStorage dynRaw;
  if (rawLen >= sizeof(stackRaw)) {
    // 超过栈上 512B 缓冲时按两段计算有界扩容，杜绝 >= 1e127（如 DBL_MAX）静默截断。
    if (rawLen > 4096U) rawLen = 4096U;
    dynRaw.resize(rawLen + 1U);
    const int written2 = std::snprintf(dynRaw.data(), dynRaw.size(), "%.*f", static_cast<int>(maxFrac), absVal);
    if (written2 <= 0) {
      out.push_back('0');
      return;
    }
    rawLen = static_cast<std::size_t>(written2) < dynRaw.size()
        ? static_cast<std::size_t>(written2)
        : (dynRaw.size() - 1U);
    rawPtr = dynRaw.data();
  }

  // 找到小数点（兼容非 C locale 宿主输出 ',' 或 '.'）。
  std::size_t dotPos = rawLen;
  for (std::size_t i = 0U; i < rawLen; ++i) {
    if (rawPtr[i] == '.' || rawPtr[i] == ',') {
      dotPos = i;
      break;
    }
  }

  ofsl::ofstd::TextStorage intPart(rawPtr, dotPos);
  ofsl::ofstd::TextStorage fracPart;
  if (dotPos < rawLen) {
    fracPart.assign(rawPtr + dotPos + 1U, rawLen - dotPos - 1U);
  }
  while (fracPart.size() > static_cast<std::size_t>(minFrac) && !fracPart.empty() && fracPart.back() == '0') {
    fracPart.pop_back();
  }
  while (fracPart.size() < static_cast<std::size_t>(minFrac)) {
    fracPart.push_back('0');
  }

  if (useGrouping && intPart.size() > 3U) {
    const std::size_t firstGroup = intPart.size() % 3U;
    for (std::size_t i = 0U; i < intPart.size(); ++i) {
      if (i > 0U && ((i >= firstGroup) && ((i - firstGroup) % 3U == 0U))) {
        out.append(groupSep);
      }
      out.push_back(intPart[i]);
    }
  } else {
    out.append(intPart);
  }

  if (!fracPart.empty()) {
    out.append(decimalSep);
    out.append(fracPart);
  }
}

void resolveCompactSuffix(
    const LocaleId loc,
    const bool isLong,
    const double absVal,
    double* const outScaled,
    const char** const outSuffix) noexcept {
  *outScaled = absVal;
  *outSuffix = "";
  if (kNumberSpecs[static_cast<std::size_t>(loc)].compactCjk) {
    if (absVal >= 1e8) {
      *outScaled = absVal / 1e8;
      *outSuffix = (loc == LocaleId::Zh) ? "\xE4\xBA\xBF"
          : (loc == LocaleId::Ja ? "\xE5\x84\x84" : "\xEC\x96\xB5");
      return;
    }
    if (absVal >= 1e4) {
      *outScaled = absVal / 1e4;
      *outSuffix = (loc == LocaleId::Zh) ? "\xE4\xB8\x87"
          : (loc == LocaleId::Ja ? "\xE4\xB8\x87" : "\xEB\xA7\x8C");
      return;
    }
    return;
  }
  if (absVal >= 1e12) {
    *outScaled = absVal / 1e12;
    *outSuffix = isLong ? " trillion" : "T";
  } else if (absVal >= 1e9) {
    *outScaled = absVal / 1e9;
    *outSuffix = isLong ? " billion" : "B";
  } else if (absVal >= 1e6) {
    *outScaled = absVal / 1e6;
    *outSuffix = isLong ? " million" : "M";
  } else if (absVal >= 1e3) {
    *outScaled = absVal / 1e3;
    *outSuffix = isLong ? " thousand" : "K";
  }
}

// 静态 CLDR 月份与星期表（零可变全局状态）。
constexpr const char* kEnMonthsLong[12] = {
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"};
constexpr const char* kEnMonthsShort[12] = {
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
constexpr const char* kEnWeekdaysLong[7] = {
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"};
constexpr const char* kDeMonthsLong[12] = {
    "Januar", "Februar", "M\xC3\xA4rz", "April", "Mai", "Juni",
    "Juli", "August", "September", "Oktober", "November", "Dezember"};
constexpr const char* kDeWeekdaysLong[7] = {
    "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"};
constexpr const char* kFrMonthsLong[12] = {
    "janvier", "f\xC3\xA9vrier", "mars", "avril", "mai", "juin",
    "juillet", "ao\xC3\xBBt", "septembre", "octobre", "novembre", "d\xC3\xA9" "cembre"};
constexpr const char* kFrWeekdaysLong[7] = {
    "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"};
constexpr const char* kEsMonthsLong[12] = {
    "enero", "febrero", "marzo", "abril", "mayo", "junio",
    "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"};
constexpr const char* kEsWeekdaysLong[7] = {
    "lunes", "martes", "mi\xC3\xA9rcoles", "jueves", "viernes", "s\xC3\xA1" "bado", "domingo"};
constexpr const char* kZhWeekdaysLong[7] = {
    "\xE6\x98\x9F\xE6\x9C\x9F\xE4\xB8\x80", "\xE6\x98\x9F\xE6\x9C\x9F\xE4\xBA\x8C",
    "\xE6\x98\x9F\xE6\x9C\x9F\xE4\xB8\x89", "\xE6\x98\x9F\xE6\x9C\x9F\xE5\x9B\x9B",
    "\xE6\x98\x9F\xE6\x9C\x9F\xE4\xBA\x94", "\xE6\x98\x9F\xE6\x9C\x9F\xE5\x85\xAD",
    "\xE6\x98\x9F\xE6\x9C\x9F\xE6\x97\xA5"};
constexpr const char* kJaWeekdaysLong[7] = {
    "\xE6\x9C\x88\xE6\x9B\x9C\xE6\x97\xA5", "\xE7\x81\xAB\xE6\x9B\x9C\xE6\x97\xA5",
    "\xE6\xB0\xB4\xE6\x9B\x9C\xE6\x97\xA5", "\xE6\x9C\xA8\xE6\x9B\x9C\xE6\x97\xA5",
    "\xE9\x87\x91\xE6\x9B\x9C\xE6\x97\xA5", "\xE5\x9C\x9F\xE6\x9B\x9C\xE6\x97\xA5",
    "\xE6\x97\xA5\xE6\x9B\x9C\xE6\x97\xA5"};

void appendSignedYear(ofsl::ofstd::TextStorage& out, const std::int32_t year) {
  if (year < 0) {
    out.push_back('-');
    appendUnsignedDec(out, static_cast<std::uint64_t>(-static_cast<std::int64_t>(year)), 4U);
  } else {
    appendUnsignedDec(out, static_cast<std::uint64_t>(year), 4U);
  }
}

void appendUtcOffset(ofsl::ofstd::TextStorage& out, const std::int32_t offsetSec, const bool useZ) {
  if (offsetSec == 0 && useZ) {
    out.push_back('Z');
    return;
  }
  out.push_back(offsetSec < 0 ? '-' : '+');
  const std::uint32_t absSec = static_cast<std::uint32_t>(offsetSec < 0 ? -offsetSec : offsetSec);
  appendUnsignedDec(out, absSec / 3600U, 2U);
  out.push_back(':');
  appendUnsignedDec(out, (absSec % 3600U) / 60U, 2U);
}

void appendLocalizedDate(
    const LocaleId loc,
    const IntlDateTimeStyle style,
    const ofsl::tzdata::ResolvedCivilTime& c,
    ofsl::ofstd::TextStorage& out) {
  const std::size_t mIdx = (c.month >= 1 && c.month <= 12) ? static_cast<std::size_t>(c.month - 1) : 0U;
  const std::size_t wIdx = (c.weekday >= 1 && c.weekday <= 7) ? static_cast<std::size_t>(c.weekday - 1) : 0U;

  if (loc == LocaleId::Zh || loc == LocaleId::Ja) {
    if (style == IntlDateTimeStyle::SHORT) {
      appendSignedYear(out, c.year);
      out.push_back('/');
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.month), 1U);
      out.push_back('/');
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
      return;
    }
    appendSignedYear(out, c.year);
    out.append("\xE5\xB9\xB4");
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.month), 1U);
    out.append("\xE6\x9C\x88");
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
    out.append("\xE6\x97\xA5");
    if (style == IntlDateTimeStyle::FULL) {
      out.push_back(' ');
      out.append(loc == LocaleId::Zh ? kZhWeekdaysLong[wIdx] : kJaWeekdaysLong[wIdx]);
    }
    return;
  }
  if (loc == LocaleId::De) {
    if (style == IntlDateTimeStyle::SHORT) {
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 2U);
      out.push_back('.');
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.month), 2U);
      out.push_back('.');
      appendSignedYear(out, c.year);
      return;
    }
    if (style == IntlDateTimeStyle::FULL) {
      out.append(kDeWeekdaysLong[wIdx]);
      out.append(", ");
    }
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
    out.append(". ");
    out.append(kDeMonthsLong[mIdx]);
    out.push_back(' ');
    appendSignedYear(out, c.year);
    return;
  }
  if (loc == LocaleId::Fr) {
    if (style == IntlDateTimeStyle::SHORT) {
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 2U);
      out.push_back('/');
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.month), 2U);
      out.push_back('/');
      appendSignedYear(out, c.year);
      return;
    }
    if (style == IntlDateTimeStyle::FULL) {
      out.append(kFrWeekdaysLong[wIdx]);
      out.push_back(' ');
    }
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
    out.push_back(' ');
    out.append(kFrMonthsLong[mIdx]);
    out.push_back(' ');
    appendSignedYear(out, c.year);
    return;
  }
  if (loc == LocaleId::Es) {
    if (style == IntlDateTimeStyle::SHORT) {
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
      out.push_back('/');
      appendUnsignedDec(out, static_cast<std::uint64_t>(c.month), 1U);
      out.push_back('/');
      appendSignedYear(out, c.year);
      return;
    }
    if (style == IntlDateTimeStyle::FULL) {
      out.append(kEsWeekdaysLong[wIdx]);
      out.append(", ");
    }
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
    out.append(" de ");
    out.append(kEsMonthsLong[mIdx]);
    out.append(" de ");
    appendSignedYear(out, c.year);
    return;
  }
  // 默认英语及父标签回退格式。
  if (style == IntlDateTimeStyle::SHORT) {
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.month), 1U);
    out.push_back('/');
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
    out.push_back('/');
    appendSignedYear(out, c.year);
    return;
  }
  if (style == IntlDateTimeStyle::FULL) {
    out.append(kEnWeekdaysLong[wIdx]);
    out.append(", ");
  }
  out.append(style == IntlDateTimeStyle::MEDIUM ? kEnMonthsShort[mIdx] : kEnMonthsLong[mIdx]);
  out.push_back(' ');
  appendUnsignedDec(out, static_cast<std::uint64_t>(c.day), 1U);
  out.append(", ");
  appendSignedYear(out, c.year);
}

void appendLocalizedTime(
    const LocaleId loc,
    const IntlDateTimeStyle style,
    const bool use12Hour,
    const ofsl::tzdata::ResolvedCivilTime& c,
    ofsl::ofstd::TextStorage& out) {
  std::int32_t displayHour = c.hour;
  const bool isPm = (c.hour >= 12);
  if (use12Hour) {
    displayHour = c.hour % 12;
    if (displayHour == 0) displayHour = 12;
  }
  if (use12Hour && (loc == LocaleId::Zh || loc == LocaleId::Ja)) {
    out.append(isPm ? "\xE4\xB8\x8B\xE5\x8D\x88" : "\xE4\xB8\x8A\xE5\x8D\x88");
  }
  appendUnsignedDec(out, static_cast<std::uint64_t>(displayHour), use12Hour ? 1U : 2U);
  out.push_back(':');
  appendUnsignedDec(out, static_cast<std::uint64_t>(c.minute), 2U);
  if (style != IntlDateTimeStyle::SHORT) {
    out.push_back(':');
    appendUnsignedDec(out, static_cast<std::uint64_t>(c.second), 2U);
  }
  if (use12Hour && loc != LocaleId::Zh && loc != LocaleId::Ja) {
    out.append(isPm ? " PM" : " AM");
  }
  if (style == IntlDateTimeStyle::LONG || style == IntlDateTimeStyle::FULL) {
    out.push_back(' ');
    if (c.abbreviation_len > 0U) {
      out.append(c.abbreviation, c.abbreviation_len);
    } else {
      out.append("UTC");
      appendUtcOffset(out, c.offset_seconds, false);
    }
  }
}

}  // namespace

ofsn_status_t formatNumber(
    const double value,
    const char* const locale,
    const std::uint64_t locale_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (out_buf == nullptr && out_cap != 0ULL) return OFSN_ERR_NULL_PTR;

  CanonicalLocaleInfo locInfo{};
  const ofsn_status_t locSt = parseBcp47Locale(locale, locale_len, &locInfo);
  if (locSt != OFSN_OK) return locSt;

  bool hasOpts = false;
  ofsl::ofstd::CanonicalJsonValue optsObj;
  const ofsn_status_t optSt = decodeOptionalOptionsObject(options, options_len, &hasOpts, &optsObj);
  if (optSt != OFSN_OK) return optSt;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    IntlNumberStyle style = IntlNumberStyle::DECIMAL;
    bool useGrouping = true;
    ofsl::ofstd::TextStorage currency;
    bool hasCurrency = false;
    bool hasMinFrac = false;
    bool hasMaxFrac = false;
    std::uint32_t minFrac = 0U;
    std::uint32_t maxFrac = 3U;

    if (hasOpts) {
      bool present = false;
      std::int64_t intVal = 0;
      if (!readOptionalIntMember(optsObj, "style", &present, &intVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) {
        if (intVal < 1 || intVal > 5) {
          status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
          return;
        }
        style = static_cast<IntlNumberStyle>(intVal);
      }
      bool boolVal = true;
      if (!readOptionalBoolMember(optsObj, "useGrouping", &present, &boolVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) useGrouping = boolVal;

      if (!readOptionalTextMember(optsObj, "currency", &hasCurrency, &currency)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (hasCurrency) {
        if (currency.size() != 3U
            || !isAsciiAlpha(currency[0]) || !isAsciiAlpha(currency[1]) || !isAsciiAlpha(currency[2])) {
          status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
          return;
        }
        for (char& ch : currency) ch = toAsciiUpper(ch);
      }
      if (!readOptionalIntMember(optsObj, "minimumFractionDigits", &hasMinFrac, &intVal)
          || (hasMinFrac && (intVal < 0 || intVal > 20))) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (hasMinFrac) minFrac = static_cast<std::uint32_t>(intVal);

      if (!readOptionalIntMember(optsObj, "maximumFractionDigits", &hasMaxFrac, &intVal)
          || (hasMaxFrac && (intVal < 0 || intVal > 20))) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (hasMaxFrac) maxFrac = static_cast<std::uint32_t>(intVal);
    }

    if (style == IntlNumberStyle::CURRENCY && !hasCurrency) {
      status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
      return;
    }

    std::uint32_t defaultCurrencyFrac = 2U;
    const char* curSym = nullptr;
    if (style == IntlNumberStyle::CURRENCY) {
      curSym = currencySymbolFor(currency, &defaultCurrencyFrac);
      if (!hasMinFrac) minFrac = defaultCurrencyFrac;
      if (!hasMaxFrac) maxFrac = (minFrac > defaultCurrencyFrac) ? minFrac : defaultCurrencyFrac;
    } else if (style == IntlNumberStyle::PERCENT) {
      if (!hasMinFrac) minFrac = 0U;
      if (!hasMaxFrac) maxFrac = (minFrac > 0U) ? minFrac : 0U;
    } else if (style == IntlNumberStyle::COMPACT_SHORT || style == IntlNumberStyle::COMPACT_LONG) {
      if (!hasMinFrac) minFrac = 0U;
      if (!hasMaxFrac) maxFrac = (minFrac > 1U) ? minFrac : 1U;
    } else {
      if (!hasMinFrac) minFrac = 0U;
      if (!hasMaxFrac) maxFrac = (minFrac > 3U) ? minFrac : 3U;
    }
    if (minFrac > maxFrac) {
      status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
      return;
    }

    const LocaleId locId = resolveLocaleId(locInfo);
    const NumberLocaleSpec& spec = kNumberSpecs[static_cast<std::size_t>(locId)];

    ofsl::ofstd::TextStorage out;
    if (std::isnan(value)) {
      out = "NaN";
      status = copyOutText(out, out_buf, out_cap, out_len);
      return;
    }
    const bool negative = std::signbit(value) && value != 0.0;
    if (std::isinf(value)) {
      if (negative) out.push_back('-');
      out.append("\xE2\x88\x9E");
      status = copyOutText(out, out_buf, out_cap, out_len);
      return;
    }

    double scaled = std::fabs(value);
    if (scaled == 0.0) scaled = 0.0;
    const char* compactSuffix = "";
    if (style == IntlNumberStyle::PERCENT) {
      scaled *= 100.0;
      if (!std::isfinite(scaled)) {
        status = OFSN_ERR_INVALID_ARG;
        return;
      }
    } else if (style == IntlNumberStyle::COMPACT_SHORT || style == IntlNumberStyle::COMPACT_LONG) {
      resolveCompactSuffix(locId, style == IntlNumberStyle::COMPACT_LONG, scaled, &scaled, &compactSuffix);
    }
    if (!std::isfinite(scaled)) {
      status = OFSN_ERR_INVALID_ARG;
      return;
    }

    ofsl::ofstd::TextStorage digits;
    formatUnsignedFixedDecimal(scaled, minFrac, maxFrac, useGrouping, spec.groupSep, spec.decimalSep, digits);

    if (negative) out.push_back('-');
    if (style == IntlNumberStyle::CURRENCY) {
      const char* const symText = (curSym != nullptr) ? curSym : currency.c_str();
      const bool needSpace = spec.currencySpace || (curSym == nullptr);
      if (spec.currencyPrefix) {
        out.append(symText);
        if (needSpace) out.push_back(' ');
        out.append(digits);
      } else {
        out.append(digits);
        if (needSpace) out.push_back(' ');
        out.append(symText);
      }
    } else if (style == IntlNumberStyle::PERCENT) {
      out.append(digits);
      if (spec.percentSpace) out.push_back(' ');
      out.push_back('%');
    } else {
      out.append(digits);
      if (compactSuffix[0] != '\0') out.append(compactSuffix);
    }

    status = copyOutText(out, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t formatDateTime(
    const std::int64_t unix_epoch_ms,
    const char* const locale,
    const std::uint64_t locale_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (out_buf == nullptr && out_cap != 0ULL) return OFSN_ERR_NULL_PTR;

  CanonicalLocaleInfo locInfo{};
  const ofsn_status_t locSt = parseBcp47Locale(locale, locale_len, &locInfo);
  if (locSt != OFSN_OK) return locSt;

  bool hasOpts = false;
  ofsl::ofstd::CanonicalJsonValue optsObj;
  const ofsn_status_t optSt = decodeOptionalOptionsObject(options, options_len, &hasOpts, &optsObj);
  if (optSt != OFSN_OK) return optSt;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::TextStorage tzName("UTC");
    bool hasDateStyle = false;
    bool hasTimeStyle = false;
    IntlDateTimeStyle dateStyle = IntlDateTimeStyle::MEDIUM;
    IntlDateTimeStyle timeStyle = IntlDateTimeStyle::MEDIUM;
    bool hasHour12 = false;
    bool hour12 = false;

    if (hasOpts) {
      bool present = false;
      ofsl::ofstd::TextStorage tzVal;
      if (!readOptionalTextMember(optsObj, "timeZone", &present, &tzVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) {
        if (tzVal.empty() || tzVal.size() > 128U) {
          status = OFSN_INTL_ERR_INTL_INVALID_TIMEZONE;
          return;
        }
        tzName = std::move(tzVal);
      }

      std::int64_t intVal = 0;
      if (!readOptionalIntMember(optsObj, "dateStyle", &hasDateStyle, &intVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (hasDateStyle) {
        if (intVal < 1 || intVal > 5) {
          status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
          return;
        }
        dateStyle = static_cast<IntlDateTimeStyle>(intVal);
      }
      if (!readOptionalIntMember(optsObj, "timeStyle", &hasTimeStyle, &intVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (hasTimeStyle) {
        if (intVal < 1 || intVal > 5) {
          status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
          return;
        }
        timeStyle = static_cast<IntlDateTimeStyle>(intVal);
      }
      if (!readOptionalBoolMember(optsObj, "hour12", &hasHour12, &hour12)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
    }

    // 使用向下取整换算负时间戳毫秒至秒级 epoch_seconds。
    std::int64_t epochSec = unix_epoch_ms / 1000LL;
    std::int64_t remMs = unix_epoch_ms % 1000LL;
    if (remMs < 0LL) {
      epochSec -= 1LL;
      remMs += 1000LL;
    }

    ofsl::tzdata::ResolvedCivilTime civil{};
    if (!ofsl::tzdata::ResolveInstantToCivil(tzName.data(), tzName.size(), epochSec, &civil)) {
      status = OFSN_INTL_ERR_INTL_INVALID_TIMEZONE;
      return;
    }

    const LocaleId locId = resolveLocaleId(locInfo);
    if (!hasDateStyle && !hasTimeStyle) {
      hasDateStyle = true;
      hasTimeStyle = true;
      dateStyle = IntlDateTimeStyle::MEDIUM;
      timeStyle = IntlDateTimeStyle::MEDIUM;
    }
    if (!hasHour12) {
      hour12 = (locId == LocaleId::En);
    }

    ofsl::ofstd::TextStorage out;
    if ((hasDateStyle && dateStyle == IntlDateTimeStyle::ISO8601)
        || (hasTimeStyle && timeStyle == IntlDateTimeStyle::ISO8601)) {
      appendSignedYear(out, civil.year);
      out.push_back('-');
      appendUnsignedDec(out, static_cast<std::uint64_t>(civil.month), 2U);
      out.push_back('-');
      appendUnsignedDec(out, static_cast<std::uint64_t>(civil.day), 2U);
      out.push_back('T');
      appendUnsignedDec(out, static_cast<std::uint64_t>(civil.hour), 2U);
      out.push_back(':');
      appendUnsignedDec(out, static_cast<std::uint64_t>(civil.minute), 2U);
      out.push_back(':');
      appendUnsignedDec(out, static_cast<std::uint64_t>(civil.second), 2U);
      appendUtcOffset(out, civil.offset_seconds, true);
      status = copyOutText(out, out_buf, out_cap, out_len);
      return;
    }

    if (hasDateStyle) {
      appendLocalizedDate(locId, dateStyle, civil, out);
    }
    if (hasDateStyle && hasTimeStyle) {
      out.push_back(' ');
    }
    if (hasTimeStyle) {
      appendLocalizedTime(locId, timeStyle, hour12, civil, out);
    }
    status = copyOutText(out, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

}  // namespace ofsl::intl

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
// intl 相对时间、列表格式化与 CLDR 复数规则实现：零 ICU4C、零全局可变状态、六端纯值一致。

#include "intl_internal.hpp"

#include <cmath>

namespace ofsl::intl {
namespace {

using detail::LocaleId;
using detail::appendUnsignedDec;
using detail::appendUtf8Cp;
using detail::copyOutText;
using detail::decodeOptionalOptionsObject;
using detail::kMaxIntlTextBytes;
using detail::kMaxListItems;
using detail::parseBcp47Locale;
using detail::readOptionalBoolMember;
using detail::resolveLocaleId;
using detail::validateStrictUtf8;

// 严格 JSON 字符串数组解析器（零 STL、防超限、支持转义与代理对）。
ofsn_status_t parseJsonStringArray(
    const std::uint8_t* const bytes,
    const std::uint64_t len,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& outItems) {
  outItems.clear();
  if (bytes == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (len == 0ULL) return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  if (len > kMaxIntlTextBytes) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
  const auto n = static_cast<std::size_t>(len);
  if (!validateStrictUtf8(bytes, n)) return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;

  std::size_t pos = 0U;
  const auto skipWs = [&]() noexcept {
    while (pos < n && (bytes[pos] == ' ' || bytes[pos] == '\t' || bytes[pos] == '\r' || bytes[pos] == '\n')) {
      ++pos;
    }
  };
  const auto readHex4 = [&](std::uint32_t* outHex) noexcept -> bool {
    if (pos + 4U > n) return false;
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const std::uint8_t c = bytes[pos + i];
      v <<= 4U;
      if (c >= '0' && c <= '9') v |= static_cast<std::uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') v |= static_cast<std::uint32_t>(c - 'a' + 10U);
      else if (c >= 'A' && c <= 'F') v |= static_cast<std::uint32_t>(c - 'A' + 10U);
      else return false;
    }
    pos += 4U;
    *outHex = v;
    return true;
  };

  skipWs();
  if (pos >= n || bytes[pos] != '[') return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  ++pos;
  skipWs();
  if (pos < n && bytes[pos] == ']') {
    ++pos;
    skipWs();
    return pos == n ? OFSN_OK : OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  }

  while (pos < n) {
    skipWs();
    if (pos >= n || bytes[pos] != '"') return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
    if (outItems.size() >= kMaxListItems) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
    ++pos;
    ofsl::ofstd::TextStorage item;
    bool closed = false;
    while (pos < n) {
      const std::uint8_t b = bytes[pos++];
      if (b == '"') {
        closed = true;
        break;
      }
      if (b < 0x20U) return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
      if (b != '\\') {
        item.push_back(static_cast<char>(b));
        continue;
      }
      if (pos >= n) return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
      const std::uint8_t esc = bytes[pos++];
      switch (esc) {
        case '"': item.push_back('"'); break;
        case '\\': item.push_back('\\'); break;
        case '/': item.push_back('/'); break;
        case 'b': item.push_back('\b'); break;
        case 'f': item.push_back('\f'); break;
        case 'n': item.push_back('\n'); break;
        case 'r': item.push_back('\r'); break;
        case 't': item.push_back('\t'); break;
        case 'u': {
          std::uint32_t u1 = 0U;
          if (!readHex4(&u1)) return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
          if (u1 >= 0xD800U && u1 <= 0xDBFFU) {
            if (pos + 2U > n || bytes[pos] != '\\' || bytes[pos + 1U] != 'u') {
              return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
            }
            pos += 2U;
            std::uint32_t u2 = 0U;
            if (!readHex4(&u2) || u2 < 0xDC00U || u2 > 0xDFFFU) {
              return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
            }
            const std::uint32_t cp = 0x10000U + (((u1 - 0xD800U) << 10U) | (u2 - 0xDC00U));
            appendUtf8Cp(item, cp);
          } else if (u1 >= 0xDC00U && u1 <= 0xDFFFU) {
            return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
          } else {
            appendUtf8Cp(item, u1);
          }
          break;
        }
        default:
          return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
      }
    }
    if (!closed) return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
    outItems.push_back(std::move(item));
    skipWs();
    if (pos < n && bytes[pos] == ',') {
      ++pos;
      continue;
    }
    if (pos < n && bytes[pos] == ']') {
      ++pos;
      skipWs();
      return pos == n ? OFSN_OK : OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
    }
    return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  }
  return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
}

const char* relativeUnitLabel(
    const LocaleId loc,
    const ofsn_intl_intl_relative_unit_t unit,
    const bool singular,
    const bool shortStyle) noexcept {
  const std::size_t u = static_cast<std::size_t>(unit - 1);
  if (loc == LocaleId::Zh) {
    static constexpr const char* kZh[7] = {
        "\xE7\xA7\x92", "\xE5\x88\x86\xE9\x92\x9F", "\xE5\xB0\x8F\xE6\x97\xB6",
        "\xE5\xA4\xA9", "\xE5\x91\xA8", "\xE4\xB8\xAA\xE6\x9C\x88", "\xE5\xB9\xB4"};
    static constexpr const char* kZhShort[7] = {
        "\xE7\xA7\x92", "\xE5\x88\x86", "\xE6\x97\xB6",
        "\xE5\xA4\xA9", "\xE5\x91\xA8", "\xE6\x9C\x88", "\xE5\xB9\xB4"};
    return shortStyle ? kZhShort[u] : kZh[u];
  }
  if (loc == LocaleId::Ja) {
    static constexpr const char* kJa[7] = {
        "\xE7\xA7\x92", "\xE5\x88\x86", "\xE6\x99\x82\xE9\x96\x93",
        "\xE6\x97\xA5", "\xE9\x80\xB1\xE9\x96\x93", "\xE3\x81\x8B\xE6\x9C\x88", "\xE5\xB9\xB4"};
    return kJa[u];
  }
  if (loc == LocaleId::De) {
    static constexpr const char* kDeSing[7] = {"Sekunde", "Minute", "Stunde", "Tag", "Woche", "Monat", "Jahr"};
    static constexpr const char* kDePlur[7] = {"Sekunden", "Minuten", "Stunden", "Tagen", "Wochen", "Monaten", "Jahren"};
    static constexpr const char* kDeShort[7] = {"Sek.", "Min.", "Std.", "Tg.", "Wo.", "Mon.", "Jr."};
    return shortStyle ? kDeShort[u] : (singular ? kDeSing[u] : kDePlur[u]);
  }
  if (loc == LocaleId::Fr) {
    static constexpr const char* kFrSing[7] = {"seconde", "minute", "heure", "jour", "semaine", "mois", "an"};
    static constexpr const char* kFrPlur[7] = {"secondes", "minutes", "heures", "jours", "semaines", "mois", "ans"};
    static constexpr const char* kFrShort[7] = {"s", "min", "h", "j", "sem.", "m.", "a"};
    return shortStyle ? kFrShort[u] : (singular ? kFrSing[u] : kFrPlur[u]);
  }
  if (loc == LocaleId::Es) {
    static constexpr const char* kEsSing[7] = {"segundo", "minuto", "hora", "d\xC3\xAD" "a", "semana", "mes", "a\xC3\xB1o"};
    static constexpr const char* kEsPlur[7] = {"segundos", "minutos", "horas", "d\xC3\xAD" "as", "semanas", "meses", "a\xC3\xB1os"};
    static constexpr const char* kEsShort[7] = {"s", "min", "h", "d", "sem.", "m", "a"};
    return shortStyle ? kEsShort[u] : (singular ? kEsSing[u] : kEsPlur[u]);
  }
  static constexpr const char* kEnSing[7] = {"second", "minute", "hour", "day", "week", "month", "year"};
  static constexpr const char* kEnPlur[7] = {"seconds", "minutes", "hours", "days", "weeks", "months", "years"};
  static constexpr const char* kEnShort[7] = {"sec.", "min.", "hr.", "day", "wk.", "mo.", "yr."};
  if (shortStyle) {
    return (unit == OFSN_INTL_INTL_RELATIVE_UNIT_DAY && !singular) ? "days" : kEnShort[u];
  }
  return singular ? kEnSing[u] : kEnPlur[u];
}

const char* relativeAutoKeyword(
    const LocaleId loc,
    const ofsn_intl_intl_relative_unit_t unit,
    const std::int64_t value) noexcept {
  if (value < -1 || value > 1) return nullptr;
  if (unit == OFSN_INTL_INTL_RELATIVE_UNIT_SECOND && value == 0) {
    if (loc == LocaleId::Zh) return "\xE7\x8E\xB0\xE5\x9C\xA8";
    if (loc == LocaleId::Ja) return "\xE4\xBB\x8A";
    if (loc == LocaleId::De) return "jetzt";
    if (loc == LocaleId::Fr) return "maintenant";
    if (loc == LocaleId::Es) return "ahora";
    return "now";
  }
  if (unit == OFSN_INTL_INTL_RELATIVE_UNIT_DAY) {
    if (loc == LocaleId::Zh) {
      return value == -1 ? "\xE6\x98\xA8\xE5\xA4\xA9" : (value == 0 ? "\xE4\xBB\x8A\xE5\xA4\xA9" : "\xE6\x98\x8E\xE5\xA4\xA9");
    }
    if (loc == LocaleId::Ja) {
      return value == -1 ? "\xE6\x98\xA8\xE6\x97\xA5" : (value == 0 ? "\xE4\xBB\x8A\xE6\x97\xA5" : "\xE6\x98\x8E\xE6\x97\xA5");
    }
    if (loc == LocaleId::De) return value == -1 ? "gestern" : (value == 0 ? "heute" : "morgen");
    if (loc == LocaleId::Fr) return value == -1 ? "hier" : (value == 0 ? "aujourd'hui" : "demain");
    if (loc == LocaleId::Es) return value == -1 ? "ayer" : (value == 0 ? "hoy" : "ma\xC3\xB1" "ana");
    return value == -1 ? "yesterday" : (value == 0 ? "today" : "tomorrow");
  }
  if (unit == OFSN_INTL_INTL_RELATIVE_UNIT_WEEK) {
    if (loc == LocaleId::Zh) return value == -1 ? "\xE4\xB8\x8A\xE5\x91\xA8" : (value == 0 ? "\xE6\x9C\xAC\xE5\x91\xA8" : "\xE4\xB8\x8B\xE5\x91\xA8");
    if (loc == LocaleId::En) return value == -1 ? "last week" : (value == 0 ? "this week" : "next week");
  }
  if (unit == OFSN_INTL_INTL_RELATIVE_UNIT_MONTH) {
    if (loc == LocaleId::Zh) return value == -1 ? "\xE4\xB8\x8A\xE4\xB8\xAA\xE6\x9C\x88" : (value == 0 ? "\xE6\x9C\xAC\xE6\x9C\x88" : "\xE4\xB8\x8B\xE4\xB8\xAA\xE6\x9C\x88");
    if (loc == LocaleId::En) return value == -1 ? "last month" : (value == 0 ? "this month" : "next month");
  }
  if (unit == OFSN_INTL_INTL_RELATIVE_UNIT_YEAR) {
    if (loc == LocaleId::Zh) return value == -1 ? "\xE5\x8E\xBB\xE5\xB9\xB4" : (value == 0 ? "\xE4\xBB\x8A\xE5\xB9\xB4" : "\xE6\x98\x8E\xE5\xB9\xB4");
    if (loc == LocaleId::En) return value == -1 ? "last year" : (value == 0 ? "this year" : "next year");
  }
  return nullptr;
}

}  // namespace

ofsn_status_t formatRelativeTime(
    const std::int64_t value,
    const ofsn_intl_intl_relative_unit_t unit,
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
  if (unit < OFSN_INTL_INTL_RELATIVE_UNIT_SECOND || unit > OFSN_INTL_INTL_RELATIVE_UNIT_YEAR) {
    return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  }

  CanonicalLocaleInfo locInfo{};
  const ofsn_status_t locSt = parseBcp47Locale(locale, locale_len, &locInfo);
  if (locSt != OFSN_OK) return locSt;

  bool hasOpts = false;
  ofsl::ofstd::CanonicalJsonValue optsObj;
  const ofsn_status_t optSt = decodeOptionalOptionsObject(options, options_len, &hasOpts, &optsObj);
  if (optSt != OFSN_OK) return optSt;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    bool numericAlways = true;
    bool shortStyle = false;
    if (hasOpts) {
      bool present = false;
      bool bVal = false;
      if (!readOptionalBoolMember(optsObj, "numericAlways", &present, &bVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) numericAlways = bVal;
      if (!readOptionalBoolMember(optsObj, "shortStyle", &present, &bVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) shortStyle = bVal;
    }

    const LocaleId locId = resolveLocaleId(locInfo);
    if (!numericAlways) {
      if (const char* const kw = relativeAutoKeyword(locId, unit, value); kw != nullptr) {
        ofsl::ofstd::TextStorage out(kw);
        status = copyOutText(out, out_buf, out_cap, out_len);
        return;
      }
    }

    const bool past = (value < 0);
    const std::uint64_t mag = past
        ? (static_cast<std::uint64_t>(-(value + 1)) + 1ULL)
        : static_cast<std::uint64_t>(value);
    const char* const unitStr = relativeUnitLabel(locId, unit, mag == 1ULL, shortStyle);

    ofsl::ofstd::TextStorage out;
    if (locId == LocaleId::Zh) {
      appendUnsignedDec(out, mag);
      out.append(unitStr);
      out.append(past ? "\xE5\x89\x8D" : "\xE5\x90\x8E");
    } else if (locId == LocaleId::Ja) {
      appendUnsignedDec(out, mag);
      out.append(unitStr);
      out.append(past ? "\xE5\x89\x8D" : "\xE5\xBE\x8C");
    } else if (locId == LocaleId::De) {
      out.append(past ? "vor " : "in ");
      appendUnsignedDec(out, mag);
      out.push_back(' ');
      out.append(unitStr);
    } else if (locId == LocaleId::Fr) {
      out.append(past ? "il y a " : "dans ");
      appendUnsignedDec(out, mag);
      out.push_back(' ');
      out.append(unitStr);
    } else if (locId == LocaleId::Es) {
      out.append(past ? "hace " : "dentro de ");
      appendUnsignedDec(out, mag);
      out.push_back(' ');
      out.append(unitStr);
    } else {
      if (past) {
        appendUnsignedDec(out, mag);
        out.push_back(' ');
        out.append(unitStr);
        out.append(" ago");
      } else {
        out.append("in ");
        appendUnsignedDec(out, mag);
        out.push_back(' ');
        out.append(unitStr);
      }
    }
    status = copyOutText(out, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t formatList(
    const std::uint8_t* const items,
    const std::uint64_t items_len,
    const char* const locale,
    const std::uint64_t locale_len,
    const ofsn_intl_intl_list_style_t style,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (out_buf == nullptr && out_cap != 0ULL) return OFSN_ERR_NULL_PTR;
  if (style < OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION || style > OFSN_INTL_INTL_LIST_STYLE_UNIT) {
    return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  }

  CanonicalLocaleInfo locInfo{};
  const ofsn_status_t locSt = parseBcp47Locale(locale, locale_len, &locInfo);
  if (locSt != OFSN_OK) return locSt;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> list;
    status = parseJsonStringArray(items, items_len, list);
    if (status != OFSN_OK) return;

    ofsl::ofstd::TextStorage out;
    if (list.empty()) {
      status = copyOutText(out, out_buf, out_cap, out_len);
      return;
    }
    if (list.size() == 1U) {
      status = copyOutText(list[0], out_buf, out_cap, out_len);
      return;
    }

    const LocaleId locId = resolveLocaleId(locInfo);
    const char* midSep = ", ";
    const char* twoSep = " and ";
    const char* endSep = ", and ";

    if (locId == LocaleId::Zh) {
      midSep = "\xE3\x80\x81";
      if (style == OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION) { twoSep = "\xE5\x92\x8C"; endSep = "\xE5\x92\x8C"; }
      else if (style == OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION) { twoSep = "\xE6\x88\x96"; endSep = "\xE6\x88\x96"; }
      else { twoSep = "\xE3\x80\x81"; endSep = "\xE3\x80\x81"; }
    } else if (locId == LocaleId::Ja) {
      midSep = "\xE3\x80\x81";
      if (style == OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION) {
        twoSep = "\xE3\x81\xBE\xE3\x81\x9F\xE3\x81\xAF";
        endSep = "\xE3\x80\x81\xE3\x81\xBE\xE3\x81\x9F\xE3\x81\xAF";
      } else { twoSep = "\xE3\x80\x81"; endSep = "\xE3\x80\x81"; }
    } else if (locId == LocaleId::De) {
      if (style == OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION) { twoSep = " und "; endSep = " und "; }
      else if (style == OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION) { twoSep = " oder "; endSep = " oder "; }
      else { twoSep = ", "; endSep = ", "; }
    } else if (locId == LocaleId::Fr) {
      if (style == OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION) { twoSep = " et "; endSep = " et "; }
      else if (style == OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION) { twoSep = " ou "; endSep = " ou "; }
      else { twoSep = ", "; endSep = ", "; }
    } else if (locId == LocaleId::Es) {
      if (style == OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION) { twoSep = " y "; endSep = " y "; }
      else if (style == OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION) { twoSep = " o "; endSep = " o "; }
      else { twoSep = ", "; endSep = ", "; }
    } else if (locId == LocaleId::Ru) {
      if (style == OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION) { twoSep = " \xD0\xB8 "; endSep = " \xD0\xB8 "; }
      else if (style == OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION) { twoSep = " \xD0\xB8\xD0\xBB\xD0\xB8 "; endSep = " \xD0\xB8\xD0\xBB\xD0\xB8 "; }
      else { twoSep = ", "; endSep = ", "; }
    } else {
      if (style == OFSN_INTL_INTL_LIST_STYLE_DISJUNCTION) { twoSep = " or "; endSep = ", or "; }
      else if (style == OFSN_INTL_INTL_LIST_STYLE_UNIT) { twoSep = ", "; endSep = ", "; }
    }

    if (list.size() == 2U) {
      out.append(list[0]);
      out.append(twoSep);
      out.append(list[1]);
    } else {
      for (std::size_t i = 0U; i < list.size(); ++i) {
        if (i > 0U) out.append(i + 1U == list.size() ? endSep : midSep);
        out.append(list[i]);
      }
    }
    status = copyOutText(out, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t selectPluralRule(
    const double value,
    const char* const locale,
    const std::uint64_t locale_len,
    const ofsn_intl_intl_plural_type_t plural_type,
    ofsn_intl_intl_plural_category_t* const out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_OTHER;
  if (plural_type != OFSN_INTL_INTL_PLURAL_TYPE_CARDINAL
      && plural_type != OFSN_INTL_INTL_PLURAL_TYPE_ORDINAL) {
    return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  }

  CanonicalLocaleInfo locInfo{};
  const ofsn_status_t locSt = parseBcp47Locale(locale, locale_len, &locInfo);
  if (locSt != OFSN_OK) return locSt;

  if (!std::isfinite(value)) {
    *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_OTHER;
    return OFSN_OK;
  }

  const double absVal = std::fabs(value);
  const double intFloor = std::floor(absVal);
  const bool hasFrac = (absVal - intFloor) > 1e-12;
  const std::uint64_t iVal = (intFloor <= 9007199254740991.0) ? static_cast<std::uint64_t>(intFloor) : 0ULL;
  const std::uint64_t mod10 = iVal % 10ULL;
  const std::uint64_t mod100 = iVal % 100ULL;
  const LocaleId locId = resolveLocaleId(locInfo);

  if (plural_type == OFSN_INTL_INTL_PLURAL_TYPE_ORDINAL) {
    if (locId == LocaleId::En) {
      if (!hasFrac && mod10 == 1ULL && mod100 != 11ULL) { *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_ONE; return OFSN_OK; }
      if (!hasFrac && mod10 == 2ULL && mod100 != 12ULL) { *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_TWO; return OFSN_OK; }
      if (!hasFrac && mod10 == 3ULL && mod100 != 13ULL) { *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_FEW; return OFSN_OK; }
      return OFSN_OK;
    }
    if (locId == LocaleId::Fr) {
      *out_value = (!hasFrac && iVal == 1ULL) ? OFSN_INTL_INTL_PLURAL_CATEGORY_ONE : OFSN_INTL_INTL_PLURAL_CATEGORY_OTHER;
      return OFSN_OK;
    }
    if (locId == LocaleId::It) {
      if (!hasFrac && (iVal == 8ULL || iVal == 11ULL || iVal == 80ULL || iVal == 800ULL)) {
        *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_MANY;
      }
      return OFSN_OK;
    }
    return OFSN_OK;
  }

  // CLDR Cardinal 基数复数规则。
  switch (locId) {
    case LocaleId::Zh:
    case LocaleId::Ja:
    case LocaleId::Ko:
    case LocaleId::Vi:
      return OFSN_OK;
    case LocaleId::Fr:
    case LocaleId::Pt:
      *out_value = (iVal == 0ULL || iVal == 1ULL) ? OFSN_INTL_INTL_PLURAL_CATEGORY_ONE : OFSN_INTL_INTL_PLURAL_CATEGORY_OTHER;
      return OFSN_OK;
    case LocaleId::Ru:
      if (!hasFrac) {
        if (mod10 == 1ULL && mod100 != 11ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_ONE;
        else if (mod10 >= 2ULL && mod10 <= 4ULL && !(mod100 >= 12ULL && mod100 <= 14ULL)) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_FEW;
        else *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_MANY;
      }
      return OFSN_OK;
    case LocaleId::Pl:
      if (!hasFrac) {
        if (iVal == 1ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_ONE;
        else if (mod10 >= 2ULL && mod10 <= 4ULL && !(mod100 >= 12ULL && mod100 <= 14ULL)) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_FEW;
        else *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_MANY;
      }
      return OFSN_OK;
    case LocaleId::Cs:
      if (hasFrac) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_MANY;
      else if (iVal == 1ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_ONE;
      else if (iVal >= 2ULL && iVal <= 4ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_FEW;
      return OFSN_OK;
    case LocaleId::Ar:
      if (!hasFrac && iVal == 0ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_ZERO;
      else if (!hasFrac && iVal == 1ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_ONE;
      else if (!hasFrac && iVal == 2ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_TWO;
      else if (!hasFrac && mod100 >= 3ULL && mod100 <= 10ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_FEW;
      else if (!hasFrac && mod100 >= 11ULL && mod100 <= 99ULL) *out_value = OFSN_INTL_INTL_PLURAL_CATEGORY_MANY;
      return OFSN_OK;
    default:
      *out_value = (!hasFrac && iVal == 1ULL) ? OFSN_INTL_INTL_PLURAL_CATEGORY_ONE : OFSN_INTL_INTL_PLURAL_CATEGORY_OTHER;
      return OFSN_OK;
  }
}

}  // namespace ofsl::intl

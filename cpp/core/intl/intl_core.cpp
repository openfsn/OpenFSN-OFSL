// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
// intl 核心基础能力实现：BCP-47 Locale 规范化、libunicode 规范化、SEC-11 Unicode 安全审计与 BiDi 控制符剥离。

#include "intl_internal.hpp"

#include <algorithm>

namespace ofsl::intl {
namespace {

using detail::appendUtf8Cp;
using detail::copyOutText;
using detail::decodeStrictUtf8At;
using detail::isAsciiAlnum;
using detail::isAsciiAlpha;
using detail::isAsciiDigit;
using detail::isBidiControlCodePoint;
using detail::isDisallowedControlCodePoint;
using detail::isZeroWidthCodePoint;
using detail::kMaxIntlTextBytes;
using detail::kMaxLocaleBytes;
using detail::normalizeUtf8WithLibunicode;
using detail::textEqualsLiteral;
using detail::toAsciiLower;
using detail::toAsciiUpper;
using detail::validateStrictUtf8;

// 常见旧式/宏语言子标签映射（RFC 5646 / IANA Language Subtag Registry 核心表）。
const char* mapLegacyLanguageSubtag(const ofsl::ofstd::TextStorage& lang) noexcept {
  if (textEqualsLiteral(lang, "iw")) return "he";
  if (textEqualsLiteral(lang, "in")) return "id";
  if (textEqualsLiteral(lang, "ji")) return "yi";
  if (textEqualsLiteral(lang, "jw")) return "jv";
  if (textEqualsLiteral(lang, "mo")) return "ro";
  if (textEqualsLiteral(lang, "cmn")) return "zh";
  if (textEqualsLiteral(lang, "heb")) return "he";
  if (textEqualsLiteral(lang, "ind")) return "id";
  if (textEqualsLiteral(lang, "eng")) return "en";
  if (textEqualsLiteral(lang, "zho")) return "zh";
  if (textEqualsLiteral(lang, "jpn")) return "ja";
  if (textEqualsLiteral(lang, "kor")) return "ko";
  if (textEqualsLiteral(lang, "deu")) return "de";
  if (textEqualsLiteral(lang, "fra")) return "fr";
  if (textEqualsLiteral(lang, "spa")) return "es";
  if (textEqualsLiteral(lang, "rus")) return "ru";
  return nullptr;
}

const char* mapLegacyRegionSubtag(const ofsl::ofstd::TextStorage& region) noexcept {
  if (textEqualsLiteral(region, "BU")) return "MM";
  if (textEqualsLiteral(region, "DD")) return "DE";
  if (textEqualsLiteral(region, "FX")) return "FR";
  if (textEqualsLiteral(region, "TP")) return "TL";
  if (textEqualsLiteral(region, "ZR")) return "CD";
  return nullptr;
}

bool isAllAlpha(const ofsl::ofstd::TextStorage& s) noexcept {
  if (s.empty()) return false;
  for (const char ch : s) {
    if (!isAsciiAlpha(ch)) return false;
  }
  return true;
}

bool isAllDigit(const ofsl::ofstd::TextStorage& s) noexcept {
  if (s.empty()) return false;
  for (const char ch : s) {
    if (!isAsciiDigit(ch)) return false;
  }
  return true;
}

bool isAllAlnum(const ofsl::ofstd::TextStorage& s) noexcept {
  if (s.empty()) return false;
  for (const char ch : s) {
    if (!isAsciiAlnum(ch)) return false;
  }
  return true;
}

bool isValidVariantSubtag(const ofsl::ofstd::TextStorage& s) noexcept {
  if (!isAllAlnum(s)) return false;
  if (s.size() >= 5U && s.size() <= 8U) return true;
  return s.size() == 4U && isAsciiDigit(s[0]);
}

ofsl::ofstd::TextStorage toLowerCopy(const ofsl::ofstd::TextStorage& s) {
  ofsl::ofstd::TextStorage out;
  out.reserve(s.size());
  for (const char ch : s) out.push_back(toAsciiLower(ch));
  return out;
}

ofsl::ofstd::TextStorage toUpperCopy(const ofsl::ofstd::TextStorage& s) {
  ofsl::ofstd::TextStorage out;
  out.reserve(s.size());
  for (const char ch : s) out.push_back(toAsciiUpper(ch));
  return out;
}

ofsl::ofstd::TextStorage toTitleCopy(const ofsl::ofstd::TextStorage& s) {
  ofsl::ofstd::TextStorage out;
  out.reserve(s.size());
  for (std::size_t i = 0U; i < s.size(); ++i) {
    out.push_back(i == 0U ? toAsciiUpper(s[i]) : toAsciiLower(s[i]));
  }
  return out;
}

enum class ScriptBucket : std::uint8_t {
  Common = 0,
  Latin = 1,
  Cyrillic = 2,
  Greek = 3,
  Han = 4,
  Hiragana = 5,
  Katakana = 6,
  Hangul = 7,
  Arabic = 8,
  Hebrew = 9,
  Other = 10,
};

ScriptBucket classifyScript(const std::uint32_t cp) noexcept {
  if ((cp >= 0x0041U && cp <= 0x005AU) || (cp >= 0x0061U && cp <= 0x007AU)
      || (cp >= 0x00C0U && cp <= 0x024FU) || (cp >= 0x1E00U && cp <= 0x1EFFU)) {
    return ScriptBucket::Latin;
  }
  if ((cp >= 0x0400U && cp <= 0x052FU) || (cp >= 0x2DE0U && cp <= 0x2DFFU)
      || (cp >= 0xA640U && cp <= 0xA69FU)) {
    return ScriptBucket::Cyrillic;
  }
  if ((cp >= 0x0370U && cp <= 0x03FFU) || (cp >= 0x1F00U && cp <= 0x1FFFU)) {
    return ScriptBucket::Greek;
  }
  if ((cp >= 0x4E00U && cp <= 0x9FFFU) || (cp >= 0x3400U && cp <= 0x4DBFU)
      || (cp >= 0x20000U && cp <= 0x2A6DFU)) {
    return ScriptBucket::Han;
  }
  if (cp >= 0x3040U && cp <= 0x309FU) return ScriptBucket::Hiragana;
  if (cp >= 0x30A0U && cp <= 0x30FFU) return ScriptBucket::Katakana;
  if ((cp >= 0xAC00U && cp <= 0xD7AFU) || (cp >= 0x1100U && cp <= 0x11FFU)) {
    return ScriptBucket::Hangul;
  }
  if ((cp >= 0x0600U && cp <= 0x06FFU) || (cp >= 0x0750U && cp <= 0x077FU)) {
    return ScriptBucket::Arabic;
  }
  if (cp >= 0x0590U && cp <= 0x05FFU) return ScriptBucket::Hebrew;
  return ScriptBucket::Common;
}

void pushUniqueFinding(
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& findings,
    const char* const label) {
  for (const auto& existing : findings) {
    if (textEqualsLiteral(existing, label)) return;
  }
  findings.emplace_back(label);
}

// 原始字节级 UTF-8 异常分类（区分过长编码、孤立代理、超范围与截断/非法字节）。
void inspectRawUtf8Anomalies(
    const std::uint8_t* const bytes,
    const std::size_t len,
    bool* const outInvalidUtf8,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& findings,
    ofsl::ofstd::ValueStorage<std::uint32_t>& validCps) {
  std::size_t off = 0U;
  while (off < len) {
    std::uint32_t cp = 0U;
    std::size_t w = 0U;
    if (decodeStrictUtf8At(bytes, len, off, &cp, &w)) {
      validCps.push_back(cp);
      off += w;
      continue;
    }
    *outInvalidUtf8 = true;
    const std::uint8_t b0 = bytes[off];
    if (b0 == 0xC0U || b0 == 0xC1U) {
      pushUniqueFinding(findings, "overlong-utf8");
      off += (off + 1U < len && (bytes[off + 1U] & 0xC0U) == 0x80U) ? 2U : 1U;
    } else if (b0 == 0xE0U && off + 2U < len
               && (bytes[off + 1U] & 0xC0U) == 0x80U
               && (bytes[off + 2U] & 0xC0U) == 0x80U
               && bytes[off + 1U] < 0xA0U) {
      pushUniqueFinding(findings, "overlong-utf8");
      off += 3U;
    } else if (b0 == 0xF0U && off + 3U < len
               && (bytes[off + 1U] & 0xC0U) == 0x80U
               && (bytes[off + 2U] & 0xC0U) == 0x80U
               && (bytes[off + 3U] & 0xC0U) == 0x80U
               && bytes[off + 1U] < 0x90U) {
      pushUniqueFinding(findings, "overlong-utf8");
      off += 4U;
    } else if (b0 == 0xEDU && off + 2U < len
               && (bytes[off + 1U] & 0xC0U) == 0x80U
               && (bytes[off + 2U] & 0xC0U) == 0x80U
               && bytes[off + 1U] >= 0xA0U) {
      pushUniqueFinding(findings, "surrogate-codepoint");
      off += 3U;
    } else if ((b0 == 0xF4U && off + 1U < len && bytes[off + 1U] > 0x8FU) || b0 >= 0xF5U) {
      pushUniqueFinding(findings, "out-of-range-utf8");
      off += 1U;
    } else {
      pushUniqueFinding(findings, "invalid-utf8");
      off += 1U;
    }
  }
}

}  // namespace

namespace detail {

ofsn_status_t parseBcp47Locale(
    const char* const locale,
    const std::uint64_t localeLen,
    CanonicalLocaleInfo* const outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  if (locale == nullptr && localeLen != 0ULL) return OFSN_ERR_NULL_PTR;
  if (localeLen == 0ULL) return OFSN_INTL_ERR_INTL_INVALID_LOCALE;
  if (localeLen > kMaxLocaleBytes) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto len = static_cast<std::size_t>(localeLen);
    // 严格按 RFC 5646 分割子标签，拒绝空白、下划线、首尾连字符与空子标签。
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> subs;
    std::size_t segStart = 0U;
    for (std::size_t i = 0U; i <= len; ++i) {
      const bool atEnd = (i == len);
      const char ch = atEnd ? '\0' : locale[i];
      if (!atEnd && ch != '-' && !isAsciiAlnum(ch)) {
        status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
        return;
      }
      if (atEnd || ch == '-') {
        const std::size_t segLen = i - segStart;
        if (segLen == 0U || segLen > 8U) {
          status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
          return;
        }
        subs.emplace_back(locale + segStart, segLen);
        segStart = i + 1U;
      }
    }
    if (subs.empty()) {
      status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
      return;
    }

    // 校验主语言子标签：2–3 字母或 5–8 字母（RFC 5646 不允许单字母私有标签作为语言主标）。
    const ofsl::ofstd::TextStorage rawLang = toLowerCopy(subs[0]);
    if (!isAllAlpha(rawLang) || (rawLang.size() != 2U && rawLang.size() != 3U
                                 && !(rawLang.size() >= 5U && rawLang.size() <= 8U))) {
      status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
      return;
    }
    ofsl::ofstd::TextStorage lang = rawLang;
    if (const char* const mapped = mapLegacyLanguageSubtag(rawLang); mapped != nullptr) {
      lang.assign(mapped);
    }

    std::size_t idx = 1U;
    // 可选 extlang（最多 1 个 3 字母子标签，如 zh-cmn -> 提升为主语言或保留规范化）。
    if (idx < subs.size() && rawLang.size() <= 3U && subs[idx].size() == 3U && isAllAlpha(subs[idx])) {
      const ofsl::ofstd::TextStorage ext = toLowerCopy(subs[idx]);
      if (textEqualsLiteral(rawLang, "zh") && textEqualsLiteral(ext, "cmn")) {
        lang = "zh";
      } else if (textEqualsLiteral(rawLang, "zh") && textEqualsLiteral(ext, "yue")) {
        lang = "yue";
      } else {
        lang = ext;
      }
      ++idx;
    }

    ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> script;
    if (idx < subs.size() && subs[idx].size() == 4U && isAllAlpha(subs[idx])) {
      script = toTitleCopy(subs[idx]);
      ++idx;
    }

    ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> region;
    if (idx < subs.size()
        && ((subs[idx].size() == 2U && isAllAlpha(subs[idx]))
            || (subs[idx].size() == 3U && isAllDigit(subs[idx])))) {
      ofsl::ofstd::TextStorage normRegion = toUpperCopy(subs[idx]);
      if (const char* const mappedRegion = mapLegacyRegionSubtag(normRegion); mappedRegion != nullptr) {
        normRegion.assign(mappedRegion);
      }
      region = std::move(normRegion);
      ++idx;
    }

    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> variants;
    while (idx < subs.size() && isValidVariantSubtag(subs[idx])) {
      const ofsl::ofstd::TextStorage v = toLowerCopy(subs[idx]);
      for (const auto& prev : variants) {
        if (prev == v) {
          status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
          return;
        }
      }
      variants.push_back(v);
      ++idx;
    }
    std::sort(variants.begin(), variants.end());

    // 可选扩展子标签（如 -u-nu-latn-ca-gregory）与私有扩展（-x-...）。
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> extSegments;
    bool seenSingleton[26]{};
    bool seenPrivate = false;
    while (idx < subs.size()) {
      if (subs[idx].size() != 1U || !isAsciiAlnum(subs[idx][0])) {
        status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
        return;
      }
      const char singleton = toAsciiLower(subs[idx][0]);
      if (singleton == 'x') {
        if (seenPrivate) {
          status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
          return;
        }
        seenPrivate = true;
        ofsl::ofstd::TextStorage priv("x");
        ++idx;
        if (idx >= subs.size()) {
          status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
          return;
        }
        while (idx < subs.size()) {
          priv.push_back('-');
          priv.append(toLowerCopy(subs[idx]));
          ++idx;
        }
        extSegments.push_back(std::move(priv));
        break;
      }
      if (!isAsciiAlpha(singleton)) {
        status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
        return;
      }
      const int sIdx = singleton - 'a';
      if (seenSingleton[sIdx]) {
        status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
        return;
      }
      seenSingleton[sIdx] = true;
      ofsl::ofstd::TextStorage extSeg;
      extSeg.push_back(singleton);
      ++idx;
      std::size_t extCount = 0U;
      while (idx < subs.size() && subs[idx].size() >= 2U) {
        extSeg.push_back('-');
        extSeg.append(toLowerCopy(subs[idx]));
        ++extCount;
        ++idx;
      }
      if (extCount == 0U) {
        status = OFSN_INTL_ERR_INTL_INVALID_LOCALE;
        return;
      }
      extSegments.push_back(std::move(extSeg));
    }

    ofsl::ofstd::TextStorage tag = lang;
    if (script.has_value()) {
      tag.push_back('-');
      tag.append(*script);
    }
    if (region.has_value()) {
      tag.push_back('-');
      tag.append(*region);
    }
    for (const auto& v : variants) {
      tag.push_back('-');
      tag.append(v);
    }
    for (const auto& ext : extSegments) {
      tag.push_back('-');
      tag.append(ext);
    }

    outInfo->tag = std::move(tag);
    outInfo->language = std::move(lang);
    outInfo->script = std::move(script);
    outInfo->region = std::move(region);
    outInfo->variants = std::move(variants);
  });
  return exSt == OFSN_OK ? status : exSt;
}

}  // namespace detail

ofsn_status_t canonicalizeLocale(
    const char* const locale,
    const std::uint64_t locale_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (out_buf == nullptr && out_cap != 0ULL) return OFSN_ERR_NULL_PTR;

  CanonicalLocaleInfo info{};
  const ofsn_status_t parseSt = detail::parseBcp47Locale(locale, locale_len, &info);
  if (parseSt != OFSN_OK) return parseSt;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::CanonicalJsonValue obj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
    obj.setMember("language", ofsl::ofstd::CanonicalJsonValue::string(info.language));
    obj.setMember(
        "region",
        info.region.has_value()
            ? ofsl::ofstd::CanonicalJsonValue::string(*info.region)
            : ofsl::ofstd::CanonicalJsonValue{});
    obj.setMember(
        "script",
        info.script.has_value()
            ? ofsl::ofstd::CanonicalJsonValue::string(*info.script)
            : ofsl::ofstd::CanonicalJsonValue{});
    obj.setMember("tag", ofsl::ofstd::CanonicalJsonValue::string(info.tag));
    ofsl::ofstd::CanonicalJsonValue arr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
    for (const auto& v : info.variants) {
      arr.pushElement(ofsl::ofstd::CanonicalJsonValue::string(v));
    }
    obj.setMember("variants", std::move(arr));

    ofsl::ofstd::TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(obj, encoded)) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    status = copyOutText(encoded, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t normalize(
    const char* const text,
    const std::uint64_t text_len,
    const ofsn_intl_intl_normalization_form_t form,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if ((text == nullptr && text_len != 0ULL) || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (text_len > kMaxIntlTextBytes) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;

  UnicodeNormalizationEnum normEnum = UNICODE_NFC;
  switch (form) {
    case OFSN_INTL_INTL_NORMALIZATION_FORM_NFC: normEnum = UNICODE_NFC; break;
    case OFSN_INTL_INTL_NORMALIZATION_FORM_NFD: normEnum = UNICODE_NFD; break;
    case OFSN_INTL_INTL_NORMALIZATION_FORM_NFKC: normEnum = UNICODE_NFKC; break;
    case OFSN_INTL_INTL_NORMALIZATION_FORM_NFKD: normEnum = UNICODE_NFKD; break;
    default: return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  }

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::TextStorage normalized;
    status = normalizeUtf8WithLibunicode(text, static_cast<std::size_t>(text_len), normEnum, normalized);
    if (status != OFSN_OK) return;
    status = copyOutText(normalized, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t auditUnicodeSecurity(
    const std::uint8_t* const raw_bytes,
    const std::uint64_t raw_bytes_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if ((raw_bytes == nullptr && raw_bytes_len != 0ULL) || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (raw_bytes_len > kMaxIntlTextBytes) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto len = static_cast<std::size_t>(raw_bytes_len);
    bool hasInvalidUtf8 = false;
    bool hasBidiControl = false;
    bool hasZeroWidthChar = false;
    bool hasControlChar = false;
    bool hasNfkcChange = false;
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> findings;
    ofsl::ofstd::ValueStorage<std::uint32_t> validCps;
    validCps.reserve(len);

    inspectRawUtf8Anomalies(raw_bytes, len, &hasInvalidUtf8, findings, validCps);

    // 逐码点检查 BiDi 控制符、零宽字符、控制符与同标识内混合脚本欺骗（Latin + Cyrillic/Greek）。
    bool tokenHasLatin = false;
    bool tokenHasCyrillic = false;
    bool tokenHasGreek = false;
    bool hasMixedScript = false;

    for (const std::uint32_t cp : validCps) {
      if (isBidiControlCodePoint(cp)) {
        hasBidiControl = true;
        pushUniqueFinding(findings, "bidi-control");
      }
      if (isZeroWidthCodePoint(cp)) {
        hasZeroWidthChar = true;
        pushUniqueFinding(findings, "zero-width-char");
      }
      if (isDisallowedControlCodePoint(cp)) {
        hasControlChar = true;
        pushUniqueFinding(findings, "control-char");
      }
      if (cp <= 0x20U || cp == '/' || cp == '\\' || cp == '.' || cp == '-' || cp == '_' || cp == ':') {
        if (tokenHasLatin && (tokenHasCyrillic || tokenHasGreek)) {
          hasMixedScript = true;
        }
        tokenHasLatin = false;
        tokenHasCyrillic = false;
        tokenHasGreek = false;
      } else {
        const ScriptBucket sb = classifyScript(cp);
        if (sb == ScriptBucket::Latin) tokenHasLatin = true;
        else if (sb == ScriptBucket::Cyrillic) tokenHasCyrillic = true;
        else if (sb == ScriptBucket::Greek) tokenHasGreek = true;
      }
    }
    if (tokenHasLatin && (tokenHasCyrillic || tokenHasGreek)) {
      hasMixedScript = true;
    }
    if (hasMixedScript) {
      pushUniqueFinding(findings, "mixed-script-confusable");
    }

    // 执行先 NFKC 归一 + 剥离 BiDi 控制符，构造安全鉴权规范串。
    ofsl::ofstd::TextStorage nfkcSafe;
    ofsl::ofstd::ValueStorage<std::uint32_t> nfkcCps;
    const ofsn_status_t normSt = detail::normalizeCodePointsWithLibunicode(validCps, UNICODE_NFKC, nfkcCps);
    if (normSt != OFSN_OK) {
      status = normSt;
      return;
    }
    ofsl::ofstd::TextStorage rawNfkc;
    rawNfkc.reserve(nfkcCps.size());
    nfkcSafe.reserve(nfkcCps.size());
    for (const std::uint32_t cp : nfkcCps) {
      appendUtf8Cp(rawNfkc, cp);
      if (!isBidiControlCodePoint(cp)) {
        appendUtf8Cp(nfkcSafe, cp);
      }
    }
    if (!hasInvalidUtf8) {
      if (rawNfkc.size() != len
          || (len > 0U && std::memcmp(rawNfkc.data(), raw_bytes, len) != 0)) {
        hasNfkcChange = true;
        pushUniqueFinding(findings, "nfkc-change");
      }
    }

    const bool safe = !hasInvalidUtf8 && !hasBidiControl && !hasZeroWidthChar
        && !hasControlChar && !hasMixedScript && !hasNfkcChange && findings.empty();

    ofsl::ofstd::CanonicalJsonValue obj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
    ofsl::ofstd::CanonicalJsonValue findArr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
    for (const auto& f : findings) {
      findArr.pushElement(ofsl::ofstd::CanonicalJsonValue::string(f));
    }
    obj.setMember("findings", std::move(findArr));
    obj.setMember("hasBidiControl", ofsl::ofstd::CanonicalJsonValue::boolean(hasBidiControl));
    obj.setMember("hasControlChar", ofsl::ofstd::CanonicalJsonValue::boolean(hasControlChar));
    obj.setMember("hasInvalidUtf8", ofsl::ofstd::CanonicalJsonValue::boolean(hasInvalidUtf8));
    obj.setMember("hasNfkcChange", ofsl::ofstd::CanonicalJsonValue::boolean(hasNfkcChange));
    obj.setMember("hasZeroWidthChar", ofsl::ofstd::CanonicalJsonValue::boolean(hasZeroWidthChar));
    obj.setMember("nfkcNormalized", ofsl::ofstd::CanonicalJsonValue::string(nfkcSafe));
    obj.setMember("safe", ofsl::ofstd::CanonicalJsonValue::boolean(safe));

    ofsl::ofstd::TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(obj, encoded)) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    status = copyOutText(encoded, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t stripBidiControls(
    const char* const text,
    const std::uint64_t text_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if ((text == nullptr && text_len != 0ULL) || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (text_len > kMaxIntlTextBytes) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto* const bytes = reinterpret_cast<const std::uint8_t*>(text);
    const auto len = static_cast<std::size_t>(text_len);
    if (!validateStrictUtf8(bytes, len)) {
      status = OFSN_INTL_ERR_INTL_INVALID_UTF8;
      return;
    }
    ofsl::ofstd::TextStorage cleaned;
    cleaned.reserve(len);
    std::size_t off = 0U;
    while (off < len) {
      std::uint32_t cp = 0U;
      std::size_t w = 0U;
      (void)decodeStrictUtf8At(bytes, len, off, &cp, &w);
      if (!isBidiControlCodePoint(cp)) {
        cleaned.append(text + off, w);
      }
      off += w;
    }
    status = copyOutText(cleaned, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

}  // namespace ofsl::intl

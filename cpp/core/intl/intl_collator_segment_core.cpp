// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
// intl Collator 确定性字符串比较与 UAX #29 文本边界分段实现（基于 ofsl_libunicode，零 ICU4C）。

#include "intl_internal.hpp"

#include <algorithm>

namespace ofsl::intl {
namespace {

using detail::copyOutText;
using detail::decodeOptionalOptionsObject;
using detail::decodeStrictUtf8At;
using detail::kMaxIntlTextBytes;
using detail::normalizeCodePointsWithLibunicode;
using detail::parseBcp47Locale;
using detail::readOptionalBoolMember;
using detail::readOptionalIntMember;
using detail::textEqualsLiteral;
using detail::validateStrictUtf8;

[[nodiscard]] bool isCombiningMark(const std::uint32_t cp) noexcept {
  return (cp >= 0x0300U && cp <= 0x036FU)
      || (cp >= 0x1AB0U && cp <= 0x1AFFU)
      || (cp >= 0x1DC0U && cp <= 0x1DFFU)
      || (cp >= 0x20D0U && cp <= 0x20FFU)
      || (cp >= 0xFE20U && cp <= 0xFE2FU)
      || (cp >= 0xFE00U && cp <= 0xFE0FU)
      || (cp >= 0xE0100U && cp <= 0xE01EFU);
}

[[nodiscard]] bool isEmojiModifier(const std::uint32_t cp) noexcept {
  return cp >= 0x1F3FBU && cp <= 0x1F3FFU;
}

[[nodiscard]] bool isRegionalIndicator(const std::uint32_t cp) noexcept {
  return cp >= 0x1F1E6U && cp <= 0x1F1FFU;
}

[[nodiscard]] bool isExtendedPictographic(const std::uint32_t cp) noexcept {
  return (cp >= 0x1F300U && cp <= 0x1FAFFU)
      || (cp >= 0x2600U && cp <= 0x27BFU)
      || cp == 0x231AU || cp == 0x231BU || cp == 0x23E9U || cp == 0x23F0U
      || cp == 0x23F3U || cp == 0x25FDU || cp == 0x25FEU || cp == 0x2B50U || cp == 0x2B55U;
}

[[nodiscard]] bool isCjkIdeographOrKana(const std::uint32_t cp) noexcept {
  return (cp >= 0x4E00U && cp <= 0x9FFFU)
      || (cp >= 0x3400U && cp <= 0x4DBFU)
      || (cp >= 0x3040U && cp <= 0x30FFU)
      || (cp >= 0xAC00U && cp <= 0xD7AFU)
      || (cp >= 0xF900U && cp <= 0xFAFFU)
      || (cp >= 0x20000U && cp <= 0x2A6DFU);
}

[[nodiscard]] bool isAsciiPunctuationOrSpace(const std::uint32_t cp) noexcept {
  if (cp <= 0x20U || cp == 0x7FU) return true;
  if ((cp >= 0x21U && cp <= 0x2FU) || (cp >= 0x3AU && cp <= 0x40U)
      || (cp >= 0x5BU && cp <= 0x60U) || (cp >= 0x7BU && cp <= 0x7EU)) {
    return true;
  }
  return (cp >= 0x2000U && cp <= 0x206FU) || (cp >= 0x3000U && cp <= 0x303FU)
      || (cp >= 0xFF01U && cp <= 0xFF0FU) || (cp >= 0xFF1AU && cp <= 0xFF20U);
}

[[nodiscard]] bool isWordAlphaNum(const std::uint32_t cp) noexcept {
  if ((cp >= '0' && cp <= '9') || (cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z') || cp == '_') {
    return true;
  }
  if (cp < 0x80U) return false;
  if (isCjkIdeographOrKana(cp)) return false;
  if (isCombiningMark(cp)) return true;
  if (isAsciiPunctuationOrSpace(cp)) return false;
  return lre_is_id_start(cp) || lre_is_id_continue(cp)
      || (cp >= 0x00C0U && cp <= 0x024FU)
      || (cp >= 0x0370U && cp <= 0x052FU)
      || (cp >= 0x0590U && cp <= 0x06FFU);
}

[[nodiscard]] bool isSpaceCp(const std::uint32_t cp) noexcept {
  return cp == ' ' || cp == '\t' || cp == '\r' || cp == '\n' || cp == 0x00A0U || cp == 0x3000U
      || lre_is_space(cp) != 0;
}

[[nodiscard]] bool isAsciiDigitCp(const std::uint32_t cp) noexcept {
  return cp >= '0' && cp <= '9';
}

ofsn_status_t decodeUtf8ToCodePoints(
    const char* const text,
    const std::size_t len,
    ofsl::ofstd::ValueStorage<std::uint32_t>& outCps,
    ofsl::ofstd::ValueStorage<std::uint32_t>* const outByteOffsets) {
  outCps.clear();
  if (outByteOffsets != nullptr) outByteOffsets->clear();
  const auto* const bytes = reinterpret_cast<const std::uint8_t*>(text);
  std::size_t off = 0U;
  while (off < len) {
    std::uint32_t cp = 0U;
    std::size_t w = 0U;
    if (!decodeStrictUtf8At(bytes, len, off, &cp, &w)) {
      return OFSN_INTL_ERR_INTL_INVALID_UTF8;
    }
    outCps.push_back(cp);
    if (outByteOffsets != nullptr) outByteOffsets->push_back(static_cast<std::uint32_t>(off));
    off += w;
  }
  if (outByteOffsets != nullptr) outByteOffsets->push_back(static_cast<std::uint32_t>(len));
  return OFSN_OK;
}

void toLowerCodePoints(
    const ofsl::ofstd::ValueStorage<std::uint32_t>& src,
    ofsl::ofstd::ValueStorage<std::uint32_t>& dst) {
  dst.clear();
  dst.reserve(src.size());
  for (const std::uint32_t cp : src) {
    std::uint32_t conv[LRE_CC_RES_LEN_MAX]{};
    // libunicode 约定：1 表示转小写。
    const int n = lre_case_conv(conv, cp, 1);
    if (n > 0 && n <= LRE_CC_RES_LEN_MAX) {
      for (int i = 0; i < n; ++i) dst.push_back(conv[i]);
    } else {
      dst.push_back(cp);
    }
  }
}

void buildCollationKey(
    const ofsl::ofstd::ValueStorage<std::uint32_t>& nfdCps,
    const bool keepAccents,
    const bool keepCase,
    const bool ignorePunctuation,
    const bool germanMode,
    ofsl::ofstd::ValueStorage<std::uint32_t>& outKey) {
  ofsl::ofstd::ValueStorage<std::uint32_t> filtered;
  filtered.reserve(nfdCps.size());
  for (std::size_t i = 0U; i < nfdCps.size(); ++i) {
    const std::uint32_t cp = nfdCps[i];
    if (ignorePunctuation && isAsciiPunctuationOrSpace(cp)) continue;
    if (!keepAccents && isCombiningMark(cp)) continue;
    if (germanMode && cp == 0x00DFU) {
      filtered.push_back('s');
      filtered.push_back('s');
      continue;
    }
    filtered.push_back(cp);
  }
  if (!keepCase) {
    toLowerCodePoints(filtered, outKey);
  } else {
    outKey = std::move(filtered);
  }
}

std::int32_t compareCodePointSlices(
    const ofsl::ofstd::ValueStorage<std::uint32_t>& a,
    const ofsl::ofstd::ValueStorage<std::uint32_t>& b,
    const bool numeric) noexcept {
  std::size_t ia = 0U;
  std::size_t ib = 0U;
  while (ia < a.size() && ib < b.size()) {
    if (numeric && isAsciiDigitCp(a[ia]) && isAsciiDigitCp(b[ib])) {
      std::size_t ea = ia;
      while (ea < a.size() && isAsciiDigitCp(a[ea])) ++ea;
      std::size_t eb = ib;
      while (eb < b.size() && isAsciiDigitCp(b[eb])) ++eb;

      std::size_t za = ia;
      while (za < ea && a[za] == '0') ++za;
      std::size_t zb = ib;
      while (zb < eb && b[zb] == '0') ++zb;

      const std::size_t lenA = ea - za;
      const std::size_t lenB = eb - zb;
      if (lenA != lenB) return lenA < lenB ? -1 : 1;
      for (std::size_t k = 0U; k < lenA; ++k) {
        if (a[za + k] != b[zb + k]) return a[za + k] < b[zb + k] ? -1 : 1;
      }
      // 数值相同但前导零长度不同时，长度短者靠前保证全序确定性。
      if ((ea - ia) != (eb - ib)) return (ea - ia) < (eb - ib) ? -1 : 1;
      ia = ea;
      ib = eb;
      continue;
    }
    if (a[ia] != b[ib]) return a[ia] < b[ib] ? -1 : 1;
    ++ia;
    ++ib;
  }
  if (ia == a.size() && ib == b.size()) return 0;
  return ia < a.size() ? 1 : -1;
}

bool endsWithCommonAbbreviation(const char* const text, const std::size_t dotBytePos) noexcept {
  static constexpr const char* kAbbrevs[] = {
      "Mr", "Mrs", "Ms", "Dr", "Prof", "Sr", "Jr", "vs", "etc", "e.g", "i.e", "St", "No"};
  for (const char* const ab : kAbbrevs) {
    const std::size_t abLen = std::strlen(ab);
    if (dotBytePos < abLen) continue;
    const std::size_t start = dotBytePos - abLen;
    if (start > 0U && !isSpaceCp(static_cast<std::uint8_t>(text[start - 1U]))
        && text[start - 1U] != '(' && text[start - 1U] != '"') {
      continue;
    }
    bool match = true;
    for (std::size_t i = 0U; i < abLen; ++i) {
      const char lhs = text[start + i];
      const char rhs = ab[i];
      if (detail::toAsciiLower(lhs) != detail::toAsciiLower(rhs)) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

}  // namespace

ofsn_status_t compareStrings(
    const char* const left,
    const std::uint64_t left_len,
    const char* const right,
    const std::uint64_t right_len,
    const char* const locale,
    const std::uint64_t locale_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::int32_t* const out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0;
  if ((left == nullptr && left_len != 0ULL) || (right == nullptr && right_len != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (left_len > kMaxIntlTextBytes || right_len > kMaxIntlTextBytes) {
    return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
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
    IntlCollationSensitivity sensitivity = IntlCollationSensitivity::VARIANT;
    bool numeric = false;
    bool ignorePunctuation = false;

    if (hasOpts) {
      bool present = false;
      std::int64_t intVal = 0;
      if (!readOptionalIntMember(optsObj, "sensitivity", &present, &intVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) {
        if (intVal < 1 || intVal > 4) {
          status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
          return;
        }
        sensitivity = static_cast<IntlCollationSensitivity>(intVal);
      }
      bool bVal = false;
      if (!readOptionalBoolMember(optsObj, "numeric", &present, &bVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) numeric = bVal;
      if (!readOptionalBoolMember(optsObj, "ignorePunctuation", &present, &bVal)) {
        status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
        return;
      }
      if (present) ignorePunctuation = bVal;
    }

    ofsl::ofstd::ValueStorage<std::uint32_t> leftRaw;
    ofsl::ofstd::ValueStorage<std::uint32_t> rightRaw;
    status = decodeUtf8ToCodePoints(left, static_cast<std::size_t>(left_len), leftRaw, nullptr);
    if (status != OFSN_OK) return;
    status = decodeUtf8ToCodePoints(right, static_cast<std::size_t>(right_len), rightRaw, nullptr);
    if (status != OFSN_OK) return;

    ofsl::ofstd::ValueStorage<std::uint32_t> leftNfd;
    ofsl::ofstd::ValueStorage<std::uint32_t> rightNfd;
    status = normalizeCodePointsWithLibunicode(leftRaw, UNICODE_NFD, leftNfd);
    if (status != OFSN_OK) return;
    status = normalizeCodePointsWithLibunicode(rightRaw, UNICODE_NFD, rightNfd);
    if (status != OFSN_OK) return;

    const bool germanMode = textEqualsLiteral(locInfo.language, "de");

    // 一级比较：基础字母（去变音符、忽略大小写）。
    ofsl::ofstd::ValueStorage<std::uint32_t> lBase;
    ofsl::ofstd::ValueStorage<std::uint32_t> rBase;
    buildCollationKey(leftNfd, false, false, ignorePunctuation, germanMode, lBase);
    buildCollationKey(rightNfd, false, false, ignorePunctuation, germanMode, rBase);
    const std::int32_t cBase = compareCodePointSlices(lBase, rBase, numeric);
    if (cBase != 0 || sensitivity == IntlCollationSensitivity::BASE) {
      *out_value = cBase;
      return;
    }

    // 二级比较：区分变音符（ACCENT / VARIANT）。
    if (sensitivity == IntlCollationSensitivity::ACCENT || sensitivity == IntlCollationSensitivity::VARIANT) {
      ofsl::ofstd::ValueStorage<std::uint32_t> lAcc;
      ofsl::ofstd::ValueStorage<std::uint32_t> rAcc;
      buildCollationKey(leftNfd, true, false, ignorePunctuation, germanMode, lAcc);
      buildCollationKey(rightNfd, true, false, ignorePunctuation, germanMode, rAcc);
      const std::int32_t cAcc = compareCodePointSlices(lAcc, rAcc, numeric);
      if (cAcc != 0 || sensitivity == IntlCollationSensitivity::ACCENT) {
        *out_value = cAcc;
        return;
      }
    }

    // 三级比较：区分大小写（CASE / VARIANT）。
    const bool keepAccentsForCase = (sensitivity == IntlCollationSensitivity::VARIANT);
    ofsl::ofstd::ValueStorage<std::uint32_t> lCase;
    ofsl::ofstd::ValueStorage<std::uint32_t> rCase;
    buildCollationKey(leftNfd, keepAccentsForCase, true, ignorePunctuation, germanMode, lCase);
    buildCollationKey(rightNfd, keepAccentsForCase, true, ignorePunctuation, germanMode, rCase);
    *out_value = compareCodePointSlices(lCase, rCase, numeric);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t segmentText(
    const char* const text,
    const std::uint64_t text_len,
    const char* const locale,
    const std::uint64_t locale_len,
    const ofsn_intl_intl_segment_granularity_t granularity,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if ((text == nullptr && text_len != 0ULL) || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (text_len > kMaxIntlTextBytes) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
  if (granularity < OFSN_INTL_INTL_SEGMENT_GRANULARITY_GRAPHEME
      || granularity > OFSN_INTL_INTL_SEGMENT_GRANULARITY_SENTENCE) {
    return OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
  }

  CanonicalLocaleInfo locInfo{};
  const ofsn_status_t locSt = parseBcp47Locale(locale, locale_len, &locInfo);
  if (locSt != OFSN_OK) return locSt;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::ValueStorage<std::uint32_t> cps;
    ofsl::ofstd::ValueStorage<std::uint32_t> byteOffs;
    status = decodeUtf8ToCodePoints(text, static_cast<std::size_t>(text_len), cps, &byteOffs);
    if (status != OFSN_OK) return;

    ofsl::ofstd::CanonicalJsonValue arr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
    std::size_t segCount = 0U;
    bool segLimitExceeded = false;
    const auto emitSeg = [&](const std::size_t startCp, const std::size_t endCp, const bool wordLike) -> bool {
      if (endCp <= startCp) return true;
      if (segCount >= detail::kMaxSegmentCount) {
        segLimitExceeded = true;
        return false;
      }
      ++segCount;
      const std::uint32_t bStart = byteOffs[startCp];
      const std::uint32_t bEnd = byteOffs[endCp];
      const std::uint32_t bLen = bEnd - bStart;
      ofsl::ofstd::CanonicalJsonValue item = ofsl::ofstd::CanonicalJsonValue::emptyObject();
      item.setMember("byteIndex", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(bStart));
      item.setMember("byteLength", ofsl::ofstd::CanonicalJsonValue::unsignedInteger(bLen));
      item.setMember("isWordLike", ofsl::ofstd::CanonicalJsonValue::boolean(wordLike));
      item.setMember("segment", ofsl::ofstd::CanonicalJsonValue::text(text + bStart, bLen));
      arr.pushElement(std::move(item));
      return true;
    };

    const std::size_t n = cps.size();
    if (granularity == OFSN_INTL_INTL_SEGMENT_GRANULARITY_GRAPHEME) {
      std::size_t i = 0U;
      while (i < n) {
        const std::size_t start = i;
        const std::uint32_t first = cps[i++];
        if (first == '\r' && i < n && cps[i] == '\n') {
          ++i;
          if (!emitSeg(start, i, false)) break;
          continue;
        }
        if (isRegionalIndicator(first) && i < n && isRegionalIndicator(cps[i])) {
          ++i;
        }
        while (i < n) {
          const std::uint32_t next = cps[i];
          if (isCombiningMark(next) || isEmojiModifier(next)) {
            ++i;
            continue;
          }
          if (next == 0x200DU && i + 1U < n && isExtendedPictographic(cps[i + 1U])) {
            i += 2U;
            continue;
          }
          break;
        }
        const bool wordLike = isWordAlphaNum(first) || isCjkIdeographOrKana(first);
        if (!emitSeg(start, i, wordLike)) break;
      }
    } else if (granularity == OFSN_INTL_INTL_SEGMENT_GRANULARITY_WORD) {
      std::size_t i = 0U;
      while (i < n) {
        const std::size_t start = i;
        const std::uint32_t c = cps[i];
        if (isCjkIdeographOrKana(c)) {
          ++i;
          while (i < n && isCombiningMark(cps[i])) ++i;
          if (!emitSeg(start, i, true)) break;
        } else if (isWordAlphaNum(c)) {
          ++i;
          while (i < n) {
            const std::uint32_t cur = cps[i];
            if (isWordAlphaNum(cur)) {
              ++i;
            } else if ((cur == '\'' || cur == 0x2019U) && i + 1U < n && isWordAlphaNum(cps[i + 1U])) {
              ++i;
            } else if ((cur == '.' || cur == ',') && i > start && isAsciiDigitCp(cps[i - 1U])
                       && i + 1U < n && isAsciiDigitCp(cps[i + 1U])) {
              ++i;
            } else {
              break;
            }
          }
          if (!emitSeg(start, i, true)) break;
        } else if (isSpaceCp(c)) {
          ++i;
          while (i < n && isSpaceCp(cps[i])) ++i;
          if (!emitSeg(start, i, false)) break;
        } else {
          ++i;
          while (i < n && isCombiningMark(cps[i])) ++i;
          if (!emitSeg(start, i, false)) break;
        }
      }
    } else {
      // SENTENCE：按中英文句末标点切分，跳过常见英文缩写与小数点。
      std::size_t start = 0U;
      std::size_t i = 0U;
      while (i < n) {
        const std::uint32_t c = cps[i];
        const bool isTerm = (c == '.' || c == '!' || c == '?'
                             || c == 0x3002U || c == 0xFF01U || c == 0xFF1FU || c == 0x2026U);
        if (!isTerm) {
          ++i;
          continue;
        }
        if (c == '.') {
          if (i > 0U && isAsciiDigitCp(cps[i - 1U]) && i + 1U < n && isAsciiDigitCp(cps[i + 1U])) {
            ++i;
            continue;
          }
          if (endsWithCommonAbbreviation(text, byteOffs[i])) {
            ++i;
            continue;
          }
        }
        ++i;
        while (i < n && (cps[i] == '.' || cps[i] == '!' || cps[i] == '?'
                         || cps[i] == '"' || cps[i] == '\'' || cps[i] == ')' || cps[i] == ']'
                         || cps[i] == 0x201DU || cps[i] == 0x300DU || cps[i] == 0xFF09U)) {
          ++i;
        }
        while (i < n && isSpaceCp(cps[i])) ++i;
        if (!emitSeg(start, i, false)) break;
        start = i;
      }
      if (!segLimitExceeded && start < n) {
        static_cast<void>(emitSeg(start, n, false));
      }
    }

    if (segLimitExceeded) {
      status = OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
      return;
    }

    ofsl::ofstd::TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            arr,
            encoded,
            ofsl::ofstd::JsonBudget{8ULL * 1024ULL * 1024ULL, kMaxIntlTextBytes, 16U,
                                    static_cast<std::uint64_t>(detail::kMaxSegmentCount) * 6ULL + 16ULL})) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    status = copyOutText(encoded, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

}  // namespace ofsl::intl

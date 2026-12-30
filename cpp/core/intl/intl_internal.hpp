// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
// intl 模块内部共享基础原语：严格 UTF-8 编解码、BCP-47 规范化、libunicode 适配与零异常 JSON 编解码辅助。
#ifndef OPENFSN_OFSL_CPP_CORE_INTL_INTL_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_INTL_INTL_INTERNAL_HPP_

#include "intl_core.h"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"
#include "libunicode.h"

#include <cctype>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>

namespace ofsl::intl::detail {

inline constexpr std::uint64_t kMaxLocaleBytes = 128ULL;
inline constexpr std::uint64_t kMaxIntlTextBytes = 1024ULL * 1024ULL;
inline constexpr std::uint64_t kMaxIntlOptionsBytes = 64ULL * 1024ULL;
inline constexpr std::size_t kMaxListItems = 4096U;
inline constexpr std::size_t kMaxSegmentCount = 16384U;
inline constexpr std::size_t kMaxNormalizedCodePoints = 2U * 1024U * 1024U;

[[nodiscard]] inline ofsn_status_t copyOutBytes(
    const std::uint8_t* const src,
    const std::uint64_t len,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outLen = len;
  if (outBuf == nullptr && outCap == 0ULL) return OFSN_OK;
  if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
  if (outCap < len) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0ULL && src != nullptr) {
    std::memcpy(outBuf, src, static_cast<std::size_t>(len));
  }
  return OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t copyOutText(
    const ofsl::ofstd::TextStorage& text,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  return copyOutBytes(
      reinterpret_cast<const std::uint8_t*>(text.data()),
      static_cast<std::uint64_t>(text.size()),
      outBuf,
      outCap,
      outLen);
}

[[nodiscard]] inline bool isAsciiAlpha(const char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
}

[[nodiscard]] inline bool isAsciiDigit(const char ch) noexcept {
  return ch >= '0' && ch <= '9';
}

[[nodiscard]] inline bool isAsciiAlnum(const char ch) noexcept {
  return isAsciiAlpha(ch) || isAsciiDigit(ch);
}

[[nodiscard]] inline char toAsciiLower(const char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') ? static_cast<char>(ch + ('a' - 'A')) : ch;
}

[[nodiscard]] inline char toAsciiUpper(const char ch) noexcept {
  return (ch >= 'a' && ch <= 'z') ? static_cast<char>(ch - ('a' - 'A')) : ch;
}

[[nodiscard]] inline bool textEqualsLiteral(const ofsl::ofstd::TextStorage& s, const char* const lit) noexcept {
  if (lit == nullptr) return false;
  const std::size_t n = std::strlen(lit);
  return s.size() == n && (n == 0U || std::memcmp(s.data(), lit, n) == 0);
}

[[nodiscard]] inline bool textEqualsSlice(
    const char* const ptr,
    const std::size_t len,
    const char* const lit) noexcept {
  if (lit == nullptr) return false;
  const std::size_t n = std::strlen(lit);
  return len == n && (n == 0U || std::memcmp(ptr, lit, n) == 0);
}

// 严格 UTF-8 码点解码（拒绝过长编码、截断、孤立代理与超 U+10FFFF）。
[[nodiscard]] inline bool decodeStrictUtf8At(
    const std::uint8_t* const bytes,
    const std::size_t len,
    const std::size_t offset,
    std::uint32_t* const outCp,
    std::size_t* const outWidth) noexcept {
  if (offset >= len) return false;
  const std::uint8_t b0 = bytes[offset];
  if (b0 <= 0x7FU) {
    *outCp = b0;
    *outWidth = 1U;
    return true;
  }
  if (b0 >= 0xC2U && b0 <= 0xDFU) {
    if (offset + 1U >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1U];
    if ((b1 & 0xC0U) != 0x80U) return false;
    *outCp = (static_cast<std::uint32_t>(b0 & 0x1FU) << 6U) | static_cast<std::uint32_t>(b1 & 0x3FU);
    *outWidth = 2U;
    return true;
  }
  if (b0 >= 0xE0U && b0 <= 0xEFU) {
    if (offset + 2U >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1U];
    const std::uint8_t b2 = bytes[offset + 2U];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return false;
    if (b0 == 0xE0U && b1 < 0xA0U) return false;
    if (b0 == 0xEDU && b1 > 0x9FU) return false;
    *outCp = (static_cast<std::uint32_t>(b0 & 0x0FU) << 12U)
        | (static_cast<std::uint32_t>(b1 & 0x3FU) << 6U)
        | static_cast<std::uint32_t>(b2 & 0x3FU);
    *outWidth = 3U;
    return true;
  }
  if (b0 >= 0xF0U && b0 <= 0xF4U) {
    if (offset + 3U >= len) return false;
    const std::uint8_t b1 = bytes[offset + 1U];
    const std::uint8_t b2 = bytes[offset + 2U];
    const std::uint8_t b3 = bytes[offset + 3U];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) return false;
    if (b0 == 0xF0U && b1 < 0x90U) return false;
    if (b0 == 0xF4U && b1 > 0x8FU) return false;
    *outCp = (static_cast<std::uint32_t>(b0 & 0x07U) << 18U)
        | (static_cast<std::uint32_t>(b1 & 0x3FU) << 12U)
        | (static_cast<std::uint32_t>(b2 & 0x3FU) << 6U)
        | static_cast<std::uint32_t>(b3 & 0x3FU);
    *outWidth = 4U;
    return true;
  }
  return false;
}

[[nodiscard]] inline bool validateStrictUtf8(const std::uint8_t* const bytes, const std::size_t len) noexcept {
  if (bytes == nullptr && len != 0U) return false;
  std::size_t off = 0U;
  while (off < len) {
    std::uint32_t cp = 0U;
    std::size_t w = 0U;
    if (!decodeStrictUtf8At(bytes, len, off, &cp, &w)) return false;
    off += w;
  }
  return true;
}

inline void appendUtf8Cp(ofsl::ofstd::TextStorage& out, const std::uint32_t cp) {
  if (cp <= 0x7FU) {
    out.push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FFU) {
    out.push_back(static_cast<char>(0xC0U | (cp >> 6U)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else if (cp <= 0xFFFFU) {
    out.push_back(static_cast<char>(0xE0U | (cp >> 12U)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else if (cp <= 0x10FFFFU) {
    out.push_back(static_cast<char>(0xF0U | (cp >> 18U)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  }
}

[[nodiscard]] inline bool isBidiControlCodePoint(const std::uint32_t cp) noexcept {
  return (cp >= 0x202AU && cp <= 0x202EU)
      || (cp >= 0x2066U && cp <= 0x2069U)
      || cp == 0x200EU
      || cp == 0x200FU
      || cp == 0x061CU;
}

[[nodiscard]] inline bool isZeroWidthCodePoint(const std::uint32_t cp) noexcept {
  return (cp >= 0x200BU && cp <= 0x200DU)
      || cp == 0xFEFFU
      || cp == 0x2060U
      || cp == 0x00ADU;
}

[[nodiscard]] inline bool isDisallowedControlCodePoint(const std::uint32_t cp) noexcept {
  if (cp == 0x09U || cp == 0x0AU || cp == 0x0DU) return false;
  return (cp <= 0x1FU) || cp == 0x7FU || (cp >= 0x80U && cp <= 0x9FU);
}

// 受控 libunicode 规范化分配器（防止恶意膨胀攻击）。
struct LibunicodeAllocState final {
  void* lastPtr = nullptr;
  std::size_t maxBytes = kMaxNormalizedCodePoints * sizeof(std::uint32_t);

  ~LibunicodeAllocState() noexcept {
    if (lastPtr != nullptr) {
      std::free(lastPtr);
      lastPtr = nullptr;
    }
  }
};

inline void* boundedLibunicodeRealloc(void* const opaque, void* const ptr, const std::size_t size) noexcept {
  auto* const st = static_cast<LibunicodeAllocState*>(opaque);
  if (size == 0U) {
    std::free(ptr);
    if (st != nullptr && st->lastPtr == ptr) st->lastPtr = nullptr;
    return nullptr;
  }
  if (st != nullptr && size > st->maxBytes) return nullptr;
  void* const next = std::realloc(ptr, size);
  if (next != nullptr && st != nullptr) st->lastPtr = next;
  return next;
}

[[nodiscard]] inline ofsn_status_t normalizeCodePointsWithLibunicode(
    const ofsl::ofstd::ValueStorage<std::uint32_t>& src,
    const UnicodeNormalizationEnum form,
    ofsl::ofstd::ValueStorage<std::uint32_t>& outCps) {
  outCps.clear();
  if (src.empty()) return OFSN_OK;
  if (src.size() > static_cast<std::size_t>((std::numeric_limits<int>::max)())) {
    return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
  }
  LibunicodeAllocState allocState{};
  std::uint32_t* normalized = nullptr;
  const int nLen = unicode_normalize(
      &normalized,
      src.data(),
      static_cast<int>(src.size()),
      form,
      &allocState,
      &boundedLibunicodeRealloc);
  if (nLen < 0) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
  outCps.reserve(static_cast<std::size_t>(nLen));
  for (int i = 0; i < nLen; ++i) {
    outCps.push_back(normalized[i]);
  }
  if (normalized != nullptr) {
    std::free(normalized);
    if (allocState.lastPtr == normalized) allocState.lastPtr = nullptr;
  }
  return OFSN_OK;
}

[[nodiscard]] inline ofsn_status_t normalizeUtf8WithLibunicode(
    const char* const text,
    const std::size_t textLen,
    const UnicodeNormalizationEnum form,
    ofsl::ofstd::TextStorage& outUtf8) {
  outUtf8.clear();
  if (textLen == 0U) return OFSN_OK;
  const auto* const bytes = reinterpret_cast<const std::uint8_t*>(text);
  ofsl::ofstd::ValueStorage<std::uint32_t> cps;
  cps.reserve(textLen);
  std::size_t off = 0U;
  while (off < textLen) {
    std::uint32_t cp = 0U;
    std::size_t w = 0U;
    if (!decodeStrictUtf8At(bytes, textLen, off, &cp, &w)) {
      return OFSN_INTL_ERR_INTL_INVALID_UTF8;
    }
    cps.push_back(cp);
    off += w;
  }
  ofsl::ofstd::ValueStorage<std::uint32_t> normCps;
  const ofsn_status_t st = normalizeCodePointsWithLibunicode(cps, form, normCps);
  if (st != OFSN_OK) return st;
  outUtf8.reserve(normCps.size());
  for (const std::uint32_t cp : normCps) {
    appendUtf8Cp(outUtf8, cp);
  }
  return OFSN_OK;
}

// 解析可选 JSON 选项对象：空指针+0长或 JSON null 均视作无选项；非对象或非法 JSON 返 INTL_INVALID_OPTIONS。
[[nodiscard]] inline ofsn_status_t decodeOptionalOptionsObject(
    const std::uint8_t* const options,
    const std::uint64_t optionsLen,
    bool* const outHasObject,
    ofsl::ofstd::CanonicalJsonValue* const outObject) noexcept {
  if (outHasObject == nullptr || outObject == nullptr) return OFSN_ERR_NULL_PTR;
  *outHasObject = false;
  *outObject = ofsl::ofstd::CanonicalJsonValue{};
  if (options == nullptr && optionsLen != 0ULL) return OFSN_ERR_NULL_PTR;
  if (optionsLen == 0ULL) return OFSN_OK;
  if (optionsLen > kMaxIntlOptionsBytes) return OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED;
  if (optionsLen == 4ULL && std::memcmp(options, "null", 4U) == 0) return OFSN_OK;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::ByteStorage raw;
    raw.assign(options, options + static_cast<std::size_t>(optionsLen));
    ofsl::ofstd::CanonicalJsonValue parsed;
    if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(
            raw, parsed, ofsl::ofstd::JsonBudget{kMaxIntlOptionsBytes, kMaxIntlOptionsBytes, 16U, 1024ULL})) {
      status = OFSN_INTL_ERR_INTL_INVALID_OPTIONS;
      return;
    }
    *outObject = std::move(parsed);
    *outHasObject = true;
  });
  return exSt == OFSN_OK ? status : exSt;
}

// 内部 BCP-47 校验与规范化声明（定义于 intl_core.cpp）。
ofsn_status_t parseBcp47Locale(
    const char* locale,
    std::uint64_t localeLen,
    CanonicalLocaleInfo* outInfo) noexcept;

// 解析可选整型枚举成员，允许 null 或缺省。
[[nodiscard]] inline bool readOptionalIntMember(
    const ofsl::ofstd::CanonicalJsonValue& obj,
    const char* const key,
    bool* const outPresent,
    std::int64_t* const outVal) noexcept {
  *outPresent = false;
  *outVal = 0;
  const auto* const m = obj.findMember(key);
  if (m == nullptr || m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) return true;
  if (m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer) {
    *outPresent = true;
    *outVal = m->signedValue;
    return true;
  }
  if (m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::unsigned_integer
      && m->unsignedValue <= static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
    *outPresent = true;
    *outVal = static_cast<std::int64_t>(m->unsignedValue);
    return true;
  }
  return false;
}

[[nodiscard]] inline bool readOptionalBoolMember(
    const ofsl::ofstd::CanonicalJsonValue& obj,
    const char* const key,
    bool* const outPresent,
    bool* const outVal) noexcept {
  *outPresent = false;
  *outVal = false;
  const auto* const m = obj.findMember(key);
  if (m == nullptr || m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) return true;
  if (m->kind != ofsl::ofstd::CanonicalJsonValue::Kind::boolean) return false;
  *outPresent = true;
  *outVal = m->booleanValue;
  return true;
}

[[nodiscard]] inline bool readOptionalTextMember(
    const ofsl::ofstd::CanonicalJsonValue& obj,
    const char* const key,
    bool* const outPresent,
    ofsl::ofstd::TextStorage* const outVal) {
  *outPresent = false;
  outVal->clear();
  const auto* const m = obj.findMember(key);
  if (m == nullptr || m->kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) return true;
  if (m->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) return false;
  *outPresent = true;
  *outVal = m->stringValue;
  return true;
}

// 内置静态 CLDR 主流语种索引（零全局可变 locale 状态，供格式化与复数规则共享）。
enum class LocaleId : std::uint8_t {
  En = 0, Zh = 1, Ja = 2, Ko = 3, De = 4, Fr = 5, Es = 6, Ru = 7,
  Ar = 8, Pt = 9, It = 10, Nl = 11, Pl = 12, Cs = 13, Vi = 14,
};

[[nodiscard]] inline LocaleId resolveLocaleId(const CanonicalLocaleInfo& info) noexcept {
  const auto& l = info.language;
  if (textEqualsLiteral(l, "zh") || textEqualsLiteral(l, "yue")) return LocaleId::Zh;
  if (textEqualsLiteral(l, "ja")) return LocaleId::Ja;
  if (textEqualsLiteral(l, "ko")) return LocaleId::Ko;
  if (textEqualsLiteral(l, "de")) return LocaleId::De;
  if (textEqualsLiteral(l, "fr")) return LocaleId::Fr;
  if (textEqualsLiteral(l, "es")) return LocaleId::Es;
  if (textEqualsLiteral(l, "ru") || textEqualsLiteral(l, "uk")) return LocaleId::Ru;
  if (textEqualsLiteral(l, "ar")) return LocaleId::Ar;
  if (textEqualsLiteral(l, "pt")) return LocaleId::Pt;
  if (textEqualsLiteral(l, "it")) return LocaleId::It;
  if (textEqualsLiteral(l, "nl")) return LocaleId::Nl;
  if (textEqualsLiteral(l, "pl")) return LocaleId::Pl;
  if (textEqualsLiteral(l, "cs") || textEqualsLiteral(l, "sk")) return LocaleId::Cs;
  if (textEqualsLiteral(l, "vi")) return LocaleId::Vi;
  return LocaleId::En;
}

inline void appendUnsignedDec(
    ofsl::ofstd::TextStorage& out,
    std::uint64_t value,
    const std::size_t minWidth = 1U) {
  char buf[32]{};
  std::size_t n = 0U;
  do {
    buf[n++] = static_cast<char>('0' + (value % 10ULL));
    value /= 10ULL;
  } while (value != 0ULL && n < sizeof(buf));
  while (n < minWidth && n < sizeof(buf)) {
    buf[n++] = '0';
  }
  while (n > 0U) {
    out.push_back(buf[--n]);
  }
}

}  // namespace ofsl::intl::detail

#endif  // OPENFSN_OFSL_CPP_CORE_INTL_INTL_INTERNAL_HPP_

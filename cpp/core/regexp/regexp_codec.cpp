// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-pcre2-integration
// Regexp 编解码与计量：flags、options/可选整型解码、UTF-8/UTF-16/CESU-8 转换与 Canonical JSON 前置判超。

#include "regexp_internal.hpp"

#include "../ofstd/ofstd_utf8.h"

#include <libregexp.h>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <span>
#include <string>
#include <string_view>

namespace ofsl::regexp::detail {
namespace {

constexpr std::uint16_t kDummyUtf16Unit = 0U;

bool isHighSurrogate(std::uint16_t codeUnit) noexcept {
  return codeUnit >= 0xD800U && codeUnit <= 0xDBFFU;
}

bool isLowSurrogate(std::uint16_t codeUnit) noexcept {
  return codeUnit >= 0xDC00U && codeUnit <= 0xDFFFU;
}

// 将单个 Unicode 标量值追加为标准 UTF-8 字节（假定已非代理区且 <= 0x10FFFF）。
void appendUtf8CodePoint(std::uint32_t cp, std::string* out) {
  if (cp <= 0x7FU) {
    out->push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FFU) {
    out->push_back(static_cast<char>(0xC0U | (cp >> 6U)));
    out->push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else if (cp <= 0xFFFFU) {
    out->push_back(static_cast<char>(0xE0U | (cp >> 12U)));
    out->push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out->push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else {
    out->push_back(static_cast<char>(0xF0U | (cp >> 18U)));
    out->push_back(static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU)));
    out->push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out->push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  }
}

// 将单个 UTF-16 码元按 CESU-8 编码（保留独立代理码元且保持 NUL 为 0x00）。
void appendCesu8Unit(std::uint16_t unit, std::string* out) {
  if (unit <= 0x007FU) {
    out->push_back(static_cast<char>(unit));
  } else if (unit <= 0x07FFU) {
    out->push_back(static_cast<char>(0xC0U | (unit >> 6U)));
    out->push_back(static_cast<char>(0x80U | (unit & 0x3FU)));
  } else {
    out->push_back(static_cast<char>(0xE0U | (unit >> 12U)));
    out->push_back(static_cast<char>(0x80U | ((unit >> 6U) & 0x3FU)));
    out->push_back(static_cast<char>(0x80U | (unit & 0x3FU)));
  }
}

ofsn_status_t validateOutputPointers(const std::uint8_t* outBuf,
                                     std::uint64_t outCap,
                                     const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

void accumulateOptionalStringJson(const std::optional<std::string>& value,
                                  JsonSizeMetrics* total) noexcept {
  total->nodes += 1ULL;
  if (!value.has_value()) {
    total->bytes += 4ULL;  // "null"
  } else {
    total->bytes += canonicalStringJsonBytes(*value, &total->hasNul);
  }
}

}  // namespace

const std::uint16_t* Utf16Input::dataPtr() const noexcept {
  return units.empty() ? &kDummyUtf16Unit : units.data();
}

ofsn_status_t parseFlags(std::string_view flagsUtf8, int* outLreFlags) noexcept {
  if (outLreFlags == nullptr) return OFSN_ERR_NULL_PTR;
  int mask = 0;
  for (const char ch : flagsUtf8) {
    int bit = 0;
    switch (ch) {
      case 'd': bit = LRE_FLAG_INDICES; break;
      case 'g': bit = LRE_FLAG_GLOBAL; break;
      case 'i': bit = LRE_FLAG_IGNORECASE; break;
      case 'm': bit = LRE_FLAG_MULTILINE; break;
      case 's': bit = LRE_FLAG_DOTALL; break;
      case 'u': bit = LRE_FLAG_UNICODE; break;
      case 'v': bit = LRE_FLAG_UNICODE_SETS; break;
      case 'y': bit = LRE_FLAG_STICKY; break;
      default:
        return OFSN_REGEXP_ERR_INVALID_FLAGS;
    }
    if ((mask & bit) != 0) {
      return OFSN_REGEXP_ERR_INVALID_FLAGS;
    }
    mask |= bit;
  }
  if ((mask & LRE_FLAG_UNICODE) != 0 && (mask & LRE_FLAG_UNICODE_SETS) != 0) {
    return OFSN_REGEXP_ERR_INVALID_FLAGS;
  }
  *outLreFlags = mask;
  return OFSN_OK;
}

ofsn_status_t decodeOptions(const std::uint8_t* raw,
                            std::uint64_t len,
                            ResolvedOptions* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = ResolvedOptions{};
  if (raw == nullptr && len != 0U) return OFSN_ERR_NULL_PTR;
  if (len > kMaxOptionsJsonBytes) return OFSN_ERR_INVALID_ARG;

  std::optional<RegExpOptions> decoded;
  const ofsl::ofstd::JsonBudget budget{
      kMaxOptionsJsonBytes, kMaxOptionsJsonBytes, kMaxJsonDepth, kMaxPageJsonNodes};
  const auto status = generatedCanonicalDecodeOptionalRegExpOptions(raw, len, &decoded, budget);
  if (status != OFSN_OK) return status;

  if (!decoded.has_value()) {
    return OFSN_OK;
  }

  const RegExpOptions& opts = *decoded;
  if (opts.matchLimit.has_value()) {
    const std::uint64_t v = *opts.matchLimit;
    if (v < kMinMatchLimit || v > kMaxMatchLimit) return OFSN_ERR_INVALID_ARG;
    out->matchLimit = v;
  }
  if (opts.depthLimit.has_value()) {
    const std::uint32_t v = *opts.depthLimit;
    if (v < kMinDepthLimit || v > kMaxDepthLimit) return OFSN_ERR_INVALID_ARG;
    out->depthLimit = v;
  }
  if (opts.heapLimitKiB.has_value()) {
    const std::uint64_t v = *opts.heapLimitKiB;
    if (v < kMinHeapLimitKiB || v > kMaxHeapLimitKiB) return OFSN_ERR_INVALID_ARG;
    out->heapLimitKiB = v;
  }
  if (opts.maxOutputBytes.has_value()) {
    const std::uint64_t v = *opts.maxOutputBytes;
    if (v < kMinMaxOutputBytes || v > kMaxMaxOutputBytes) return OFSN_ERR_INVALID_ARG;
    out->maxOutputBytes = v;
  }
  return OFSN_OK;
}

ofsn_status_t decodeOptionalU32Arg(const std::uint8_t* raw,
                                   std::uint64_t len,
                                   ofsn_status_t (*decoder)(
                                       const std::uint8_t*,
                                       std::uint64_t,
                                       std::optional<std::uint32_t>*,
                                       const ofsl::ofstd::JsonBudget&),
                                   std::optional<std::uint32_t>* out) noexcept {
  if (out == nullptr || decoder == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw == nullptr && len != 0U) return OFSN_ERR_NULL_PTR;
  if (len > 64ULL) return OFSN_ERR_INVALID_ARG;
  const ofsl::ofstd::JsonBudget budget{64ULL, 64ULL, 4U, 8ULL};
  return decoder(raw, len, out, budget);
}

ofsn_status_t buildUtf16Input(std::string_view utf8, Utf16Input* out) {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->units.clear();
  out->utf16ToUtf8Offset.clear();
  if (utf8.size() > kMaxInputUtf8Bytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  out->units.reserve(utf8.size());
  out->utf16ToUtf8Offset.reserve(utf8.size() + 1U);

  const auto* const bytes = reinterpret_cast<const std::uint8_t*>(utf8.data());
  const std::span<const std::uint8_t> span(bytes, utf8.size());
  std::size_t offset = 0;
  while (offset < span.size()) {
    ofsl::ofstd::Utf8CodePoint cp{};
    try {
      cp = ofsl::ofstd::decodeUtf8CodePoint(span, offset);
    } catch (...) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (cp.value <= 0xFFFFU) {
      out->utf16ToUtf8Offset.push_back(static_cast<std::uint32_t>(offset));
      out->units.push_back(static_cast<std::uint16_t>(cp.value));
    } else {
      const std::uint32_t v = cp.value - 0x10000U;
      out->utf16ToUtf8Offset.push_back(static_cast<std::uint32_t>(offset));
      out->units.push_back(static_cast<std::uint16_t>(0xD800U + (v >> 10U)));
      out->utf16ToUtf8Offset.push_back(kNoUtf8Boundary);
      out->units.push_back(static_cast<std::uint16_t>(0xDC00U + (v & 0x3FFU)));
    }
    offset += cp.width;
  }
  out->utf16ToUtf8Offset.push_back(static_cast<std::uint32_t>(utf8.size()));
  return OFSN_OK;
}

std::string encodePatternForLibregexp(std::string_view utf8, bool unicodeOrSets) {
  if (unicodeOrSets) {
    return std::string(utf8);
  }
  std::string cesu8;
  cesu8.reserve(utf8.size() + utf8.size() / 2U);
  const auto* const bytes = reinterpret_cast<const std::uint8_t*>(utf8.data());
  const std::span<const std::uint8_t> span(bytes, utf8.size());
  std::size_t offset = 0;
  while (offset < span.size()) {
    const auto cp = ofsl::ofstd::decodeUtf8CodePoint(span, offset);
    if (cp.value <= 0xFFFFU) {
      appendCesu8Unit(static_cast<std::uint16_t>(cp.value), &cesu8);
    } else {
      const std::uint32_t v = cp.value - 0x10000U;
      appendCesu8Unit(static_cast<std::uint16_t>(0xD800U + (v >> 10U)), &cesu8);
      appendCesu8Unit(static_cast<std::uint16_t>(0xDC00U + (v & 0x3FFU)), &cesu8);
    }
    offset += cp.width;
  }
  return cesu8;
}

bool utf16SliceToUtf8(const std::uint16_t* units,
                      std::size_t start,
                      std::size_t end,
                      std::string* out) {
  out->clear();
  if (start >= end) return true;
  out->reserve(end - start);
  for (std::size_t i = start; i < end; ++i) {
    const std::uint16_t u = units[i];
    if (isHighSurrogate(u)) {
      if (i + 1U >= end || !isLowSurrogate(units[i + 1U])) {
        return false;
      }
      const std::uint32_t cp = 0x10000U
          + ((static_cast<std::uint32_t>(u) - 0xD800U) << 10U)
          + (static_cast<std::uint32_t>(units[i + 1U]) - 0xDC00U);
      appendUtf8CodePoint(cp, out);
      ++i;
    } else if (isLowSurrogate(u)) {
      return false;
    } else {
      appendUtf8CodePoint(static_cast<std::uint32_t>(u), out);
    }
  }
  return true;
}

bool containsNul(std::string_view text) noexcept {
  return text.find('\0') != std::string_view::npos;
}

std::uint64_t canonicalStringJsonBytes(std::string_view text, bool* hasNul) noexcept {
  std::uint64_t bytes = 2ULL;  // 前后双引号
  for (const char ch : text) {
    const auto b = static_cast<unsigned char>(ch);
    if (b == 0U) {
      if (hasNul != nullptr) *hasNul = true;
      bytes += 6ULL;
      continue;
    }
    switch (b) {
      case '"':
      case '\\':
      case '\b':
      case '\f':
      case '\n':
      case '\r':
      case '\t':
        bytes += 2ULL;
        break;
      default:
        bytes += (b < 0x20U) ? 6ULL : 1ULL;
        break;
    }
  }
  return bytes;
}

std::uint64_t uint32JsonBytes(std::uint32_t value) noexcept {
  std::uint64_t digits = 1ULL;
  while (value >= 10U) {
    value /= 10U;
    ++digits;
  }
  return digits;
}

std::uint64_t int32JsonBytes(std::int32_t value) noexcept {
  if (value >= 0) {
    return uint32JsonBytes(static_cast<std::uint32_t>(value));
  }
  // 防 INT32_MIN 负号溢出。
  const std::uint32_t mag = static_cast<std::uint32_t>(-(value + 1)) + 1U;
  return 1ULL + uint32JsonBytes(mag);
}

JsonSizeMetrics measureMatchMetrics(const RegExpMatch& match) noexcept {
  // 根对象 + 11 个固定字段的值节点。
  JsonSizeMetrics m{};
  m.nodes = 12ULL;
  // 11 个字段键名、引号、冒号、10 个逗号与外层 "{}" 共计 133 字节。
  m.bytes = 133ULL;

  m.bytes += uint32JsonBytes(match.endIndex);
  m.bytes += uint32JsonBytes(match.endUtf8);
  m.bytes += canonicalStringJsonBytes(match.fullMatch, &m.hasNul);

  // groupNames: array<string>
  m.bytes += 2ULL;  // "[]"
  m.nodes += static_cast<std::uint64_t>(match.groupNames.size());
  for (std::size_t i = 0; i < match.groupNames.size(); ++i) {
    if (i != 0U) m.bytes += 1ULL;
    m.bytes += canonicalStringJsonBytes(match.groupNames[i], &m.hasNul);
  }

  // groups: array<string | null>
  m.bytes += 2ULL;
  m.nodes += static_cast<std::uint64_t>(match.groups.size());
  for (std::size_t i = 0; i < match.groups.size(); ++i) {
    if (i != 0U) m.bytes += 1ULL;
    if (!match.groups[i].has_value()) {
      m.bytes += 4ULL;
    } else {
      m.bytes += canonicalStringJsonBytes(*match.groups[i], &m.hasNul);
    }
  }

  m.bytes += uint32JsonBytes(match.index);

  // indices: array<int32>
  m.bytes += 2ULL;
  m.nodes += static_cast<std::uint64_t>(match.indices.size());
  for (std::size_t i = 0; i < match.indices.size(); ++i) {
    if (i != 0U) m.bytes += 1ULL;
    m.bytes += int32JsonBytes(match.indices[i]);
  }

  m.bytes += match.matched ? 4ULL : 5ULL;

  // namedGroups: map<string, string | null> | null
  if (!match.namedGroups.has_value()) {
    m.bytes += 4ULL;
  } else {
    m.bytes += 2ULL;  // "{}"
    bool first = true;
    for (const auto& entry : *match.namedGroups) {
      if (!first) m.bytes += 1ULL;
      first = false;
      m.bytes += canonicalStringJsonBytes(entry.first, &m.hasNul);
      m.bytes += 1ULL;  // ':'
      accumulateOptionalStringJson(entry.second, &m);
    }
  }

  m.bytes += uint32JsonBytes(match.nextIndex);
  m.bytes += uint32JsonBytes(match.startUtf8);
  return m;
}

JsonSizeMetrics measureMatchPageMetrics(const RegExpMatchPage& page) noexcept {
  // {"done":<bool>,"matches":[...],"nextIndex":<u32>} 固定壳 35 字节 + 4 个节点。
  JsonSizeMetrics m{};
  m.nodes = 4ULL;
  m.bytes = kMatchPageShellBytes;
  m.bytes += page.done ? 4ULL : 5ULL;
  m.bytes += uint32JsonBytes(page.nextIndex);

  for (std::size_t i = 0; i < page.matches.size(); ++i) {
    if (i != 0U) m.bytes += 1ULL;
    const auto item = measureMatchMetrics(page.matches[i]);
    m.nodes += item.nodes;
    m.bytes += item.bytes;
    m.hasNul = m.hasNul || item.hasNul;
  }
  return m;
}

JsonSizeMetrics measureSplitPageMetrics(const RegExpSplitPage& page) noexcept {
  // {"done":<bool>,"items":[...],"nextIndex":<u32>} 固定壳 33 字节 + 4 个节点。
  JsonSizeMetrics m{};
  m.nodes = 4ULL;
  m.bytes = kSplitPageShellBytes;
  m.bytes += page.done ? 4ULL : 5ULL;
  m.bytes += uint32JsonBytes(page.nextIndex);

  for (std::size_t i = 0; i < page.items.size(); ++i) {
    if (i != 0U) m.bytes += 1ULL;
    accumulateOptionalStringJson(page.items[i], &m);
  }
  return m;
}

ofsn_status_t encodeMatchDto(const RegExpMatch& match,
                             std::uint64_t maxOutputBytes,
                             std::uint8_t* outBuf,
                             std::uint64_t outCap,
                             std::uint64_t* outLen) noexcept {
  if (const auto ptrStatus = validateOutputPointers(outBuf, outCap, outLen);
      ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  const auto metrics = measureMatchMetrics(match);
  if (metrics.hasNul) return OFSN_ERR_INVALID_ARG;
  if (metrics.nodes > kMaxPageJsonNodes || metrics.bytes > maxOutputBytes) {
    return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  const ofsl::ofstd::JsonBudget budget{
      maxOutputBytes, maxOutputBytes, kMaxJsonDepth, kMaxPageJsonNodes};
  return generatedCanonicalEncodeRegExpMatch(match, outBuf, outCap, outLen, budget);
}

ofsn_status_t encodeMatchPageDto(const RegExpMatchPage& page,
                                 std::uint64_t maxOutputBytes,
                                 std::uint8_t* outBuf,
                                 std::uint64_t outCap,
                                 std::uint64_t* outLen) noexcept {
  if (const auto ptrStatus = validateOutputPointers(outBuf, outCap, outLen);
      ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  const auto metrics = measureMatchPageMetrics(page);
  if (metrics.hasNul) return OFSN_ERR_INVALID_ARG;
  if (metrics.nodes > kMaxPageJsonNodes || metrics.bytes > maxOutputBytes) {
    return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  const ofsl::ofstd::JsonBudget budget{
      maxOutputBytes, maxOutputBytes, kMaxJsonDepth, kMaxPageJsonNodes};
  return generatedCanonicalEncodeRegExpMatchPage(page, outBuf, outCap, outLen, budget);
}

ofsn_status_t encodeSplitPageDto(const RegExpSplitPage& page,
                                 std::uint64_t maxOutputBytes,
                                 std::uint8_t* outBuf,
                                 std::uint64_t outCap,
                                 std::uint64_t* outLen) noexcept {
  if (const auto ptrStatus = validateOutputPointers(outBuf, outCap, outLen);
      ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  const auto metrics = measureSplitPageMetrics(page);
  if (metrics.hasNul) return OFSN_ERR_INVALID_ARG;
  if (metrics.nodes > kMaxPageJsonNodes || metrics.bytes > maxOutputBytes) {
    return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  const ofsl::ofstd::JsonBudget budget{
      maxOutputBytes, maxOutputBytes, kMaxJsonDepth, kMaxPageJsonNodes};
  return generatedCanonicalEncodeRegExpSplitPage(page, outBuf, outCap, outLen, budget);
}

ofsn_status_t writeRawStringOutput(std::string_view text,
                                   std::uint8_t* outBuf,
                                   std::uint64_t outCap,
                                   std::uint64_t* outLen) noexcept {
  if (const auto ptrStatus = validateOutputPointers(outBuf, outCap, outLen);
      ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  *outLen = static_cast<std::uint64_t>(text.size());
  if (outBuf == nullptr && outCap == 0U) return OFSN_OK;
  if (outCap < text.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!text.empty()) {
    std::memcpy(outBuf, text.data(), text.size());
  }
  return OFSN_OK;
}

}  // namespace ofsl::regexp::detail

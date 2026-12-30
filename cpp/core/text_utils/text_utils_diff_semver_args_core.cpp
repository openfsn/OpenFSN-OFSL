// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// text_utils 核心实现：有界线性空间 Myers 行级 Diff 与 SemVer 2.0 解析/比较/范围匹配。

#include "text_utils_core.h"

#include "../../c_api/ofsn_text_utils.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::text_utils {

ofsn_status_t generatedCanonicalEncodeDiffLinesResult(
    const ofsl::ofstd::ValueStorage<DiffHunk>&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalEncodeSemVerInfo(
    const SemVerInfo&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

constexpr std::uint64_t kMaxDiffBytes = OFSN_LIMIT_DIFF_MAX_INPUT_BYTES_HARD_MAX;
constexpr std::size_t kMaxDiffLinesPerSide = 65536U;
constexpr std::int64_t kMaxDiffEditDistance = 4096;
constexpr std::uint64_t kMaxDiffWorkSteps = 4000000ULL;

struct Slice final {
  const char* ptr = nullptr;
  std::size_t len = 0U;
  std::uint64_t hash = 0U;
};

std::uint64_t fnv1a64(const char* ptr, std::size_t len) noexcept {
  std::uint64_t h = UINT64_C(14695981039346656037);
  for (std::size_t i = 0U; i < len; ++i) {
    h ^= static_cast<std::uint64_t>(static_cast<unsigned char>(ptr[i]));
    h *= UINT64_C(1099511628211);
  }
  return h;
}

bool sliceEquals(const Slice& a, const Slice& b) noexcept {
  if (a.len != b.len || a.hash != b.hash) return false;
  return a.len == 0U || std::memcmp(a.ptr, b.ptr, a.len) == 0;
}

bool splitLinesBounded(
    const char* text, std::uint64_t length, ofsl::ofstd::ValueStorage<Slice>& out) {
  out.clear();
  if (text == nullptr || length == 0U) return true;
  const std::size_t n = static_cast<std::size_t>(length);
  std::size_t start = 0U;
  while (start < n) {
    if (out.size() >= kMaxDiffLinesPerSide) return false;
    std::size_t end = start;
    while (end < n && text[end] != '\n') ++end;
    std::size_t lineLen = end - start;
    if (lineLen > 0U && text[start + lineLen - 1U] == '\r') --lineLen;
    out.push_back(Slice{text + start, lineLen, fnv1a64(text + start, lineLen)});
    start = (end < n) ? (end + 1U) : n;
  }
  return true;
}

struct MiddleSnake final {
  std::int64_t x = 0;
  std::int64_t y = 0;
  std::int64_t u = 0;
  std::int64_t v = 0;
  bool cancelled = false;
  bool limitExceeded = false;
};

// 线性空间 Myers 中点蛇查找（支持 Layer 0 真实取消令牌每步核验，并强制 D<=4096 与步数<=4,000,000 硬顶杜绝 O(ND) CPU DoS）。
MiddleSnake findMiddleSnake(
    const ofsl::ofstd::ValueStorage<Slice>& a, std::int64_t aOff, std::int64_t n,
    const ofsl::ofstd::ValueStorage<Slice>& b, std::int64_t bOff, std::int64_t m,
    ofsl::ofstd::ValueStorage<std::int64_t>& vf,
    ofsl::ofstd::ValueStorage<std::int64_t>& vb,
    std::uint64_t cancelTokenId,
    ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery,
    std::uint64_t* workSteps) noexcept {
  const std::int64_t delta = n - m;
  const bool odd = (delta & 1) != 0;
  const std::int64_t rawMaxD = (n + m + 1) / 2;
  const std::int64_t dLimit = rawMaxD > kMaxDiffEditDistance ? kMaxDiffEditDistance : rawMaxD;
  const std::int64_t offset = dLimit + 1;

  vf[static_cast<std::size_t>(offset + 1)] = 0;
  vb[static_cast<std::size_t>(offset + 1)] = 0;

  for (std::int64_t d = 0; d <= dLimit; ++d) {
    if (ofsl::runtime::isCancelIdTriggered(cancelTokenId, externalCancelQuery)) {
      return MiddleSnake{0, 0, 0, 0, true, false};
    }
    for (std::int64_t k = -d; k <= d; k += 2) {
      if (++(*workSteps) > kMaxDiffWorkSteps) {
        return MiddleSnake{0, 0, 0, 0, false, true};
      }
      std::int64_t x = 0;
      if (k == -d || (k != d && vf[static_cast<std::size_t>(offset + k - 1)] < vf[static_cast<std::size_t>(offset + k + 1)])) {
        x = vf[static_cast<std::size_t>(offset + k + 1)];
      } else {
        x = vf[static_cast<std::size_t>(offset + k - 1)] + 1;
      }
      std::int64_t y = x - k;
      const std::int64_t sx = x;
      const std::int64_t sy = y;
      while (x < n && y < m
          && sliceEquals(a[static_cast<std::size_t>(aOff + x)], b[static_cast<std::size_t>(bOff + y)])) {
        ++x;
        ++y;
        if (++(*workSteps) > kMaxDiffWorkSteps) {
          return MiddleSnake{0, 0, 0, 0, false, true};
        }
      }
      vf[static_cast<std::size_t>(offset + k)] = x;
      if (odd && k >= (delta - (d - 1)) && k <= (delta + (d - 1))) {
        const std::int64_t rk = delta - k;
        const std::int64_t bx = n - vb[static_cast<std::size_t>(offset + rk)];
        if (x >= bx) return MiddleSnake{sx, sy, x, y, false, false};
      }
    }

    for (std::int64_t k = -d; k <= d; k += 2) {
      if (++(*workSteps) > kMaxDiffWorkSteps) {
        return MiddleSnake{0, 0, 0, 0, false, true};
      }
      std::int64_t rx = 0;
      if (k == -d || (k != d && vb[static_cast<std::size_t>(offset + k - 1)] < vb[static_cast<std::size_t>(offset + k + 1)])) {
        rx = vb[static_cast<std::size_t>(offset + k + 1)];
      } else {
        rx = vb[static_cast<std::size_t>(offset + k - 1)] + 1;
      }
      std::int64_t ry = rx - k;
      const std::int64_t ex = n - rx;
      const std::int64_t ey = m - ry;
      while (rx < n && ry < m
          && sliceEquals(a[static_cast<std::size_t>(aOff + n - 1 - rx)],
                         b[static_cast<std::size_t>(bOff + m - 1 - ry)])) {
        ++rx;
        ++ry;
        if (++(*workSteps) > kMaxDiffWorkSteps) {
          return MiddleSnake{0, 0, 0, 0, false, true};
        }
      }
      vb[static_cast<std::size_t>(offset + k)] = rx;
      if (!odd && k >= (delta - d) && k <= (delta + d)) {
        const std::int64_t fk = delta - k;
        const std::int64_t fx = vf[static_cast<std::size_t>(offset + fk)];
        if (fx >= n - rx) return MiddleSnake{n - rx, m - ry, ex, ey, false, false};
      }
    }
  }
  return MiddleSnake{0, 0, 0, 0, false, true};
}

void pushHunk(
    ofsl::ofstd::ValueStorage<DiffHunk>& out,
    const char* op, std::int64_t oldIdx, std::int64_t newIdx, const Slice& line) {
  DiffHunk hunk{};
  hunk.op.assign(op);
  hunk.oldStart = static_cast<std::uint32_t>(oldIdx + 1);
  hunk.newStart = static_cast<std::uint32_t>(newIdx + 1);
  if (line.len != 0U) hunk.line.assign(line.ptr, line.len);
  out.push_back(std::move(hunk));
}

// ---------------------------------------------------------------------------
// SemVer 2.0.0 解析、比较与范围表达式匹配
// ---------------------------------------------------------------------------

struct ParsedSemVer final {
  std::uint32_t major = 0;
  std::uint32_t minor = 0;
  std::uint32_t patch = 0;
  ofsl::ofstd::TextStorage prerelease;
  ofsl::ofstd::TextStorage buildMetadata;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> preParts;
};

bool parseStrictU32NoLeadingZero(
    const char* s, std::size_t len, std::size_t& pos, std::uint32_t* out) noexcept {
  if (pos >= len || s[pos] < '0' || s[pos] > '9') return false;
  if (s[pos] == '0') {
    ++pos;
    if (pos < len && s[pos] >= '0' && s[pos] <= '9') return false;
    *out = 0U;
    return true;
  }
  std::uint64_t acc = 0U;
  while (pos < len && s[pos] >= '0' && s[pos] <= '9') {
    acc = acc * 10ULL + static_cast<std::uint64_t>(s[pos] - '0');
    if (acc > static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)())) return false;
    ++pos;
  }
  *out = static_cast<std::uint32_t>(acc);
  return true;
}

bool isSemVerIdentChar(char ch) noexcept {
  return (ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z')
      || (ch >= 'a' && ch <= 'z') || ch == '-';
}

bool isAllDigits(const ofsl::ofstd::TextStorage& s) noexcept {
  if (s.empty()) return false;
  for (const char ch : s) {
    if (ch < '0' || ch > '9') return false;
  }
  return true;
}

bool parseSemVerStrict(const char* text, std::size_t len, ParsedSemVer& out) {
  out = ParsedSemVer{};
  if (text == nullptr || len == 0U || len > 1024U) return false;
  std::size_t pos = 0U;
  if (!parseStrictU32NoLeadingZero(text, len, pos, &out.major)) return false;
  if (pos >= len || text[pos++] != '.') return false;
  if (!parseStrictU32NoLeadingZero(text, len, pos, &out.minor)) return false;
  if (pos >= len || text[pos++] != '.') return false;
  if (!parseStrictU32NoLeadingZero(text, len, pos, &out.patch)) return false;

  if (pos < len && text[pos] == '-') {
    ++pos;
    const std::size_t preStart = pos;
    while (true) {
      const std::size_t segStart = pos;
      while (pos < len && isSemVerIdentChar(text[pos])) ++pos;
      if (pos == segStart) return false;
      ofsl::ofstd::TextStorage seg(text + segStart, pos - segStart);
      if (isAllDigits(seg) && seg.size() > 1U && seg[0] == '0') return false;
      out.preParts.push_back(std::move(seg));
      if (pos < len && text[pos] == '.') { ++pos; continue; }
      break;
    }
    out.prerelease.assign(text + preStart, pos - preStart);
  }

  if (pos < len && text[pos] == '+') {
    ++pos;
    const std::size_t buildStart = pos;
    while (true) {
      const std::size_t segStart = pos;
      while (pos < len && isSemVerIdentChar(text[pos])) ++pos;
      if (pos == segStart) return false;
      if (pos < len && text[pos] == '.') { ++pos; continue; }
      break;
    }
    out.buildMetadata.assign(text + buildStart, pos - buildStart);
  }
  return pos == len;
}

std::int32_t compareSemVer(const ParsedSemVer& a, const ParsedSemVer& b) noexcept {
  if (a.major != b.major) return a.major < b.major ? -1 : 1;
  if (a.minor != b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch != b.patch) return a.patch < b.patch ? -1 : 1;

  const bool aPre = !a.preParts.empty();
  const bool bPre = !b.preParts.empty();
  if (!aPre && !bPre) return 0;
  if (aPre != bPre) return aPre ? -1 : 1;

  const std::size_t minParts = a.preParts.size() < b.preParts.size()
      ? a.preParts.size() : b.preParts.size();
  for (std::size_t i = 0U; i < minParts; ++i) {
    const auto& pa = a.preParts[i];
    const auto& pb = b.preParts[i];
    if (pa == pb) continue;
    const bool numA = isAllDigits(pa);
    const bool numB = isAllDigits(pb);
    if (numA && numB) {
      if (pa.size() != pb.size()) return pa.size() < pb.size() ? -1 : 1;
      return std::memcmp(pa.data(), pb.data(), pa.size()) < 0 ? -1 : 1;
    }
    if (numA != numB) return numA ? -1 : 1;
    const std::size_t common = pa.size() < pb.size() ? pa.size() : pb.size();
    const int cmp = std::memcmp(pa.data(), pb.data(), common);
    if (cmp != 0) return cmp < 0 ? -1 : 1;
    return pa.size() < pb.size() ? -1 : 1;
  }
  if (a.preParts.size() == b.preParts.size()) return 0;
  return a.preParts.size() < b.preParts.size() ? -1 : 1;
}

enum class RangeOp : std::uint8_t { Eq, Lt, Le, Gt, Ge };

struct Comparator final {
  RangeOp op = RangeOp::Eq;
  ParsedSemVer ver;
  bool isAny = false;
  bool allowPrereleaseSameTuple = false;
};

struct PartialVer final {
  bool hasMajor = false;
  bool hasMinor = false;
  bool hasPatch = false;
  bool wildcardMajor = false;
  bool wildcardMinor = false;
  bool wildcardPatch = false;
  std::uint32_t major = 0;
  std::uint32_t minor = 0;
  std::uint32_t patch = 0;
  ofsl::ofstd::TextStorage pre;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> preParts;
};

bool isWildcardToken(const char* s, std::size_t len) noexcept {
  return len == 1U && (s[0] == '*' || s[0] == 'x' || s[0] == 'X');
}

bool parsePartialSemVer(const char* text, std::size_t len, PartialVer& out) {
  out = PartialVer{};
  if (len == 0U) return false;
  std::size_t pos = 0U;
  if (text[pos] == 'v' || text[pos] == 'V') ++pos;
  if (pos >= len) return false;

  const auto readPart = [&](bool& hasPart, bool& isWild, std::uint32_t& val) -> bool {
    const std::size_t start = pos;
    while (pos < len && text[pos] != '.' && text[pos] != '-' && text[pos] != '+') ++pos;
    const std::size_t partLen = pos - start;
    if (partLen == 0U) return false;
    hasPart = true;
    if (isWildcardToken(text + start, partLen)) {
      isWild = true;
      val = 0U;
      return true;
    }
    std::size_t p = start;
    return parseStrictU32NoLeadingZero(text, pos, p, &val) && p == pos;
  };

  if (!readPart(out.hasMajor, out.wildcardMajor, out.major)) return false;
  if (pos < len && text[pos] == '.') {
    ++pos;
    if (!readPart(out.hasMinor, out.wildcardMinor, out.minor)) return false;
    if (pos < len && text[pos] == '.') {
      ++pos;
      if (!readPart(out.hasPatch, out.wildcardPatch, out.patch)) return false;
    }
  }
  if (pos < len && text[pos] == '-') {
    if (!out.hasPatch || out.wildcardMajor || out.wildcardMinor || out.wildcardPatch) return false;
    ++pos;
    const std::size_t preStart = pos;
    while (true) {
      const std::size_t segStart = pos;
      while (pos < len && isSemVerIdentChar(text[pos])) ++pos;
      if (pos == segStart) return false;
      ofsl::ofstd::TextStorage seg(text + segStart, pos - segStart);
      if (isAllDigits(seg) && seg.size() > 1U && seg[0] == '0') return false;
      out.preParts.push_back(std::move(seg));
      if (pos < len && text[pos] == '.') { ++pos; continue; }
      break;
    }
    out.pre.assign(text + preStart, pos - preStart);
  }
  if (pos < len && text[pos] == '+') {
    ++pos;
    while (true) {
      const std::size_t segStart = pos;
      while (pos < len && isSemVerIdentChar(text[pos])) ++pos;
      if (pos == segStart) return false;
      if (pos < len && text[pos] == '.') { ++pos; continue; }
      break;
    }
  }
  return pos == len;
}

ParsedSemVer makeLowerBound(const PartialVer& pv) {
  ParsedSemVer v{};
  v.major = pv.wildcardMajor ? 0U : pv.major;
  v.minor = (!pv.hasMinor || pv.wildcardMinor) ? 0U : pv.minor;
  v.patch = (!pv.hasPatch || pv.wildcardPatch) ? 0U : pv.patch;
  v.prerelease = pv.pre;
  v.preParts = pv.preParts;
  return v;
}

ParsedSemVer makeUpperExclusive(std::uint32_t major, std::uint32_t minor, std::uint32_t patch) {
  ParsedSemVer v{};
  v.major = major;
  v.minor = minor;
  v.patch = patch;
  v.prerelease = "0";
  v.preParts.push_back(ofsl::ofstd::TextStorage("0"));
  return v;
}

bool appendSingleRangeToken(
    const char* tok, std::size_t len, ofsl::ofstd::ValueStorage<Comparator>& out) {
  if (len == 0U) return false;
  const std::uint32_t maxU32 = (std::numeric_limits<std::uint32_t>::max)();

  if (tok[0] == '^') {
    PartialVer pv{};
    if (!parsePartialSemVer(tok + 1U, len - 1U, pv)) return false;
    if (pv.wildcardMajor) {
      out.push_back(Comparator{RangeOp::Ge, ParsedSemVer{}, true, false});
      return true;
    }
    const ParsedSemVer lo = makeLowerBound(pv);
    out.push_back(Comparator{RangeOp::Ge, lo, false, !lo.preParts.empty()});
    if (pv.major > 0U || !pv.hasMinor || pv.wildcardMinor) {
      if (pv.major == maxU32) return false;
      out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(pv.major + 1U, 0U, 0U), false, false});
    } else if (pv.minor > 0U || !pv.hasPatch || pv.wildcardPatch) {
      if (pv.minor == maxU32) return false;
      out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(0U, pv.minor + 1U, 0U), false, false});
    } else {
      if (pv.patch == maxU32) return false;
      out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(0U, 0U, pv.patch + 1U), false, false});
    }
    return true;
  }

  if (tok[0] == '~') {
    PartialVer pv{};
    if (!parsePartialSemVer(tok + 1U, len - 1U, pv)) return false;
    if (pv.wildcardMajor) {
      out.push_back(Comparator{RangeOp::Ge, ParsedSemVer{}, true, false});
      return true;
    }
    const ParsedSemVer lo = makeLowerBound(pv);
    out.push_back(Comparator{RangeOp::Ge, lo, false, !lo.preParts.empty()});
    if (!pv.hasMinor || pv.wildcardMinor) {
      if (pv.major == maxU32) return false;
      out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(pv.major + 1U, 0U, 0U), false, false});
    } else {
      if (pv.minor == maxU32) return false;
      out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(pv.major, pv.minor + 1U, 0U), false, false});
    }
    return true;
  }

  RangeOp op = RangeOp::Eq;
  bool explicitOp = false;
  std::size_t off = 0U;
  if (len >= 2U && tok[0] == '>' && tok[1] == '=') { op = RangeOp::Ge; off = 2U; explicitOp = true; }
  else if (len >= 2U && tok[0] == '<' && tok[1] == '=') { op = RangeOp::Le; off = 2U; explicitOp = true; }
  else if (tok[0] == '>') { op = RangeOp::Gt; off = 1U; explicitOp = true; }
  else if (tok[0] == '<') { op = RangeOp::Lt; off = 1U; explicitOp = true; }
  else if (tok[0] == '=') { op = RangeOp::Eq; off = 1U; explicitOp = true; }

  PartialVer pv{};
  if (!parsePartialSemVer(tok + off, len - off, pv)) return false;
  if (pv.wildcardMajor) {
    if (explicitOp && op != RangeOp::Eq && op != RangeOp::Ge) return false;
    out.push_back(Comparator{RangeOp::Ge, ParsedSemVer{}, true, false});
    return true;
  }
  const bool partial = !pv.hasMinor || pv.wildcardMinor || !pv.hasPatch || pv.wildcardPatch;
  if (!partial) {
    const ParsedSemVer v = makeLowerBound(pv);
    out.push_back(Comparator{op, v, false, !v.preParts.empty()});
    return true;
  }

  const ParsedSemVer lo = makeLowerBound(pv);
  if (op == RangeOp::Eq) {
    out.push_back(Comparator{RangeOp::Ge, lo, false, false});
    if (!pv.hasMinor || pv.wildcardMinor) {
      if (pv.major == maxU32) return false;
      out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(pv.major + 1U, 0U, 0U), false, false});
    } else {
      if (pv.minor == maxU32) return false;
      out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(pv.major, pv.minor + 1U, 0U), false, false});
    }
    return true;
  }
  if (op == RangeOp::Ge) {
    out.push_back(Comparator{RangeOp::Ge, lo, false, false});
    return true;
  }
  if (op == RangeOp::Lt) {
    out.push_back(Comparator{RangeOp::Lt, makeUpperExclusive(lo.major, lo.minor, lo.patch), false, false});
    return true;
  }
  if (op == RangeOp::Le || op == RangeOp::Gt) {
    const RangeOp mapped = (op == RangeOp::Le) ? RangeOp::Lt : RangeOp::Ge;
    if (!pv.hasMinor || pv.wildcardMinor) {
      if (pv.major == maxU32) return false;
      out.push_back(Comparator{mapped, makeUpperExclusive(pv.major + 1U, 0U, 0U), false, false});
    } else {
      if (pv.minor == maxU32) return false;
      out.push_back(Comparator{mapped, makeUpperExclusive(pv.major, pv.minor + 1U, 0U), false, false});
    }
    return true;
  }
  return false;
}

bool matchComparator(const ParsedSemVer& ver, const Comparator& c) noexcept {
  if (c.isAny) return true;
  const std::int32_t cmp = compareSemVer(ver, c.ver);
  switch (c.op) {
    case RangeOp::Eq: return cmp == 0;
    case RangeOp::Lt: return cmp < 0;
    case RangeOp::Le: return cmp <= 0;
    case RangeOp::Gt: return cmp > 0;
    case RangeOp::Ge: return cmp >= 0;
  }
  return false;
}

bool evaluateRangeClause(const ParsedSemVer& ver, const char* clause, std::size_t len, bool* outValid) {
  *outValid = false;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> tokens;
  std::size_t pos = 0U;
  while (pos < len) {
    while (pos < len && (clause[pos] == ' ' || clause[pos] == '\t' || clause[pos] == '\r' || clause[pos] == '\n')) ++pos;
    if (pos >= len) break;
    const std::size_t start = pos;
    while (pos < len && clause[pos] != ' ' && clause[pos] != '\t' && clause[pos] != '\r' && clause[pos] != '\n') ++pos;
    tokens.push_back(ofsl::ofstd::TextStorage(clause + start, pos - start));
  }
  if (tokens.empty()) return false;

  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> merged;
  for (std::size_t i = 0U; i < tokens.size(); ++i) {
    const auto& t = tokens[i];
    if ((t == ">" || t == "<" || t == ">=" || t == "<=" || t == "=" || t == "^" || t == "~")
        && i + 1U < tokens.size()) {
      ofsl::ofstd::TextStorage combined = t;
      combined += tokens[++i];
      merged.push_back(std::move(combined));
    } else {
      merged.push_back(t);
    }
  }

  ofsl::ofstd::ValueStorage<Comparator> comparators;
  for (const auto& tok : merged) {
    if (!appendSingleRangeToken(tok.data(), tok.size(), comparators)) return false;
  }

  *outValid = true;
  for (const auto& c : comparators) {
    if (!matchComparator(ver, c)) return false;
  }
  if (!ver.preParts.empty()) {
    bool allowedPre = false;
    for (const auto& c : comparators) {
      if (c.allowPrereleaseSameTuple
          && c.ver.major == ver.major && c.ver.minor == ver.minor && c.ver.patch == ver.patch) {
        allowedPre = true;
        break;
      }
    }
    if (!allowedPre) return false;
  }
  return true;
}

}  // namespace

ofsn_status_t diffLinesCore(
    const char* beforeText, std::uint64_t beforeTextLength,
    const char* afterText, std::uint64_t afterTextLength,
    std::uint64_t cancelTokenId,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if ((beforeTextLength > 0U && beforeText == nullptr)
      || (afterTextLength > 0U && afterText == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }

  std::uint64_t totalInput = 0U;
  if (!ofsl::runtime::l0::checked_add_u64(beforeTextLength, afterTextLength, &totalInput)
      || totalInput > kMaxDiffBytes) {
    return OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED;
  }
  const ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery =
      (cancelTokenId != 0U && cancelTokenId != ofsl::runtime::kCancelIdTriggeredSentinel)
          ? ofsl::runtime::resolveExternalCancelIdQueryFn()
          : nullptr;
  if (ofsl::runtime::isCancelIdTriggered(cancelTokenId, externalCancelQuery)) {
    return OFSN_TEXT_UTILS_ERR_CANCELLED;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<Slice> oldLines;
    ofsl::ofstd::ValueStorage<Slice> newLines;
    if (!splitLinesBounded(beforeText, beforeTextLength, oldLines)
        || !splitLinesBounded(afterText, afterTextLength, newLines)) {
      innerStatus = OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED;
      return;
    }

    ofsl::ofstd::ValueStorage<DiffHunk> hunks;
    const std::int64_t totalOld = static_cast<std::int64_t>(oldLines.size());
    const std::int64_t totalNew = static_cast<std::int64_t>(newLines.size());

    struct WorkItem final {
      std::int64_t a0 = 0;
      std::int64_t n = 0;
      std::int64_t b0 = 0;
      std::int64_t m = 0;
      bool emitEqual = false;
    };

    const std::size_t vSize = static_cast<std::size_t>(2 * kMaxDiffEditDistance + 6);
    ofsl::ofstd::ValueStorage<std::int64_t> vf(vSize, 0);
    ofsl::ofstd::ValueStorage<std::int64_t> vb(vSize, 0);
    ofsl::ofstd::ValueStorage<WorkItem> stack;
    stack.push_back(WorkItem{0, totalOld, 0, totalNew, false});
    std::uint64_t workSteps = 0ULL;

    while (!stack.empty()) {
      if (ofsl::runtime::isCancelIdTriggered(cancelTokenId, externalCancelQuery)) {
        innerStatus = OFSN_TEXT_UTILS_ERR_CANCELLED;
        return;
      }
      const WorkItem item = stack.back();
      stack.pop_back();
      if (item.emitEqual) {
        for (std::int64_t k = 0; k < item.n; ++k) {
          pushHunk(hunks, "equal", item.a0 + k, item.b0 + k,
                   oldLines[static_cast<std::size_t>(item.a0 + k)]);
        }
        continue;
      }

      std::int64_t a0 = item.a0;
      std::int64_t n = item.n;
      std::int64_t b0 = item.b0;
      std::int64_t m = item.m;

      while (n > 0 && m > 0
          && sliceEquals(oldLines[static_cast<std::size_t>(a0)],
                         newLines[static_cast<std::size_t>(b0)])) {
        pushHunk(hunks, "equal", a0, b0, oldLines[static_cast<std::size_t>(a0)]);
        ++a0; ++b0; --n; --m;
      }

      std::int64_t suffixLen = 0;
      while (n > 0 && m > 0
          && sliceEquals(oldLines[static_cast<std::size_t>(a0 + n - 1)],
                         newLines[static_cast<std::size_t>(b0 + m - 1)])) {
        --n; --m; ++suffixLen;
      }
      if (suffixLen > 0) {
        stack.push_back(WorkItem{a0 + n, suffixLen, b0 + m, suffixLen, true});
      }

      if (n == 0) {
        for (std::int64_t j = 0; j < m; ++j) {
          pushHunk(hunks, "insert", a0, b0 + j, newLines[static_cast<std::size_t>(b0 + j)]);
        }
        continue;
      }
      if (m == 0) {
        for (std::int64_t i = 0; i < n; ++i) {
          pushHunk(hunks, "delete", a0 + i, b0, oldLines[static_cast<std::size_t>(a0 + i)]);
        }
        continue;
      }

      const MiddleSnake snake = findMiddleSnake(
          oldLines, a0, n, newLines, b0, m, vf, vb, cancelTokenId, externalCancelQuery, &workSteps);
      if (snake.cancelled) {
        innerStatus = OFSN_TEXT_UTILS_ERR_CANCELLED;
        return;
      }
      if (snake.limitExceeded) {
        innerStatus = OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED;
        return;
      }
      const std::int64_t rightN = n - snake.u;
      const std::int64_t rightM = m - snake.v;
      if (rightN > 0 || rightM > 0) {
        stack.push_back(WorkItem{a0 + snake.u, rightN, b0 + snake.v, rightM, false});
      }
      if (snake.u > snake.x) {
        stack.push_back(WorkItem{a0 + snake.x, snake.u - snake.x, b0 + snake.y, snake.v - snake.y, true});
      }
      if (snake.x > 0 || snake.y > 0) {
        stack.push_back(WorkItem{a0, snake.x, b0, snake.y, false});
      }
    }

    innerStatus = generatedCanonicalEncodeDiffLinesResult(hunks, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t semverParseCore(
    const char* versionText, std::uint64_t versionTextLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (versionTextLength > 0U && versionText == nullptr) return OFSN_ERR_NULL_PTR;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ParsedSemVer parsed{};
    if (!parseSemVerStrict(versionText, static_cast<std::size_t>(versionTextLength), parsed)) {
      innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_SEMVER;
      return;
    }
    SemVerInfo info{};
    info.major = parsed.major;
    info.minor = parsed.minor;
    info.patch = parsed.patch;
    info.prerelease = std::move(parsed.prerelease);
    info.buildMetadata = std::move(parsed.buildMetadata);
    info.valid = true;
    innerStatus = generatedCanonicalEncodeSemVerInfo(info, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t semverCompareCore(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if ((leftLength > 0U && left == nullptr) || (rightLength > 0U && right == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ParsedSemVer a{};
    ParsedSemVer b{};
    if (!parseSemVerStrict(left, static_cast<std::size_t>(leftLength), a)
        || !parseSemVerStrict(right, static_cast<std::size_t>(rightLength), b)) {
      innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_SEMVER;
      return;
    }
    *outValue = compareSemVer(a, b);
    innerStatus = OFSN_OK;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t semverSatisfiesCore(
    const char* versionText, std::uint64_t versionTextLength,
    const char* rangeExpr, std::uint64_t rangeExprLength,
    std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if ((versionTextLength > 0U && versionText == nullptr)
      || (rangeExprLength > 0U && rangeExpr == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }
  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ParsedSemVer ver{};
    if (!parseSemVerStrict(versionText, static_cast<std::size_t>(versionTextLength), ver)) {
      innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_SEMVER;
      return;
    }
    if (rangeExpr == nullptr || rangeExprLength == 0U || rangeExprLength > 4096ULL) {
      innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_SEMVER;
      return;
    }

    const std::size_t rLen = static_cast<std::size_t>(rangeExprLength);
    std::size_t start = 0U;
    bool matchedAny = false;
    while (true) {
      std::size_t sep = start;
      while (sep + 1U < rLen && !(rangeExpr[sep] == '|' && rangeExpr[sep + 1U] == '|')) ++sep;
      const bool hasNext = (sep + 1U < rLen && rangeExpr[sep] == '|' && rangeExpr[sep + 1U] == '|');
      const std::size_t clauseEnd = hasNext ? sep : rLen;
      bool clauseValid = false;
      const bool clauseMatch = evaluateRangeClause(ver, rangeExpr + start, clauseEnd - start, &clauseValid);
      if (!clauseValid) {
        innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_SEMVER;
        return;
      }
      if (clauseMatch) matchedAny = true;
      if (!hasNext) break;
      start = sep + 2U;
    }

    *outValue = matchedAny ? 1 : 0;
    innerStatus = OFSN_OK;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::text_utils

// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-pcre2-integration
// Regexp 变换与转义操作实现：replace（含 GetSubstitution）、split（含 sticky 懒编译）与 escape。

#include "regexp_internal.hpp"

#include "../ofstd/ofstd_utf8.h"

#include <libregexp.h>
#include <libunicode.h>

#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::regexp::detail {
namespace {

// 向 UTF-16 输出缓冲区增量追加，前置检查 maxOutputBytes 防单步内存放大 DoS。
// WHY：合法 UTF-16 串转 UTF-8 至少占 1 字节/码元（代理对 2 码元占 4 字节），故码元数超 maxOutputBytes 必超字节上限。
ofsn_status_t appendBoundedUtf16Range(std::vector<std::uint16_t>* outUtf16,
                                      const std::uint16_t* data,
                                      std::size_t count,
                                      std::uint64_t maxOutputBytes) {
  if (count == 0U) return OFSN_OK;
  if (static_cast<std::uint64_t>(outUtf16->size()) > maxOutputBytes ||
      static_cast<std::uint64_t>(count) > maxOutputBytes - static_cast<std::uint64_t>(outUtf16->size())) {
    std::string probeUtf8;
    if (!utf16SliceToUtf8(outUtf16->data(), 0U, outUtf16->size(), &probeUtf8)) {
      return OFSN_ERR_INVALID_ARG;
    }
    return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  outUtf16->insert(outUtf16->end(), data, data + count);
  return OFSN_OK;
}

ofsn_status_t appendBoundedUtf16Char(std::vector<std::uint16_t>* outUtf16,
                                     std::uint16_t ch,
                                     std::uint64_t maxOutputBytes) {
  return appendBoundedUtf16Range(outUtf16, &ch, 1U, maxOutputBytes);
}

// ECMA-262 GetSubstitution（UTF-16 码元空间执行，支持 $$、$&、$`、$'、$n/$nn 与 $<name>）。
ofsn_status_t appendSubstitution(const CompiledBytecode& code,
                                 const Utf16Input& input16,
                                 const Utf16Input& repl16,
                                 const std::vector<std::uint8_t*>& capture,
                                 std::uint32_t s0,
                                 std::uint32_t e0,
                                 std::uint64_t maxOutputBytes,
                                 std::vector<std::uint16_t>* outUtf16) {
  const auto* const cbuf = reinterpret_cast<const std::uint8_t*>(input16.dataPtr());
  const std::size_t inputLen = input16.length();
  const auto& rep = repl16.units;
  const std::size_t repLen = rep.size();
  const std::uint32_t explicitCount = code.captureCount - 1U;

  auto appendInputRange = [&](std::size_t from, std::size_t to) -> ofsn_status_t {
    if (from >= to) return OFSN_OK;
    return appendBoundedUtf16Range(outUtf16, input16.units.data() + from, to - from, maxOutputBytes);
  };

  auto appendCaptureIndex = [&](std::uint32_t groupIdx) -> ofsn_status_t {
    const std::uint8_t* const pStart = capture[static_cast<std::size_t>(groupIdx) * 2U];
    const std::uint8_t* const pEnd = capture[static_cast<std::size_t>(groupIdx) * 2U + 1U];
    if (pStart == nullptr || pEnd == nullptr) return OFSN_OK;
    std::uint32_t sk = 0;
    std::uint32_t ek = 0;
    if (!capturePtrToIndex(pStart, cbuf, inputLen, &sk) ||
        !capturePtrToIndex(pEnd, cbuf, inputLen, &ek) ||
        sk > ek || ek > inputLen) {
      return OFSN_ERR_INTERNAL;
    }
    return appendInputRange(sk, ek);
  };

  std::size_t i = 0;
  while (i < repLen) {
    const std::uint16_t ch = rep[i];
    if (ch != static_cast<std::uint16_t>('$') || i + 1U >= repLen) {
      const auto st = appendBoundedUtf16Char(outUtf16, ch, maxOutputBytes);
      if (st != OFSN_OK) return st;
      ++i;
      continue;
    }
    const std::uint16_t next = rep[i + 1U];
    if (next == static_cast<std::uint16_t>('$')) {
      const auto st = appendBoundedUtf16Char(outUtf16, static_cast<std::uint16_t>('$'), maxOutputBytes);
      if (st != OFSN_OK) return st;
      i += 2U;
    } else if (next == static_cast<std::uint16_t>('&')) {
      const auto st = appendInputRange(s0, e0);
      if (st != OFSN_OK) return st;
      i += 2U;
    } else if (next == static_cast<std::uint16_t>('`')) {
      const auto st = appendInputRange(0U, s0);
      if (st != OFSN_OK) return st;
      i += 2U;
    } else if (next == static_cast<std::uint16_t>('\'')) {
      const auto st = appendInputRange(e0, inputLen);
      if (st != OFSN_OK) return st;
      i += 2U;
    } else if (next >= static_cast<std::uint16_t>('0') && next <= static_cast<std::uint16_t>('9')) {
      const std::uint32_t d1 = static_cast<std::uint32_t>(next - static_cast<std::uint16_t>('0'));
      bool consumedTwo = false;
      if (i + 2U < repLen &&
          rep[i + 2U] >= static_cast<std::uint16_t>('0') &&
          rep[i + 2U] <= static_cast<std::uint16_t>('9')) {
        const std::uint32_t d2 = static_cast<std::uint32_t>(rep[i + 2U] - static_cast<std::uint16_t>('0'));
        const std::uint32_t val2 = d1 * 10U + d2;
        if (val2 >= 1U && val2 <= explicitCount) {
          const auto st = appendCaptureIndex(val2);
          if (st != OFSN_OK) return st;
          i += 3U;
          consumedTwo = true;
        }
      }
      if (!consumedTwo) {
        if (d1 >= 1U && d1 <= explicitCount) {
          const auto st = appendCaptureIndex(d1);
          if (st != OFSN_OK) return st;
          i += 2U;
        } else {
          // $0、$00 或超范围双位回退后保留字面 '$'。
          const auto st = appendBoundedUtf16Char(outUtf16, static_cast<std::uint16_t>('$'), maxOutputBytes);
          if (st != OFSN_OK) return st;
          ++i;
        }
      }
    } else if (next == static_cast<std::uint16_t>('<')) {
      if (!code.hasNamedGroups) {
        const auto st = appendBoundedUtf16Char(outUtf16, static_cast<std::uint16_t>('$'), maxOutputBytes);
        if (st != OFSN_OK) return st;
        ++i;
        continue;
      }
      std::size_t closePos = i + 2U;
      while (closePos < repLen && rep[closePos] != static_cast<std::uint16_t>('>')) {
        ++closePos;
      }
      if (closePos >= repLen) {
        const auto st = appendBoundedUtf16Char(outUtf16, static_cast<std::uint16_t>('$'), maxOutputBytes);
        if (st != OFSN_OK) return st;
        ++i;
        continue;
      }
      std::string targetName;
      // WHY：匿名捕获组在 groupNames 中占位为空串 ""，必须排除空 targetName，避免 $<> 误匹配匿名组。
      if (utf16SliceToUtf8(rep.data(), i + 2U, closePos, &targetName) && !targetName.empty()) {
        // 同名具名组按组号升序取参与的非 null 覆盖值；未命中或未参与均替空串。
        std::uint32_t matchedGroup = 0;
        for (std::uint32_t k = 1U; k <= explicitCount; ++k) {
          if (code.groupNames[k - 1U] == targetName) {
            const std::uint8_t* const pStart = capture[static_cast<std::size_t>(k) * 2U];
            const std::uint8_t* const pEnd = capture[static_cast<std::size_t>(k) * 2U + 1U];
            if (pStart != nullptr && pEnd != nullptr) {
              matchedGroup = k;
            }
          }
        }
        if (matchedGroup != 0U) {
          const auto st = appendCaptureIndex(matchedGroup);
          if (st != OFSN_OK) return st;
        }
      }
      i = closePos + 1U;
    } else {
      const auto st = appendBoundedUtf16Char(outUtf16, static_cast<std::uint16_t>('$'), maxOutputBytes);
      if (st != OFSN_OK) return st;
      ++i;
    }
  }
  return OFSN_OK;
}

// 懒获取或编译 split 所需的 sticky 字节码（须在持有 impl->execMutex 时调用）。
ofsn_status_t ensureStickyCode(const std::shared_ptr<ofsn_regexp>& impl,
                               const CompiledBytecode** outStickyCode) {
  if ((impl->baseFlags & LRE_FLAG_STICKY) != 0) {
    *outStickyCode = &impl->mainCode;
    return OFSN_OK;
  }
  if (!impl->stickyReady) {
    auto compiled = std::make_unique<CompiledBytecode>();
    const int stickyFlags = (impl->baseFlags & ~LRE_FLAG_GLOBAL) | LRE_FLAG_STICKY;
    const auto status = compileBytecode(impl->patternUtf8, stickyFlags, impl->options, compiled.get());
    if (status != OFSN_OK) {
      return status;
    }
    impl->stickyCode = std::move(compiled);
    impl->stickyReady = true;
  }
  *outStickyCode = impl->stickyCode.get();
  return OFSN_OK;
}

void appendLowerHexByte(std::uint8_t byte, std::string* out) {
  constexpr char kHex[] = "0123456789abcdef";
  out->push_back(kHex[(byte >> 4U) & 0x0FU]);
  out->push_back(kHex[byte & 0x0FU]);
}

bool isSyntaxOrSlash(std::uint32_t cp) noexcept {
  switch (cp) {
    case '^':
    case '$':
    case '\\':
    case '.':
    case '*':
    case '+':
    case '?':
    case '(':
    case ')':
    case '[':
    case ']':
    case '{':
    case '}':
    case '|':
    case '/':
      return true;
    default:
      return false;
  }
}

bool isOtherPunctuator(std::uint32_t cp) noexcept {
  switch (cp) {
    case ',':
    case '-':
    case '=':
    case '<':
    case '>':
    case '#':
    case '&':
    case '!':
    case '%':
    case ':':
    case ';':
    case '@':
    case '~':
    case '\'':
    case '`':
    case '"':
      return true;
    default:
      return false;
  }
}

void appendEscapedCodePoint(std::uint32_t cp, std::string* out) {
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

}  // namespace

ofsn_status_t opReplace(const std::shared_ptr<ofsn_regexp>& impl,
                        std::string_view inputUtf8,
                        std::string_view replacementUtf8,
                        bool replaceAll,
                        std::optional<std::uint32_t> startUtf16Index,
                        std::uint8_t* outBuf,
                        std::uint64_t outCap,
                        std::uint64_t* outLen) {
  if (inputUtf8.size() > kMaxInputUtf8Bytes ||
      replacementUtf8.size() > kMaxReplacementUtf8Bytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  Utf16Input input16;
  const auto inConvStatus = buildUtf16Input(inputUtf8, &input16);
  if (inConvStatus != OFSN_OK) return inConvStatus;

  Utf16Input repl16;
  const auto repConvStatus = buildUtf16Input(replacementUtf8, &repl16);
  if (repConvStatus != OFSN_OK) return repConvStatus;

  std::string outputUtf8;
  bool returnOriginal = false;
  std::uint64_t maxOutputBytes = 0;

  {
    std::lock_guard<std::mutex> lock(impl->execMutex);
    const bool hasGlobal = (impl->baseFlags & LRE_FLAG_GLOBAL) != 0;
    const bool hasSticky = (impl->baseFlags & LRE_FLAG_STICKY) != 0;
    if (replaceAll && !hasGlobal) {
      return OFSN_ERR_INVALID_ARG;
    }

    maxOutputBytes = impl->options.maxOutputBytes;
    const std::uint32_t utf16Len = static_cast<std::uint32_t>(input16.length());
    const bool isUnicode = (impl->baseFlags & (LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS)) != 0;
    const auto* const cbuf = reinterpret_cast<const std::uint8_t*>(input16.dataPtr());

    if (!hasGlobal && hasSticky && startUtf16Index.value_or(0U) > utf16Len) {
      returnOriginal = true;
    } else {
      auto ctx = makeCallContext(impl->options);
      std::vector<std::uint8_t*> capture;

      if (!hasGlobal) {
        const std::uint32_t start = hasSticky ? startUtf16Index.value_or(0U) : 0U;
        int ret = 0;
        const auto execStatus = runLreExec(impl->mainCode, input16, start, &ctx, &capture, &ret);
        if (execStatus != OFSN_OK) return execStatus;
        if (ret == 0) {
          returnOriginal = true;
        } else {
          std::uint32_t s0 = 0;
          std::uint32_t e0 = 0;
          if (capture[0] == nullptr || capture[1] == nullptr ||
              !capturePtrToIndex(capture[0], cbuf, utf16Len, &s0) ||
              !capturePtrToIndex(capture[1], cbuf, utf16Len, &e0) ||
              s0 > e0 || e0 > utf16Len) {
            return OFSN_ERR_INTERNAL;
          }
          std::vector<std::uint16_t> out16;
          if (const auto st = appendBoundedUtf16Range(&out16, input16.units.data(), s0, maxOutputBytes);
              st != OFSN_OK) {
            return st;
          }
          const auto subStatus = appendSubstitution(
              impl->mainCode, input16, repl16, capture, s0, e0, maxOutputBytes, &out16);
          if (subStatus != OFSN_OK) return subStatus;
          if (const auto st = appendBoundedUtf16Range(
                  &out16, input16.units.data() + e0, input16.units.size() - e0, maxOutputBytes);
              st != OFSN_OK) {
            return st;
          }
          if (!utf16SliceToUtf8(out16.data(), 0U, out16.size(), &outputUtf8)) {
            return OFSN_ERR_INVALID_ARG;
          }
        }
      } else {
        std::vector<std::uint16_t> out16;
        std::uint32_t nextSourcePos = 0U;
        std::uint32_t cursor = 0U;
        bool anyMatched = false;

        while (cursor <= utf16Len) {
          const std::uint32_t searchStart = cursor;
          int ret = 0;
          const auto execStatus = runLreExec(impl->mainCode, input16, searchStart, &ctx, &capture, &ret);
          if (execStatus != OFSN_OK) return execStatus;
          if (ret == 0) break;

          anyMatched = true;
          std::uint32_t s0 = 0;
          std::uint32_t e0 = 0;
          if (capture[0] == nullptr || capture[1] == nullptr ||
              !capturePtrToIndex(capture[0], cbuf, utf16Len, &s0) ||
              !capturePtrToIndex(capture[1], cbuf, utf16Len, &e0) ||
              s0 > e0 || e0 > utf16Len) {
            return OFSN_ERR_INTERNAL;
          }

          if (s0 >= nextSourcePos) {
            if (const auto st = appendBoundedUtf16Range(
                    &out16, input16.units.data() + nextSourcePos, s0 - nextSourcePos, maxOutputBytes);
                st != OFSN_OK) {
              return st;
            }
            const auto subStatus = appendSubstitution(
                impl->mainCode, input16, repl16, capture, s0, e0, maxOutputBytes, &out16);
            if (subStatus != OFSN_OK) return subStatus;
            nextSourcePos = e0;
          }

          // 防止大输入高频替换导致内存无限膨胀：UTF-16 合法串转 UTF-8 至少 1 字节/码元。
          if (out16.size() > maxOutputBytes) {
            std::string probeUtf8;
            if (!utf16SliceToUtf8(out16.data(), 0U, out16.size(), &probeUtf8)) {
              return OFSN_ERR_INVALID_ARG;
            }
            return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
          }

          const std::uint32_t nextCursor = (s0 == e0)
              ? advanceStringIndex(input16.units, utf16Len, e0, isUnicode)
              : e0;
          if (nextCursor > searchStart && nextCursor <= utf16Len) {
            const std::uint64_t advanceCost = static_cast<std::uint64_t>(nextCursor - searchStart);
            if (!ctx.chargeMatchSteps(advanceCost)) {
              return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
            }
          }
          cursor = nextCursor;
        }

        if (!anyMatched) {
          returnOriginal = true;
        } else {
          out16.insert(out16.end(),
                       input16.units.begin() + static_cast<std::ptrdiff_t>(nextSourcePos),
                       input16.units.end());
          if (!utf16SliceToUtf8(out16.data(), 0U, out16.size(), &outputUtf8)) {
            return OFSN_ERR_INVALID_ARG;
          }
        }
      }
    }
  }

  const std::string_view finalView = returnOriginal ? inputUtf8 : std::string_view(outputUtf8);
  if (finalView.size() > maxOutputBytes) {
    return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  return writeRawStringOutput(finalView, outBuf, outCap, outLen);
}

ofsn_status_t opSplit(const std::shared_ptr<ofsn_regexp>& impl,
                      std::string_view inputUtf8,
                      std::optional<std::uint32_t> limit,
                      std::optional<std::uint32_t> startUtf16Index,
                      std::optional<std::uint32_t> maxItems,
                      std::uint8_t* outBuf,
                      std::uint64_t outCap,
                      std::uint64_t* outLen) {
  if (maxItems.has_value() && *maxItems == 0U) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::uint32_t pageTarget = maxItems.value_or(kDefaultPageSize);

  Utf16Input input16;
  const auto convStatus = buildUtf16Input(inputUtf8, &input16);
  if (convStatus != OFSN_OK) return convStatus;

  const std::uint32_t utf16Len = static_cast<std::uint32_t>(input16.length());
  const std::uint32_t start = startUtf16Index.value_or(0U);
  if (start > utf16Len) {
    return OFSN_ERR_INVALID_ARG;
  }

  RegExpSplitPage page{};
  std::uint64_t maxOutputBytes = 0;

  {
    std::lock_guard<std::mutex> lock(impl->execMutex);
    maxOutputBytes = impl->options.maxOutputBytes;
    const bool isUnicode = (impl->baseFlags & (LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS)) != 0;

    // u/v 模式下游标落在合法代理对低代理中点直接报 -2（含 limit == 0 之前）。
    if (isUnicode && input16.utf16ToUtf8Offset[start] == kNoUtf8Boundary) {
      return OFSN_ERR_INVALID_ARG;
    }

    // Spec 0002：参数校验后优先判 limit == 0，不触发 sticky 懒编译。
    if (limit.has_value() && *limit == 0U) {
      page.done = true;
      page.nextIndex = 0U;
    } else {
      const CompiledBytecode* sticky = nullptr;
      const auto stickyStatus = ensureStickyCode(impl, &sticky);
      if (stickyStatus != OFSN_OK) return stickyStatus;

      auto ctx = makeCallContext(impl->options);
      std::vector<std::uint8_t*> capture;
      const auto* const cbuf = reinterpret_cast<const std::uint8_t*>(input16.dataPtr());
      const std::uint32_t capCount = sticky->captureCount;

      if (utf16Len == 0U) {
        int ret = 0;
        const auto execStatus = runLreExec(*sticky, input16, 0U, &ctx, &capture, &ret);
        if (execStatus != OFSN_OK) return execStatus;
        if (ret == 0) {
          page.items.emplace_back(std::string{});
        }
        page.done = true;
        page.nextIndex = 0U;
      } else {
        std::uint32_t remLimit = limit.value_or(std::numeric_limits<std::uint32_t>::max());
        std::uint32_t p = start;
        std::uint32_t q = start;

        std::uint64_t accNodes = 4ULL;
        std::uint64_t accItemBytes = 0ULL;
        bool finalized = false;

        auto tryAppendStep = [&](std::vector<std::optional<std::string>>& stepItems,
                                 std::uint32_t nextCursorForShell,
                                 bool isFinalPage,
                                 std::uint32_t resumePos) -> ofsn_status_t {
          std::uint64_t stepNodes = 0ULL;
          std::uint64_t stepBytes = 0ULL;
          bool hasNul = false;
          for (std::size_t idx = 0; idx < stepItems.size(); ++idx) {
            stepNodes += 1ULL;
            if (idx != 0U) stepBytes += 1ULL;
            if (!stepItems[idx].has_value()) {
              stepBytes += 4ULL;
            } else {
              stepBytes += canonicalStringJsonBytes(*stepItems[idx], &hasNul);
            }
          }
          if (hasNul) return OFSN_ERR_INVALID_ARG;

          const std::uint64_t comma = page.items.empty() ? 0ULL : 1ULL;
          const std::uint64_t newNodes = accNodes + stepNodes;
          const std::uint64_t shellVarBytes = isFinalPage
              ? (4ULL + 1ULL)
              : (5ULL + uint32JsonBytes(nextCursorForShell));
          const std::uint64_t newTotalBytes =
              kSplitPageShellBytes + accItemBytes + comma + stepBytes + shellVarBytes;

          if (newNodes > kMaxPageJsonNodes || newTotalBytes > maxOutputBytes) {
            if (page.items.empty()) {
              return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
            }
            page.done = false;
            page.nextIndex = resumePos;
            finalized = true;
            return OFSN_OK;
          }

          for (auto& s : stepItems) {
            page.items.push_back(std::move(s));
          }
          accNodes = newNodes;
          accItemBytes += comma + stepBytes;
          return OFSN_OK;
        };

        while (q < utf16Len) {
          if (!page.items.empty() && page.items.size() >= pageTarget) {
            page.done = false;
            page.nextIndex = p;
            finalized = true;
            break;
          }

          int ret = 0;
          const auto execStatus = runLreExec(*sticky, input16, q, &ctx, &capture, &ret);
          if (execStatus != OFSN_OK) return execStatus;

          if (ret == 0) {
            const std::uint32_t nextQ = advanceStringIndex(input16.units, utf16Len, q, isUnicode);
            if (!ctx.chargeMatchSteps(static_cast<std::uint64_t>(nextQ - q))) {
              return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
            }
            q = nextQ;
            continue;
          }

          std::uint32_t e = 0;
          if (capture[1] == nullptr || !capturePtrToIndex(capture[1], cbuf, utf16Len, &e) || e > utf16Len) {
            return OFSN_ERR_INTERNAL;
          }

          if (e == p) {
            const std::uint32_t nextQ = advanceStringIndex(input16.units, utf16Len, q, isUnicode);
            if (!ctx.chargeMatchSteps(static_cast<std::uint64_t>(nextQ - q))) {
              return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
            }
            q = nextQ;
            continue;
          }

          // 构建单步原子发射序列（先按剩余 remLimit 截断）。
          std::vector<std::optional<std::string>> stepItems;
          stepItems.reserve(capCount);
          std::string segUtf8;
          if (!utf16SliceToUtf8(input16.dataPtr(), p, q, &segUtf8)) {
            return OFSN_ERR_INVALID_ARG;
          }
          stepItems.emplace_back(std::move(segUtf8));
          std::uint32_t stepRem = remLimit - 1U;

          for (std::uint32_t k = 1U; k < capCount && stepRem > 0U; ++k) {
            const std::uint8_t* const pStart = capture[static_cast<std::size_t>(k) * 2U];
            const std::uint8_t* const pEnd = capture[static_cast<std::size_t>(k) * 2U + 1U];
            if (pStart == nullptr || pEnd == nullptr) {
              stepItems.emplace_back(std::nullopt);
            } else {
              std::uint32_t sk = 0;
              std::uint32_t ek = 0;
              if (!capturePtrToIndex(pStart, cbuf, utf16Len, &sk) ||
                  !capturePtrToIndex(pEnd, cbuf, utf16Len, &ek) ||
                  sk > ek || ek > utf16Len) {
                return OFSN_ERR_INTERNAL;
              }
              std::string capUtf8;
              if (!utf16SliceToUtf8(input16.dataPtr(), sk, ek, &capUtf8)) {
                return OFSN_ERR_INVALID_ARG;
              }
              stepItems.emplace_back(std::move(capUtf8));
            }
            --stepRem;
          }

          const bool hitsLimit = (stepRem == 0U);
          const auto appendStatus = tryAppendStep(stepItems, e, hitsLimit, p);
          if (appendStatus != OFSN_OK) return appendStatus;
          if (finalized) break;

          remLimit = stepRem;
          if (e > q) {
            if (!ctx.chargeMatchSteps(static_cast<std::uint64_t>(e - q))) {
              return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
            }
          }
          p = e;
          q = e;

          if (remLimit == 0U) {
            page.done = true;
            page.nextIndex = 0U;
            finalized = true;
            break;
          }
        }

        if (!finalized) {
          if (!page.items.empty() && page.items.size() >= pageTarget) {
            page.done = false;
            page.nextIndex = p;
          } else {
            std::vector<std::optional<std::string>> tailStep;
            std::string tailUtf8;
            if (!utf16SliceToUtf8(input16.dataPtr(), p, utf16Len, &tailUtf8)) {
              return OFSN_ERR_INVALID_ARG;
            }
            tailStep.emplace_back(std::move(tailUtf8));
            const auto tailStatus = tryAppendStep(tailStep, 0U, true, p);
            if (tailStatus != OFSN_OK) return tailStatus;
            if (!finalized) {
              page.done = true;
              page.nextIndex = 0U;
            }
          }
        }
      }
    }
  }

  return encodeSplitPageDto(page, maxOutputBytes, outBuf, outCap, outLen);
}

ofsn_status_t opEscape(std::string_view literalUtf8,
                       std::uint8_t* outBuf,
                       std::uint64_t outCap,
                       std::uint64_t* outLen) {
  std::string escaped;
  const std::size_t reserveCap = (literalUtf8.size() <= kEscapeMaxOutputBytes)
      ? (literalUtf8.size() + 16U)
      : (kEscapeMaxOutputBytes + 16U);
  escaped.reserve(reserveCap);

  const auto* const bytes = reinterpret_cast<const std::uint8_t*>(literalUtf8.data());
  const std::span<const std::uint8_t> span(bytes, literalUtf8.size());
  std::size_t offset = 0;
  bool first = true;

  while (offset < span.size()) {
    ofsl::ofstd::Utf8CodePoint cp{};
    try {
      cp = ofsl::ofstd::decodeUtf8CodePoint(span, offset);
    } catch (...) {
      return OFSN_ERR_INVALID_ARG;
    }
    const std::uint32_t c = cp.value;
    offset += cp.width;

    if (first &&
        ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'))) {
      escaped += "\\x";
      appendLowerHexByte(static_cast<std::uint8_t>(c), &escaped);
    } else if (isSyntaxOrSlash(c)) {
      escaped.push_back('\\');
      escaped.push_back(static_cast<char>(c));
    } else if (c == 0x09U) {
      escaped += "\\t";
    } else if (c == 0x0AU) {
      escaped += "\\n";
    } else if (c == 0x0BU) {
      escaped += "\\v";
    } else if (c == 0x0CU) {
      escaped += "\\f";
    } else if (c == 0x0DU) {
      escaped += "\\r";
    } else if (isOtherPunctuator(c)) {
      escaped += "\\x";
      appendLowerHexByte(static_cast<std::uint8_t>(c), &escaped);
    } else if (c != 0x0085U && lre_is_space(c) != 0) {
      if (c <= 0xFFU) {
        escaped += "\\x";
        appendLowerHexByte(static_cast<std::uint8_t>(c), &escaped);
      } else {
        escaped += "\\u";
        appendLowerHexByte(static_cast<std::uint8_t>((c >> 8U) & 0xFFU), &escaped);
        appendLowerHexByte(static_cast<std::uint8_t>(c & 0xFFU), &escaped);
      }
    } else {
      appendEscapedCodePoint(c, &escaped);
    }

    first = false;
    if (escaped.size() > kEscapeMaxOutputBytes) {
      return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
    }
  }

  return writeRawStringOutput(escaped, outBuf, outCap, outLen);
}

}  // namespace ofsl::regexp::detail

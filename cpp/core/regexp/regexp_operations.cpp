// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-pcre2-integration
// Regexp 匹配与检索操作实现：test / exec / matchAll / search 及共享 UTF-16 执行辅助。

#include "regexp_internal.hpp"

#include <libregexp.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::regexp::detail {
namespace {

RegExpMatch makeUnmatchedResult() {
  RegExpMatch m{};
  m.matched = false;
  return m;
}

ofsn_status_t buildMatchDto(const CompiledBytecode& code,
                            int baseFlags,
                            const Utf16Input& input16,
                            const std::vector<std::uint8_t*>& capture,
                            RegExpMatch* outMatch) {
  const auto* const cbuf = reinterpret_cast<const std::uint8_t*>(input16.dataPtr());
  const std::size_t utf16Len = input16.length();
  const std::uint32_t capCount = code.captureCount;

  std::uint32_t s0 = 0;
  std::uint32_t e0 = 0;
  if (capture[0] == nullptr || capture[1] == nullptr ||
      !capturePtrToIndex(capture[0], cbuf, utf16Len, &s0) ||
      !capturePtrToIndex(capture[1], cbuf, utf16Len, &e0) ||
      s0 > e0 || e0 > utf16Len) {
    return OFSN_ERR_INTERNAL;
  }

  // 代理对中点没有对应的 UTF-8 字节界：只要 DTO 需输出该界，整体报 -2。
  const std::uint32_t startUtf8 = input16.utf16ToUtf8Offset[s0];
  const std::uint32_t endUtf8 = input16.utf16ToUtf8Offset[e0];
  if (startUtf8 == kNoUtf8Boundary || endUtf8 == kNoUtf8Boundary) {
    return OFSN_ERR_INVALID_ARG;
  }

  RegExpMatch match{};
  match.matched = true;
  match.index = s0;
  match.endIndex = e0;
  match.startUtf8 = startUtf8;
  match.endUtf8 = endUtf8;

  if (!utf16SliceToUtf8(input16.dataPtr(), s0, e0, &match.fullMatch)) {
    return OFSN_ERR_INVALID_ARG;
  }

  const bool includeIndices = (baseFlags & LRE_FLAG_INDICES) != 0;
  match.groups.reserve(capCount);
  match.groups.emplace_back(match.fullMatch);
  if (includeIndices) {
    match.indices.reserve(static_cast<std::size_t>(capCount) * 2U);
    match.indices.push_back(static_cast<std::int32_t>(s0));
    match.indices.push_back(static_cast<std::int32_t>(e0));
  }

  for (std::uint32_t k = 1U; k < capCount; ++k) {
    const std::uint8_t* const pStart = capture[static_cast<std::size_t>(k) * 2U];
    const std::uint8_t* const pEnd = capture[static_cast<std::size_t>(k) * 2U + 1U];
    if (pStart == nullptr || pEnd == nullptr) {
      match.groups.emplace_back(std::nullopt);
      if (includeIndices) {
        match.indices.push_back(-1);
        match.indices.push_back(-1);
      }
      continue;
    }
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
    match.groups.emplace_back(std::move(capUtf8));
    if (includeIndices) {
      match.indices.push_back(static_cast<std::int32_t>(sk));
      match.indices.push_back(static_cast<std::int32_t>(ek));
    }
  }

  match.groupNames = code.groupNames;

  if (code.hasNamedGroups) {
    std::map<std::string, std::optional<std::string>> named;
    for (std::uint32_t k = 1U; k < capCount; ++k) {
      const std::string& name = code.groupNames[k - 1U];
      if (name.empty()) continue;
      named.try_emplace(name, std::nullopt);
    }
    for (std::uint32_t k = 1U; k < capCount; ++k) {
      const std::string& name = code.groupNames[k - 1U];
      if (name.empty()) continue;
      if (match.groups[k].has_value()) {
        named[name] = match.groups[k];
      }
    }
    match.namedGroups = std::move(named);
  } else {
    match.namedGroups = std::nullopt;
  }

  const bool hasGlobalOrSticky = (baseFlags & (LRE_FLAG_GLOBAL | LRE_FLAG_STICKY)) != 0;
  match.nextIndex = hasGlobalOrSticky ? e0 : 0U;

  *outMatch = std::move(match);
  return OFSN_OK;
}

}  // namespace

std::uint32_t advanceStringIndex(const std::vector<std::uint16_t>& units,
                                 std::uint32_t len,
                                 std::uint32_t index,
                                 bool isUnicode) noexcept {
  if (!isUnicode || index + 1U >= len) {
    return index + 1U;
  }
  const std::uint16_t first = units[index];
  if (first < 0xD800U || first > 0xDBFFU) {
    return index + 1U;
  }
  const std::uint16_t second = units[index + 1U];
  if (second < 0xDC00U || second > 0xDFFFU) {
    return index + 1U;
  }
  return index + 2U;
}

bool capturePtrToIndex(const std::uint8_t* ptr,
                       const std::uint8_t* cbufBase,
                       std::size_t utf16Len,
                       std::uint32_t* outIndex) noexcept {
  const std::uint8_t* const cbufEnd = cbufBase + utf16Len * sizeof(std::uint16_t);
  if (ptr < cbufBase || ptr > cbufEnd) return false;
  const auto byteDiff = static_cast<std::size_t>(ptr - cbufBase);
  if ((byteDiff & 1U) != 0U) return false;
  *outIndex = static_cast<std::uint32_t>(byteDiff >> 1U);
  return true;
}

RegExpOpaqueContext makeCallContext(const ResolvedOptions& options) noexcept {
  RegExpOpaqueContext ctx{};
  ctx.depthLimit = options.depthLimit;
  ctx.matchRemaining = options.matchLimit;
  ctx.callHeapLimitBytes = options.heapLimitKiB * 1024ULL;
  return ctx;
}

ofsn_status_t runLreExec(const CompiledBytecode& code,
                         const Utf16Input& input16,
                         std::uint32_t startIndex,
                         RegExpOpaqueContext* ctx,
                         std::vector<std::uint8_t*>* capture,
                         int* outRet) noexcept {
  if (input16.length() > static_cast<std::size_t>(std::numeric_limits<int>::max()) ||
      startIndex > input16.length()) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (!ctx->chargeMatchSteps(1ULL)) {
    return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
  }
  const std::size_t needed = static_cast<std::size_t>(code.allocCount) * 2U;
  if (capture->size() < needed) {
    capture->assign(needed, nullptr);
  }
  const auto* const cbuf = reinterpret_cast<const std::uint8_t*>(input16.dataPtr());
  const int ret = lre_exec(
      capture->data(),
      code.data,
      cbuf,
      static_cast<int>(startIndex),
      static_cast<int>(input16.length()),
      1,
      ctx);
  if (ret < 0) {
    return mapLreExecFailure(ret, *ctx);
  }
  *outRet = ret;
  return OFSN_OK;
}

ofsn_status_t opTest(const std::shared_ptr<ofsn_regexp>& impl,
                     std::string_view inputUtf8,
                     std::optional<std::uint32_t> startUtf16Index,
                     std::int32_t* outValue) {
  Utf16Input input16;
  const auto convStatus = buildUtf16Input(inputUtf8, &input16);
  if (convStatus != OFSN_OK) return convStatus;

  std::lock_guard<std::mutex> lock(impl->execMutex);
  const bool hasGlobalOrSticky = (impl->baseFlags & (LRE_FLAG_GLOBAL | LRE_FLAG_STICKY)) != 0;
  const std::uint32_t start = hasGlobalOrSticky ? startUtf16Index.value_or(0U) : 0U;

  if (hasGlobalOrSticky && start > input16.length()) {
    *outValue = 0;
    return OFSN_OK;
  }

  auto ctx = makeCallContext(impl->options);
  std::vector<std::uint8_t*> capture;
  int ret = 0;
  const auto status = runLreExec(impl->mainCode, input16, start, &ctx, &capture, &ret);
  if (status != OFSN_OK) return status;

  *outValue = (ret == 1) ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t opExec(const std::shared_ptr<ofsn_regexp>& impl,
                     std::string_view inputUtf8,
                     std::optional<std::uint32_t> startUtf16Index,
                     std::uint8_t* outBuf,
                     std::uint64_t outCap,
                     std::uint64_t* outLen) {
  Utf16Input input16;
  const auto convStatus = buildUtf16Input(inputUtf8, &input16);
  if (convStatus != OFSN_OK) return convStatus;

  RegExpMatch result{};
  std::uint64_t maxOutputBytes = 0;
  {
    std::lock_guard<std::mutex> lock(impl->execMutex);
    maxOutputBytes = impl->options.maxOutputBytes;
    const bool hasGlobalOrSticky = (impl->baseFlags & (LRE_FLAG_GLOBAL | LRE_FLAG_STICKY)) != 0;
    const std::uint32_t start = hasGlobalOrSticky ? startUtf16Index.value_or(0U) : 0U;

    if (hasGlobalOrSticky && start > input16.length()) {
      result = makeUnmatchedResult();
    } else {
      auto ctx = makeCallContext(impl->options);
      std::vector<std::uint8_t*> capture;
      int ret = 0;
      const auto execStatus = runLreExec(impl->mainCode, input16, start, &ctx, &capture, &ret);
      if (execStatus != OFSN_OK) return execStatus;
      if (ret == 0) {
        result = makeUnmatchedResult();
      } else {
        const auto buildStatus = buildMatchDto(
            impl->mainCode, impl->baseFlags, input16, capture, &result);
        if (buildStatus != OFSN_OK) return buildStatus;
      }
    }
  }

  return encodeMatchDto(result, maxOutputBytes, outBuf, outCap, outLen);
}

ofsn_status_t opMatchAll(const std::shared_ptr<ofsn_regexp>& impl,
                         std::string_view inputUtf8,
                         std::optional<std::uint32_t> startUtf16Index,
                         std::optional<std::uint32_t> maxMatches,
                         std::uint8_t* outBuf,
                         std::uint64_t outCap,
                         std::uint64_t* outLen) {
  if (maxMatches.has_value() && *maxMatches == 0U) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::uint32_t pageTarget = maxMatches.value_or(kDefaultPageSize);

  Utf16Input input16;
  const auto convStatus = buildUtf16Input(inputUtf8, &input16);
  if (convStatus != OFSN_OK) return convStatus;

  RegExpMatchPage page{};
  std::uint64_t maxOutputBytes = 0;
  {
    std::lock_guard<std::mutex> lock(impl->execMutex);
    if ((impl->baseFlags & LRE_FLAG_GLOBAL) == 0) {
      return OFSN_ERR_INVALID_ARG;
    }
    maxOutputBytes = impl->options.maxOutputBytes;
    const std::uint32_t utf16Len = static_cast<std::uint32_t>(input16.length());
    std::uint32_t cursor = startUtf16Index.value_or(0U);

    if (cursor > utf16Len) {
      page.done = true;
      page.nextIndex = 0U;
    } else {
      const bool isUnicode = (impl->baseFlags & (LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS)) != 0;
      // Spec 0002：u/v 模式下分页起点落在合法代理对低代理中点必须返回 -2，禁止静默回退到前一码元。
      if (isUnicode && input16.utf16ToUtf8Offset[cursor] == kNoUtf8Boundary) {
        return OFSN_ERR_INVALID_ARG;
      }
      auto ctx = makeCallContext(impl->options);
      std::vector<std::uint8_t*> capture;

      // 页壳固定长度 kMatchPageShellBytes (35) 字节 + 4 个节点（不含数组元素及其逗号）。
      std::uint64_t accNodes = 4ULL;
      std::uint64_t accItemBytes = 0ULL;
      bool finished = false;

      while (page.matches.size() < pageTarget) {
        if (cursor > utf16Len) {
          page.done = true;
          page.nextIndex = 0U;
          finished = true;
          break;
        }
        const std::uint32_t searchStart = cursor;
        int ret = 0;
        const auto execStatus = runLreExec(impl->mainCode, input16, searchStart, &ctx, &capture, &ret);
        if (execStatus != OFSN_OK) return execStatus;

        if (ret == 0) {
          page.done = true;
          page.nextIndex = 0U;
          finished = true;
          break;
        }

        RegExpMatch item{};
        const auto buildStatus = buildMatchDto(
            impl->mainCode, impl->baseFlags, input16, capture, &item);
        if (buildStatus != OFSN_OK) return buildStatus;

        const auto itemMetrics = measureMatchMetrics(item);
        if (itemMetrics.hasNul) return OFSN_ERR_INVALID_ARG;

        const std::uint32_t nextCursor = (item.index == item.endIndex)
            ? advanceStringIndex(input16.units, utf16Len, item.endIndex, isUnicode)
            : item.endIndex;

        const std::uint64_t comma = page.matches.empty() ? 0ULL : 1ULL;
        const std::uint64_t nextNodes = accNodes + itemMetrics.nodes;
        const std::uint64_t baseItemTotal = kMatchPageShellBytes + accItemBytes + comma + itemMetrics.bytes;
        const bool surelyDoneAtThisStep =
            (page.matches.size() + 1U == pageTarget) && (nextCursor > utf16Len);
        const std::uint64_t shellVarBytes = surelyDoneAtThisStep
            ? 5ULL
            : (5ULL + uint32JsonBytes(nextCursor));
        const std::uint64_t nextTotalBytes = baseItemTotal + shellVarBytes;

        bool forceDoneAfterAppend = false;
        if (nextNodes > kMaxPageJsonNodes || baseItemTotal + 5ULL > maxOutputBytes) {
          if (page.matches.empty()) {
            return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
          }
          page.done = false;
          page.nextIndex = searchStart;
          finished = true;
          break;
        }
        if (nextTotalBytes > maxOutputBytes) {
          bool fitsAsTerminalPage = false;
          if (page.matches.size() + 1U < pageTarget) {
            if (nextCursor > utf16Len) {
              fitsAsTerminalPage = true;
            } else {
              if (nextCursor > searchStart) {
                const std::uint64_t adv = static_cast<std::uint64_t>(nextCursor - searchStart);
                if (!ctx.chargeMatchSteps(adv)) {
                  return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
                }
              }
              int probeRet = 0;
              const auto probeStatus = runLreExec(
                  impl->mainCode, input16, nextCursor, &ctx, &capture, &probeRet);
              if (probeStatus != OFSN_OK) return probeStatus;
              fitsAsTerminalPage = (probeRet == 0);
            }
          }
          if (!fitsAsTerminalPage) {
            if (page.matches.empty()) {
              return OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED;
            }
            page.done = false;
            page.nextIndex = searchStart;
            finished = true;
            break;
          }
          forceDoneAfterAppend = true;
        }

        page.matches.push_back(std::move(item));
        accNodes = nextNodes;
        accItemBytes += comma + itemMetrics.bytes;

        if (forceDoneAfterAppend) {
          page.done = true;
          page.nextIndex = 0U;
          finished = true;
          break;
        }

        if (page.matches.size() < pageTarget && nextCursor > searchStart) {
          const std::uint64_t advanceCost = static_cast<std::uint64_t>(nextCursor - searchStart);
          if (!ctx.chargeMatchSteps(advanceCost)) {
            return OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED;
          }
        }
        cursor = nextCursor;
      }

      if (!finished) {
        if (cursor > utf16Len) {
          page.done = true;
          page.nextIndex = 0U;
        } else {
          page.done = false;
          page.nextIndex = cursor;
        }
      }
    }
  }

  return encodeMatchPageDto(page, maxOutputBytes, outBuf, outCap, outLen);
}

ofsn_status_t opSearch(const std::shared_ptr<ofsn_regexp>& impl,
                       std::string_view inputUtf8,
                       std::int32_t* outValue) {
  Utf16Input input16;
  const auto convStatus = buildUtf16Input(inputUtf8, &input16);
  if (convStatus != OFSN_OK) return convStatus;

  std::lock_guard<std::mutex> lock(impl->execMutex);
  auto ctx = makeCallContext(impl->options);
  std::vector<std::uint8_t*> capture;
  int ret = 0;
  // search 从 0 开始且守原 y 标志（含 y 的字节码从 0 仅测位置 0，不含 y 则正常查找首匹配）。
  const auto status = runLreExec(impl->mainCode, input16, 0U, &ctx, &capture, &ret);
  if (status != OFSN_OK) return status;

  if (ret == 0) {
    *outValue = -1;
    return OFSN_OK;
  }

  const auto* const cbuf = reinterpret_cast<const std::uint8_t*>(input16.dataPtr());
  std::uint32_t s0 = 0;
  if (capture[0] == nullptr || !capturePtrToIndex(capture[0], cbuf, input16.length(), &s0)) {
    return OFSN_ERR_INTERNAL;
  }
  *outValue = static_cast<std::int32_t>(s0);
  return OFSN_OK;
}

}  // namespace ofsl::regexp::detail

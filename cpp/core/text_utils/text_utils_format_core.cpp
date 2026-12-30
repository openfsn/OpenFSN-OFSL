// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// text_utils 安全模板格式化实现：复用 vendored header-only fmt（ofsl_fmt_header_only），
// 严格禁止外部动态格式串直通 fmt，宽度与总输出强钳 <= min(maxWidth, 4096) 防放大 DoS。

#include "text_utils_core.h"

#include "../../c_api/ofsn_text_utils.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#if defined(_MSC_VER)
#pragma warning(push, 3)
#endif
#include <fmt/format.h>
#if defined(_MSC_VER)
#pragma warning(pop)
#endif

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iterator>
#include <limits>

namespace ofsl::text_utils {

ofsn_status_t generatedCanonicalDecodeFormatTemplateArgs(
    const std::uint8_t*, std::uint64_t,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>*) noexcept;

namespace {

constexpr std::uint32_t kFormatHardMaxWidth =
    static_cast<std::uint32_t>(OFSN_LIMIT_TEXT_FORMAT_MAX_WIDTH_HARD_MAX);

bool parseUnsignedBounded(
    const char* data, std::size_t len, std::size_t& pos,
    std::uint32_t limit, std::uint32_t* outValue, bool* outOverflow) noexcept {
  if (pos >= len || data[pos] < '0' || data[pos] > '9') return false;
  std::uint64_t acc = 0U;
  bool overflow = false;
  while (pos < len && data[pos] >= '0' && data[pos] <= '9') {
    const std::uint64_t d = static_cast<std::uint64_t>(data[pos] - '0');
    if (acc > static_cast<std::uint64_t>(limit)) {
      overflow = true;
    } else {
      acc = acc * 10ULL + d;
      if (acc > static_cast<std::uint64_t>(limit)) overflow = true;
    }
    ++pos;
  }
  *outOverflow = overflow;
  *outValue = overflow ? limit : static_cast<std::uint32_t>(acc);
  return true;
}

bool isAlignChar(char ch) noexcept {
  return ch == '<' || ch == '>' || ch == '^';
}

bool isSafeFillChar(char ch) noexcept {
  const unsigned char u = static_cast<unsigned char>(ch);
  return u >= 0x20U && u <= 0x7EU && ch != '{' && ch != '}';
}

bool appendUint32(ofsl::ofstd::TextStorage& dst, std::uint32_t value) {
  char tmp[16];
  std::size_t n = 0U;
  do {
    tmp[n++] = static_cast<char>('0' + (value % 10U));
    value /= 10U;
  } while (value != 0U);
  while (n > 0U) dst.push_back(tmp[--n]);
  return true;
}

}  // namespace

ofsn_status_t formatTemplateCore(
    const char* pattern, std::uint64_t patternLength,
    const std::uint8_t* args, std::uint64_t argsLength,
    std::uint32_t maxWidth,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if ((patternLength > 0U && pattern == nullptr)
      || (argsLength > 0U && args == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }

  // 单字段与总输出宽度强钳 <= min(maxWidth, 4096)（OFSN_LIMIT_TEXT_FORMAT_MAX_WIDTH）。
  const std::uint32_t effectiveLimit = maxWidth < kFormatHardMaxWidth ? maxWidth : kFormatHardMaxWidth;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> argList;
    const auto decSt = generatedCanonicalDecodeFormatTemplateArgs(args, argsLength, &argList);
    if (decSt != OFSN_OK) {
      innerStatus = decSt;
      return;
    }

    fmt::basic_memory_buffer<char> outBuf;
    const std::size_t patLen = static_cast<std::size_t>(patternLength);
    std::size_t pos = 0U;
    std::size_t autoIndex = 0U;
    bool usedAuto = false;
    bool usedExplicit = false;

    const auto appendLiteralChar = [&](char ch) -> bool {
      if (outBuf.size() >= static_cast<std::size_t>(effectiveLimit)) {
        innerStatus = OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED;
        return false;
      }
      outBuf.push_back(ch);
      return true;
    };

    while (pos < patLen) {
      const char ch = pattern[pos];
      if (ch == '}') {
        if (pos + 1U < patLen && pattern[pos + 1U] == '}') {
          if (!appendLiteralChar('}')) return;
          pos += 2U;
          continue;
        }
        innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
        return;
      }
      if (ch != '{') {
        if (!appendLiteralChar(ch)) return;
        ++pos;
        continue;
      }
      if (pos + 1U < patLen && pattern[pos + 1U] == '{') {
        if (!appendLiteralChar('{')) return;
        pos += 2U;
        continue;
      }

      // 解析受控占位符 {[index][:[[fill]align][width][.precision][s]]}。
      ++pos;
      const std::size_t fieldStart = pos;
      std::size_t closePos = pos;
      while (closePos < patLen && pattern[closePos] != '}') {
        if (pattern[closePos] == '{') {
          innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
          return;
        }
        ++closePos;
      }
      if (closePos >= patLen) {
        innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
        return;
      }

      std::size_t colonPos = fieldStart;
      while (colonPos < closePos && pattern[colonPos] != ':') ++colonPos;

      std::size_t argIndex = 0U;
      if (colonPos == fieldStart) {
        if (usedExplicit) {
          innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
          return;
        }
        usedAuto = true;
        argIndex = autoIndex++;
      } else {
        if (usedAuto) {
          innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
          return;
        }
        usedExplicit = true;
        std::size_t idxCursor = fieldStart;
        std::uint32_t parsedIdx = 0U;
        bool idxOverflow = false;
        if (!parseUnsignedBounded(pattern, colonPos, idxCursor, 65535U, &parsedIdx, &idxOverflow)
            || idxCursor != colonPos || idxOverflow) {
          innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
          return;
        }
        argIndex = static_cast<std::size_t>(parsedIdx);
      }

      if (argIndex >= argList.size()) {
        innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
        return;
      }

      // 构造经过严格白名单校验的安全 fmt 说明符。
      ofsl::ofstd::TextStorage safeSpec;
      safeSpec.push_back('{');
      if (colonPos < closePos) {
        std::size_t specPos = colonPos + 1U;
        char fillChar = '\0';
        char alignChar = '\0';
        bool hasWidth = false;
        std::uint32_t widthVal = 0U;
        bool hasPrec = false;
        std::uint32_t precVal = 0U;

        if (specPos + 1U < closePos && isAlignChar(pattern[specPos + 1U])) {
          if (!isSafeFillChar(pattern[specPos])) {
            innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
            return;
          }
          fillChar = pattern[specPos];
          alignChar = pattern[specPos + 1U];
          specPos += 2U;
        } else if (specPos < closePos && isAlignChar(pattern[specPos])) {
          alignChar = pattern[specPos];
          ++specPos;
        }

        if (specPos < closePos && pattern[specPos] >= '0' && pattern[specPos] <= '9') {
          if (pattern[specPos] == '0') {
            // 字符串占位符禁止零填充或零宽度（如 {:0}），统一返回 OFSN_ERR_INVALID_ARG。
            innerStatus = OFSN_ERR_INVALID_ARG;
            return;
          }
          bool widthOverflow = false;
          if (!parseUnsignedBounded(pattern, closePos, specPos, effectiveLimit, &widthVal, &widthOverflow)) {
            innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
            return;
          }
          if (widthOverflow || widthVal > effectiveLimit) {
            innerStatus = OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED;
            return;
          }
          hasWidth = true;
        }

        if (specPos < closePos && pattern[specPos] == '.') {
          ++specPos;
          bool precOverflow = false;
          if (!parseUnsignedBounded(pattern, closePos, specPos, effectiveLimit, &precVal, &precOverflow)) {
            innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
            return;
          }
          if (precOverflow || precVal > effectiveLimit) {
            innerStatus = OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED;
            return;
          }
          hasPrec = true;
        }

        if (specPos < closePos && pattern[specPos] == 's') {
          ++specPos;
        }
        if (specPos != closePos) {
          innerStatus = OFSN_TEXT_UTILS_ERR_INVALID_FORMAT;
          return;
        }

        safeSpec.push_back(':');
        if (fillChar != '\0') safeSpec.push_back(fillChar);
        if (alignChar != '\0') safeSpec.push_back(alignChar);
        if (hasWidth) appendUint32(safeSpec, widthVal);
        if (hasPrec) {
          safeSpec.push_back('.');
          appendUint32(safeSpec, precVal);
        }
        safeSpec.push_back('s');
      }
      safeSpec.push_back('}');

      const std::size_t remaining = static_cast<std::size_t>(effectiveLimit) - outBuf.size();
      const auto& argText = argList[argIndex];
      std::size_t formattedSize = 0U;
      const auto fmtEx = ofsl::runtime::invokeWithExceptionStatus([&] {
        const auto formatted = fmt::format_to_n(
            std::back_inserter(outBuf),
            remaining,
            fmt::runtime(fmt::string_view(safeSpec.data(), safeSpec.size())),
            fmt::string_view(argText.data(), argText.size()));
        formattedSize = formatted.size;
      });
      if (fmtEx != OFSN_OK) {
        // 复用受控异常边界将 fmt::format_error 映射为 OFSN_ERR_INVALID_ARG，同时保留 OOM 状态。
        innerStatus = fmtEx == OFSN_ERR_RESOURCE_EXHAUSTED ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INVALID_ARG;
        return;
      }
      if (formattedSize > remaining || outBuf.size() > static_cast<std::size_t>(effectiveLimit)) {
        innerStatus = OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED;
        return;
      }

      pos = closePos + 1U;
    }

    const std::uint64_t totalLen = static_cast<std::uint64_t>(outBuf.size());
    *requiredLength = totalLen;
    if (output == nullptr && capacity == 0U) {
      innerStatus = OFSN_OK;
      return;
    }
    if (capacity < totalLen) {
      innerStatus = OFSN_ERR_BUFFER_TOO_SMALL;
      return;
    }
    if (totalLen != 0U) {
      std::memcpy(output, outBuf.data(), outBuf.size());
    }
    innerStatus = OFSN_OK;
  });

  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::text_utils

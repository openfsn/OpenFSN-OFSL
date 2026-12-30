// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// observability Stacktrace 脱敏截断与 W3C Trace Context Level 1 编解码实现（纯 C++ 无未授权 STL、零 stdout 输出）。
#include "observability_core.h"
#include "observability_internal.hpp"

#include "../../runtime/ofsn_security_limits.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

namespace ofsl::observability {
namespace {

struct ParsedStacktraceOptions final {
  bool hasMaxFrames = false;
  std::uint32_t maxFrames = static_cast<std::uint32_t>(OFSN_LIMIT_STACKTRACE_MAX_FRAMES_DEFAULT);
  bool redactAddresses = true;
  bool redactUserPaths = true;
  bool redactSecrets = true;
};

ofsn_status_t parseStacktraceOptionsJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedStacktraceOptions* const out) noexcept {
  *out = ParsedStacktraceOptions{};
  if (input == nullptr && inputLen == 0U) return OFSN_OK;
  if (inputLen == 0U) return OFSN_OK;
  if (input == nullptr || inputLen > detail::kMaxOptionsJsonBytes) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!ofsl::runtime::is_valid_utf8(input, len)) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }

  detail::StrictJsonCursor cur(input, len);
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  if (ch == 'n') {
    if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }
  if (!cur.consume('{')) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  cur.skipWs();
  if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  if (ch == '}') {
    cur.consume('}');
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }

  std::uint32_t seenMask = 0U;
  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen) || !cur.consume(':')) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    }
    if (std::strcmp(key, "maxFrames") == 0) {
      if ((seenMask & 1U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      seenMask |= 1U;
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      } else {
        if (!cur.parseUInt32(&out->maxFrames)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
        out->hasMaxFrames = true;
      }
    } else if (std::strcmp(key, "redactAddresses") == 0) {
      if ((seenMask & 2U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      seenMask |= 2U;
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      } else if (!cur.parseBool(&out->redactAddresses)) {
        return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      }
    } else if (std::strcmp(key, "redactUserPaths") == 0) {
      if ((seenMask & 4U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      seenMask |= 4U;
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      } else if (!cur.parseBool(&out->redactUserPaths)) {
        return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      }
    } else if (std::strcmp(key, "redactSecrets") == 0) {
      if ((seenMask & 8U) != 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      seenMask |= 8U;
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      } else if (!cur.parseBool(&out->redactSecrets)) {
        return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
      }
    } else {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    if (ch == ',') { cur.consume(','); continue; }
    if (ch == '}') { cur.consume('}'); break; }
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
  }
  cur.skipWs();
  return cur.atEnd() ? OFSN_OK : OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
}

inline constexpr std::size_t kMaxStacktraceFrameBytes = 4'096U;
inline constexpr std::size_t kMaxUserSegmentWithSpaceBytes = 128U;

bool isPathStopChar(const char c) noexcept {
  return c == '/' || c == '\\' || c == ' ' || c == '\t' || c == ':' || c == ')' || c == ']' || c == '"' || c == '\'';
}

bool isUncPathStopChar(const char c) noexcept {
  return c == ' ' || c == '\t' || c == ':' || c == ')' || c == ']' || c == '"' || c == '\''
      || c == ',' || c == ';' || c == '<' || c == '>';
}

bool isUserNameHardStopChar(const char c) noexcept {
  return c == '\r' || c == '\n' || c == '\t' || c == ':' || c == ')' || c == ']'
      || c == '(' || c == '[' || c == '"' || c == '\'' || c == ',' || c == ';' || c == '<' || c == '>';
}

// 解析用户名目录段：若后续存在路径分隔符（'\' 或 '/'），允许用户名内含单空格（如 "John Doe"）直至下一个分隔符；
// 否则回退到不含空格的紧凑段，避免误吞后续普通正文。
std::size_t scanUserSegmentEnd(const char* const src, const std::size_t len, const std::size_t userStart) noexcept {
  std::size_t probe = userStart;
  bool prevSpace = false;
  while (probe < len && (probe - userStart) < kMaxUserSegmentWithSpaceBytes) {
    const char c = src[probe];
    if (c == '\\' || c == '/') {
      if (probe > userStart && !prevSpace) return probe;
      break;
    }
    if (isUserNameHardStopChar(c)) break;
    if (c == ' ') {
      if (probe == userStart || prevSpace) break;
      prevSpace = true;
    } else {
      prevSpace = false;
    }
    ++probe;
  }
  std::size_t j = userStart;
  while (j < len && !isPathStopChar(src[j])) ++j;
  return j;
}

// 脱敏 Windows (C:\Users\<user>\)、UNC (\\<host>\<share>...) 与 POSIX (/home/<user>/, /Users/<user>/, /root/) 路径。
bool redactUserPathsInFrame(
    const char* const src,
    const std::size_t len,
    detail::TextBuffer& out,
    std::uint32_t* const outPathCount) noexcept {
  out.clear();
  std::size_t i = 0U;
  while (i < len) {
    // 匹配 UNC 路径：\\<host>\<share>[...] -> <unc-path>
    if (i + 2U < len && src[i] == '\\' && src[i + 1U] == '\\'
        && (i == 0U || (src[i - 1U] != '\\' && !detail::isAsciiAlnum(src[i - 1U])))) {
      std::size_t hostStart = i + 2U;
      std::size_t hostEnd = hostStart;
      while (hostEnd < len && src[hostEnd] != '\\' && src[hostEnd] != '/' && !isUncPathStopChar(src[hostEnd])) {
        ++hostEnd;
      }
      if (hostEnd > hostStart && hostEnd < len && src[hostEnd] == '\\') {
        std::size_t shareStart = hostEnd + 1U;
        std::size_t shareEnd = shareStart;
        while (shareEnd < len && src[shareEnd] != '\\' && src[shareEnd] != '/' && !isUncPathStopChar(src[shareEnd])) {
          ++shareEnd;
        }
        if (shareEnd > shareStart) {
          std::size_t uncEnd = shareEnd;
          while (uncEnd < len && !isUncPathStopChar(src[uncEnd])) ++uncEnd;
          if (!out.appendLit("<unc-path>")) return false;
          if (outPathCount != nullptr) ++(*outPathCount);
          i = uncEnd;
          continue;
        }
      }
    }

    // 匹配 Windows 路径：[A-Za-z]:\Users\<user> 或 [A-Za-z]:/Users/<user>（支持含单空格用户名直到下个分隔符）
    if (i + 8U < len && ((src[i] >= 'A' && src[i] <= 'Z') || (src[i] >= 'a' && src[i] <= 'z'))
        && src[i + 1U] == ':'
        && (src[i + 2U] == '\\' || src[i + 2U] == '/')
        && detail::equalsIgnoreCaseSlice(src, len, i + 3U, "users")
        && (src[i + 8U] == '\\' || src[i + 8U] == '/')) {
      const std::size_t userStart = i + 9U;
      const std::size_t j = scanUserSegmentEnd(src, len, userStart);
      if (j > userStart) {
        if (!out.appendLit("<user-home>")) return false;
        if (outPathCount != nullptr) ++(*outPathCount);
        i = j;
        continue;
      }
    }

    // 匹配 POSIX 路径：/home/<user> 或 /Users/<user> 或 /root/
    if (src[i] == '/' && (i == 0U || !detail::isAsciiAlnum(src[i - 1U]))) {
      if (detail::equalsIgnoreCaseSlice(src, len, i, "/home/")) {
        const std::size_t userStart = i + 6U;
        const std::size_t j = scanUserSegmentEnd(src, len, userStart);
        if (j > userStart) {
          if (!out.appendLit("<user-home>")) return false;
          if (outPathCount != nullptr) ++(*outPathCount);
          i = j;
          continue;
        }
      }
      if (detail::equalsIgnoreCaseSlice(src, len, i, "/users/")) {
        const std::size_t userStart = i + 7U;
        const std::size_t j = scanUserSegmentEnd(src, len, userStart);
        if (j > userStart) {
          if (!out.appendLit("<user-home>")) return false;
          if (outPathCount != nullptr) ++(*outPathCount);
          i = j;
          continue;
        }
      }
      if (detail::equalsIgnoreCaseSlice(src, len, i, "/root/")) {
        if (!out.appendLit("<user-home>/")) return false;
        if (outPathCount != nullptr) ++(*outPathCount);
        i += 6U;
        continue;
      }
    }

    if (!out.appendChar(src[i])) return false;
    ++i;
  }
  return true;
}

// 隐藏所有原始 ASLR 十六进制指针地址：0x[0-9a-fA-F]{6,16} -> <redacted-addr>。
bool redactAslrAddressesInFrame(
    const char* const src,
    const std::size_t len,
    detail::TextBuffer& out,
    std::uint32_t* const outAddrCount) noexcept {
  out.clear();
  std::size_t i = 0U;
  while (i < len) {
    if (i + 2U < len && src[i] == '0' && (src[i + 1U] == 'x' || src[i + 1U] == 'X')
        && (i == 0U || (!detail::isAsciiAlnum(src[i - 1U]) && src[i - 1U] != '_'))) {
      std::size_t j = i + 2U;
      while (j < len && detail::isAnyHexChar(src[j])) ++j;
      const std::size_t hexLen = j - (i + 2U);
      const bool boundaryAfter = (j >= len) || (!detail::isAsciiAlnum(src[j]) && src[j] != '_');
      if (hexLen >= 6U && hexLen <= 16U && boundaryAfter) {
        if (!out.appendLit("<redacted-addr>")) return false;
        if (outAddrCount != nullptr) ++(*outAddrCount);
        i = j;
        continue;
      }
    }
    if (!out.appendChar(src[i])) return false;
    ++i;
  }
  return true;
}

bool isNonZeroLowerHex(const char* const s, const std::size_t len) noexcept {
  bool anyNonZero = false;
  for (std::size_t i = 0U; i < len; ++i) {
    if (!detail::isLowerHexChar(s[i])) return false;
    if (s[i] != '0') anyNonZero = true;
  }
  return anyNonZero;
}

// 校验 W3C Trace Context Level 1 tracestate key（simple-key 或 tenant@system）。
bool isValidTraceStateKeyChar(const char c) noexcept {
  return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
      || c == '_' || c == '-' || c == '*' || c == '/';
}

bool isValidTraceStateKey(const char* const key, const std::size_t len) noexcept {
  if (key == nullptr || len == 0U || len > 256U) return false;
  std::size_t atPos = len;
  for (std::size_t i = 0U; i < len; ++i) {
    if (key[i] == '@') {
      if (atPos != len) return false;
      atPos = i;
    }
  }
  if (atPos == len) {
    // simple-key: lcalpha 0*255( lcalpha / DIGIT / "_" / "-" / "*" / "/" )
    if (!(key[0] >= 'a' && key[0] <= 'z')) return false;
    for (std::size_t i = 1U; i < len; ++i) {
      if (!isValidTraceStateKeyChar(key[i])) return false;
    }
    return true;
  }
  // multi-tenant-key: tenant-id(1..241, starts with lcalpha/DIGIT) "@" system-id(1..14, starts with lcalpha)
  const std::size_t tenantLen = atPos;
  const std::size_t systemLen = len - atPos - 1U;
  if (tenantLen == 0U || tenantLen > 241U || systemLen == 0U || systemLen > 14U) return false;
  if (!((key[0] >= 'a' && key[0] <= 'z') || (key[0] >= '0' && key[0] <= '9'))) return false;
  for (std::size_t i = 1U; i < tenantLen; ++i) {
    if (!isValidTraceStateKeyChar(key[i])) return false;
  }
  const char sys0 = key[atPos + 1U];
  if (!(sys0 >= 'a' && sys0 <= 'z')) return false;
  for (std::size_t i = atPos + 2U; i < len; ++i) {
    if (!isValidTraceStateKeyChar(key[i])) return false;
  }
  return true;
}

// 校验 W3C Trace Context Level 1 tracestate value（1..256 可打印非 ','/'=' 字符，末字节不得为空格）。
bool isValidTraceStateValue(const char* const val, const std::size_t len) noexcept {
  if (val == nullptr || len == 0U || len > 256U) return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(val[i]);
    if (c < 0x20U || c > 0x7EU || c == ',' || c == '=') return false;
  }
  if (val[len - 1U] == ' ') return false;
  return true;
}

struct TraceStateSlice final {
  const char* key = nullptr;
  std::size_t keyLen = 0U;
  const char* val = nullptr;
  std::size_t valLen = 0U;
};

}  // namespace

ofsn_status_t sanitizeStacktrace(
    const char* const raw_stacktrace,
    const std::uint64_t raw_stacktrace_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (raw_stacktrace == nullptr && raw_stacktrace_len != 0U) return OFSN_ERR_NULL_PTR;
  if (raw_stacktrace_len > detail::kMaxStacktraceInputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (raw_stacktrace_len > 0U
      && !ofsl::runtime::is_valid_utf8(
          reinterpret_cast<const std::uint8_t*>(raw_stacktrace),
          static_cast<std::size_t>(raw_stacktrace_len))) {
    return OFSN_ERR_INVALID_ARG;
  }

  ParsedStacktraceOptions parsed{};
  if (const ofsn_status_t optSt = parseStacktraceOptionsJson(options, options_len, &parsed);
      optSt != OFSN_OK) {
    return optSt;
  }
  if (parsed.hasMaxFrames) {
    if (parsed.maxFrames == 0U) return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS;
    if (static_cast<std::uint64_t>(parsed.maxFrames) > OFSN_LIMIT_STACKTRACE_MAX_FRAMES_HARD_MAX) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  const std::uint32_t frameLimit = parsed.maxFrames;

  detail::TextBuffer framesJson;
  if (!framesJson.appendChar('[')) return OFSN_ERR_RESOURCE_EXHAUSTED;

  detail::TextBuffer stageA;
  detail::TextBuffer stageB;
  detail::TextBuffer stageC;

  const std::size_t totalLen = static_cast<std::size_t>(raw_stacktrace_len);
  std::uint32_t totalFrames = 0U;
  std::uint32_t keptFrames = 0U;
  std::uint32_t addrCount = 0U;
  std::uint32_t pathCount = 0U;
  std::uint32_t secretCount = 0U;

  std::size_t pos = 0U;
  while (pos < totalLen) {
    const std::size_t lineStart = pos;
    while (pos < totalLen && raw_stacktrace[pos] != '\n' && raw_stacktrace[pos] != '\r') {
      ++pos;
    }
    const std::size_t lineEnd = pos;
    if (pos < totalLen && raw_stacktrace[pos] == '\r') ++pos;
    if (pos < totalLen && raw_stacktrace[pos] == '\n') ++pos;

    // 跳过全空白行。
    std::size_t s = lineStart;
    std::size_t e = lineEnd;
    while (s < e && (raw_stacktrace[s] == ' ' || raw_stacktrace[s] == '\t')) ++s;
    while (e > s && (raw_stacktrace[e - 1U] == ' ' || raw_stacktrace[e - 1U] == '\t')) --e;
    if (s >= e) continue;

    ++totalFrames;
    if (keptFrames >= frameLimit) continue;

    if (!detail::stripAnsiAndControls(raw_stacktrace + s, e - s, stageA)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    const char* curPtr = stageA.data();
    std::size_t curLen = stageA.size();

    if (parsed.redactUserPaths) {
      if (!redactUserPathsInFrame(curPtr, curLen, stageB, &pathCount)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      curPtr = stageB.data();
      curLen = stageB.size();
    }
    if (parsed.redactAddresses) {
      detail::TextBuffer& dst = (curPtr == stageB.data()) ? stageC : stageB;
      if (!redactAslrAddressesInFrame(curPtr, curLen, dst, &addrCount)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      curPtr = dst.data();
      curLen = dst.size();
    }
    if (parsed.redactSecrets) {
      detail::TextBuffer& dst = (curPtr == stageC.data()) ? stageA : stageC;
      if (!detail::redactSecretsInText(curPtr, curLen, dst, &secretCount)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      curPtr = dst.data();
      curLen = dst.size();
    }

    // 单帧硬顶 <= 4096 B，按 UTF-8 码点边界安全截断防超长帧 DoS 与非法 UTF-8。
    curLen = detail::utf8SafeTruncateLength(curPtr, curLen, kMaxStacktraceFrameBytes);

    if (keptFrames > 0U && !framesJson.appendChar(',')) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (!framesJson.appendJsonString(curPtr != nullptr ? curPtr : "", curLen)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    ++keptFrames;
  }

  if (!framesJson.appendChar(']')) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const std::uint32_t droppedFrames = (totalFrames > keptFrames) ? (totalFrames - keptFrames) : 0U;
  const bool truncated = (droppedFrames > 0U);

  detail::TextBuffer json;
  const bool ok = json.appendLit("{\"droppedFrames\":")
      && json.appendUInt32(droppedFrames)
      && json.appendLit(",\"frames\":")
      && json.append(framesJson.data(), framesJson.size())
      && json.appendLit(",\"redactedAddressCount\":")
      && json.appendUInt32(addrCount)
      && json.appendLit(",\"redactedPathCount\":")
      && json.appendUInt32(pathCount)
      && json.appendLit(",\"redactedSecretCount\":")
      && json.appendUInt32(secretCount)
      && json.appendLit(",\"totalFrames\":")
      && json.appendUInt32(totalFrames)
      && json.appendLit(",\"truncated\":")
      && json.appendBool(truncated)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return detail::writeBufferOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t parseTraceParent(
    const char* const header,
    const std::uint64_t header_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (header == nullptr && header_len != 0U) return OFSN_ERR_NULL_PTR;

  // W3C Trace Context Level 1：00-<32 lower hex>-<16 lower hex>-<2 lower hex>，严格 55 字节。
  if (header_len != 55U || header == nullptr) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }
  if (header[2] != '-' || header[35] != '-' || header[52] != '-') {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }
  // 仅接受版本 "00"，显式拒止 "ff" 与其他未定义版本。
  if (header[0] != '0' || header[1] != '0') {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }
  const char* const traceId = header + 3;
  const char* const parentId = header + 36;
  const char* const traceFlags = header + 53;
  if (!isNonZeroLowerHex(traceId, 32U) || !isNonZeroLowerHex(parentId, 16U)) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }
  if (!detail::isLowerHexChar(traceFlags[0]) || !detail::isLowerHexChar(traceFlags[1])) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }

  const int hi = detail::hexNibble(traceFlags[0]);
  const int lo = detail::hexNibble(traceFlags[1]);
  const std::uint8_t flagsByte = static_cast<std::uint8_t>((hi << 4) | lo);
  const bool sampled = (flagsByte & 0x01U) != 0U;

  detail::TextBuffer json;
  const bool ok = json.appendLit("{\"parentId\":")
      && json.appendJsonString(parentId, 16U)
      && json.appendLit(",\"sampled\":")
      && json.appendBool(sampled)
      && json.appendLit(",\"traceFlags\":")
      && json.appendJsonString(traceFlags, 2U)
      && json.appendLit(",\"traceId\":")
      && json.appendJsonString(traceId, 32U)
      && json.appendLit(",\"version\":\"00\"}");
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return detail::writeBufferOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t formatTraceParent(
    const char* const trace_id,
    const std::uint64_t trace_id_len,
    const char* const parent_id,
    const std::uint64_t parent_id_len,
    const std::int32_t sampled,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (trace_id == nullptr && trace_id_len != 0U) return OFSN_ERR_NULL_PTR;
  if (parent_id == nullptr && parent_id_len != 0U) return OFSN_ERR_NULL_PTR;
  if (trace_id == nullptr || trace_id_len != 32U || !isNonZeroLowerHex(trace_id, 32U)) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }
  if (parent_id == nullptr || parent_id_len != 16U || !isNonZeroLowerHex(parent_id, 16U)) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }

  char formatted[55]{};
  formatted[0] = '0';
  formatted[1] = '0';
  formatted[2] = '-';
  std::memcpy(formatted + 3, trace_id, 32U);
  formatted[35] = '-';
  std::memcpy(formatted + 36, parent_id, 16U);
  formatted[52] = '-';
  formatted[53] = '0';
  formatted[54] = (sampled != 0) ? '1' : '0';
  return detail::writeOutputBytes(formatted, sizeof(formatted), out_buf, out_cap, out_len);
}

ofsn_status_t sanitizeTraceState(
    const char* const header,
    const std::uint64_t header_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (header == nullptr && header_len != 0U) return OFSN_ERR_NULL_PTR;
  if (header_len > detail::kMaxTraceStateBytes) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }

  const std::size_t len = static_cast<std::size_t>(header_len);
  // 严格拒绝 CRLF、ANSI ESC 与全部控制字符注入（仅允许 HTTP OWS 空格/制表符与可见 ASCII）。
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(header[i]);
    if (c == '\r' || c == '\n' || c == 0x1BU || (c < 0x20U && c != '\t') || c >= 0x7FU) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
    }
  }

  TraceStateSlice kept[detail::kMaxTraceStateMembers]{};
  std::size_t keptCount = 0U;
  std::size_t seenTotalMembers = 0U;
  std::uint32_t droppedCount = 0U;

  // 记录已出现过的合法 key（含被脱敏丢弃的 key）以拒绝重复键。
  struct SeenKey final {
    const char* ptr = nullptr;
    std::size_t len = 0U;
  };
  SeenKey seenKeys[detail::kMaxTraceStateMembers]{};
  std::size_t seenKeyCount = 0U;

  std::size_t pos = 0U;
  while (pos < len) {
    const std::size_t partStart = pos;
    while (pos < len && header[pos] != ',') ++pos;
    std::size_t s = partStart;
    std::size_t e = pos;
    if (pos < len && header[pos] == ',') ++pos;

    while (s < e && (header[s] == ' ' || header[s] == '\t')) ++s;
    while (e > s && (header[e - 1U] == ' ' || header[e - 1U] == '\t')) --e;
    if (s >= e) continue;

    ++seenTotalMembers;
    if (seenTotalMembers > detail::kMaxTraceStateMembers) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
    }

    std::size_t eqPos = e;
    for (std::size_t k = s; k < e; ++k) {
      if (header[k] == '=') { eqPos = k; break; }
    }
    if (eqPos == e) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
    }

    const char* const keyPtr = header + s;
    const std::size_t keyLen = eqPos - s;
    const char* const valPtr = header + eqPos + 1U;
    const std::size_t valLen = e - (eqPos + 1U);

    if (!isValidTraceStateKey(keyPtr, keyLen) || !isValidTraceStateValue(valPtr, valLen)) {
      return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
    }

    for (std::size_t k = 0U; k < seenKeyCount; ++k) {
      if (seenKeys[k].len == keyLen && std::memcmp(seenKeys[k].ptr, keyPtr, keyLen) == 0) {
        return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
      }
    }
    seenKeys[seenKeyCount++] = SeenKey{keyPtr, keyLen};

    // 命中敏感凭据键或值时剔除该成员并计入 droppedCount，防凭据透传至下游链路。
    if (detail::containsSensitiveKeyword(keyPtr, keyLen)
        || detail::containsSensitiveKeyword(valPtr, valLen)) {
      ++droppedCount;
      continue;
    }

    kept[keptCount++] = TraceStateSlice{keyPtr, keyLen, valPtr, valLen};
  }

  detail::TextBuffer rebuiltHeader;
  for (std::size_t i = 0U; i < keptCount; ++i) {
    if (i > 0U && !rebuiltHeader.appendChar(',')) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (!rebuiltHeader.append(kept[i].key, kept[i].keyLen)
        || !rebuiltHeader.appendChar('=')
        || !rebuiltHeader.append(kept[i].val, kept[i].valLen)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  if (rebuiltHeader.size() > detail::kMaxTraceStateBytes) {
    return OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER;
  }

  detail::TextBuffer json;
  bool ok = json.appendLit("{\"droppedCount\":")
      && json.appendUInt32(droppedCount)
      && json.appendLit(",\"entries\":[");
  for (std::size_t i = 0U; i < keptCount && ok; ++i) {
    if (i > 0U) ok = json.appendChar(',');
    ok = ok && json.appendLit("{\"key\":")
        && json.appendJsonString(kept[i].key, kept[i].keyLen)
        && json.appendLit(",\"value\":")
        && json.appendJsonString(kept[i].val, kept[i].valLen)
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"header\":")
      && json.appendJsonString(rebuiltHeader.data() != nullptr ? rebuiltHeader.data() : "", rebuiltHeader.size())
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return detail::writeBufferOutput(json, out_buf, out_cap, out_len);
}

}  // namespace ofsl::observability

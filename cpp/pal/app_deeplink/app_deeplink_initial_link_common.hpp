// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// 启动深链 URI 安全校验、危险 Scheme 拦截、凭据剥离与 Canonical JSON 编码共享实现（零未授权 STL、零异常）。
#ifndef OFSL_PAL_APP_DEEPLINK_INITIAL_LINK_COMMON_HPP
#define OFSL_PAL_APP_DEEPLINK_INITIAL_LINK_COMMON_HPP

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

#include "ofsn_status.h"
#include "ofsn_utf8.h"

namespace ofsl::pal::app_deeplink::detail {

inline constexpr std::uint64_t kMaxInitialLinkUriBytes = 65536ULL;
inline constexpr std::size_t kMaxInitialLinkSchemeLen = 64U;
inline constexpr std::size_t kMaxInitialLinkHostLen = 255U;

inline constexpr char kEmptyInitialLinkJson[] =
    "{\"host\":null,\"path\":null,\"present\":false,\"redactedUri\":null,\"scheme\":null}";

// 与 app_deeplink_core.cpp 保持完全一致的 19 项危险协议强制黑名单，永不放行。
inline constexpr const char* kForbiddenInitialSchemes[] = {
    "javascript", "vbscript",   "data",       "file",        "blob",
    "about",      "ms-msdt",    "ms-officecmd", "search-ms", "shell",
    "cmd",        "powershell", "ms-cxh",     "jscript",     "livescript",
    "mocha",      "jar",        "view-source", "filesystem",
};

inline char asciiLower(char c) noexcept {
  return (c >= 'A' && c <= 'Z') ? static_cast<char>(c + ('a' - 'A')) : c;
}

inline int hexDigitVal(char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline bool isForbiddenScheme(const char* lowerScheme, std::size_t len) noexcept {
  for (const char* item : kForbiddenInitialSchemes) {
    const std::size_t itemLen = std::strlen(item);
    if (len == itemLen && std::memcmp(lowerScheme, item, len) == 0) return true;
  }
  return false;
}

inline bool isValidInitialScheme(const char* s, std::size_t len) noexcept {
  // 要求 scheme 长度 >= 2，彻底排除 Windows 单字母盘符误判。
  if (s == nullptr || len < 2U || len > kMaxInitialLinkSchemeLen) return false;
  const char first = asciiLower(s[0]);
  if (first < 'a' || first > 'z') return false;
  for (std::size_t i = 1U; i < len; ++i) {
    const char c = asciiLower(s[i]);
    const bool ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
                    c == '+' || c == '-' || c == '.';
    if (!ok) return false;
  }
  return true;
}

inline bool parsePortStrict(const char* p, std::size_t len) noexcept {
  if (p == nullptr || len == 0U || len > 5U) return false;
  std::uint32_t v = 0U;
  for (std::size_t i = 0U; i < len; ++i) {
    if (p[i] < '0' || p[i] > '9') return false;
    v = v * 10U + static_cast<std::uint32_t>(p[i] - '0');
  }
  return v >= 1U && v <= 65535U;
}

inline bool isSafeHostChars(const char* h, std::size_t len) noexcept {
  if (h == nullptr || len == 0U || len > kMaxInitialLinkHostLen) return false;
  if (h[0] == '-' || h[len - 1U] == '-' || h[0] == '.') return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const char c = h[i];
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_';
    if (!ok) return false;
  }
  return true;
}

inline bool isSafeIpv6Inner(const char* h, std::size_t len) noexcept {
  if (h == nullptr || len < 2U || len > 64U) return false;
  bool hasColon = false;
  for (std::size_t i = 0U; i < len; ++i) {
    const char c = h[i];
    const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') ||
                    (c >= 'A' && c <= 'F') || c == ':' || c == '.';
    if (!ok) return false;
    if (c == ':') hasColon = true;
  }
  return hasColon;
}

inline ofsn_status_t copyJsonOut(
    const char* data,
    std::size_t len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

inline ofsn_status_t encodeEmptyInitialLinkJson(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  return copyJsonOut(
      kEmptyInitialLinkJson, sizeof(kEmptyInitialLinkJson) - 1U, out_buf, out_cap, out_len);
}

struct JsonWriter final {
  char* buf = nullptr;
  std::size_t cap = 0U;
  std::size_t pos = 0U;
  bool overflow = false;

  void putChar(char c) noexcept {
    if (overflow || pos >= cap) {
      overflow = true;
      return;
    }
    buf[pos++] = c;
  }

  void putRaw(const char* s, std::size_t len) noexcept {
    if (overflow || len > cap - pos) {
      overflow = true;
      return;
    }
    if (len > 0U) {
      std::memcpy(buf + pos, s, len);
      pos += len;
    }
  }

  void putLiteral(const char* lit) noexcept {
    putRaw(lit, std::strlen(lit));
  }

  void putJsonString(const char* s, std::size_t len) noexcept {
    putChar('"');
    for (std::size_t i = 0U; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(s[i]);
      if (c == '"' || c == '\\') {
        putChar('\\');
        putChar(static_cast<char>(c));
      } else if (c < 0x20U) {
        static constexpr char kHex[] = "0123456789abcdef";
        char esc[6] = {'\\', 'u', '0', '0', kHex[(c >> 4U) & 0xFU], kHex[c & 0xFU]};
        putRaw(esc, 6U);
      } else {
        putChar(static_cast<char>(c));
      }
    }
    putChar('"');
  }
};

// 校验候选参数是否为合法且安全的启动深链（<scheme>://<authority>...）：
// - 命中合法深链时剥离 user:pass@ 并编码 Canonical JSON 写入输出缓冲，将结果状态存入 *out_status 并返回 true；
// - 非深链参数或被安全策略/黑名单拦截时返回 false，供调用方继续扫描后续启动参数。
inline bool tryEncodeInitialLinkCandidateJson(
    const char* raw_uri,
    std::size_t raw_uri_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len,
    ofsn_status_t* out_status) noexcept {
  if (out_status == nullptr) return false;
  if (raw_uri == nullptr || raw_uri_len == 0U ||
      static_cast<std::uint64_t>(raw_uri_len) > kMaxInitialLinkUriBytes) {
    return false;
  }

  if (!ofsl::runtime::is_valid_utf8(
          reinterpret_cast<const std::uint8_t*>(raw_uri), static_cast<std::uint64_t>(raw_uri_len))) {
    return false;
  }

  // 与 Core 对齐：严格拦截 C0/C1/BiDi 控制字符、危险元字符及编码后的控制字符。
  for (std::size_t i = 0U; i < raw_uri_len; ++i) {
    const unsigned char c = static_cast<unsigned char>(raw_uri[i]);
    if (c < 0x20U || c == 0x7FU || c == '"' || c == '\\' || c == '<' || c == '>' || c == '`') {
      return false;
    }
    if (c == 0xC2U && i + 1U < raw_uri_len) {
      const unsigned char b1 = static_cast<unsigned char>(raw_uri[i + 1U]);
      if (b1 >= 0x80U && b1 <= 0x9FU) return false;
    }
    if (c == 0xE2U && i + 2U < raw_uri_len) {
      const unsigned char b1 = static_cast<unsigned char>(raw_uri[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(raw_uri[i + 2U]);
      if ((b1 == 0x80U && b2 >= 0xAAU && b2 <= 0xAEU) ||
          (b1 == 0x81U && b2 >= 0xA6U && b2 <= 0xA9U)) {
        return false;
      }
    }
    if (c == '%') {
      if (i + 2U >= raw_uri_len) return false;
      const int hi = hexDigitVal(raw_uri[i + 1U]);
      const int lo = hexDigitVal(raw_uri[i + 2U]);
      if (hi < 0 || lo < 0) return false;
      const unsigned char dec = static_cast<unsigned char>((hi << 4) | lo);
      if (dec < 0x20U || dec == 0x7FU) return false;
    }
  }

  std::size_t start = 0U;
  while (start < raw_uri_len && raw_uri[start] == ' ') ++start;
  std::size_t end = raw_uri_len;
  while (end > start && raw_uri[end - 1U] == ' ') --end;
  if (start >= end) return false;

  const char* uri = raw_uri + start;
  const std::size_t uLen = end - start;
  for (std::size_t i = 0U; i < uLen; ++i) {
    if (uri[i] == ' ') return false;
  }

  std::size_t colon = 0U;
  while (colon < uLen && uri[colon] != ':') ++colon;
  if (colon >= uLen || !isValidInitialScheme(uri, colon)) return false;

  char lowerScheme[kMaxInitialLinkSchemeLen + 1U]{};
  for (std::size_t i = 0U; i < colon; ++i) lowerScheme[i] = asciiLower(uri[i]);
  lowerScheme[colon] = '\0';
  if (isForbiddenScheme(lowerScheme, colon)) return false;

  // 初始启动深链必须采用 <scheme>://<authority>... 形式，避免普通命令行参数或盘符误识别。
  if (colon + 3U >= uLen || uri[colon + 1U] != '/' || uri[colon + 2U] != '/') return false;

  const std::size_t authStart = colon + 3U;
  std::size_t authEnd = authStart;
  while (authEnd < uLen && uri[authEnd] != '/' && uri[authEnd] != '?' && uri[authEnd] != '#') {
    ++authEnd;
  }
  if (authEnd <= authStart) return false;

  // 强制剥离 authority 中的任何 user:pass@ 凭据段（定位最后一个 '@'）。
  std::size_t hpStart = authStart;
  for (std::size_t i = authStart; i < authEnd; ++i) {
    if (uri[i] == '@') hpStart = i + 1U;
  }
  if (hpStart >= authEnd) return false;

  const char* hp = uri + hpStart;
  const std::size_t hpLen = authEnd - hpStart;
  for (std::size_t i = 0U; i < hpLen; ++i) {
    if (hp[i] == '@' || hp[i] == '%') return false;
  }

  char lowerHost[kMaxInitialLinkHostLen + 1U]{};
  std::size_t hostLen = 0U;
  if (hp[0] == '[') {
    std::size_t rb = 1U;
    while (rb < hpLen && hp[rb] != ']') ++rb;
    if (rb >= hpLen || !isSafeIpv6Inner(hp + 1U, rb - 1U)) return false;
    hostLen = rb - 1U;
    for (std::size_t i = 0U; i < hostLen; ++i) lowerHost[i] = asciiLower(hp[1U + i]);
    lowerHost[hostLen] = '\0';
    if (rb + 1U < hpLen) {
      if (hp[rb + 1U] != ':' || !parsePortStrict(hp + rb + 2U, hpLen - rb - 2U)) return false;
    }
  } else {
    std::size_t cPos = hpLen;
    for (std::size_t i = 0U; i < hpLen; ++i) {
      if (hp[i] == ':') {
        if (cPos != hpLen) return false;
        cPos = i;
      }
    }
    if (!isSafeHostChars(hp, cPos)) return false;
    hostLen = cPos;
    for (std::size_t i = 0U; i < hostLen; ++i) lowerHost[i] = asciiLower(hp[i]);
    lowerHost[hostLen] = '\0';
    if (cPos < hpLen && !parsePortStrict(hp + cPos + 1U, hpLen - cPos - 1U)) return false;
  }

  const std::size_t pathStart = authEnd;
  std::size_t pathEnd = pathStart;
  while (pathEnd < uLen && uri[pathEnd] != '?' && uri[pathEnd] != '#') ++pathEnd;
  const std::size_t pathLen = pathEnd - pathStart;
  const std::size_t tailLen = uLen - pathStart;

  // 计算保守上界：Canonical JSON 固定框架 + host + path + redactedUri + scheme（最坏转义系数 2）。
  const std::size_t neededCap = 256U + (hostLen + colon + pathLen + colon + 3U + hpLen + tailLen) * 2U;
  char stackBuf[4096]{};
  char* heapBuf = nullptr;
  char* workBuf = stackBuf;
  std::size_t workCap = sizeof(stackBuf);
  if (neededCap > sizeof(stackBuf)) {
    heapBuf = new (std::nothrow) char[neededCap];
    if (heapBuf == nullptr) {
      if (out_len != nullptr) *out_len = 0ULL;
      *out_status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return true;
    }
    workBuf = heapBuf;
    workCap = neededCap;
  }

  JsonWriter w{workBuf, workCap, 0U, false};
  w.putLiteral("{\"host\":");
  w.putJsonString(lowerHost, hostLen);
  w.putLiteral(",\"path\":");
  if (pathLen > 0U) {
    w.putJsonString(uri + pathStart, pathLen);
  } else {
    w.putLiteral("null");
  }
  w.putLiteral(",\"present\":true,\"redactedUri\":\"");
  // 重建已剥离 user:pass@ 的规范化 redactedUri（scheme 与 host[:port] 统一小写）。
  w.putRaw(lowerScheme, colon);
  w.putRaw("://", 3U);
  for (std::size_t i = 0U; i < hpLen; ++i) w.putChar(asciiLower(hp[i]));
  for (std::size_t i = 0U; i < tailLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(uri[pathStart + i]);
    if (c == '"' || c == '\\') {
      w.putChar('\\');
      w.putChar(static_cast<char>(c));
    } else {
      w.putChar(static_cast<char>(c));
    }
  }
  w.putLiteral("\",\"scheme\":");
  w.putJsonString(lowerScheme, colon);
  w.putChar('}');

  if (w.overflow) {
    delete[] heapBuf;
    if (out_len != nullptr) *out_len = 0ULL;
    *out_status = OFSN_ERR_RESOURCE_EXHAUSTED;
    return true;
  }

  *out_status = copyJsonOut(workBuf, w.pos, out_buf, out_cap, out_len);
  delete[] heapBuf;
  return true;
}

}  // namespace ofsl::pal::app_deeplink::detail

#endif  // OFSL_PAL_APP_DEEPLINK_INITIAL_LINK_COMMON_HPP

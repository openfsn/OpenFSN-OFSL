// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_connectivity 代理 URI 凭据强制剥离（SEC-05/SEC-35）、目标 URL 强校验与 NO_PROXY CIDR/通配匹配（零未授权 STL、零异常）。
#ifndef OFSL_PAL_APP_CONNECTIVITY_PROXY_SANITIZE_HPP
#define OFSL_PAL_APP_CONNECTIVITY_PROXY_SANITIZE_HPP

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "ofsn_app_connectivity.h"
#include "ofsn_status.h"
#include "ofsn_utf8.h"

namespace ofsl::pal::app_connectivity {

inline constexpr std::size_t kMaxTargetUrlBytes = 4096U;
inline constexpr std::size_t kMaxProxyHostBytes = 255U;

struct ParsedTargetUrl final {
  char scheme[8]{};
  std::size_t schemeLen = 0U;
  char host[256]{};
  std::size_t hostLen = 0U;
  std::uint32_t port = 0U;
  bool isSecure = false;
};

namespace detail {

inline char asciiLower(char c) noexcept {
  return (c >= 'A' && c <= 'Z') ? static_cast<char>(c + ('a' - 'A')) : c;
}

inline int hexDigitVal(char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline bool asciiEqCI(const char* a, std::size_t aLen, const char* b, std::size_t bLen) noexcept {
  if (aLen != bLen) return false;
  for (std::size_t i = 0U; i < aLen; ++i) {
    if (asciiLower(a[i]) != asciiLower(b[i])) return false;
  }
  return true;
}

inline bool parsePortStrict(const char* p, std::size_t len, std::uint32_t* outPort) noexcept {
  if (p == nullptr || len == 0U || len > 5U || outPort == nullptr) return false;
  std::uint32_t v = 0U;
  for (std::size_t i = 0U; i < len; ++i) {
    if (p[i] < '0' || p[i] > '9') return false;
    v = v * 10U + static_cast<std::uint32_t>(p[i] - '0');
  }
  if (v == 0U || v > 65535U) return false;
  *outPort = v;
  return true;
}

inline bool isSafeDomainOrIpv4(const char* host, std::size_t len) noexcept {
  if (host == nullptr || len == 0U || len > kMaxProxyHostBytes) return false;
  if (host[0] == '-' || host[len - 1U] == '-' || host[0] == '.') return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const char c = host[i];
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '.' || c == '-';
    if (!ok) return false;
  }
  return true;
}

inline bool isSafeIpv6Inner(const char* host, std::size_t len) noexcept {
  if (host == nullptr || len < 2U || len > 64U) return false;
  bool hasColon = false;
  for (std::size_t i = 0U; i < len; ++i) {
    const char c = host[i];
    const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') ||
                    (c >= 'A' && c <= 'F') || c == ':' || c == '.';
    if (!ok) return false;
    if (c == ':') hasColon = true;
  }
  return hasColon;
}

inline bool parseIpv4(const char* s, std::size_t len, std::uint32_t* outIp) noexcept {
  if (s == nullptr || len < 7U || len > 15U || outIp == nullptr) return false;
  std::uint32_t parts[4]{};
  std::size_t idx = 0U;
  std::size_t pos = 0U;
  while (idx < 4U) {
    if (pos >= len) return false;
    std::size_t start = pos;
    std::uint32_t val = 0U;
    while (pos < len && s[pos] != '.') {
      if (s[pos] < '0' || s[pos] > '9') return false;
      val = val * 10U + static_cast<std::uint32_t>(s[pos] - '0');
      if (val > 255U) return false;
      ++pos;
    }
    if (pos == start || (pos - start > 1U && s[start] == '0')) return false;
    parts[idx++] = val;
    if (idx < 4U) {
      if (pos >= len || s[pos] != '.') return false;
      ++pos;
    }
  }
  if (pos != len) return false;
  *outIp = (parts[0] << 24U) | (parts[1] << 16U) | (parts[2] << 8U) | parts[3];
  return true;
}

inline bool matchCidrIpv4(const char* rule, std::size_t ruleLen, const char* host, std::size_t hostLen) noexcept {
  const char* slash = nullptr;
  for (std::size_t i = 0U; i < ruleLen; ++i) {
    if (rule[i] == '/') { slash = rule + i; break; }
  }
  if (slash == nullptr) return false;
  const std::size_t ipLen = static_cast<std::size_t>(slash - rule);
  const char* prefixStr = slash + 1U;
  const std::size_t prefixLen = ruleLen - ipLen - 1U;
  if (prefixLen == 0U || prefixLen > 2U) return false;
  std::uint32_t prefixBits = 0U;
  for (std::size_t i = 0U; i < prefixLen; ++i) {
    if (prefixStr[i] < '0' || prefixStr[i] > '9') return false;
    prefixBits = prefixBits * 10U + static_cast<std::uint32_t>(prefixStr[i] - '0');
  }
  if (prefixBits > 32U) return false;
  std::uint32_t netIp = 0U;
  std::uint32_t hostIp = 0U;
  if (!parseIpv4(rule, ipLen, &netIp) || !parseIpv4(host, hostLen, &hostIp)) return false;
  if (prefixBits == 0U) return true;
  const std::uint32_t mask = 0xFFFFFFFFU << (32U - prefixBits);
  return (netIp & mask) == (hostIp & mask);
}

inline bool hasControlOrBadPercent(const char* s, std::size_t len) noexcept {
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    if (c <= 0x20U || c == 0x7FU || c == '"' || c == '\\' || c == '<' || c == '>' || c == '`') {
      return true;
    }
    if (c == 0xC2U && i + 1U < len) {
      const unsigned char b1 = static_cast<unsigned char>(s[i + 1U]);
      if (b1 >= 0x80U && b1 <= 0x9FU) return true;
    }
    if (c == '%') {
      if (i + 2U >= len) return true;
      const int hi = hexDigitVal(s[i + 1U]);
      const int lo = hexDigitVal(s[i + 2U]);
      if (hi < 0 || lo < 0) return true;
      const unsigned char decoded = static_cast<unsigned char>((hi << 4) | lo);
      if (decoded < 0x20U || decoded == 0x7FU) return true;
    }
  }
  return false;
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

}  // namespace detail

inline ofsn_status_t validate_and_parse_target_url(
    const char* raw_url,
    std::uint64_t raw_url_len,
    ParsedTargetUrl* out) noexcept {
  if (out == nullptr || (raw_url == nullptr && raw_url_len != 0ULL)) return OFSN_ERR_NULL_PTR;
  *out = ParsedTargetUrl{};
  if (raw_url_len == 0ULL || raw_url_len > kMaxTargetUrlBytes) {
    return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
  }
  const auto len = static_cast<std::size_t>(raw_url_len);
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(raw_url), len)) {
    return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
  }
  if (detail::hasControlOrBadPercent(raw_url, len)) {
    return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
  }

  std::size_t sep = 0U;
  while (sep + 2U < len && !(raw_url[sep] == ':' && raw_url[sep + 1U] == '/' && raw_url[sep + 2U] == '/')) {
    ++sep;
  }
  if (sep == 0U || sep + 3U >= len || sep >= sizeof(out->scheme)) {
    return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
  }
  for (std::size_t i = 0U; i < sep; ++i) {
    out->scheme[i] = detail::asciiLower(raw_url[i]);
  }
  out->scheme[sep] = '\0';
  out->schemeLen = sep;

  if (std::strcmp(out->scheme, "https") == 0) {
    out->port = 443U;
    out->isSecure = true;
  } else if (std::strcmp(out->scheme, "http") == 0) {
    out->port = 80U;
    out->isSecure = false;
  } else if (std::strcmp(out->scheme, "wss") == 0) {
    out->port = 443U;
    out->isSecure = true;
  } else if (std::strcmp(out->scheme, "ws") == 0) {
    out->port = 80U;
    out->isSecure = false;
  } else {
    return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
  }

  const std::size_t authStart = sep + 3U;
  std::size_t authEnd = authStart;
  while (authEnd < len && raw_url[authEnd] != '/' && raw_url[authEnd] != '?' && raw_url[authEnd] != '#') {
    ++authEnd;
  }
  if (authEnd <= authStart) return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;

  // 若目标 URL 含 userinfo，只取最后一个 @ 后的 host:port 用于 NO_PROXY 判定，绝不输出凭据。
  std::size_t hostStart = authStart;
  for (std::size_t i = authStart; i < authEnd; ++i) {
    if (raw_url[i] == '@') hostStart = i + 1U;
  }
  if (hostStart >= authEnd) return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;

  const char* hp = raw_url + hostStart;
  const std::size_t hpLen = authEnd - hostStart;
  if (hp[0] == '[') {
    std::size_t closeBracket = 1U;
    while (closeBracket < hpLen && hp[closeBracket] != ']') ++closeBracket;
    if (closeBracket >= hpLen || !detail::isSafeIpv6Inner(hp + 1U, closeBracket - 1U)) {
      return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
    }
    const std::size_t hLen = closeBracket - 1U;
    for (std::size_t i = 0U; i < hLen; ++i) out->host[i] = detail::asciiLower(hp[1U + i]);
    out->host[hLen] = '\0';
    out->hostLen = hLen;
    if (closeBracket + 1U < hpLen) {
      if (hp[closeBracket + 1U] != ':') return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
      if (!detail::parsePortStrict(hp + closeBracket + 2U, hpLen - closeBracket - 2U, &out->port)) {
        return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
      }
    }
  } else {
    std::size_t colonPos = hpLen;
    for (std::size_t i = 0U; i < hpLen; ++i) {
      if (hp[i] == ':') {
        if (colonPos != hpLen) return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
        colonPos = i;
      }
    }
    if (!detail::isSafeDomainOrIpv4(hp, colonPos)) {
      return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
    }
    for (std::size_t i = 0U; i < colonPos; ++i) out->host[i] = detail::asciiLower(hp[i]);
    out->host[colonPos] = '\0';
    out->hostLen = colonPos;
    if (colonPos < hpLen) {
      if (!detail::parsePortStrict(hp + colonPos + 1U, hpLen - colonPos - 1U, &out->port)) {
        return OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL;
      }
    }
  }
  return OFSN_OK;
}

inline bool matches_no_proxy_list(
    const char* bypassList,
    const char* targetHost,
    std::size_t targetHostLen,
    std::uint32_t targetPort) noexcept {
  if (bypassList == nullptr || bypassList[0] == '\0' || targetHost == nullptr || targetHostLen == 0U) {
    return false;
  }
  const std::size_t listLen = std::strlen(bypassList);
  std::size_t pos = 0U;
  while (pos < listLen) {
    while (pos < listLen && (bypassList[pos] == ',' || bypassList[pos] == ';' ||
                             bypassList[pos] == ' ' || bypassList[pos] == '\t')) {
      ++pos;
    }
    if (pos >= listLen) break;
    std::size_t end = pos;
    while (end < listLen && bypassList[end] != ',' && bypassList[end] != ';' &&
           bypassList[end] != ' ' && bypassList[end] != '\t') {
      ++end;
    }
    const char* token = bypassList + pos;
    const std::size_t tokLen = end - pos;
    pos = end;
    if (tokLen == 0U) continue;

    if (tokLen == 1U && token[0] == '*') return true;
    if (detail::asciiEqCI(token, tokLen, "<local>", 7U)) {
      bool hasDot = false;
      for (std::size_t i = 0U; i < targetHostLen; ++i) {
        if (targetHost[i] == '.') { hasDot = true; break; }
      }
      if (!hasDot || detail::asciiEqCI(targetHost, targetHostLen, "localhost", 9U) ||
          detail::asciiEqCI(targetHost, targetHostLen, "127.0.0.1", 9U) ||
          detail::asciiEqCI(targetHost, targetHostLen, "::1", 3U)) {
        return true;
      }
      continue;
    }
    if (detail::matchCidrIpv4(token, tokLen, targetHost, targetHostLen)) return true;

    // 处理前缀/后缀通配符（例如 *.corp.local 或 127.*）。
    if (tokLen >= 2U && token[tokLen - 1U] == '*') {
      const std::size_t prefLen = tokLen - 1U;
      if (targetHostLen >= prefLen && detail::asciiEqCI(targetHost, prefLen, token, prefLen)) {
        return true;
      }
      continue;
    }

    const char* pat = token;
    std::size_t patLen = tokLen;
    if (patLen >= 2U && pat[0] == '*' && pat[1] == '.') {
      pat += 1U;
      patLen -= 1U;
    }

    // 剥离 IPv6 方括号与可选 :port 限定（支持 [::1]、[::1]:8080、裸 ::1 及 host:port）。
    std::uint32_t rulePort = 0U;
    bool hasRulePort = false;
    bool isIpv6Pattern = false;
    if (patLen >= 2U && pat[0] == '[') {
      std::size_t rb = 1U;
      while (rb < patLen && pat[rb] != ']') ++rb;
      if (rb >= patLen || rb <= 1U) continue;
      if (rb + 1U < patLen) {
        if (pat[rb + 1U] != ':' ||
            !detail::parsePortStrict(pat + rb + 2U, patLen - rb - 2U, &rulePort)) {
          continue;
        }
        hasRulePort = true;
      }
      pat += 1U;
      patLen = rb - 1U;
      if (!detail::isSafeIpv6Inner(pat, patLen)) continue;
      isIpv6Pattern = true;
    } else if (patLen > 0U) {
      std::size_t colonCount = 0U;
      std::size_t colonPos = patLen;
      for (std::size_t i = 0U; i < patLen; ++i) {
        if (pat[i] == ':') {
          ++colonCount;
          colonPos = i;
        }
      }
      if (colonCount == 1U) {
        if (detail::parsePortStrict(pat + colonPos + 1U, patLen - colonPos - 1U, &rulePort)) {
          hasRulePort = true;
          patLen = colonPos;
        }
      } else if (colonCount > 1U) {
        isIpv6Pattern = true;
      }
    }
    if (hasRulePort && rulePort != targetPort) continue;

    if (isIpv6Pattern) {
      if (patLen > 0U && detail::asciiEqCI(targetHost, targetHostLen, pat, patLen)) {
        return true;
      }
      continue;
    }

    if (patLen > 0U && pat[0] == '.') {
      const char* suffix = pat + 1U;
      const std::size_t suffixLen = patLen - 1U;
      if (suffixLen > 0U && targetHostLen > suffixLen &&
          targetHost[targetHostLen - suffixLen - 1U] == '.' &&
          detail::asciiEqCI(targetHost + targetHostLen - suffixLen, suffixLen, suffix, suffixLen)) {
        return true;
      }
      if (suffixLen > 0U && detail::asciiEqCI(targetHost, targetHostLen, suffix, suffixLen)) {
        return true;
      }
    } else if (patLen > 0U) {
      if (detail::asciiEqCI(targetHost, targetHostLen, pat, patLen)) return true;
      if (targetHostLen > patLen && targetHost[targetHostLen - patLen - 1U] == '.' &&
          detail::asciiEqCI(targetHost + targetHostLen - patLen, patLen, pat, patLen)) {
        return true;
      }
    }
  }
  return false;
}

inline bool has_env_non_empty(const char* name) noexcept {
  if (name == nullptr) return false;
#if defined(_MSC_VER)
  std::size_t required = 0U;
  return ::getenv_s(&required, nullptr, 0U, name) == 0 && required > 1U;
#else
  const char* v = std::getenv(name);
  return v != nullptr && v[0] != '\0';
#endif
}

inline const char* read_env_non_empty(const char* name) noexcept {
  if (name == nullptr) return nullptr;
#if defined(_MSC_VER)
  // 线程局部多槽缓冲避免同次调用连续读取 NO_PROXY 与代理环境变量时相互覆盖，且符合 MSVC /sdl。
  thread_local char slots[4][4096]{};
  thread_local std::size_t slotIdx = 0U;
  char* buf = slots[slotIdx++ & 3U];
  std::size_t required = 0U;
  if (::getenv_s(&required, buf, 4096U, name) != 0 || required <= 1U) {
    buf[0] = '\0';
    return nullptr;
  }
  return buf[0] != '\0' ? buf : nullptr;
#else
  const char* v = std::getenv(name);
  return (v != nullptr && v[0] != '\0') ? v : nullptr;
#endif
}

inline const char* select_env_proxy_for_target(bool isSecure) noexcept {
  if (isSecure) {
    if (const char* v = read_env_non_empty("HTTPS_PROXY")) return v;
    if (const char* v = read_env_non_empty("https_proxy")) return v;
  } else {
    if (const char* v = read_env_non_empty("HTTP_PROXY")) return v;
    if (const char* v = read_env_non_empty("http_proxy")) return v;
  }
  if (const char* v = read_env_non_empty("ALL_PROXY")) return v;
  return read_env_non_empty("all_proxy");
}

inline bool has_any_env_proxy() noexcept {
  return has_env_non_empty("HTTPS_PROXY") ||
         has_env_non_empty("https_proxy") ||
         has_env_non_empty("HTTP_PROXY") ||
         has_env_non_empty("http_proxy") ||
         has_env_non_empty("ALL_PROXY") ||
         has_env_non_empty("all_proxy");
}

inline ofsn_status_t resolve_sanitized_proxy_json_from_raw(
    const ParsedTargetUrl& target,
    const char* rawProxy,
    const char* bypassPrimary,
    const char* bypassSecondary,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }

  // 先检查 NO_PROXY 与系统绕过列表。
  if (matches_no_proxy_list(bypassPrimary, target.host, target.hostLen, target.port) ||
      matches_no_proxy_list(bypassSecondary, target.host, target.hostLen, target.port)) {
    const char directBypass[] =
        "{\"bypassMatched\":true,\"credentialsStripped\":false,\"host\":null,\"mode\":1,\"port\":null}";
    return detail::copyJsonOut(directBypass, sizeof(directBypass) - 1U, out_buf, out_cap, out_len);
  }

  if (rawProxy == nullptr || rawProxy[0] == '\0') {
    const char directNone[] =
        "{\"bypassMatched\":false,\"credentialsStripped\":false,\"host\":null,\"mode\":1,\"port\":null}";
    return detail::copyJsonOut(directNone, sizeof(directNone) - 1U, out_buf, out_cap, out_len);
  }

  const std::size_t rawLen = std::strlen(rawProxy);
  if (rawLen > 4096U) return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
  for (std::size_t i = 0U; i < rawLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(rawProxy[i]);
    if (c < 0x20U || c == 0x7FU) return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
  }

  // 解析 WinHTTP 分协议映射（例如 "http=a:8080;https=b:8443"）或单一代理串。
  const char* entry = rawProxy;
  std::size_t entryLen = rawLen;
  std::int32_t defaultMode = OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTP;

  bool looksLikeMapping = false;
  for (std::size_t i = 0U; i < rawLen; ++i) {
    if (rawProxy[i] == '=' && i > 0U && i <= 8U) {
      bool schemeKey = true;
      for (std::size_t j = 0U; j < i; ++j) {
        const char ch = detail::asciiLower(rawProxy[j]);
        if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9'))) { schemeKey = false; break; }
      }
      if (schemeKey) { looksLikeMapping = true; break; }
    }
    if (rawProxy[i] == ':' || rawProxy[i] == '/' || rawProxy[i] == '@') break;
  }

  if (looksLikeMapping) {
    const char* matched = nullptr;
    std::size_t matchedLen = 0U;
    int matchedPriority = 0;
    std::size_t p = 0U;
    while (p < rawLen) {
      while (p < rawLen && (rawProxy[p] == ';' || rawProxy[p] == ' ')) ++p;
      std::size_t segEnd = p;
      while (segEnd < rawLen && rawProxy[segEnd] != ';') ++segEnd;
      std::size_t eq = p;
      while (eq < segEnd && rawProxy[eq] != '=') ++eq;
      if (eq < segEnd) {
        const char* k = rawProxy + p;
        const std::size_t kLen = eq - p;
        const char* v = rawProxy + eq + 1U;
        const std::size_t vLen = segEnd - eq - 1U;
        int prio = 0;
        std::int32_t modeCandidate = OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTP;
        if (target.isSecure && detail::asciiEqCI(k, kLen, "https", 5U)) {
          prio = 3;
          modeCandidate = OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTPS;
        } else if (!target.isSecure && detail::asciiEqCI(k, kLen, "http", 4U)) {
          prio = 3;
          modeCandidate = OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTP;
        } else if (detail::asciiEqCI(k, kLen, "http", 4U)) {
          prio = 2;
          modeCandidate = OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTP;
        } else if (detail::asciiEqCI(k, kLen, "socks", 5U) || detail::asciiEqCI(k, kLen, "socks5", 6U)) {
          prio = 1;
          modeCandidate = OFSN_APP_CONNECTIVITY_PROXY_MODE_SOCKS5;
        }
        if (prio > matchedPriority && vLen > 0U) {
          matchedPriority = prio;
          matched = v;
          matchedLen = vLen;
          defaultMode = modeCandidate;
        }
      }
      p = segEnd + 1U;
    }
    if (matched == nullptr) {
      const char directNone[] =
          "{\"bypassMatched\":false,\"credentialsStripped\":false,\"host\":null,\"mode\":1,\"port\":null}";
      return detail::copyJsonOut(directNone, sizeof(directNone) - 1U, out_buf, out_cap, out_len);
    }
    entry = matched;
    entryLen = matchedLen;
  }

  // 去除前后空格。
  while (entryLen > 0U && entry[0] == ' ') { ++entry; --entryLen; }
  while (entryLen > 0U && entry[entryLen - 1U] == ' ') --entryLen;
  if (entryLen == 0U) return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;

  // 解析代理 scheme。
  std::int32_t mode = defaultMode;
  std::uint32_t defaultPort = (mode == OFSN_APP_CONNECTIVITY_PROXY_MODE_SOCKS5) ? 1080U
                              : (mode == OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTPS ? 443U : 80U);
  std::size_t authStart = 0U;

  std::size_t schemeSep = entryLen;
  for (std::size_t i = 0U; i + 2U < entryLen; ++i) {
    if (entry[i] == ':' && entry[i + 1U] == '/' && entry[i + 2U] == '/') {
      schemeSep = i;
      break;
    }
  }
  if (schemeSep < entryLen) {
    if (detail::asciiEqCI(entry, schemeSep, "http", 4U)) {
      mode = OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTP;
      defaultPort = 80U;
    } else if (detail::asciiEqCI(entry, schemeSep, "https", 5U)) {
      mode = OFSN_APP_CONNECTIVITY_PROXY_MODE_HTTPS;
      defaultPort = 443U;
    } else if (detail::asciiEqCI(entry, schemeSep, "socks5", 6U) ||
               detail::asciiEqCI(entry, schemeSep, "socks5h", 7U) ||
               detail::asciiEqCI(entry, schemeSep, "socks", 5U)) {
      mode = OFSN_APP_CONNECTIVITY_PROXY_MODE_SOCKS5;
      defaultPort = 1080U;
    } else {
      return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
    }
    authStart = schemeSep + 3U;
  }

  std::size_t authEnd = authStart;
  while (authEnd < entryLen && entry[authEnd] != '/' && entry[authEnd] != '?' && entry[authEnd] != '#') {
    ++authEnd;
  }
  if (authEnd <= authStart) return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
  // fail-closed：代理 URI 仅允许无尾部或单纯根路径 "/"；若尾部含 '@'、'?'、'#' 或非根路径则直接拒绝，
  // 彻底阻断 http://secretuser:9999?x@proxy.corp:8080 与 http://secretuser/pass@proxy.corp:8080 凭据泄露。
  if (authEnd < entryLen) {
    if (entryLen - authEnd != 1U || entry[authEnd] != '/') {
      return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
    }
  }

  // SEC-05 / SEC-35 核心防线：定位最后一个 '@'，彻底剥离全部 user:pass@ 凭据段（覆盖双 '@' 与百分号编码凭据）。
  bool credentialsStripped = false;
  std::size_t hostPortStart = authStart;
  for (std::size_t i = authStart; i < authEnd; ++i) {
    if (entry[i] == '@') {
      credentialsStripped = true;
      hostPortStart = i + 1U;
    }
  }
  if (hostPortStart >= authEnd) return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;

  const char* hp = entry + hostPortStart;
  const std::size_t hpLen = authEnd - hostPortStart;
  // 严格拒绝残余的 '@'、'%'（如 %40 混淆）或空白控制字符。
  for (std::size_t i = 0U; i < hpLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(hp[i]);
    if (c <= 0x20U || c == 0x7FU || c == '@' || c == '%' || c == '\\' || c == '"') {
      return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
    }
  }

  char cleanHost[260]{};
  std::size_t cleanHostLen = 0U;
  std::uint32_t port = defaultPort;

  if (hp[0] == '[') {
    std::size_t closeBracket = 1U;
    while (closeBracket < hpLen && hp[closeBracket] != ']') ++closeBracket;
    if (closeBracket >= hpLen || !detail::isSafeIpv6Inner(hp + 1U, closeBracket - 1U)) {
      return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
    }
    cleanHostLen = closeBracket - 1U;
    for (std::size_t i = 0U; i < cleanHostLen; ++i) {
      cleanHost[i] = detail::asciiLower(hp[1U + i]);
    }
    cleanHost[cleanHostLen] = '\0';
    if (closeBracket + 1U < hpLen) {
      if (hp[closeBracket + 1U] != ':') return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
      if (!detail::parsePortStrict(hp + closeBracket + 2U, hpLen - closeBracket - 2U, &port)) {
        return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
      }
    }
  } else {
    std::size_t colonPos = hpLen;
    for (std::size_t i = 0U; i < hpLen; ++i) {
      if (hp[i] == ':') {
        if (colonPos != hpLen) return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
        colonPos = i;
      }
    }
    if (!detail::isSafeDomainOrIpv4(hp, colonPos)) {
      return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
    }
    cleanHostLen = colonPos;
    for (std::size_t i = 0U; i < cleanHostLen; ++i) {
      cleanHost[i] = detail::asciiLower(hp[i]);
    }
    cleanHost[cleanHostLen] = '\0';
    if (colonPos < hpLen) {
      if (!detail::parsePortStrict(hp + colonPos + 1U, hpLen - colonPos - 1U, &port)) {
        return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
      }
    }
  }

  char json[512]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"bypassMatched\":false,\"credentialsStripped\":%s,\"host\":\"%s\",\"mode\":%d,\"port\":%u}",
      credentialsStripped ? "true" : "false",
      cleanHost,
      static_cast<int>(mode),
      static_cast<unsigned int>(port));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED;
  }
  return detail::copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_connectivity

#endif  // OFSL_PAL_APP_CONNECTIVITY_PROXY_SANITIZE_HPP

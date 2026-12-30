// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// network_tls SSRF 与严格 IP/CIDR/主机名解析及六端重定向目标校验核心。

#include "network_tls_internal.hpp"

#include "../../runtime/ofsn_exception_status.h"

#include <cstring>

namespace ofsl::network_tls {
namespace detail {

namespace {

[[nodiscard]] bool isIpv4MappedIpv6(const std::array<std::uint8_t, 16>& b) noexcept {
  for (std::size_t i = 0; i < 10U; ++i) {
    if (b[i] != 0U) return false;
  }
  return b[10] == 0xffU && b[11] == 0xffU;
}

[[nodiscard]] std::array<std::uint8_t, 16> to128(const ParsedIp& ip) noexcept {
  std::array<std::uint8_t, 16> out{};
  if (ip.version == 4U) {
    out[10] = 0xffU;
    out[11] = 0xffU;
    out[12] = ip.bytes[0];
    out[13] = ip.bytes[1];
    out[14] = ip.bytes[2];
    out[15] = ip.bytes[3];
    return out;
  }
  return ip.bytes;
}

[[nodiscard]] bool prefixEqual(
    const std::array<std::uint8_t, 16>& a,
    const std::array<std::uint8_t, 16>& b,
    std::uint32_t bits) noexcept {
  const std::uint32_t full = bits / 8U;
  const std::uint32_t rem = bits % 8U;
  for (std::uint32_t i = 0; i < full; ++i) {
    if (a[i] != b[i]) return false;
  }
  if (rem > 0U) {
    const auto mask = static_cast<std::uint8_t>(0xffU << (8U - rem));
    if ((a[full] & mask) != (b[full] & mask)) return false;
  }
  return true;
}

[[nodiscard]] bool isPrivateOrReservedIpv4Bytes(const std::uint8_t b[4]) noexcept {
  const std::uint8_t o0 = b[0];
  const std::uint8_t o1 = b[1];
  const std::uint8_t o2 = b[2];
  if (o0 == 0U || o0 == 10U || o0 == 127U || o0 >= 224U) return true;
  if (o0 == 100U && o1 >= 64U && o1 <= 127U) return true;
  if (o0 == 169U && o1 == 254U) return true;
  if (o0 == 172U && o1 >= 16U && o1 <= 31U) return true;
  if (o0 == 192U && o1 == 168U) return true;
  if (o0 == 192U && o1 == 0U && (o2 == 0U || o2 == 2U)) return true;
  if (o0 == 198U && (o1 == 18U || o1 == 19U)) return true;
  if (o0 == 198U && o1 == 51U && o2 == 100U) return true;
  if (o0 == 203U && o1 == 0U && o2 == 113U) return true;
  return false;
}

[[nodiscard]] bool isWhatwgNumericIpv4Part(const char* part, std::size_t len) noexcept {
  if (part == nullptr || len == 0U) return false;
  if (len >= 2U && part[0] == '0' && (part[1] == 'x' || part[1] == 'X')) {
    // WHATWG 十六进制 IPv4 段：0x / 0X 后接零或多个十六进制数字一律视为数值字面量段。
    for (std::size_t i = 2U; i < len; ++i) {
      if (hexVal(part[i]) < 0) return false;
    }
    return true;
  }
  // 十进制或八进制（前导 0）纯数字段。
  for (std::size_t i = 0; i < len; ++i) {
    if (part[i] < '0' || part[i] > '9') return false;
  }
  return true;
}

[[nodiscard]] bool equalsAsciiIgnoreCase(const char* a, std::size_t len, const char* lit) noexcept {
  const std::size_t litLen = std::strlen(lit);
  if (len != litLen) return false;
  for (std::size_t i = 0; i < len; ++i) {
    if (toLowerAscii(a[i]) != lit[i]) return false;
  }
  return true;
}

[[nodiscard]] bool endsWithAsciiIgnoreCase(const char* a, std::size_t len, const char* suffix) noexcept {
  const std::size_t sLen = std::strlen(suffix);
  if (len < sLen) return false;
  const std::size_t offset = len - sLen;
  for (std::size_t i = 0; i < sLen; ++i) {
    if (toLowerAscii(a[offset + i]) != suffix[i]) return false;
  }
  return true;
}

}  // namespace

bool isWhatwgIpv4NumericLiteral(const char* host, std::size_t len) noexcept {
  if (host == nullptr || len == 0U) return false;
  // 兼容末尾单点形式（如 0x7f000001.），防尾点绕过 WHATWG IPv4 数值字面量拦截。
  std::size_t effectiveLen = len;
  if (effectiveLen > 1U && host[effectiveLen - 1U] == '.') {
    --effectiveLen;
  }
  std::size_t partCount = 0U;
  std::size_t pos = 0U;
  while (pos < effectiveLen) {
    std::size_t dot = pos;
    while (dot < effectiveLen && host[dot] != '.') ++dot;
    const std::size_t segLen = dot - pos;
    if (segLen == 0U || !isWhatwgNumericIpv4Part(host + pos, segLen)) return false;
    ++partCount;
    if (partCount > 4U) return false;
    pos = dot;
    if (pos < effectiveLen) {
      ++pos;
      if (pos == effectiveLen) return false;
    }
  }
  return partCount >= 1U && partCount <= 4U;
}

char toLowerAscii(char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') ? static_cast<char>(ch - 'A' + 'a') : ch;
}

int hexVal(char ch) noexcept {
  if (ch >= '0' && ch <= '9') return static_cast<int>(ch - '0');
  if (ch >= 'a' && ch <= 'f') return static_cast<int>(ch - 'a' + 10);
  if (ch >= 'A' && ch <= 'F') return static_cast<int>(ch - 'A' + 10);
  return -1;
}

bool parseStrictIpv4(const char* text, std::size_t len, std::uint8_t out[4]) noexcept {
  if (text == nullptr || len < 7U || len > 15U) return false;
  std::size_t pos = 0U;
  for (int part = 0; part < 4; ++part) {
    if (part > 0) {
      if (pos >= len || text[pos] != '.') return false;
      ++pos;
    }
    const std::size_t start = pos;
    std::uint32_t val = 0U;
    while (pos < len && text[pos] >= '0' && text[pos] <= '9') {
      val = val * 10U + static_cast<std::uint32_t>(text[pos] - '0');
      ++pos;
      if (pos - start > 3U) return false;
    }
    const std::size_t digits = pos - start;
    if (digits == 0U || val > 255U) return false;
    if (digits > 1U && text[start] == '0') return false;
    out[part] = static_cast<std::uint8_t>(val);
  }
  return pos == len;
}

bool parseStrictIpv6(const char* text, std::size_t len, std::uint8_t out[16]) noexcept {
  if (text == nullptr || len < 2U || len > 45U) return false;
  std::memset(out, 0, 16U);
  std::uint16_t head[8]{};
  std::uint16_t tail[8]{};
  std::size_t headCount = 0U;
  std::size_t tailCount = 0U;
  bool seenCompress = false;
  std::size_t pos = 0U;
  if (text[0] == ':') {
    if (len < 2U || text[1] != ':') return false;
    seenCompress = true;
    pos = 2U;
    if (pos == len) return true;
  }
  while (pos < len) {
    bool hasDot = false;
    std::size_t nextColon = pos;
    while (nextColon < len && text[nextColon] != ':') {
      if (text[nextColon] == '.') hasDot = true;
      ++nextColon;
    }
    if (hasDot) {
      if (nextColon != len) return false;
      std::uint8_t v4[4]{};
      if (!parseStrictIpv4(text + pos, len - pos, v4)) return false;
      const auto w0 = static_cast<std::uint16_t>((static_cast<std::uint16_t>(v4[0]) << 8U) | v4[1]);
      const auto w1 = static_cast<std::uint16_t>((static_cast<std::uint16_t>(v4[2]) << 8U) | v4[3]);
      if (seenCompress) {
        if (headCount + tailCount + 2U > 8U) return false;
        tail[tailCount++] = w0;
        tail[tailCount++] = w1;
      } else {
        if (headCount + 2U != 8U) return false;
        head[headCount++] = w0;
        head[headCount++] = w1;
      }
      pos = len;
      break;
    }
    const std::size_t groupLen = nextColon - pos;
    if (groupLen == 0U || groupLen > 4U) return false;
    std::uint16_t groupVal = 0U;
    for (std::size_t i = 0; i < groupLen; ++i) {
      const int d = hexVal(text[pos + i]);
      if (d < 0) return false;
      groupVal = static_cast<std::uint16_t>((groupVal << 4U) | static_cast<std::uint16_t>(d));
    }
    if (seenCompress) {
      if (headCount + tailCount >= 8U) return false;
      tail[tailCount++] = groupVal;
    } else {
      if (headCount >= 8U) return false;
      head[headCount++] = groupVal;
    }
    pos = nextColon;
    if (pos == len) break;
    ++pos;
    if (pos == len) return false;
    if (text[pos] == ':') {
      if (seenCompress) return false;
      seenCompress = true;
      ++pos;
      if (pos == len) break;
    }
  }
  if (!seenCompress) {
    if (headCount != 8U) return false;
  } else if (headCount + tailCount >= 8U) {
    return false;
  }
  std::uint16_t full[8]{};
  for (std::size_t i = 0; i < headCount; ++i) full[i] = head[i];
  const std::size_t tailOffset = 8U - tailCount;
  for (std::size_t i = 0; i < tailCount; ++i) full[tailOffset + i] = tail[i];
  for (std::size_t i = 0; i < 8U; ++i) {
    out[i * 2U] = static_cast<std::uint8_t>((full[i] >> 8U) & 0xffU);
    out[i * 2U + 1U] = static_cast<std::uint8_t>(full[i] & 0xffU);
  }
  return true;
}

bool parseStrictIp(const char* text, std::size_t len, ParsedIp* out) noexcept {
  if (text == nullptr || len == 0U || len > 64U || out == nullptr) return false;
  *out = ParsedIp{};
  std::uint8_t v4[4]{};
  if (parseStrictIpv4(text, len, v4)) {
    out->version = 4U;
    std::memcpy(out->bytes.data(), v4, 4U);
    return true;
  }
  std::uint8_t v6[16]{};
  if (parseStrictIpv6(text, len, v6)) {
    out->version = 6U;
    std::memcpy(out->bytes.data(), v6, 16U);
    return true;
  }
  return false;
}

bool parseStrictCidrRule(const char* text, std::size_t len, ParsedCidr* out) noexcept {
  if (text == nullptr || len == 0U || len > 64U || out == nullptr) return false;
  std::size_t slash = static_cast<std::size_t>(-1);
  for (std::size_t i = 0; i < len; ++i) {
    if (text[i] == '/') {
      if (slash != static_cast<std::size_t>(-1)) return false;
      slash = i;
    }
  }
  if (slash == static_cast<std::size_t>(-1)) {
    if (!parseStrictIp(text, len, &out->ip)) return false;
    out->prefixLength = (out->ip.version == 4U) ? 32U : 128U;
    return true;
  }
  if (slash == 0U || slash + 1U >= len) return false;
  if (!parseStrictIp(text, slash, &out->ip)) return false;
  const char* pText = text + slash + 1U;
  const std::size_t pLen = len - slash - 1U;
  if (pLen == 0U || pLen > 3U || (pLen > 1U && pText[0] == '0')) return false;
  std::uint32_t pref = 0U;
  for (std::size_t i = 0; i < pLen; ++i) {
    if (pText[i] < '0' || pText[i] > '9') return false;
    pref = pref * 10U + static_cast<std::uint32_t>(pText[i] - '0');
  }
  const std::uint32_t maxPref = (out->ip.version == 4U) ? 32U : 128U;
  if (pref > maxPref) return false;
  out->prefixLength = pref;
  return true;
}

bool isPrivateOrReservedIpParsed(const ParsedIp& ip) noexcept {
  if (ip.version == 4U) return isPrivateOrReservedIpv4Bytes(ip.bytes.data());
  if (ip.version == 6U) {
    if (isIpv4MappedIpv6(ip.bytes)) {
      return isPrivateOrReservedIpv4Bytes(ip.bytes.data() + 12);
    }
    const auto& b = ip.bytes;
    if (b[0] == 0x00U && b[1] == 0x64U && b[2] == 0xffU && b[3] == 0x9bU) return true;
    if (b[0] == 0x20U && b[1] == 0x01U && (b[2] & 0xfeU) == 0x00U) return true;
    if (b[0] == 0x20U && b[1] == 0x01U && b[2] == 0x0dU && b[3] == 0xb8U) return true;
    if (b[0] == 0x20U && b[1] == 0x02U) return true;
    if (b[0] == 0x3fU && b[1] == 0xffU && (b[2] & 0xf0U) == 0x00U) return true;
    return (b[0] & 0xe0U) != 0x20U;
  }
  return true;
}

bool matchesBlockedCidrs(const ParsedIp& ip, const ValueStorage<ParsedCidr>& rules) noexcept {
  for (const auto& rule : rules) {
    if (rule.ip.version == 4U) {
      if (ip.version == 4U && prefixEqual(to128(rule.ip), to128(ip), 96U + rule.prefixLength)) {
        return true;
      }
      if (ip.version == 6U && isIpv4MappedIpv6(ip.bytes)
          && prefixEqual(to128(rule.ip), ip.bytes, 96U + rule.prefixLength)) {
        return true;
      }
    } else if (rule.ip.version == 6U) {
      if (ip.version == 6U && prefixEqual(rule.ip.bytes, ip.bytes, rule.prefixLength)) {
        return true;
      }
      if (ip.version == 4U && rule.prefixLength >= 96U && isIpv4MappedIpv6(rule.ip.bytes)
          && prefixEqual(rule.ip.bytes, to128(ip), rule.prefixLength)) {
        return true;
      }
    }
  }
  return false;
}

bool isValidDnsHostnameLocal(const char* host, std::size_t len) noexcept {
  if (host == nullptr || len == 0U || len > 253U) return false;
  if (host[0] == '.' || host[len - 1U] == '.') return false;
  // 拦截全部 1–4 段十进制/八进制/十六进制 WHATWG IPv4 数值字面量（如 0x7f000001、127.0.0.0x1、0177.0.0.1）。
  if (isWhatwgIpv4NumericLiteral(host, len)) return false;
  std::size_t labelLen = 0U;
  char prev = '\0';
  bool lastLabelAllDigits = true;
  for (std::size_t i = 0; i < len; ++i) {
    const char ch = host[i];
    if (ch == '.') {
      if (labelLen == 0U || prev == '-') return false;
      labelLen = 0U;
      lastLabelAllDigits = true;
      prev = ch;
      continue;
    }
    const bool isDigit = (ch >= '0' && ch <= '9');
    const bool isAlpha = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
    if (!isDigit && !isAlpha && ch != '-') return false;
    if (labelLen == 0U && ch == '-') return false;
    if (!isDigit) lastLabelAllDigits = false;
    ++labelLen;
    if (labelLen > 63U) return false;
    prev = ch;
  }
  // 拒绝纯数字末尾标签（拦截非标准 IP 混淆）。
  return labelLen > 0U && prev != '-' && !lastLabelAllDigits;
}

bool isLocalOrMetadataHostname(const char* host, std::size_t len) noexcept {
  if (host == nullptr || len == 0U) return true;
  if (equalsAsciiIgnoreCase(host, len, "localhost")
      || equalsAsciiIgnoreCase(host, len, "localhost.")
      || equalsAsciiIgnoreCase(host, len, "metadata.google.internal")) {
    return true;
  }
  return endsWithAsciiIgnoreCase(host, len, ".localhost")
      || endsWithAsciiIgnoreCase(host, len, ".local")
      || endsWithAsciiIgnoreCase(host, len, ".internal");
}

bool parseBlockedCidrList(
    const ValueStorage<TextStorage>& rawRules,
    ValueStorage<ParsedCidr>* out) noexcept {
  out->clear();
  if (rawRules.size() > kMaxBlockedCidrs) return false;
  for (const auto& text : rawRules) {
    ParsedCidr parsed{};
    if (!parseStrictCidrRule(text.data(), text.size(), &parsed)) return false;
    out->push_back(parsed);
  }
  return true;
}

}  // namespace detail

ofsn_status_t validateRedirectTarget(
    const char* target_url,
    std::uint64_t target_url_len,
    const std::uint8_t* blocked_cidrs,
    std::uint64_t blocked_cidrs_len,
    std::int32_t allow_private_ip,
    std::int32_t* out_value) noexcept {
  using namespace detail;
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0;
  if ((target_url == nullptr && target_url_len != 0U)
      || (blocked_cidrs == nullptr && blocked_cidrs_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ValueStorage<TextStorage> rawBlocked;
    const ofsn_status_t decodeSt = generatedCanonicalDecodeValidateRedirectTargetBlockedCidrs(
        blocked_cidrs, blocked_cidrs_len, &rawBlocked);
    if (decodeSt != OFSN_OK) {
      status = (decodeSt == OFSN_ERR_INVALID_ARG) ? OFSN_NETWORK_TLS_ERR_INVALID_ARG : decodeSt;
      return;
    }
    ValueStorage<ParsedCidr> blockedRules;
    if (!parseBlockedCidrList(rawBlocked, &blockedRules)) {
      status = OFSN_NETWORK_TLS_ERR_INVALID_ARG;
      return;
    }

    if (target_url_len == 0U || target_url_len > OFSN_LIMIT_URL_MAX_BYTES_HARD_MAX) {
      *out_value = 0;
      return;
    }
    const auto len = static_cast<std::size_t>(target_url_len);
    for (std::size_t i = 0; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(target_url[i]);
      if (c <= 0x20U || c == 0x7fU) {
        *out_value = 0;
        return;
      }
    }

    // 严格仅允许 http:// 或 https:// 协议。
    std::size_t authStart = 0U;
    if (len >= 7U
        && toLowerAscii(target_url[0]) == 'h'
        && toLowerAscii(target_url[1]) == 't'
        && toLowerAscii(target_url[2]) == 't'
        && toLowerAscii(target_url[3]) == 'p'
        && target_url[4] == ':' && target_url[5] == '/' && target_url[6] == '/') {
      authStart = 7U;
    } else if (len >= 8U
        && toLowerAscii(target_url[0]) == 'h'
        && toLowerAscii(target_url[1]) == 't'
        && toLowerAscii(target_url[2]) == 't'
        && toLowerAscii(target_url[3]) == 'p'
        && toLowerAscii(target_url[4]) == 's'
        && target_url[5] == ':' && target_url[6] == '/' && target_url[7] == '/') {
      authStart = 8U;
    } else {
      *out_value = 0;
      return;
    }

    std::size_t authEnd = authStart;
    while (authEnd < len && target_url[authEnd] != '/' && target_url[authEnd] != '?'
        && target_url[authEnd] != '#' && target_url[authEnd] != '\\') {
      ++authEnd;
    }
    if (authEnd <= authStart) {
      *out_value = 0;
      return;
    }
    // 拦截反斜杠与 userinfo "@" 欺骗。
    if (authEnd < len && target_url[authEnd] == '\\') {
      *out_value = 0;
      return;
    }
    for (std::size_t i = authStart; i < authEnd; ++i) {
      if (target_url[i] == '@') {
        *out_value = 0;
        return;
      }
    }

    const char* hostPtr = nullptr;
    std::size_t hostLen = 0U;
    bool isBracketedV6 = false;
    std::size_t portPos = authEnd;

    if (target_url[authStart] == '[') {
      std::size_t closeBracket = authStart + 1U;
      while (closeBracket < authEnd && target_url[closeBracket] != ']') ++closeBracket;
      if (closeBracket >= authEnd) {
        *out_value = 0;
        return;
      }
      hostPtr = target_url + authStart + 1U;
      hostLen = closeBracket - authStart - 1U;
      isBracketedV6 = true;
      portPos = closeBracket + 1U;
    } else {
      std::size_t colonPos = authStart;
      while (colonPos < authEnd && target_url[colonPos] != ':') ++colonPos;
      hostPtr = target_url + authStart;
      hostLen = colonPos - authStart;
      portPos = colonPos;
    }

    if (hostLen == 0U) {
      *out_value = 0;
      return;
    }
    if (portPos < authEnd) {
      if (target_url[portPos] != ':') {
        *out_value = 0;
        return;
      }
      const std::size_t pStart = portPos + 1U;
      const std::size_t pLen = authEnd - pStart;
      if (pLen == 0U || pLen > 5U) {
        *out_value = 0;
        return;
      }
      std::uint32_t port = 0U;
      for (std::size_t i = 0; i < pLen; ++i) {
        if (target_url[pStart + i] < '0' || target_url[pStart + i] > '9') {
          *out_value = 0;
          return;
        }
        port = port * 10U + static_cast<std::uint32_t>(target_url[pStart + i] - '0');
      }
      if (port == 0U || port > 65535U) {
        *out_value = 0;
        return;
      }
    }

    // 解析字面量 IP（IPv4/IPv6），若为带括号则必须合法 IPv6。
    ParsedIp parsedIp{};
    if (isBracketedV6) {
      std::uint8_t v6[16]{};
      if (!parseStrictIpv6(hostPtr, hostLen, v6)) {
        *out_value = 0;
        return;
      }
      parsedIp.version = 6U;
      std::memcpy(parsedIp.bytes.data(), v6, 16U);
      if (allow_private_ip == 0 && isPrivateOrReservedIpParsed(parsedIp)) {
        *out_value = 0;
        return;
      }
      if (matchesBlockedCidrs(parsedIp, blockedRules)) {
        *out_value = 0;
        return;
      }
      *out_value = 1;
      return;
    }

    if (parseStrictIp(hostPtr, hostLen, &parsedIp)) {
      if (allow_private_ip == 0 && isPrivateOrReservedIpParsed(parsedIp)) {
        *out_value = 0;
        return;
      }
      if (matchesBlockedCidrs(parsedIp, blockedRules)) {
        *out_value = 0;
        return;
      }
      *out_value = 1;
      return;
    }

    // 显式阻断非规范 WHATWG 数值 IP 字面量（十进制/八进制/十六进制，如 0x7f000001、127.0.0.0x1、0177.0.0.1）。
    if (isWhatwgIpv4NumericLiteral(hostPtr, hostLen)) {
      *out_value = 0;
      return;
    }
    if (!isValidDnsHostnameLocal(hostPtr, hostLen)) {
      *out_value = 0;
      return;
    }
    if (allow_private_ip == 0 && isLocalOrMetadataHostname(hostPtr, hostLen)) {
      *out_value = 0;
      return;
    }

    *out_value = 1;
  });
  return excStatus == OFSN_OK ? status : excStatus;
}

}  // namespace ofsl::network_tls

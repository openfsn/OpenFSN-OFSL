// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// network_cidr 纯值核心实现：严格十进制 IPv4（拒八进制/前导零）、RFC 5952 IPv6、IPv4-mapped 解包与 SSRF 分类。

#include "network_cidr_core.h"

#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_exception_status.h"

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::network_cidr {

ofsn_status_t generatedCanonicalEncodeCidrInfo(
    const CidrInfo& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t generatedCanonicalDecodeBlockListMatchRules(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>* output) noexcept;

namespace {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

constexpr std::uint64_t kMaxCidrTextBytes = 128ULL;
constexpr std::size_t kMaxBlockListRules = 4096U;

struct ParsedIp final {
  std::uint32_t version = 0U;  // 4 或 6
  std::array<std::uint8_t, 16> bytes{};  // IPv4 放在 [0..3]，IPv6 放在 [0..15]
};

struct ParsedCidr final {
  ParsedIp ip{};
  std::uint32_t prefixLength = 0U;
};

[[nodiscard]] bool parseStrictIpv4(const char* text, std::size_t len, std::uint8_t out[4]) noexcept {
  if (text == nullptr || len < 7U || len > 15U) return false;
  std::size_t pos = 0U;
  for (int part = 0; part < 4; ++part) {
    if (part > 0) {
      if (pos >= len || text[pos] != '.') return false;
      ++pos;
    }
    if (pos >= len) return false;
    const std::size_t start = pos;
    std::uint32_t val = 0U;
    while (pos < len && text[pos] >= '0' && text[pos] <= '9') {
      val = val * 10U + static_cast<std::uint32_t>(text[pos] - '0');
      ++pos;
      if (pos - start > 3U) return false;
    }
    const std::size_t digits = pos - start;
    if (digits == 0U || val > 255U) return false;
    // 严禁前导零（如 010.0.0.1 / 00.0.0.1），杜绝八进制混淆绕过 SSRF。
    if (digits > 1U && text[start] == '0') return false;
    out[part] = static_cast<std::uint8_t>(val);
  }
  return pos == len;
}

[[nodiscard]] int hexDigitVal(char ch) noexcept {
  if (ch >= '0' && ch <= '9') return static_cast<int>(ch - '0');
  if (ch >= 'a' && ch <= 'f') return static_cast<int>(ch - 'a' + 10);
  if (ch >= 'A' && ch <= 'F') return static_cast<int>(ch - 'A' + 10);
  return -1;
}

[[nodiscard]] bool parseStrictIpv6(const char* text, std::size_t len, std::uint8_t out[16]) noexcept {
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
    // 检测是否为尾嵌点分 IPv4（例如 ::ffff:127.0.0.1）。
    bool hasDot = false;
    std::size_t nextColon = pos;
    while (nextColon < len && text[nextColon] != ':') {
      if (text[nextColon] == '.') hasDot = true;
      ++nextColon;
    }
    if (hasDot) {
      if (nextColon != len) return false;  // IPv4 只能在末尾
      std::uint8_t v4[4]{};
      if (!parseStrictIpv4(text + pos, len - pos, v4)) return false;
      const std::uint16_t w0 = static_cast<std::uint16_t>((static_cast<std::uint16_t>(v4[0]) << 8U) | v4[1]);
      const std::uint16_t w1 = static_cast<std::uint16_t>((static_cast<std::uint16_t>(v4[2]) << 8U) | v4[3]);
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
      const int d = hexDigitVal(text[pos + i]);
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
    // 当前字符为 ':'
    ++pos;
    if (pos == len) return false;  // 禁止单个尾随 ':'
    if (text[pos] == ':') {
      if (seenCompress) return false;  // 禁止多个 "::"
      seenCompress = true;
      ++pos;
      if (pos == len) break;
    }
  }

  if (!seenCompress) {
    if (headCount != 8U) return false;
  } else {
    if (headCount + tailCount >= 8U) return false;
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

[[nodiscard]] bool parseStrictIp(const char* text, std::size_t len, ParsedIp* out) noexcept {
  if (text == nullptr || len == 0U || len > kMaxCidrTextBytes || out == nullptr) return false;
  *out = ParsedIp{};
  // 拒绝方括号、空白或 zoneId 等非纯 IP 字面量字符。
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(text[i]);
    if (c <= 0x20U || c >= 0x7fU || c == '%' || c == '[' || c == ']' || c == '/') return false;
  }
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

void applyPrefixMask(ParsedIp* ip, std::uint32_t prefixLen) noexcept {
  const std::size_t byteCount = (ip->version == 4U) ? 4U : 16U;
  for (std::size_t i = 0; i < byteCount; ++i) {
    const std::uint32_t bitBase = static_cast<std::uint32_t>(i * 8U);
    if (prefixLen <= bitBase) {
      ip->bytes[i] = 0U;
    } else if (prefixLen < bitBase + 8U) {
      const std::uint32_t keep = prefixLen - bitBase;
      const auto mask = static_cast<std::uint8_t>(0xffU << (8U - keep));
      ip->bytes[i] = static_cast<std::uint8_t>(ip->bytes[i] & mask);
    }
  }
}

[[nodiscard]] bool parseStrictCidr(const char* text, std::size_t len, bool allowImplicitHost, ParsedCidr* out) noexcept {
  if (text == nullptr || len == 0U || len > kMaxCidrTextBytes || out == nullptr) return false;
  std::size_t slashPos = static_cast<std::size_t>(-1);
  for (std::size_t i = 0; i < len; ++i) {
    if (text[i] == '/') {
      if (slashPos != static_cast<std::size_t>(-1)) return false;
      slashPos = i;
    }
  }
  if (slashPos == static_cast<std::size_t>(-1)) {
    if (!allowImplicitHost) return false;
    ParsedIp ip{};
    if (!parseStrictIp(text, len, &ip)) return false;
    out->ip = ip;
    out->prefixLength = (ip.version == 4U) ? 32U : 128U;
    return true;
  }
  if (slashPos == 0U || slashPos + 1U >= len) return false;

  ParsedIp ip{};
  if (!parseStrictIp(text, slashPos, &ip)) return false;

  const char* pText = text + slashPos + 1U;
  const std::size_t pLen = len - slashPos - 1U;
  if (pLen == 0U || pLen > 3U) return false;
  if (pLen > 1U && pText[0] == '0') return false;
  std::uint32_t prefix = 0U;
  for (std::size_t i = 0; i < pLen; ++i) {
    if (pText[i] < '0' || pText[i] > '9') return false;
    prefix = prefix * 10U + static_cast<std::uint32_t>(pText[i] - '0');
  }
  const std::uint32_t maxPrefix = (ip.version == 4U) ? 32U : 128U;
  if (prefix > maxPrefix) return false;

  applyPrefixMask(&ip, prefix);
  out->ip = ip;
  out->prefixLength = prefix;
  return true;
}

[[nodiscard]] bool isIpv4MappedIpv6Bytes(const std::array<std::uint8_t, 16>& b) noexcept {
  for (std::size_t i = 0; i < 10U; ++i) {
    if (b[i] != 0U) return false;
  }
  return b[10] == 0xffU && b[11] == 0xffU;
}

// 将 IPv4 或 IPv4-mapped IPv6（::ffff:a.b.c.d）统一映射为 128-bit 形式以便跨族精确比较。
[[nodiscard]] std::array<std::uint8_t, 16> toCanonical128(const ParsedIp& ip) noexcept {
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

[[nodiscard]] bool isSameEffectiveFamily(const ParsedIp& a, const ParsedIp& b) noexcept {
  if (a.version == b.version) return true;
  if (a.version == 4U && b.version == 6U) return isIpv4MappedIpv6Bytes(b.bytes);
  if (a.version == 6U && b.version == 4U) return isIpv4MappedIpv6Bytes(a.bytes);
  return false;
}

[[nodiscard]] bool prefixBitsEqual(
    const std::array<std::uint8_t, 16>& a,
    const std::array<std::uint8_t, 16>& b,
    std::uint32_t prefixBits) noexcept {
  const std::uint32_t fullBytes = prefixBits / 8U;
  const std::uint32_t remBits = prefixBits % 8U;
  for (std::uint32_t i = 0; i < fullBytes; ++i) {
    if (a[i] != b[i]) return false;
  }
  if (remBits > 0U) {
    const auto mask = static_cast<std::uint8_t>(0xffU << (8U - remBits));
    if ((a[fullBytes] & mask) != (b[fullBytes] & mask)) return false;
  }
  return true;
}

[[nodiscard]] bool cidrContainsIp(const ParsedCidr& cidr, const ParsedIp& ip) noexcept {
  // 若 CIDR 为 IPv4，目标为 IPv4-mapped IPv6，则解包 IPv4 匹配（防 SSRF 绕过）。
  if (cidr.ip.version == 4U) {
    std::array<std::uint8_t, 16> net128 = toCanonical128(cidr.ip);
    if (ip.version == 4U) {
      return prefixBitsEqual(net128, toCanonical128(ip), 96U + cidr.prefixLength);
    }
    if (isIpv4MappedIpv6Bytes(ip.bytes)) {
      return prefixBitsEqual(net128, ip.bytes, 96U + cidr.prefixLength);
    }
    return false;
  }
  // CIDR 为 IPv6。
  if (ip.version == 6U) {
    return prefixBitsEqual(cidr.ip.bytes, ip.bytes, cidr.prefixLength);
  }
  // CIDR 为 IPv6（如 ::ffff:10.0.0.0/104 或 ::/0），目标为 IPv4 时可归一化到 ::ffff:a.b.c.d。
  if (cidr.prefixLength >= 96U && isIpv4MappedIpv6Bytes(cidr.ip.bytes)) {
    return prefixBitsEqual(cidr.ip.bytes, toCanonical128(ip), cidr.prefixLength);
  }
  return false;
}

[[nodiscard]] bool cidrsOverlap(const ParsedCidr& left, const ParsedCidr& right) noexcept {
  if (left.ip.version == 4U && right.ip.version == 4U) {
    const std::uint32_t minPref = (left.prefixLength < right.prefixLength) ? left.prefixLength : right.prefixLength;
    return prefixBitsEqual(toCanonical128(left.ip), toCanonical128(right.ip), 96U + minPref);
  }
  if (left.ip.version == 6U && right.ip.version == 6U) {
    const std::uint32_t minPref = (left.prefixLength < right.prefixLength) ? left.prefixLength : right.prefixLength;
    return prefixBitsEqual(left.ip.bytes, right.ip.bytes, minPref);
  }
  // 跨族时，仅当 IPv6 网段覆盖或位于 ::ffff:0:0/96 映射空间时存在可能交集。
  const ParsedCidr& v4 = (left.ip.version == 4U) ? left : right;
  const ParsedCidr& v6 = (left.ip.version == 6U) ? left : right;
  const std::array<std::uint8_t, 16> v4As128 = toCanonical128(v4.ip);
  const std::uint32_t v4Pref128 = 96U + v4.prefixLength;
  const std::uint32_t minPref = (v4Pref128 < v6.prefixLength) ? v4Pref128 : v6.prefixLength;
  if (!isSameEffectiveFamily(v4.ip, v6.ip) && v6.prefixLength >= 96U) {
    return false;
  }
  return prefixBitsEqual(v4As128, v6.ip.bytes, minPref);
}

void appendUIntDec(TextStorage* out, std::uint32_t value) {
  char buf[16]{};
  std::size_t n = 0U;
  if (value == 0U) {
    out->push_back('0');
    return;
  }
  while (value > 0U) {
    buf[n++] = static_cast<char>('0' + (value % 10U));
    value /= 10U;
  }
  while (n > 0U) out->push_back(buf[--n]);
}

void appendU16Hex(TextStorage* out, std::uint16_t value) {
  static constexpr char kHex[] = "0123456789abcdef";
  if (value == 0U) {
    out->push_back('0');
    return;
  }
  bool started = false;
  for (int shift = 12; shift >= 0; shift -= 4) {
    const unsigned nibble = (value >> shift) & 0xfU;
    if (nibble != 0U || started) {
      out->push_back(kHex[nibble]);
      started = true;
    }
  }
}

[[nodiscard]] TextStorage formatIpv4(const std::uint8_t b[4]) {
  TextStorage out;
  out.reserve(15U);
  for (int i = 0; i < 4; ++i) {
    if (i > 0) out.push_back('.');
    appendUIntDec(&out, b[i]);
  }
  return out;
}

[[nodiscard]] TextStorage formatIpv6Canonical(const std::array<std::uint8_t, 16>& bytes) {
  if (isIpv4MappedIpv6Bytes(bytes)) {
    TextStorage out("::ffff:");
    out.append(formatIpv4(bytes.data() + 12));
    return out;
  }
  std::uint16_t words[8]{};
  for (std::size_t i = 0; i < 8U; ++i) {
    words[i] = static_cast<std::uint16_t>(
        (static_cast<std::uint16_t>(bytes[i * 2U]) << 8U) | bytes[i * 2U + 1U]);
  }
  std::size_t bestStart = 8U;
  std::size_t bestLen = 0U;
  std::size_t curStart = 0U;
  std::size_t curLen = 0U;
  for (std::size_t i = 0; i < 8U; ++i) {
    if (words[i] == 0U) {
      if (curLen == 0U) curStart = i;
      ++curLen;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curLen = 0U;
    }
  }
  if (bestLen < 2U) {
    bestStart = 8U;
    bestLen = 0U;
  }

  TextStorage out;
  out.reserve(39U);
  for (std::size_t i = 0; i < 8U;) {
    if (i == bestStart) {
      out.append("::");
      i += bestLen;
      continue;
    }
    if (i > 0U && !(bestLen > 0U && i == bestStart + bestLen)) {
      out.push_back(':');
    }
    appendU16Hex(&out, words[i]);
    ++i;
  }
  return out;
}

void classifyIpv4(
    const std::uint8_t b[4],
    std::uint32_t prefixLen,
    bool* isPrivate,
    bool* isLoopback,
    bool* isLinkLocal) noexcept {
  const std::uint8_t o0 = b[0];
  const std::uint8_t o1 = b[1];
  const std::uint8_t o2 = b[2];

  *isLoopback = (prefixLen >= 8U && o0 == 127U);
  *isLinkLocal = (prefixLen >= 16U && o0 == 169U && o1 == 254U);

  bool priv = false;
  if (prefixLen == 0U) {
    priv = true;  // 0.0.0.0/0 覆盖全部私网/保留地址
  } else if (o0 == 0U && prefixLen >= 8U) {
    priv = true;  // 0.0.0.0/8
  } else if (o0 == 10U && prefixLen >= 8U) {
    priv = true;  // RFC 1918 10.0.0.0/8
  } else if (o0 == 100U && (o1 & 0xc0U) == 64U && prefixLen >= 10U) {
    priv = true;  // RFC 6598 100.64.0.0/10
  } else if (o0 == 127U && prefixLen >= 8U) {
    priv = true;  // 127.0.0.0/8
  } else if (o0 == 169U && o1 == 254U && prefixLen >= 16U) {
    priv = true;  // 169.254.0.0/16
  } else if (o0 == 172U && (o1 & 0xf0U) == 16U && prefixLen >= 12U) {
    priv = true;  // RFC 1918 172.16.0.0/12
  } else if (o0 == 192U && o1 == 168U && prefixLen >= 16U) {
    priv = true;  // RFC 1918 192.168.0.0/16
  } else if (o0 == 192U && o1 == 0U && (o2 == 0U || o2 == 2U) && prefixLen >= 24U) {
    priv = true;
  } else if (o0 == 198U && (o1 == 18U || o1 == 19U) && prefixLen >= 15U) {
    priv = true;
  } else if (o0 == 198U && o1 == 51U && o2 == 100U && prefixLen >= 24U) {
    priv = true;
  } else if (o0 == 203U && o1 == 0U && o2 == 113U && prefixLen >= 24U) {
    priv = true;
  } else if (o0 >= 224U && prefixLen >= 4U) {
    priv = true;
  }
  *isPrivate = priv;
}

void classifyCidr(const ParsedCidr& cidr, bool* isPrivate, bool* isLoopback, bool* isLinkLocal) noexcept {
  *isPrivate = false;
  *isLoopback = false;
  *isLinkLocal = false;
  if (cidr.ip.version == 4U) {
    classifyIpv4(cidr.ip.bytes.data(), cidr.prefixLength, isPrivate, isLoopback, isLinkLocal);
    return;
  }
  const auto& b = cidr.ip.bytes;
  if (cidr.prefixLength >= 96U && isIpv4MappedIpv6Bytes(b)) {
    classifyIpv4(b.data() + 12, cidr.prefixLength - 96U, isPrivate, isLoopback, isLinkLocal);
    return;
  }
  // ::1/128
  bool isLoop6 = (cidr.prefixLength == 128U);
  for (std::size_t i = 0; i < 15U && isLoop6; ++i) {
    if (b[i] != 0U) isLoop6 = false;
  }
  if (isLoop6 && b[15] == 1U) {
    *isLoopback = true;
    *isPrivate = true;
    return;
  }
  // fe80::/10
  if (cidr.prefixLength >= 10U && b[0] == 0xfeU && (b[1] & 0xc0U) == 0x80U) {
    *isLinkLocal = true;
    *isPrivate = true;
    return;
  }
  // fc00::/7 ULA
  if (cidr.prefixLength >= 7U && (b[0] & 0xfeU) == 0xfcU) {
    *isPrivate = true;
    return;
  }
  // ::/128、ff00::/8、64:ff9b::/96 或非全球单播 2000::/3
  if ((b[0] & 0xe0U) != 0x20U || cidr.prefixLength < 3U) {
    *isPrivate = true;
    return;
  }
  // 2001::/23（覆盖 2001::/32 Teredo 与 IETF 协议保留段）
  if (cidr.prefixLength >= 23U && b[0] == 0x20U && b[1] == 0x01U && (b[2] & 0xfeU) == 0x00U) {
    *isPrivate = true;
    return;
  }
  // 2001:db8::/32（文档保留段）
  if (cidr.prefixLength >= 32U && b[0] == 0x20U && b[1] == 0x01U && b[2] == 0x0dU && b[3] == 0xb8U) {
    *isPrivate = true;
    return;
  }
  // 2002::/16（6to4 隧道保留段，可内嵌私网/环回 IPv4）
  if (cidr.prefixLength >= 16U && b[0] == 0x20U && b[1] == 0x02U) {
    *isPrivate = true;
    return;
  }
  // 3fff::/20（RFC 9637 文档保留段）
  if (cidr.prefixLength >= 20U && b[0] == 0x3fU && b[1] == 0xffU && (b[2] & 0xf0U) == 0x00U) {
    *isPrivate = true;
  }
}

}  // namespace

ofsn_status_t cidrParse(
    const char* cidr_text,
    std::uint64_t cidr_text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if (cidr_text == nullptr && cidr_text_len != 0U) return OFSN_ERR_NULL_PTR;
  if (cidr_text_len > kMaxCidrTextBytes) return OFSN_NETWORK_CIDR_ERR_INVALID_ARG;

  ParsedCidr parsed{};
  if (!parseStrictCidr(cidr_text, static_cast<std::size_t>(cidr_text_len), false, &parsed)) {
    return OFSN_NETWORK_CIDR_ERR_INVALID_ARG;
  }

  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    CidrInfo info{};
    info.ipVersion = parsed.ip.version;
    info.prefixLength = parsed.prefixLength;
    info.networkAddress = (parsed.ip.version == 4U)
        ? formatIpv4(parsed.ip.bytes.data())
        : formatIpv6Canonical(parsed.ip.bytes);
    info.canonical = info.networkAddress;
    info.canonical.push_back('/');
    appendUIntDec(&info.canonical, parsed.prefixLength);
    classifyCidr(parsed, &info.isPrivate, &info.isLoopback, &info.isLinkLocal);
    status = generatedCanonicalEncodeCidrInfo(info, out_buf, out_cap, out_len);
  });
  return excStatus == OFSN_OK ? status : excStatus;
}

ofsn_status_t cidrContains(
    const char* cidr_text,
    std::uint64_t cidr_text_len,
    const char* ip_address,
    std::uint64_t ip_address_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  if ((cidr_text == nullptr && cidr_text_len != 0U) || (ip_address == nullptr && ip_address_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  ParsedCidr cidr{};
  ParsedIp ip{};
  if (!parseStrictCidr(cidr_text, static_cast<std::size_t>(cidr_text_len), false, &cidr)
      || !parseStrictIp(ip_address, static_cast<std::size_t>(ip_address_len), &ip)) {
    return OFSN_NETWORK_CIDR_ERR_INVALID_ARG;
  }
  *out_value = cidrContainsIp(cidr, ip) ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t cidrOverlaps(
    const char* left_cidr,
    std::uint64_t left_cidr_len,
    const char* right_cidr,
    std::uint64_t right_cidr_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  if ((left_cidr == nullptr && left_cidr_len != 0U) || (right_cidr == nullptr && right_cidr_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  ParsedCidr left{};
  ParsedCidr right{};
  if (!parseStrictCidr(left_cidr, static_cast<std::size_t>(left_cidr_len), false, &left)
      || !parseStrictCidr(right_cidr, static_cast<std::size_t>(right_cidr_len), false, &right)) {
    return OFSN_NETWORK_CIDR_ERR_INVALID_ARG;
  }
  *out_value = cidrsOverlap(left, right) ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t blockListMatch(
    const std::uint8_t* rules,
    std::uint64_t rules_len,
    const char* ip_address,
    std::uint64_t ip_address_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  if ((rules == nullptr && rules_len != 0U) || (ip_address == nullptr && ip_address_len != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  ParsedIp ip{};
  if (!parseStrictIp(ip_address, static_cast<std::size_t>(ip_address_len), &ip)) {
    return OFSN_NETWORK_CIDR_ERR_INVALID_ARG;
  }

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ValueStorage<TextStorage> decodedRules;
    const ofsn_status_t decodeStatus = generatedCanonicalDecodeBlockListMatchRules(
        rules, rules_len, &decodedRules);
    if (decodeStatus != OFSN_OK) {
      status = (decodeStatus == OFSN_ERR_INVALID_ARG) ? OFSN_NETWORK_CIDR_ERR_INVALID_ARG : decodeStatus;
      return;
    }
    if (decodedRules.size() > kMaxBlockListRules) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    bool matched = false;
    for (const auto& ruleText : decodedRules) {
      ParsedCidr ruleCidr{};
      if (!parseStrictCidr(ruleText.data(), ruleText.size(), true, &ruleCidr)) {
        status = OFSN_NETWORK_CIDR_ERR_INVALID_ARG;
        return;
      }
      if (cidrContainsIp(ruleCidr, ip)) {
        matched = true;
      }
    }
    *out_value = matched ? 1 : 0;
  });
  return excStatus == OFSN_OK ? status : excStatus;
}

}  // namespace ofsl::network_cidr

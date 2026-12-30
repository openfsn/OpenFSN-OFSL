// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// device_identity.verifyAttestation 内部零未授权 STL / 零异常 JSON 编解码与输入结构解析头
// （严格隔离：零 CBOR/COSE 代码，仅处理纯值 JSON 与 UTF-8 字符串）。
#ifndef OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_CODEC_HPP_
#define OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_CODEC_HPP_

#include "device_identity_core.h"
#include "device_identity_json_codec.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>
#include <utility>

namespace ofsl::device_identity::attest_detail {

inline constexpr std::size_t kMaxAttestInputJsonBytes = 2U * 1024U * 1024U;
inline constexpr std::size_t kMaxAttestOutJsonBytes = 65'536U;
inline constexpr std::size_t kMaxStringFieldBytes =
    static_cast<std::size_t>(OFSN_LIMIT_X509_MAX_CERT_BYTES_HARD_MAX);
inline constexpr std::size_t kMaxCertArrayItems =
    static_cast<std::size_t>(OFSN_LIMIT_X509_MAX_CHAIN_DEPTH_HARD_MAX);
inline constexpr std::size_t kMaxRevocationEntries = 1024U;
inline constexpr std::size_t kMaxTrustedRoots = 32U;
inline constexpr std::size_t kMaxClaimsSkipDepth = 32U;

struct ParsedClaimsHints final {
  bool hasTpmtPublicHex = false;
  ofsl::ofstd::TextStorage tpmtPublicHex;
  bool hasBindingDigestHex = false;
  ofsl::ofstd::TextStorage bindingDigestHex;
  bool hasSignedPayloadHex = false;
  ofsl::ofstd::TextStorage signedPayloadHex;
};

// 严格 RFC 8259 动态字符串 JSON 光标（全部基于 ofsl::ofstd::TextStorage，零未授权 STL、零异常）。
class DynamicJsonCursor final {
public:
  DynamicJsonCursor(const std::uint8_t* const data, const std::size_t len) noexcept
      : data_(data), len_(len) {}

  void skipWs() noexcept {
    while (pos_ < len_) {
      const std::uint8_t c = data_[pos_];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') ++pos_;
      else break;
    }
  }

  bool atEnd() const noexcept { return pos_ >= len_; }

  bool peek(char* const out) const noexcept {
    if (pos_ >= len_) return false;
    *out = static_cast<char>(data_[pos_]);
    return true;
  }

  bool consume(const char expected) noexcept {
    skipWs();
    if (pos_ >= len_ || static_cast<char>(data_[pos_]) != expected) return false;
    ++pos_;
    return true;
  }

  bool consumeLiteral(const char* const lit) noexcept {
    skipWs();
    const std::size_t n = std::strlen(lit);
    if (pos_ + n > len_ || std::memcmp(data_ + pos_, lit, n) != 0) return false;
    pos_ += n;
    return true;
  }

  bool parseBool(bool* const out) noexcept {
    if (consumeLiteral("true")) { *out = true; return true; }
    if (consumeLiteral("false")) { *out = false; return true; }
    return false;
  }

  bool parseUInt32(std::uint32_t* const out) noexcept {
    skipWs();
    if (pos_ >= len_ || data_[pos_] == '"') return false;
    std::int64_t tmp = 0;
    if (!parseInt64(&tmp) || tmp < 0 || tmp > static_cast<std::int64_t>((std::numeric_limits<std::uint32_t>::max)())) {
      return false;
    }
    *out = static_cast<std::uint32_t>(tmp);
    return true;
  }

  // 解析 int64：兼容 OFSL v2 Canonical JSON 十进制字符串（"1766620790"）与裸 JSON 整数。
  bool parseInt64(std::int64_t* const out) noexcept {
    skipWs();
    if (pos_ >= len_) return false;
    const bool quoted = (data_[pos_] == '"');
    if (quoted) ++pos_;
    if (pos_ >= len_) return false;
    const std::size_t start = pos_;
    if (data_[pos_] == '-') ++pos_;
    if (pos_ >= len_) return false;
    const char first = static_cast<char>(data_[pos_]);
    if (first < '0' || first > '9') return false;
    if (first == '0') {
      ++pos_;
      if (pos_ < len_) {
        const char next = static_cast<char>(data_[pos_]);
        if ((next >= '0' && next <= '9') || next == '.' || next == 'e' || next == 'E') return false;
      }
    } else {
      while (pos_ < len_) {
        const char c = static_cast<char>(data_[pos_]);
        if (c >= '0' && c <= '9') ++pos_;
        else if (c == '.' || c == 'e' || c == 'E') return false;
        else break;
      }
    }
    const std::size_t numEnd = pos_;
    if (quoted) {
      if (pos_ >= len_ || data_[pos_] != '"') return false;
      ++pos_;
    }
    std::int64_t parsed = 0;
    const char* const beg = reinterpret_cast<const char*>(data_ + start);
    const char* const end = reinterpret_cast<const char*>(data_ + numEnd);
    const auto res = std::from_chars(beg, end, parsed, 10);
    if (res.ec != std::errc{} || res.ptr != end) return false;
    *out = parsed;
    return true;
  }

  bool parseText(ofsl::ofstd::TextStorage& out, const std::size_t maxLen) {
    skipWs();
    out.clear();
    if (pos_ >= len_ || data_[pos_] != '"') return false;
    ++pos_;
    while (pos_ < len_) {
      const std::uint8_t c = data_[pos_++];
      if (c == '"') return true;
      if (c < 0x20U) return false;
      if (c != '\\') {
        if (out.size() >= maxLen) return false;
        out.push_back(static_cast<char>(c));
        continue;
      }
      if (pos_ >= len_) return false;
      const std::uint8_t esc = data_[pos_++];
      char decoded = '\0';
      bool simple = true;
      switch (esc) {
        case '"': decoded = '"'; break;
        case '\\': decoded = '\\'; break;
        case '/': decoded = '/'; break;
        case 'b': decoded = '\b'; break;
        case 'f': decoded = '\f'; break;
        case 'n': decoded = '\n'; break;
        case 'r': decoded = '\r'; break;
        case 't': decoded = '\t'; break;
        case 'u': simple = false; break;
        default: return false;
      }
      if (simple) {
        if (out.size() >= maxLen) return false;
        out.push_back(decoded);
        continue;
      }
      std::uint32_t cp = 0U;
      if (!parseHex4(&cp)) return false;
      if (cp >= 0xDC00U && cp <= 0xDFFFU) return false;
      if (cp >= 0xD800U && cp <= 0xDBFFU) {
        if (pos_ + 2U > len_ || data_[pos_] != '\\' || data_[pos_ + 1U] != 'u') return false;
        pos_ += 2U;
        std::uint32_t low = 0U;
        if (!parseHex4(&low) || low < 0xDC00U || low > 0xDFFFU) return false;
        cp = 0x10000U + (((cp - 0xD800U) << 10U) | (low - 0xDC00U));
      }
      if (cp == 0U) return false;
      if (!appendCodePointUtf8(cp, out, maxLen)) return false;
    }
    return false;
  }

  bool parseOptionalText(ofsl::ofstd::Optional<ofsl::ofstd::TextStorage>& out, const std::size_t maxLen) {
    skipWs();
    char ch = '\0';
    if (!peek(&ch)) return false;
    if (ch == 'n') {
      if (!consumeLiteral("null")) return false;
      out.reset();
      return true;
    }
    ofsl::ofstd::TextStorage text;
    if (!parseText(text, maxLen)) return false;
    out = std::move(text);
    return true;
  }

  bool parseTextArray(
      ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& out,
      const std::size_t maxItems,
      const std::size_t maxItemLen) {
    out.clear();
    if (!consume('[')) return false;
    skipWs();
    char ch = '\0';
    if (!peek(&ch)) return false;
    if (ch == ']') {
      consume(']');
      return true;
    }
    while (true) {
      if (out.size() >= maxItems) return false;
      ofsl::ofstd::TextStorage item;
      if (!parseText(item, maxItemLen)) return false;
      out.push_back(std::move(item));
      skipWs();
      if (!peek(&ch)) return false;
      if (ch == ',') { consume(','); continue; }
      if (ch == ']') { consume(']'); return true; }
      return false;
    }
  }

  // 安全跳过任意合法 JSON 值（严格限制最大嵌套深度，供解析 hardwareClaimsJson 未知扩展键）。
  bool skipAnyValue(const std::size_t depth) {
    if (depth > kMaxClaimsSkipDepth) return false;
    skipWs();
    char ch = '\0';
    if (!peek(&ch)) return false;
    if (ch == '"') {
      ofsl::ofstd::TextStorage ignored;
      return parseText(ignored, 65'536U);
    }
    if (ch == 't') return consumeLiteral("true");
    if (ch == 'f') return consumeLiteral("false");
    if (ch == 'n') return consumeLiteral("null");
    if (ch == '-' || (ch >= '0' && ch <= '9')) return skipNumber();
    if (ch == '[') {
      consume('[');
      skipWs();
      if (peek(&ch) && ch == ']') { consume(']'); return true; }
      while (true) {
        if (!skipAnyValue(depth + 1U)) return false;
        skipWs();
        if (!peek(&ch)) return false;
        if (ch == ',') { consume(','); continue; }
        if (ch == ']') { consume(']'); return true; }
        return false;
      }
    }
    if (ch == '{') {
      consume('{');
      skipWs();
      if (peek(&ch) && ch == '}') { consume('}'); return true; }
      while (true) {
        ofsl::ofstd::TextStorage ignoredKey;
        if (!parseText(ignoredKey, 256U) || !consume(':')) return false;
        if (!skipAnyValue(depth + 1U)) return false;
        skipWs();
        if (!peek(&ch)) return false;
        if (ch == ',') { consume(','); continue; }
        if (ch == '}') { consume('}'); return true; }
        return false;
      }
    }
    return false;
  }

private:
  bool skipNumber() noexcept {
    if (pos_ < len_ && data_[pos_] == '-') ++pos_;
    if (pos_ >= len_) return false;
    if (data_[pos_] == '0') {
      ++pos_;
    } else if (data_[pos_] >= '1' && data_[pos_] <= '9') {
      while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    } else {
      return false;
    }
    if (pos_ < len_ && data_[pos_] == '.') {
      ++pos_;
      if (pos_ >= len_ || data_[pos_] < '0' || data_[pos_] > '9') return false;
      while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    }
    if (pos_ < len_ && (data_[pos_] == 'e' || data_[pos_] == 'E')) {
      ++pos_;
      if (pos_ < len_ && (data_[pos_] == '+' || data_[pos_] == '-')) ++pos_;
      if (pos_ >= len_ || data_[pos_] < '0' || data_[pos_] > '9') return false;
      while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    }
    return true;
  }

  bool parseHex4(std::uint32_t* const out) noexcept {
    if (pos_ + 4U > len_) return false;
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const std::uint8_t c = data_[pos_++];
      std::uint32_t d = 0U;
      if (c >= '0' && c <= '9') d = static_cast<std::uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') d = 10U + static_cast<std::uint32_t>(c - 'a');
      else if (c >= 'A' && c <= 'F') d = 10U + static_cast<std::uint32_t>(c - 'A');
      else return false;
      v = (v << 4U) | d;
    }
    *out = v;
    return true;
  }

  static bool appendCodePointUtf8(
      const std::uint32_t cp,
      ofsl::ofstd::TextStorage& out,
      const std::size_t maxLen) {
    if (cp <= 0x7FU) {
      if (out.size() + 1U > maxLen) return false;
      out.push_back(static_cast<char>(cp));
      return true;
    }
    if (cp <= 0x7FFU) {
      if (out.size() + 2U > maxLen) return false;
      out.push_back(static_cast<char>(0xC0U | (cp >> 6U)));
      out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
      return true;
    }
    if (cp <= 0xFFFFU) {
      if (out.size() + 3U > maxLen) return false;
      out.push_back(static_cast<char>(0xE0U | (cp >> 12U)));
      out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
      out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
      return true;
    }
    if (cp <= 0x10FFFFU) {
      if (out.size() + 4U > maxLen) return false;
      out.push_back(static_cast<char>(0xF0U | (cp >> 18U)));
      out.push_back(static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU)));
      out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
      out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
      return true;
    }
    return false;
  }

  const std::uint8_t* data_ = nullptr;
  std::size_t len_ = 0U;
  std::size_t pos_ = 0U;
};

// 解析严格 15 字段 AttestationVerificationInput JSON（拒未知/重复键与非法 UTF-8）。
inline ofsn_status_t parseAttestationInputJson(
    const std::uint8_t* const raw,
    const std::uint64_t rawLen,
    AttestationVerificationInput* const out) {
  *out = AttestationVerificationInput{};
  if (raw == nullptr || rawLen == 0U || rawLen > kMaxAttestInputJsonBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t len = static_cast<std::size_t>(rawLen);
  if (!detail::isValidStrictUtf8(raw, len)) return OFSN_ERR_INVALID_ARG;

  DynamicJsonCursor cur(raw, len);
  if (!cur.consume('{')) return OFSN_ERR_INVALID_ARG;
  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kAllFieldsMask = (1U << 15U) - 1U;
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_ERR_INVALID_ARG;

  while (true) {
    ofsl::ofstd::TextStorage key;
    if (!cur.parseText(key, 64U) || !cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (key == "schemaVersion") {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      if (!cur.parseText(out->schemaVersion, 64U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "attestationLevel") {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      std::uint32_t lvl = 0U;
      if (!cur.parseUInt32(&lvl) || lvl < 1U || lvl > 5U) return OFSN_ERR_INVALID_ARG;
      out->attestationLevel = static_cast<AttestationVerificationLevel>(lvl);
    } else if (key == "issuedAtUnixSec") {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      if (!cur.parseInt64(&out->issuedAtUnixSec)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "nonceHex") {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 3U);
      if (!cur.parseText(out->nonceHex, 512U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "fingerprintDigestHex") {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 4U);
      if (!cur.parseText(out->fingerprintDigestHex, 128U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "principalId") {
      if ((seenMask & (1U << 5U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 5U);
      if (!cur.parseText(out->principalId, 512U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "appId") {
      if ((seenMask & (1U << 6U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 6U);
      if (!cur.parseText(out->appId, 512U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "keyVersion") {
      if ((seenMask & (1U << 7U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 7U);
      if (!cur.parseUInt32(&out->keyVersion)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "sessionContext") {
      if ((seenMask & (1U << 8U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 8U);
      if (!cur.parseText(out->sessionContext, 2048U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "signatureHex") {
      if ((seenMask & (1U << 9U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 9U);
      if (!cur.parseText(out->signatureHex, 4096U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "signatureAlgorithm") {
      if ((seenMask & (1U << 10U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 10U);
      if (!cur.parseText(out->signatureAlgorithm, 64U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "certificateChainPem") {
      if ((seenMask & (1U << 11U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 11U);
      if (!cur.parseTextArray(out->certificateChainPem, kMaxCertArrayItems, kMaxStringFieldBytes)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (key == "certificateChainDerBase64") {
      if ((seenMask & (1U << 12U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 12U);
      if (!cur.parseTextArray(out->certificateChainDerBase64, kMaxCertArrayItems, kMaxStringFieldBytes)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (key == "hardwareQuoteHex") {
      if ((seenMask & (1U << 13U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 13U);
      if (!cur.parseOptionalText(out->hardwareQuoteHex, 32'768U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "hardwareClaimsJson") {
      if ((seenMask & (1U << 14U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 14U);
      if (!cur.parseText(out->hardwareClaimsJson, 65'536U)) return OFSN_ERR_INVALID_ARG;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return OFSN_ERR_INVALID_ARG;
    if (ch == ',') { cur.consume(','); continue; }
    if (ch == '}') { cur.consume('}'); break; }
    return OFSN_ERR_INVALID_ARG;
  }

  cur.skipWs();
  if (!cur.atEnd() || seenMask != kAllFieldsMask) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

// 解析严格 13 字段 AttestationVerificationPolicy JSON（拒未知/重复键与非法 UTF-8）。
inline ofsn_status_t parseAttestationPolicyJson(
    const std::uint8_t* const raw,
    const std::uint64_t rawLen,
    AttestationVerificationPolicy* const out) {
  *out = AttestationVerificationPolicy{};
  if (raw == nullptr || rawLen == 0U || rawLen > kMaxAttestInputJsonBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t len = static_cast<std::size_t>(rawLen);
  if (!detail::isValidStrictUtf8(raw, len)) return OFSN_ERR_INVALID_ARG;

  DynamicJsonCursor cur(raw, len);
  if (!cur.consume('{')) return OFSN_ERR_INVALID_ARG;
  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kAllFieldsMask = (1U << 13U) - 1U;
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_ERR_INVALID_ARG;

  while (true) {
    ofsl::ofstd::TextStorage key;
    if (!cur.parseText(key, 64U) || !cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (key == "trustedRootCaPems") {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      if (!cur.parseTextArray(out->trustedRootCaPems, kMaxTrustedRoots, kMaxStringFieldBytes)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (key == "authoritativeNowUnixSec") {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      if (!cur.parseInt64(&out->authoritativeNowUnixSec)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "minAcceptedTimestampUnixSec") {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      if (!cur.parseInt64(&out->minAcceptedTimestampUnixSec)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "maxClockSkewSec") {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 3U);
      if (!cur.parseUInt32(&out->maxClockSkewSec)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "revokedSerialHexList") {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 4U);
      if (!cur.parseTextArray(out->revokedSerialHexList, kMaxRevocationEntries, 128U)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (key == "revokedSpkiSha256HexList") {
      if ((seenMask & (1U << 5U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 5U);
      if (!cur.parseTextArray(out->revokedSpkiSha256HexList, kMaxRevocationEntries, 128U)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (key == "minSecurityLevel") {
      if ((seenMask & (1U << 6U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 6U);
      std::uint32_t lvl = 0U;
      if (!cur.parseUInt32(&lvl) || lvl < 1U || lvl > 5U) return OFSN_ERR_INVALID_ARG;
      out->minSecurityLevel = static_cast<AttestationVerificationLevel>(lvl);
    } else if (key == "expectedNonceHex") {
      if ((seenMask & (1U << 7U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 7U);
      if (!cur.parseText(out->expectedNonceHex, 512U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "expectedFingerprintDigestHex") {
      if ((seenMask & (1U << 8U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 8U);
      if (!cur.parseText(out->expectedFingerprintDigestHex, 128U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "expectedPrincipalId") {
      if ((seenMask & (1U << 9U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 9U);
      if (!cur.parseText(out->expectedPrincipalId, 512U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "expectedAppId") {
      if ((seenMask & (1U << 10U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 10U);
      if (!cur.parseText(out->expectedAppId, 512U)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "minKeyVersion") {
      if ((seenMask & (1U << 11U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 11U);
      if (!cur.parseUInt32(&out->minKeyVersion)) return OFSN_ERR_INVALID_ARG;
    } else if (key == "expectedSessionContext") {
      if ((seenMask & (1U << 12U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 12U);
      if (!cur.parseText(out->expectedSessionContext, 2048U)) return OFSN_ERR_INVALID_ARG;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return OFSN_ERR_INVALID_ARG;
    if (ch == ',') { cur.consume(','); continue; }
    if (ch == '}') { cur.consume('}'); break; }
    return OFSN_ERR_INVALID_ARG;
  }

  cur.skipWs();
  if (!cur.atEnd() || seenMask != kAllFieldsMask) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

// 解析 hardwareClaimsJson 对象中的待验原始二进制载体与绑定辅助字段（空对象 "{}" 合法）。
// 严禁采信任何未签名的 JSON 声明属性位；tpmtPublicHex 仅作为待受 TPMS_CERTIFY_INFO.name 密码学校验的原始字节。
inline bool parseHardwareClaimsHints(
    const ofsl::ofstd::TextStorage& claimsJson,
    ParsedClaimsHints* const out) {
  *out = ParsedClaimsHints{};
  if (claimsJson.empty()) return true;
  const auto* const raw = reinterpret_cast<const std::uint8_t*>(claimsJson.data());
  if (!detail::isValidStrictUtf8(raw, claimsJson.size())) return false;

  DynamicJsonCursor cur(raw, claimsJson.size());
  if (!cur.consume('{')) return false;
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch)) return false;
  if (ch == '}') {
    cur.consume('}');
    cur.skipWs();
    return cur.atEnd();
  }

  while (true) {
    ofsl::ofstd::TextStorage key;
    if (!cur.parseText(key, 128U) || !cur.consume(':')) return false;
    if (key == "tpmtPublicHex") {
      if (out->hasTpmtPublicHex || !cur.parseText(out->tpmtPublicHex, 32'768U)) return false;
      out->hasTpmtPublicHex = true;
    } else if (key == "bindingDigestHex") {
      if (out->hasBindingDigestHex || !cur.parseText(out->bindingDigestHex, 128U)) return false;
      out->hasBindingDigestHex = true;
    } else if (key == "signedPayloadHex") {
      if (out->hasSignedPayloadHex || !cur.parseText(out->signedPayloadHex, 32'768U)) return false;
      out->hasSignedPayloadHex = true;
    } else {
      if (!cur.skipAnyValue(0U)) return false;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return false;
    if (ch == ',') { cur.consume(','); continue; }
    if (ch == '}') { cur.consume('}'); break; }
    return false;
  }
  cur.skipWs();
  return cur.atEnd();
}

// 严格按 UTF-8 字典序编码 AttestationVerificationResult（11 字段）：
// bindingsMatched, chainVerified, leafSerialHex, leafSpkiSha256Hex, leafSubject,
// reasons, revocationChecked, signatureVerified, timeWindowValid, valid, verifiedLevel
inline ofsn_status_t encodeAttestationResultJson(
    const AttestationVerificationResult& result,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  detail::CanonicalBuffer json;
  const auto appendOptStr = [&](const ofsl::ofstd::Optional<ofsl::ofstd::TextStorage>& opt) noexcept -> bool {
    if (!opt.has_value()) return json.appendLit("null");
    return json.appendJsonString(opt->data(), opt->size());
  };

  bool ok = json.appendLit("{\"bindingsMatched\":") && json.appendBool(result.bindingsMatched)
      && json.appendLit(",\"chainVerified\":") && json.appendBool(result.chainVerified)
      && json.appendLit(",\"leafSerialHex\":") && appendOptStr(result.leafSerialHex)
      && json.appendLit(",\"leafSpkiSha256Hex\":") && appendOptStr(result.leafSpkiSha256Hex)
      && json.appendLit(",\"leafSubject\":") && appendOptStr(result.leafSubject)
      && json.appendLit(",\"reasons\":[");
  for (std::size_t i = 0U; ok && i < result.reasons.size(); ++i) {
    if (i > 0U) ok = ok && json.appendChar(',');
    ok = ok && json.appendJsonString(result.reasons[i].data(), result.reasons[i].size());
  }
  ok = ok && json.appendLit("],\"revocationChecked\":") && json.appendBool(result.revocationChecked)
      && json.appendLit(",\"signatureVerified\":") && json.appendBool(result.signatureVerified)
      && json.appendLit(",\"timeWindowValid\":") && json.appendBool(result.timeWindowValid)
      && json.appendLit(",\"valid\":") && json.appendBool(result.valid)
      && json.appendLit(",\"verifiedLevel\":")
      && json.appendInt32(static_cast<std::int32_t>(result.verifiedLevel))
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return detail::writeJsonOutput(json, outBuf, outCap, outLen);
}

}  // namespace ofsl::device_identity::attest_detail

#endif  // OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_CODEC_HPP_

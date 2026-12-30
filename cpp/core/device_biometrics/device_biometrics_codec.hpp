// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// device_biometrics 内部零未授权 STL、零异常 Canonical JSON 编解码与挑战绑定校验辅助头。
#ifndef OPENFSN_OFSL_CPP_CORE_DEVICE_BIOMETRICS_DEVICE_BIOMETRICS_CODEC_HPP_
#define OPENFSN_OFSL_CPP_CORE_DEVICE_BIOMETRICS_DEVICE_BIOMETRICS_CODEC_HPP_

#include "device_biometrics_core.h"
#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

namespace ofsl::device_biometrics::detail {

inline constexpr std::size_t kMaxRequestJsonBytes = 32'768U;
inline constexpr std::size_t kMaxOutJsonBytes = 32'768U;
inline constexpr std::size_t kMinChallengeBytes = 16U;
inline constexpr std::size_t kMaxChallengeBytes = 128U;
inline constexpr std::size_t kMaxAliasBytes = 128U;
inline constexpr std::size_t kMaxPrincipalIdBytes = 256U;
inline constexpr std::size_t kMaxSessionContextBytes = 512U;
inline constexpr std::size_t kMaxReasonBytes = 256U;

// 域分离绑定前缀（含结尾 NUL 共 18 字节）。
inline constexpr char kBiometricBindingPrefix[] = "ofsl-biometric-v1";

inline bool containsControlChar(const char* const data, const std::size_t len) noexcept {
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    if (c < 0x20U || c == 0x7FU) return true;
  }
  return false;
}

inline bool isValidAlias(const char* const data, const std::size_t len) noexcept {
  if (data == nullptr || len == 0U || len > kMaxAliasBytes) return false;
  if (data[0] == '.' || data[0] == '/') return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    const bool ok = (c >= 'A' && c <= 'Z')
        || (c >= 'a' && c <= 'z')
        || (c >= '0' && c <= '9')
        || c == '.' || c == '_' || c == ':' || c == '@' || c == '/' || c == '-';
    if (!ok) return false;
    if (c == '.' && i + 1U < len && data[i + 1U] == '.') return false;
  }
  return true;
}

inline bool isValidTextField(const char* const data, const std::size_t len, const std::size_t maxLen) noexcept {
  if (data == nullptr || len == 0U || len > maxLen) return false;
  if (containsControlChar(data, len)) return false;
  return ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(data), len);
}

inline int hexCharToNibble(const char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline bool bytesAllZero(const std::uint8_t* const data, const std::size_t len) noexcept {
  std::uint8_t acc = 0U;
  for (std::size_t i = 0U; i < len; ++i) acc |= data[i];
  return acc == 0U;
}

inline bool decodeChallengeHex(
    const char* const hex,
    const std::size_t hexLen,
    std::uint8_t outBytes[kMaxChallengeBytes],
    std::size_t* const outLen) noexcept {
  if (outLen == nullptr) return false;
  *outLen = 0U;
  if (hex == nullptr || (hexLen % 2U) != 0U) return false;
  const std::size_t byteLen = hexLen / 2U;
  if (byteLen < kMinChallengeBytes || byteLen > kMaxChallengeBytes) return false;
  for (std::size_t i = 0U; i < byteLen; ++i) {
    const int hi = hexCharToNibble(hex[i * 2U]);
    const int lo = hexCharToNibble(hex[i * 2U + 1U]);
    if (hi < 0 || lo < 0) {
      ofsl::runtime::l0::secure_zero(outBytes, kMaxChallengeBytes);
      return false;
    }
    outBytes[i] = static_cast<std::uint8_t>((hi << 4) | lo);
  }
  if (bytesAllZero(outBytes, byteLen)) {
    ofsl::runtime::l0::secure_zero(outBytes, kMaxChallengeBytes);
    return false;
  }
  *outLen = byteLen;
  return true;
}

inline void storeBe32(std::uint8_t out[4], const std::uint32_t v) noexcept {
  out[0] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
  out[1] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
  out[2] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  out[3] = static_cast<std::uint8_t>(v & 0xFFU);
}

inline void updateLenPrefixed(
    ofsl::runtime::InternalSha256& sha,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  std::uint8_t be[4]{};
  storeBe32(be, static_cast<std::uint32_t>(len));
  sha.update(be, 4U);
  if (len > 0U) sha.update(data, len);
}

// 计算域分离绑定载荷：SHA-256("ofsl-biometric-v1\0" || len(challenge) || challenge || len(principalId) || principalId || len(keyAlias) || keyAlias || len(sessionContext) || sessionContext)。
inline void computeBiometricBindingDigest(
    const std::uint8_t* const challengeBytes,
    const std::size_t challengeLen,
    const char* const principalId,
    const std::size_t principalLen,
    const char* const keyAlias,
    const std::size_t aliasLen,
    const char* const sessionContext,
    const std::size_t sessionLen,
    std::uint8_t outDigest[32]) noexcept {
  ofsl::runtime::InternalSha256 sha;
  sha.update(
      reinterpret_cast<const std::uint8_t*>(kBiometricBindingPrefix),
      sizeof(kBiometricBindingPrefix));
  updateLenPrefixed(sha, challengeBytes, challengeLen);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(principalId), principalLen);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(keyAlias), aliasLen);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(sessionContext), sessionLen);
  sha.final(outDigest);
}

inline void encodeLowerHex(
    const std::uint8_t* const data,
    const std::size_t len,
    ofsl::ofstd::TextStorage& outHex) {
  static constexpr char kHex[] = "0123456789abcdef";
  outHex.clear();
  outHex.reserve(len * 2U);
  for (std::size_t i = 0U; i < len; ++i) {
    outHex.push_back(kHex[(data[i] >> 4U) & 0x0FU]);
    outHex.push_back(kHex[data[i] & 0x0FU]);
  }
}

class CanonicalBuffer final {
public:
  CanonicalBuffer() noexcept = default;
  ~CanonicalBuffer() noexcept { delete[] data_; }
  CanonicalBuffer(const CanonicalBuffer&) = delete;
  CanonicalBuffer& operator=(const CanonicalBuffer&) = delete;

  bool append(const char* const src, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (len > kMaxOutJsonBytes || size_ > kMaxOutJsonBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = (capacity_ == 0U) ? 256U : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxOutJsonBytes / 2U) ? (nextCap * 2U) : kMaxOutJsonBytes;
      }
      if (nextCap < needed) return false;
      char* const next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0U) std::memcpy(next, data_, size_);
      delete[] data_;
      data_ = next;
      capacity_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* const lit) noexcept { return append(lit, std::strlen(lit)); }
  bool appendChar(const char c) noexcept { return append(&c, 1U); }
  bool appendBool(const bool v) noexcept { return appendLit(v ? "true" : "false"); }

  bool appendInt32(const std::int32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendInt64Quoted(const std::int64_t value) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    if (res.ec != std::errc{}) return false;
    return appendChar('"') && append(buf, static_cast<std::size_t>(res.ptr - buf)) && appendChar('"');
  }

  bool appendUInt64Quoted(const std::uint64_t value) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    if (res.ec != std::errc{}) return false;
    return appendChar('"') && append(buf, static_cast<std::size_t>(res.ptr - buf)) && appendChar('"');
  }

  bool appendJsonString(const char* const src, const std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0U; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = nullptr;
      switch (c) {
        case '"': esc = "\\\""; break;
        case '\\': esc = "\\\\"; break;
        case '\b': esc = "\\b"; break;
        case '\f': esc = "\\f"; break;
        case '\n': esc = "\\n"; break;
        case '\r': esc = "\\r"; break;
        case '\t': esc = "\\t"; break;
        default: break;
      }
      if (esc != nullptr) {
        if (!appendLit(esc)) return false;
      } else if (c < 0x20U) {
        const char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4U) & 0x0FU], kHex[c & 0x0FU]};
        if (!append(u, 6U)) return false;
      } else {
        if (!appendChar(static_cast<char>(c))) return false;
      }
    }
    return appendChar('"');
  }

  const char* data() const noexcept { return data_; }
  std::size_t size() const noexcept { return size_; }

private:
  char* data_ = nullptr;
  std::size_t size_ = 0U;
  std::size_t capacity_ = 0U;
};

inline ofsn_status_t writeJsonOutput(
    const CanonicalBuffer& buf,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(buf.size());
  if (outBuf == nullptr && outCap == 0U) return OFSN_OK;
  if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0U) std::memcpy(outBuf, buf.data(), buf.size());
  return OFSN_OK;
}

class StrictJsonCursor final {
public:
  StrictJsonCursor(const std::uint8_t* const data, const std::size_t len) noexcept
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

  bool parseString(char* const out, const std::size_t outCap, std::size_t* const outLen) noexcept {
    skipWs();
    if (out == nullptr || outCap == 0U || outLen == nullptr) return false;
    *outLen = 0U;
    out[0] = '\0';
    if (pos_ >= len_ || data_[pos_] != '"') return false;
    ++pos_;
    std::size_t written = 0U;
    while (pos_ < len_) {
      const std::uint8_t c = data_[pos_++];
      if (c == '"') {
        out[written] = '\0';
        *outLen = written;
        return true;
      }
      if (c < 0x20U) return false;
      if (c != '\\') {
        if (written + 1U >= outCap) return false;
        out[written++] = static_cast<char>(c);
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
        if (written + 1U >= outCap) return false;
        out[written++] = decoded;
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
      if (!appendCodePointUtf8(cp, out, outCap, &written)) return false;
    }
    return false;
  }

private:
  bool parseHex4(std::uint32_t* const out) noexcept {
    if (pos_ + 4U > len_) return false;
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const int nib = hexCharToNibble(static_cast<char>(data_[pos_++]));
      if (nib < 0) return false;
      v = (v << 4U) | static_cast<std::uint32_t>(nib);
    }
    *out = v;
    return true;
  }

  static bool appendCodePointUtf8(
      const std::uint32_t cp,
      char* const out,
      const std::size_t outCap,
      std::size_t* const written) noexcept {
    if (cp <= 0x7FU) {
      if (*written + 1U >= outCap) return false;
      out[(*written)++] = static_cast<char>(cp);
      return true;
    }
    if (cp <= 0x7FFU) {
      if (*written + 2U >= outCap) return false;
      out[(*written)++] = static_cast<char>(0xC0U | (cp >> 6U));
      out[(*written)++] = static_cast<char>(0x80U | (cp & 0x3FU));
      return true;
    }
    if (cp <= 0xFFFFU) {
      if (*written + 3U >= outCap) return false;
      out[(*written)++] = static_cast<char>(0xE0U | (cp >> 12U));
      out[(*written)++] = static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU));
      out[(*written)++] = static_cast<char>(0x80U | (cp & 0x3FU));
      return true;
    }
    if (cp <= 0x10FFFFU) {
      if (*written + 4U >= outCap) return false;
      out[(*written)++] = static_cast<char>(0xF0U | (cp >> 18U));
      out[(*written)++] = static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU));
      out[(*written)++] = static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU));
      out[(*written)++] = static_cast<char>(0x80U | (cp & 0x3FU));
      return true;
    }
    return false;
  }

  const std::uint8_t* data_ = nullptr;
  std::size_t len_ = 0U;
  std::size_t pos_ = 0U;
};

struct ParsedSignRequest final {
  char challengeHex[kMaxChallengeBytes * 2U + 1U]{};
  std::size_t challengeHexLen = 0U;
  char keyAlias[kMaxAliasBytes + 1U]{};
  std::size_t keyAliasLen = 0U;
  char principalId[kMaxPrincipalIdBytes + 1U]{};
  std::size_t principalIdLen = 0U;
  char sessionContext[kMaxSessionContextBytes + 1U]{};
  std::size_t sessionContextLen = 0U;
  char reason[kMaxReasonBytes + 1U]{};
  std::size_t reasonLen = 0U;
  bool allowDevicePinFallback = false;
};

// 解析 BiometricSignRequest JSON（6 必填字段，缺 challengeHex 或非法值返回 INVALID_CHALLENGE）。
inline ofsn_status_t parseSignRequestJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedSignRequest* const out) noexcept {
  *out = ParsedSignRequest{};
  if (input == nullptr || inputLen == 0U || inputLen > kMaxRequestJsonBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!ofsl::runtime::is_valid_utf8(input, len)) return OFSN_ERR_INVALID_ARG;

  StrictJsonCursor cur(input, len);
  if (!cur.consume('{')) return OFSN_ERR_INVALID_ARG;

  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kAllMask = (1U << 6U) - 1U;

  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE;

  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) return OFSN_ERR_INVALID_ARG;
    if (!cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (std::strcmp(key, "challengeHex") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      if (!cur.parseString(out->challengeHex, sizeof(out->challengeHex), &out->challengeHexLen)) {
        return OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE;
      }
    } else if (std::strcmp(key, "keyAlias") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      if (!cur.parseString(out->keyAlias, sizeof(out->keyAlias), &out->keyAliasLen)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "principalId") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      if (!cur.parseString(out->principalId, sizeof(out->principalId), &out->principalIdLen)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "sessionContext") == 0) {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 3U);
      if (!cur.parseString(out->sessionContext, sizeof(out->sessionContext), &out->sessionContextLen)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "reason") == 0) {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 4U);
      if (!cur.parseString(out->reason, sizeof(out->reason), &out->reasonLen)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "allowDevicePinFallback") == 0) {
      if ((seenMask & (1U << 5U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 5U);
      if (!cur.parseBool(&out->allowDevicePinFallback)) return OFSN_ERR_INVALID_ARG;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return OFSN_ERR_INVALID_ARG;
    if (ch == ',') {
      cur.consume(',');
      continue;
    }
    if (ch == '}') {
      cur.consume('}');
      break;
    }
    return OFSN_ERR_INVALID_ARG;
  }

  cur.skipWs();
  if (!cur.atEnd()) return OFSN_ERR_INVALID_ARG;
  if ((seenMask & (1U << 0U)) == 0U) return OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE;
  if (seenMask != kAllMask) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

// 按 UTF-8 字典序序列化 BiometricCapabilities（7 字段）。
inline ofsn_status_t encodeCapabilitiesJson(
    const BiometricCapabilities& caps,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  CanonicalBuffer buf;
  const bool ok = buf.appendLit("{\"authLevel\":")
      && buf.appendInt32(static_cast<std::int32_t>(caps.authLevel))
      && buf.appendLit(",\"available\":")
      && buf.appendBool(caps.available)
      && buf.appendLit(",\"biometricKind\":")
      && buf.appendInt32(static_cast<std::int32_t>(caps.biometricKind))
      && buf.appendLit(",\"detail\":")
      && buf.appendJsonString(caps.detail.data(), caps.detail.size())
      && buf.appendLit(",\"enrolled\":")
      && buf.appendBool(caps.enrolled)
      && buf.appendLit(",\"hardwareKeySignSupported\":")
      && buf.appendBool(caps.hardwareKeySignSupported)
      && buf.appendLit(",\"webAuthnBridge\":")
      && buf.appendBool(caps.webAuthnBridge)
      && buf.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(buf, outBuf, outCap, outLen);
}

// 按 UTF-8 字典序序列化 BiometricSignAssertion（6 字段，signCounter/authenticatedAtUnixSec 带引号）。
inline ofsn_status_t encodeSignAssertionJson(
    const BiometricSignAssertion& assertion,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  CanonicalBuffer buf;
  const bool ok = buf.appendLit("{\"algorithm\":")
      && buf.appendJsonString(assertion.algorithm.data(), assertion.algorithm.size())
      && buf.appendLit(",\"authLevel\":")
      && buf.appendInt32(static_cast<std::int32_t>(assertion.authLevel))
      && buf.appendLit(",\"authenticatedAtUnixSec\":")
      && buf.appendInt64Quoted(assertion.authenticatedAtUnixSec)
      && buf.appendLit(",\"publicKeySpkiBase64\":")
      && buf.appendJsonString(assertion.publicKeySpkiBase64.data(), assertion.publicKeySpkiBase64.size())
      && buf.appendLit(",\"signCounter\":")
      && buf.appendUInt64Quoted(assertion.signCounter)
      && buf.appendLit(",\"signatureHex\":")
      && buf.appendJsonString(assertion.signatureHex.data(), assertion.signatureHex.size())
      && buf.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(buf, outBuf, outCap, outLen);
}

}  // namespace ofsl::device_biometrics::detail

#endif  // OPENFSN_OFSL_CPP_CORE_DEVICE_BIOMETRICS_DEVICE_BIOMETRICS_CODEC_HPP_

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// hardware_attestation Core 实现：P14 权限复验、线程安全滑动窗口限流（30 次/分钟）、
// 强挑战输入校验、确定性绑定摘要计算与 6 宿主 PAL 编排（零未授权 STL、零异常）。
#include "hardware_attestation_core.h"

#include "../../pal/hardware_attestation/hardware_attestation_pal.hpp"
#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <charconv>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <mutex>
#include <new>

namespace ofsl::hardware_attestation {
namespace {

inline constexpr std::size_t kMaxRequestJsonBytes = 65'536U;
inline constexpr std::size_t kMaxResponseJsonBytes = 65'536U;
inline constexpr std::size_t kMinNonceBytes = 16U;
inline constexpr std::size_t kMaxNonceBytes = 128U;
inline constexpr std::size_t kMaxPrincipalOrAppBytes = 256U;
inline constexpr std::size_t kMaxSessionContextBytes = 1024U;
inline constexpr char kBindingDomainPrefix[] = "ofsl-hw-l4-v1";  // 含结尾 NUL 共 14 字节
inline constexpr char kEvidenceSchemaVersion[] = "ofsl.attest.v1";
inline constexpr char kRequiredPermission[] = "hardware.attest";

// 线程安全滑动窗口限流器：复用 ofsn_security_limits.h 定义的 tpmMaxCallsPerMin = 30 / 60000 ms。
class AttestationRateLimiter final {
public:
  static constexpr std::size_t kMaxCalls =
      static_cast<std::size_t>(OFSN_LIMIT_TPM_MAX_CALLS_PER_MIN_DEFAULT);
  static constexpr std::uint64_t kWindowMs = OFSN_LIMIT_TPM_MAX_CALLS_PER_MIN_WINDOW_MS;

  std::uint32_t queryRemaining(const std::uint64_t nowMs) noexcept {
    std::lock_guard<std::mutex> lock(mu_);
    evictExpiredLocked(nowMs);
    return static_cast<std::uint32_t>(kMaxCalls - count_);
  }

  bool acquireSlot(const std::uint64_t nowMs) noexcept {
    std::lock_guard<std::mutex> lock(mu_);
    evictExpiredLocked(nowMs);
    if (count_ >= kMaxCalls) return false;
    timestamps_[(head_ + count_) % kMaxCalls] = nowMs;
    ++count_;
    return true;
  }

private:
  void evictExpiredLocked(const std::uint64_t nowMs) noexcept {
    while (count_ > 0U) {
      const std::uint64_t oldest = timestamps_[head_];
      if (nowMs >= oldest && (nowMs - oldest) >= kWindowMs) {
        head_ = (head_ + 1U) % kMaxCalls;
        --count_;
      } else {
        break;
      }
    }
  }

  std::mutex mu_;
  std::uint64_t timestamps_[kMaxCalls]{};
  std::size_t head_ = 0U;
  std::size_t count_ = 0U;
};

AttestationRateLimiter& rateLimiter() noexcept {
  static AttestationRateLimiter limiter;
  return limiter;
}

std::uint64_t currentMonotonicMs() noexcept {
  const auto now = std::chrono::steady_clock::now().time_since_epoch();
  const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now).count();
  return ms > 0 ? static_cast<std::uint64_t>(ms) : 0ULL;
}

ofsn_status_t verifyHardwareAttestPermission(const ofsn_context_t* const context) noexcept {
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  std::int32_t allowed = 0;
  const ofsn_status_t st = ofsn_context_has_permission(
      context, kRequiredPermission, sizeof(kRequiredPermission) - 1U, &allowed);
  if (st != OFSN_OK) return st;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

bool isValidStrictUtf8(const std::uint8_t* const data, const std::size_t len) noexcept {
  if (data == nullptr) return len == 0U;
  std::size_t i = 0U;
  while (i < len) {
    const std::uint8_t b0 = data[i];
    if (b0 < 0x80U) {
      ++i;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len || (data[i + 1U] & 0xC0U) != 0x80U) return false;
      i += 2U;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return false;
      if (b0 == 0xE0U && b1 < 0xA0U) return false;
      if (b0 == 0xEDU && b1 >= 0xA0U) return false;
      i += 3U;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      const std::uint8_t b3 = data[i + 3U];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) return false;
      if (b0 == 0xF0U && b1 < 0x90U) return false;
      if (b0 == 0xF4U && b1 > 0x8FU) return false;
      i += 4U;
      continue;
    }
    return false;
  }
  return true;
}

int hexNibble(const char ch) noexcept {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
  if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
  return -1;
}

bool decodeHexBytes(
    const char* const hex,
    const std::size_t hexLen,
    std::uint8_t* const out,
    const std::size_t outCap,
    std::size_t* const outLen,
    char* const outLowerHex,
    const std::size_t outLowerCap) noexcept {
  if (hex == nullptr || out == nullptr || outLen == nullptr) return false;
  if (hexLen == 0U || (hexLen % 2U) != 0U) return false;
  const std::size_t byteLen = hexLen / 2U;
  if (byteLen > outCap) return false;
  if (outLowerHex != nullptr && hexLen + 1U > outLowerCap) return false;
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < byteLen; ++i) {
    const int hi = hexNibble(hex[i * 2U]);
    const int lo = hexNibble(hex[i * 2U + 1U]);
    if (hi < 0 || lo < 0) return false;
    const std::uint8_t v = static_cast<std::uint8_t>((hi << 4) | lo);
    out[i] = v;
    if (outLowerHex != nullptr) {
      outLowerHex[i * 2U] = kHex[static_cast<std::size_t>(hi)];
      outLowerHex[i * 2U + 1U] = kHex[static_cast<std::size_t>(lo)];
    }
  }
  if (outLowerHex != nullptr) outLowerHex[hexLen] = '\0';
  *outLen = byteLen;
  return true;
}

bool isAllZero(const std::uint8_t* const bytes, const std::size_t len) noexcept {
  std::uint8_t acc = 0U;
  for (std::size_t i = 0U; i < len; ++i) acc |= bytes[i];
  return acc == 0U;
}

void storeBe32(std::uint8_t out[4], const std::uint32_t v) noexcept {
  out[0] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
  out[1] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
  out[2] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  out[3] = static_cast<std::uint8_t>(v & 0xFFU);
}

void updateLenPrefixed(
    ofsl::runtime::InternalSha256& sha,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  std::uint8_t be[4]{};
  storeBe32(be, static_cast<std::uint32_t>(len));
  sha.update(be, 4U);
  if (len > 0U) sha.update(data, len);
}

// 确定性 HW-L4 挑战绑定摘要公式（与 device_identity.verifyAttestation 100% 同源）：
// SHA-256("ofsl-hw-l4-v1\0" || len32be(nonce)||nonce || len32be(64)||fpHexLower
//         || len32be(principal)||principal || len32be(app)||app || u32be(keyVersion)
//         || len32be(sessionContext)||sessionContext)
void computeDeterministicBindingDigest(
    const std::uint8_t* const nonceBytes,
    const std::size_t nonceLen,
    const char* const fpHexLower64,
    const char* const principalId,
    const std::size_t principalLen,
    const char* const appId,
    const std::size_t appLen,
    const std::uint32_t keyVersion,
    const char* const sessionContext,
    const std::size_t sessionLen,
    std::uint8_t outDigest[32],
    char outHex65[65]) noexcept {
  ofsl::runtime::InternalSha256 sha;
  sha.update(reinterpret_cast<const std::uint8_t*>(kBindingDomainPrefix), sizeof(kBindingDomainPrefix));
  updateLenPrefixed(sha, nonceBytes, nonceLen);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(fpHexLower64), 64U);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(principalId), principalLen);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(appId), appLen);
  std::uint8_t kvBe[4]{};
  storeBe32(kvBe, keyVersion);
  sha.update(kvBe, 4U);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(sessionContext), sessionLen);
  sha.final(outDigest);

  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < 32U; ++i) {
    outHex65[i * 2U] = kHex[(outDigest[i] >> 4U) & 0x0FU];
    outHex65[i * 2U + 1U] = kHex[outDigest[i] & 0x0FU];
  }
  outHex65[64] = '\0';
}

// 零 STL / 零异常的紧凑 Canonical JSON 输出缓冲。
class JsonWriter final {
public:
  JsonWriter() noexcept = default;
  ~JsonWriter() noexcept { delete[] data_; }
  JsonWriter(const JsonWriter&) = delete;
  JsonWriter& operator=(const JsonWriter&) = delete;

  bool append(const char* const src, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (len > kMaxResponseJsonBytes || size_ > kMaxResponseJsonBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > cap_) {
      std::size_t nextCap = (cap_ == 0U) ? 256U : cap_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxResponseJsonBytes / 2U) ? (nextCap * 2U) : kMaxResponseJsonBytes;
      }
      if (nextCap < needed) return false;
      char* const next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0U) std::memcpy(next, data_, size_);
      delete[] data_;
      data_ = next;
      cap_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* const lit) noexcept { return append(lit, std::strlen(lit)); }
  bool appendChar(const char c) noexcept { return append(&c, 1U); }
  bool appendBool(const bool v) noexcept { return appendLit(v ? "true" : "false"); }

  bool appendInt32(const std::int32_t v) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), v, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendUInt32(const std::uint32_t v) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), v, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendInt64(const std::int64_t v) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), v, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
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
  std::size_t cap_ = 0U;
};

ofsn_status_t writeJsonOutput(
    const JsonWriter& json,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(json.size());
  if (outBuf == nullptr && outCap == 0U) return OFSN_OK;
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0U) std::memcpy(outBuf, json.data(), json.size());
  return OFSN_OK;
}

// 严格 RFC 8259 JSON 光标（零 STL、零异常）。
class RequestJsonCursor final {
public:
  RequestJsonCursor(const std::uint8_t* const data, const std::size_t len) noexcept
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
    if (pos_ >= len_) return false;
    const char first = static_cast<char>(data_[pos_]);
    if (first < '0' || first > '9') return false;
    if (first == '0') {
      ++pos_;
      if (pos_ < len_) {
        const char next = static_cast<char>(data_[pos_]);
        if ((next >= '0' && next <= '9') || next == '.' || next == 'e' || next == 'E') return false;
      }
      *out = 0U;
      return true;
    }
    std::uint64_t val = 0ULL;
    while (pos_ < len_) {
      const char c = static_cast<char>(data_[pos_]);
      if (c >= '0' && c <= '9') {
        val = val * 10ULL + static_cast<std::uint64_t>(c - '0');
        if (val > static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)())) return false;
        ++pos_;
      } else if (c == '.' || c == 'e' || c == 'E') {
        return false;
      } else {
        break;
      }
    }
    *out = static_cast<std::uint32_t>(val);
    return true;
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
      if (!appendUtf8(cp, out, outCap, &written)) return false;
    }
    return false;
  }

private:
  bool parseHex4(std::uint32_t* const out) noexcept {
    if (pos_ + 4U > len_) return false;
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const int d = hexNibble(static_cast<char>(data_[pos_++]));
      if (d < 0) return false;
      v = (v << 4U) | static_cast<std::uint32_t>(d);
    }
    *out = v;
    return true;
  }

  static bool appendUtf8(
      const std::uint32_t cp,
      char* const out,
      const std::size_t cap,
      std::size_t* const written) noexcept {
    if (cp <= 0x7FU) {
      if (*written + 1U >= cap) return false;
      out[(*written)++] = static_cast<char>(cp);
      return true;
    }
    if (cp <= 0x7FFU) {
      if (*written + 2U >= cap) return false;
      out[(*written)++] = static_cast<char>(0xC0U | (cp >> 6U));
      out[(*written)++] = static_cast<char>(0x80U | (cp & 0x3FU));
      return true;
    }
    if (cp <= 0xFFFFU) {
      if (*written + 3U >= cap) return false;
      out[(*written)++] = static_cast<char>(0xE0U | (cp >> 12U));
      out[(*written)++] = static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU));
      out[(*written)++] = static_cast<char>(0x80U | (cp & 0x3FU));
      return true;
    }
    if (cp <= 0x10FFFFU) {
      if (*written + 4U >= cap) return false;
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

struct ParsedRequest final {
  char nonceHex[257]{};
  std::size_t nonceHexLen = 0U;
  char fingerprintDigestHex[65]{};
  std::size_t fpLen = 0U;
  char principalId[kMaxPrincipalOrAppBytes + 1U]{};
  std::size_t principalLen = 0U;
  char appId[kMaxPrincipalOrAppBytes + 1U]{};
  std::size_t appLen = 0U;
  std::uint32_t keyVersion = 0U;
  char sessionContext[kMaxSessionContextBytes + 1U]{};
  std::size_t sessionLen = 0U;
  bool includeRawCbor = false;
};

ofsn_status_t parseAttestationRequestJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedRequest* const out) noexcept {
  *out = ParsedRequest{};
  if (input == nullptr || inputLen == 0U || inputLen > kMaxRequestJsonBytes) {
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!isValidStrictUtf8(input, len)) {
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
  }

  RequestJsonCursor cur(input, len);
  if (!cur.consume('{')) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;

  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kAllFieldsMask = (1U << 7U) - 1U;
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;

  while (true) {
    char key[40]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) {
      return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
    }
    if (!cur.consume(':')) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;

    if (std::strcmp(key, "nonceHex") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      seenMask |= (1U << 0U);
      if (!cur.parseString(out->nonceHex, sizeof(out->nonceHex), &out->nonceHexLen)) {
        return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_NONCE_INVALID;
      }
    } else if (std::strcmp(key, "fingerprintDigestHex") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      seenMask |= (1U << 1U);
      if (!cur.parseString(out->fingerprintDigestHex, sizeof(out->fingerprintDigestHex), &out->fpLen)) {
        return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      }
    } else if (std::strcmp(key, "principalId") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      seenMask |= (1U << 2U);
      if (!cur.parseString(out->principalId, sizeof(out->principalId), &out->principalLen)) {
        return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      }
    } else if (std::strcmp(key, "appId") == 0) {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      seenMask |= (1U << 3U);
      if (!cur.parseString(out->appId, sizeof(out->appId), &out->appLen)) {
        return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      }
    } else if (std::strcmp(key, "keyVersion") == 0) {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      seenMask |= (1U << 4U);
      if (!cur.parseUInt32(&out->keyVersion)) {
        return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      }
    } else if (std::strcmp(key, "sessionContext") == 0) {
      if ((seenMask & (1U << 5U)) != 0U) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      seenMask |= (1U << 5U);
      if (!cur.parseString(out->sessionContext, sizeof(out->sessionContext), &out->sessionLen)) {
        return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      }
    } else if (std::strcmp(key, "includeRawCbor") == 0) {
      if ((seenMask & (1U << 6U)) != 0U) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      seenMask |= (1U << 6U);
      if (!cur.parseBool(&out->includeRawCbor)) {
        return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
      }
    } else {
      return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
    if (ch == ',') {
      cur.consume(',');
      continue;
    }
    if (ch == '}') {
      cur.consume('}');
      break;
    }
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
  }

  cur.skipWs();
  if (!cur.atEnd() || seenMask != kAllFieldsMask) {
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
  }
  return OFSN_OK;
}

}  // namespace

ofsn_status_t getCapabilities(
    const ofsn_context_t* const context,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;

  const ofsn_status_t permSt = verifyHardwareAttestPermission(context);
  if (permSt != OFSN_OK) return permSt;

  ofsl::pal::hardware_attestation::PalCapabilities caps{};
  const ofsn_status_t palSt = ofsl::pal::hardware_attestation::probe_platform_capabilities(&caps);
  if (palSt != OFSN_OK) return palSt;

  const std::uint32_t limitPerMin =
      static_cast<std::uint32_t>(OFSN_LIMIT_TPM_MAX_CALLS_PER_MIN_DEFAULT);
  const std::uint32_t remaining = rateLimiter().queryRemaining(currentMonotonicMs());

  // 键按 UTF-8 字典序：detail, providerKind, rateLimitPerMinute, remainingQuota,
  // securityLevel, supported, teeAvailable, tpmAvailable
  JsonWriter json;
  const bool ok = json.appendLit("{\"detail\":")
      && json.appendJsonString(caps.detail, std::strlen(caps.detail))
      && json.appendLit(",\"providerKind\":") && json.appendInt32(caps.providerKind)
      && json.appendLit(",\"rateLimitPerMinute\":") && json.appendUInt32(limitPerMin)
      && json.appendLit(",\"remainingQuota\":") && json.appendUInt32(remaining)
      && json.appendLit(",\"securityLevel\":") && json.appendInt32(caps.securityLevel)
      && json.appendLit(",\"supported\":") && json.appendBool(caps.supported)
      && json.appendLit(",\"teeAvailable\":") && json.appendBool(caps.teeAvailable)
      && json.appendLit(",\"tpmAvailable\":") && json.appendBool(caps.tpmAvailable)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t attest(
    const ofsn_context_t* const context,
    const std::uint8_t* const request,
    const std::uint64_t request_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (request == nullptr && request_len != 0U) return OFSN_ERR_NULL_PTR;

  const ofsn_status_t permSt = verifyHardwareAttestPermission(context);
  if (permSt != OFSN_OK) return permSt;

#if defined(__wasm__) || defined(__EMSCRIPTEN__)
  return OFSN_ERR_NOT_SUPPORTED;
#else
  ParsedRequest parsed{};
  const ofsn_status_t parseSt = parseAttestationRequestJson(request, request_len, &parsed);
  if (parseSt != OFSN_OK) return parseSt;

  // 校验挑战随机数 nonceHex：偶数 hex、解码后 >= 16 字节且非全零。
  std::uint8_t nonceBytes[kMaxNonceBytes]{};
  std::size_t nonceBytesLen = 0U;
  char nonceLowerHex[257]{};
  if (!decodeHexBytes(
          parsed.nonceHex,
          parsed.nonceHexLen,
          nonceBytes,
          sizeof(nonceBytes),
          &nonceBytesLen,
          nonceLowerHex,
          sizeof(nonceLowerHex))
      || nonceBytesLen < kMinNonceBytes
      || isAllZero(nonceBytes, nonceBytesLen)) {
    ofsl::runtime::l0::secure_zero(nonceBytes, sizeof(nonceBytes));
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_NONCE_INVALID;
  }

  // 校验 fingerprintDigestHex (64 hex)、principalId、appId、keyVersion >= 1 与 sessionContext。
  std::uint8_t fpBytes[32]{};
  std::size_t fpBytesLen = 0U;
  char fpLowerHex[65]{};
  if (parsed.fpLen != 64U
      || !decodeHexBytes(
          parsed.fingerprintDigestHex,
          parsed.fpLen,
          fpBytes,
          sizeof(fpBytes),
          &fpBytesLen,
          fpLowerHex,
          sizeof(fpLowerHex))
      || fpBytesLen != 32U
      || parsed.principalLen == 0U
      || parsed.principalLen > kMaxPrincipalOrAppBytes
      || parsed.appLen == 0U
      || parsed.appLen > kMaxPrincipalOrAppBytes
      || parsed.keyVersion < 1U
      || parsed.sessionLen == 0U
      || parsed.sessionLen > kMaxSessionContextBytes) {
    ofsl::runtime::l0::secure_zero(nonceBytes, sizeof(nonceBytes));
    ofsl::runtime::l0::secure_zero(fpBytes, sizeof(fpBytes));
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST;
  }
  ofsl::runtime::l0::secure_zero(fpBytes, sizeof(fpBytes));

  // 线程安全滑动窗口限流：每分钟最多 30 次硬件证明调用。
  if (!rateLimiter().acquireSlot(currentMonotonicMs())) {
    ofsl::runtime::l0::secure_zero(nonceBytes, sizeof(nonceBytes));
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_RATE_LIMITED;
  }

  // Core 层统一计算确定性挑战绑定摘要，杜绝各宿主 PAL 拼接规则漂移。
  ofsl::pal::hardware_attestation::PalAttestationInput palInput{};
  computeDeterministicBindingDigest(
      nonceBytes,
      nonceBytesLen,
      fpLowerHex,
      parsed.principalId,
      parsed.principalLen,
      parsed.appId,
      parsed.appLen,
      parsed.keyVersion,
      parsed.sessionContext,
      parsed.sessionLen,
      palInput.bindingDigest,
      palInput.bindingDigestHex);
  ofsl::runtime::l0::secure_zero(nonceBytes, sizeof(nonceBytes));

  std::memcpy(palInput.nonceHex, nonceLowerHex, std::strlen(nonceLowerHex) + 1U);
  std::memcpy(palInput.fingerprintDigestHex, fpLowerHex, 65U);
  std::memcpy(palInput.principalId, parsed.principalId, parsed.principalLen + 1U);
  std::memcpy(palInput.appId, parsed.appId, parsed.appLen + 1U);
  palInput.keyVersion = parsed.keyVersion;
  std::memcpy(palInput.sessionContext, parsed.sessionContext, parsed.sessionLen + 1U);
  palInput.includeRawCbor = parsed.includeRawCbor;

  ofsl::pal::hardware_attestation::PalAttestationOutput palOut{};
  const ofsn_status_t palSt = ofsl::pal::hardware_attestation::execute_platform_attestation(palInput, &palOut);
  ofsl::runtime::l0::secure_zero(&palInput, sizeof(palInput));
  if (palSt != OFSN_OK) {
    ofsl::runtime::l0::secure_zero(&palOut, sizeof(palOut));
    return palSt;
  }

  // 键按 UTF-8 字典序排列（17 字段）：
  // appId, attestationLevel, certificateChainDerBase64, certificateChainPem, fingerprintDigestHex,
  // hardwareClaimsJson, hardwareQuoteHex, issuedAtUnixSec, keyVersion, nonceHex, principalId,
  // providerKind, rawCborBase64, schemaVersion, sessionContext, signatureAlgorithm, signatureHex
  JsonWriter json;
  bool ok = json.appendLit("{\"appId\":")
      && json.appendJsonString(parsed.appId, parsed.appLen)
      && json.appendLit(",\"attestationLevel\":") && json.appendInt32(palOut.attestationLevel)
      && json.appendLit(",\"certificateChainDerBase64\":[");
  const std::size_t derCount = palOut.omitCertDerBase64 ? 0U : palOut.certChainCount;
  for (std::size_t i = 0U; ok && i < derCount; ++i) {
    if (i > 0U) ok = ok && json.appendChar(',');
    ok = ok && json.appendJsonString(
        palOut.certChainDerBase64[i], std::strlen(palOut.certChainDerBase64[i]));
  }
  ok = ok && json.appendLit("],\"certificateChainPem\":[");
  for (std::size_t i = 0U; ok && i < palOut.certChainCount; ++i) {
    if (i > 0U) ok = ok && json.appendChar(',');
    ok = ok && json.appendJsonString(
        palOut.certChainPem[i], std::strlen(palOut.certChainPem[i]));
  }
  ok = ok && json.appendLit("],\"fingerprintDigestHex\":")
      && json.appendJsonString(fpLowerHex, 64U)
      && json.appendLit(",\"hardwareClaimsJson\":")
      && json.appendJsonString(palOut.hardwareClaimsJson, std::strlen(palOut.hardwareClaimsJson))
      && json.appendLit(",\"hardwareQuoteHex\":")
      && (palOut.hasHardwareQuote
              ? json.appendJsonString(palOut.hardwareQuoteHex, std::strlen(palOut.hardwareQuoteHex))
              : json.appendLit("null"))
      && json.appendLit(",\"issuedAtUnixSec\":") && json.appendInt64(palOut.issuedAtUnixSec)
      && json.appendLit(",\"keyVersion\":") && json.appendUInt32(parsed.keyVersion)
      && json.appendLit(",\"nonceHex\":") && json.appendJsonString(nonceLowerHex, std::strlen(nonceLowerHex))
      && json.appendLit(",\"principalId\":") && json.appendJsonString(parsed.principalId, parsed.principalLen)
      && json.appendLit(",\"providerKind\":") && json.appendInt32(palOut.providerKind)
      && json.appendLit(",\"rawCborBase64\":null")
      && json.appendLit(",\"schemaVersion\":")
      && json.appendJsonString(kEvidenceSchemaVersion, sizeof(kEvidenceSchemaVersion) - 1U)
      && json.appendLit(",\"sessionContext\":")
      && json.appendJsonString(parsed.sessionContext, parsed.sessionLen)
      && json.appendLit(",\"signatureAlgorithm\":")
      && json.appendJsonString(palOut.signatureAlgorithm, std::strlen(palOut.signatureAlgorithm))
      && json.appendLit(",\"signatureHex\":")
      && json.appendJsonString(palOut.signatureHex, std::strlen(palOut.signatureHex))
      && json.appendChar('}');
  ofsl::runtime::l0::secure_zero(&palOut, sizeof(palOut));
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
#endif
}

}  // namespace ofsl::hardware_attestation

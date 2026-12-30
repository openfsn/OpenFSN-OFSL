// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// cache 内部纯 C++ 无未授权 STL 辅助头：严格 JSON 编解码、Base64 编码、O(1) 开放寻址哈希表与双向 LRU 链表。
#ifndef OPENFSN_OFSL_CPP_CORE_CACHE_CACHE_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_CACHE_CACHE_INTERNAL_HPP_

#include "cache_core.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>

namespace ofsl::cache::detail {

inline constexpr std::size_t kMaxOptionsJsonBytes = 16'384U;
inline constexpr std::size_t kMaxTenantSegmentBytes = 256U;
inline constexpr std::size_t kMaxCacheKeyBytes = 1'024U;
inline constexpr std::size_t kMaxOutJsonBytes = 96U * 1024U * 1024U;
inline constexpr std::size_t kInitialBucketCount = 32U;

inline std::uint64_t monotonicNowMs() noexcept {
  const auto now = std::chrono::steady_clock::now().time_since_epoch();
  const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now).count();
  return ms > 0 ? static_cast<std::uint64_t>(ms) : 0U;
}

inline bool containsControlChar(const char* const data, const std::size_t len) noexcept {
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    if (c < 0x20U || c == 0x7FU) return true;
  }
  return false;
}

inline bool isValidTenantSegment(const char* const data, const std::size_t len) noexcept {
  if (data == nullptr || len == 0U || len > kMaxTenantSegmentBytes) return false;
  if (containsControlChar(data, len)) return false;
  return ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(data), len);
}

inline bool isValidCacheKey(const char* const data, const std::size_t len) noexcept {
  if (data == nullptr || len == 0U || len > kMaxCacheKeyBytes) return false;
  if (containsControlChar(data, len)) return false;
  return ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(data), len);
}

inline std::uint64_t fnv1aHash64(const char* const data, const std::size_t len) noexcept {
  std::uint64_t h = UINT64_C(14695981039346656037);
  for (std::size_t i = 0U; i < len; ++i) {
    h ^= static_cast<std::uint8_t>(data[i]);
    h *= UINT64_C(1099511628211);
  }
  return h == 0U ? UINT64_C(1) : h;
}

inline int hexNibble(const char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline std::size_t base64EncodedLength(const std::size_t byteLen) noexcept {
  if (byteLen == 0U) return 0U;
  return ((byteLen + 2U) / 3U) * 4U;
}

inline void encodeBase64Into(
    const std::uint8_t* const src,
    const std::size_t len,
    char* const dst) noexcept {
  static constexpr char kAlphabet[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::size_t out = 0U;
  std::size_t i = 0U;
  while (i + 3U <= len) {
    const std::uint32_t triple =
        (static_cast<std::uint32_t>(src[i]) << 16U)
        | (static_cast<std::uint32_t>(src[i + 1U]) << 8U)
        | static_cast<std::uint32_t>(src[i + 2U]);
    dst[out++] = kAlphabet[(triple >> 18U) & 0x3FU];
    dst[out++] = kAlphabet[(triple >> 12U) & 0x3FU];
    dst[out++] = kAlphabet[(triple >> 6U) & 0x3FU];
    dst[out++] = kAlphabet[triple & 0x3FU];
    i += 3U;
  }
  const std::size_t rem = len - i;
  if (rem == 1U) {
    const std::uint32_t triple = static_cast<std::uint32_t>(src[i]) << 16U;
    dst[out++] = kAlphabet[(triple >> 18U) & 0x3FU];
    dst[out++] = kAlphabet[(triple >> 12U) & 0x3FU];
    dst[out++] = '=';
    dst[out++] = '=';
  } else if (rem == 2U) {
    const std::uint32_t triple =
        (static_cast<std::uint32_t>(src[i]) << 16U)
        | (static_cast<std::uint32_t>(src[i + 1U]) << 8U);
    dst[out++] = kAlphabet[(triple >> 18U) & 0x3FU];
    dst[out++] = kAlphabet[(triple >> 12U) & 0x3FU];
    dst[out++] = kAlphabet[(triple >> 6U) & 0x3FU];
    dst[out++] = '=';
  }
}

// 紧凑 Canonical JSON 序列化缓冲（析构前执行安全清零，防缓存值残留栈/堆内存）。
class CanonicalBuffer final {
public:
  CanonicalBuffer() noexcept = default;
  ~CanonicalBuffer() noexcept {
    if (data_ != nullptr) {
      ofsl::runtime::l0::secure_zero(data_, capacity_);
      delete[] data_;
      data_ = nullptr;
    }
  }
  CanonicalBuffer(const CanonicalBuffer&) = delete;
  CanonicalBuffer& operator=(const CanonicalBuffer&) = delete;

  bool reserveExact(const std::size_t targetCap) noexcept {
    if (targetCap <= capacity_) return true;
    if (targetCap > kMaxOutJsonBytes) return false;
    char* const next = new (std::nothrow) char[targetCap];
    if (next == nullptr) return false;
    if (size_ > 0U && data_ != nullptr) {
      std::memcpy(next, data_, size_);
    }
    if (data_ != nullptr) {
      ofsl::runtime::l0::secure_zero(data_, capacity_);
      delete[] data_;
    }
    data_ = next;
    capacity_ = targetCap;
    return true;
  }

  bool append(const char* const src, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (len > kMaxOutJsonBytes || size_ > kMaxOutJsonBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = (capacity_ == 0U) ? 256U : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxOutJsonBytes / 2U) ? (nextCap * 2U) : kMaxOutJsonBytes;
      }
      if (!reserveExact(nextCap)) return false;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* const lit) noexcept { return append(lit, std::strlen(lit)); }
  bool appendChar(const char c) noexcept { return append(&c, 1U); }
  bool appendBool(const bool v) noexcept { return appendLit(v ? "true" : "false"); }

  bool appendUInt64Quoted(const std::uint64_t value) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    if (res.ec != std::errc{}) return false;
    return appendChar('"') && append(buf, static_cast<std::size_t>(res.ptr - buf)) && appendChar('"');
  }

  bool appendBase64Quoted(const std::uint8_t* const bytes, const std::size_t len) noexcept {
    const std::size_t encLen = base64EncodedLength(len);
    if (encLen > kMaxOutJsonBytes - 2U || size_ > kMaxOutJsonBytes - (encLen + 2U)) return false;
    if (!reserveExact(size_ + encLen + 2U)) return false;
    data_[size_++] = '"';
    if (encLen > 0U) {
      encodeBase64Into(bytes, len, data_ + size_);
      size_ += encLen;
    }
    data_[size_++] = '"';
    return true;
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

// 严格 RFC 8259 JSON 游标（零未授权 STL，严格拒止未知键与畸形数字/字符串）。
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

  bool parseUInt32(std::uint32_t* const out) noexcept {
    std::uint64_t wide = 0U;
    if (!parseUInt64Token(&wide, false)) return false;
    if (wide > static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)())) {
      return false;
    }
    *out = static_cast<std::uint32_t>(wide);
    return true;
  }

  // 支持 OFSL v2 Canonical JSON 的十进制字符串编码以及标准 JSON 无符号整数。
  bool parseUInt64Canonical(std::uint64_t* const out) noexcept {
    return parseUInt64Token(out, true);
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
  bool parseUInt64Token(std::uint64_t* const out, const bool allowQuoted) noexcept {
    skipWs();
    if (pos_ >= len_) return false;
    if (allowQuoted && data_[pos_] == '"') {
      char buf[32]{};
      std::size_t n = 0U;
      if (!parseString(buf, sizeof(buf), &n) || n == 0U) return false;
      if (n > 1U && buf[0] == '0') return false;
      for (std::size_t i = 0U; i < n; ++i) {
        if (buf[i] < '0' || buf[i] > '9') return false;
      }
      std::uint64_t val = 0U;
      const auto res = std::from_chars(buf, buf + n, val, 10);
      if (res.ec != std::errc{} || res.ptr != buf + n) return false;
      *out = val;
      return true;
    }
    const std::size_t start = pos_;
    const char first = static_cast<char>(data_[pos_]);
    if (first < '0' || first > '9') return false;
    if (first == '0') {
      ++pos_;
      if (pos_ < len_) {
        const char nxt = static_cast<char>(data_[pos_]);
        if ((nxt >= '0' && nxt <= '9') || nxt == '.' || nxt == 'e' || nxt == 'E') return false;
      }
    } else {
      while (pos_ < len_) {
        const char c = static_cast<char>(data_[pos_]);
        if (c >= '0' && c <= '9') ++pos_;
        else if (c == '.' || c == 'e' || c == 'E') return false;
        else break;
      }
    }
    std::uint64_t val = 0U;
    const auto res = std::from_chars(
        reinterpret_cast<const char*>(data_ + start),
        reinterpret_cast<const char*>(data_ + pos_),
        val, 10);
    if (res.ec != std::errc{} || res.ptr != reinterpret_cast<const char*>(data_ + pos_)) {
      return false;
    }
    *out = val;
    return true;
  }

  bool parseHex4(std::uint32_t* const out) noexcept {
    if (pos_ + 4U > len_) return false;
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const int nib = hexNibble(static_cast<char>(data_[pos_++]));
      if (nib < 0) return false;
      v = (v << 4U) | static_cast<std::uint32_t>(nib);
    }
    *out = v;
    return true;
  }

  static bool appendUtf8(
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

struct ParsedCacheOpenOptions final {
  char namespaceId[kMaxTenantSegmentBytes + 1U]{};
  std::size_t namespaceIdLen = 0U;
  char principalId[kMaxTenantSegmentBytes + 1U]{};
  std::size_t principalIdLen = 0U;
  char runtimeId[kMaxTenantSegmentBytes + 1U]{};
  std::size_t runtimeIdLen = 0U;
  bool hasMaxEntries = false;
  std::uint32_t maxEntries = static_cast<std::uint32_t>(OFSN_LIMIT_CACHE_MAX_ENTRIES_DEFAULT);
  bool hasMaxBytes = false;
  std::uint64_t maxBytes = OFSN_LIMIT_CACHE_MAX_BYTES_DEFAULT;
  bool hasDefaultTtlMs = false;
  std::uint64_t defaultTtlMs = 0U;
};

// 解析 CacheOpenOptions JSON：严格拒绝未知键、重复键与非合法字段类型。
inline ofsn_status_t parseCacheOpenOptionsJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedCacheOpenOptions* const out) noexcept {
  *out = ParsedCacheOpenOptions{};
  if (input == nullptr || inputLen == 0U || inputLen > kMaxOptionsJsonBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!ofsl::runtime::is_valid_utf8(input, len)) return OFSN_ERR_INVALID_ARG;

  StrictJsonCursor cur(input, len);
  if (!cur.consume('{')) return OFSN_ERR_INVALID_ARG;

  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kRequiredMask = (1U << 0U) | (1U << 1U) | (1U << 2U);

  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_ERR_INVALID_ARG;

  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) return OFSN_ERR_INVALID_ARG;
    if (!cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (std::strcmp(key, "namespaceId") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      if (!cur.parseString(out->namespaceId, sizeof(out->namespaceId), &out->namespaceIdLen)) {
        return OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID;
      }
    } else if (std::strcmp(key, "principalId") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      if (!cur.parseString(out->principalId, sizeof(out->principalId), &out->principalIdLen)) {
        return OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID;
      }
    } else if (std::strcmp(key, "runtimeId") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      if (!cur.parseString(out->runtimeId, sizeof(out->runtimeId), &out->runtimeIdLen)) {
        return OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID;
      }
    } else if (std::strcmp(key, "maxEntries") == 0) {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 3U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
      } else {
        if (!cur.parseUInt32(&out->maxEntries)) return OFSN_ERR_INVALID_ARG;
        out->hasMaxEntries = true;
      }
    } else if (std::strcmp(key, "maxBytes") == 0) {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 4U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
      } else {
        if (!cur.parseUInt64Canonical(&out->maxBytes)) return OFSN_ERR_INVALID_ARG;
        out->hasMaxBytes = true;
      }
    } else if (std::strcmp(key, "defaultTtlMs") == 0) {
      if ((seenMask & (1U << 5U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 5U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
      } else {
        if (!cur.parseUInt64Canonical(&out->defaultTtlMs)) return OFSN_ERR_INVALID_ARG;
        out->hasDefaultTtlMs = true;
      }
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
  if (!cur.atEnd() || (seenMask & kRequiredMask) != kRequiredMask) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

// 解析可选 ttlMs JSON 载体（空或 null 沿用实例默认 TTL；非负整数字符串或数值覆盖本次 TTL）。
inline ofsn_status_t parseOptionalTtlMsJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    bool* const outHasOverride,
    std::uint64_t* const outTtlMs) noexcept {
  *outHasOverride = false;
  *outTtlMs = 0U;
  if (input == nullptr && inputLen == 0U) return OFSN_OK;
  if (inputLen == 0U) return OFSN_OK;
  if (input == nullptr || inputLen > 64U) return OFSN_ERR_INVALID_ARG;
  if (!ofsl::runtime::is_valid_utf8(input, static_cast<std::size_t>(inputLen))) {
    return OFSN_ERR_INVALID_ARG;
  }
  StrictJsonCursor cur(input, static_cast<std::size_t>(inputLen));
  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch)) return OFSN_ERR_INVALID_ARG;
  if (ch == 'n') {
    if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  std::uint64_t parsed = 0U;
  if (!cur.parseUInt64Canonical(&parsed)) return OFSN_ERR_INVALID_ARG;
  cur.skipWs();
  if (!cur.atEnd()) return OFSN_ERR_INVALID_ARG;
  *outHasOverride = true;
  *outTtlMs = parsed;
  return OFSN_OK;
}

// 缓存条目：独立管理键与值字节缓冲，析构与驱逐前均强制执行 L0 secure_zero 防内存残留。
struct CacheEntry final {
  char* key = nullptr;
  std::size_t keyLen = 0U;
  std::uint64_t hash = 0U;
  std::uint8_t* value = nullptr;
  std::size_t valueLen = 0U;
  bool hasExpiry = false;
  std::uint64_t expireAtMs = 0U;
  CacheEntry* prev = nullptr;
  CacheEntry* next = nullptr;

  CacheEntry() noexcept = default;
  CacheEntry(const CacheEntry&) = delete;
  CacheEntry& operator=(const CacheEntry&) = delete;

  void scrubAndReleaseValue() noexcept {
    if (value != nullptr) {
      ofsl::runtime::l0::secure_zero(value, valueLen);
      delete[] value;
      value = nullptr;
    }
    valueLen = 0U;
  }

  void scrubAndReleaseKey() noexcept {
    if (key != nullptr) {
      ofsl::runtime::l0::secure_zero(key, keyLen);
      delete[] key;
      key = nullptr;
    }
    keyLen = 0U;
  }

  ~CacheEntry() noexcept {
    scrubAndReleaseValue();
    scrubAndReleaseKey();
  }
};

// O(1) 开放寻址线性探测哈希表 + 侵入式双向 LRU 链表（零未授权 STL、零异常、真 O(1) 读写与驱逐）。
class CacheLruTable final {
public:
  using EvictCallback = void (*)(void* ctx, const std::uint8_t* scrubbedPtr, std::size_t byteLen) noexcept;

  CacheLruTable() noexcept = default;
  CacheLruTable(const CacheLruTable&) = delete;
  CacheLruTable& operator=(const CacheLruTable&) = delete;

  ~CacheLruTable() noexcept {
    clearAll(nullptr, nullptr);
    delete[] buckets_;
    buckets_ = nullptr;
    bucketCap_ = 0U;
  }

  std::size_t count() const noexcept { return count_; }
  std::uint64_t usedBytes() const noexcept { return usedBytes_; }
  CacheEntry* lruTail() const noexcept { return tail_; }

  CacheEntry* find(const char* const key, const std::size_t keyLen, const std::uint64_t hash) const noexcept {
    if (buckets_ == nullptr || bucketCap_ == 0U || count_ == 0U) return nullptr;
    const std::size_t mask = bucketCap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(hash) & mask;
    for (std::size_t probe = 0U; probe < bucketCap_; ++probe) {
      const Bucket& b = buckets_[idx];
      if (b.state == BucketState::Empty) return nullptr;
      if (b.state == BucketState::Occupied && b.entry != nullptr
          && b.entry->hash == hash && b.entry->keyLen == keyLen
          && std::memcmp(b.entry->key, key, keyLen) == 0) {
        return b.entry;
      }
      idx = (idx + 1U) & mask;
    }
    return nullptr;
  }

  void touchMru(CacheEntry* const entry) noexcept {
    if (entry == nullptr || entry == head_) return;
    unlinkNode(entry);
    pushFrontNode(entry);
  }

  // 在执行 LRU 驱逐前预留哈希表桶容量，保证 OOM 时的强异常安全（不误删已有缓存项）。
  bool reserveForInsert() noexcept {
    return ensureCapacityForInsert();
  }

  bool insertNew(CacheEntry* const entry) noexcept {
    if (entry == nullptr) return false;
    if (!ensureCapacityForInsert()) return false;
    std::uint64_t entryBytes = 0U;
    if (!ofsl::runtime::l0::checked_add_u64(
            static_cast<std::uint64_t>(entry->keyLen),
            static_cast<std::uint64_t>(entry->valueLen),
            &entryBytes)) {
      return false;
    }
    const std::size_t mask = bucketCap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(entry->hash) & mask;
    std::size_t firstTombstone = bucketCap_;
    for (std::size_t probe = 0U; probe < bucketCap_; ++probe) {
      Bucket& b = buckets_[idx];
      if (b.state == BucketState::Empty) {
        const std::size_t dst = (firstTombstone < bucketCap_) ? firstTombstone : idx;
        if (buckets_[dst].state == BucketState::Tombstone) --tombstones_;
        buckets_[dst].state = BucketState::Occupied;
        buckets_[dst].entry = entry;
        pushFrontNode(entry);
        ++count_;
        usedBytes_ += entryBytes;
        return true;
      }
      if (b.state == BucketState::Tombstone && firstTombstone == bucketCap_) {
        firstTombstone = idx;
      }
      idx = (idx + 1U) & mask;
    }
    return false;
  }

  void updateUsedBytes(const std::size_t oldValueLen, const std::size_t newValueLen) noexcept {
    usedBytes_ -= static_cast<std::uint64_t>(oldValueLen);
    usedBytes_ += static_cast<std::uint64_t>(newValueLen);
  }

  // 删除指定条目，先对其值与键缓冲执行 L0 secure_zero 再释放内存（账本同时扣减 keyLen + valueLen）。
  bool eraseAndScrub(
      CacheEntry* const target,
      EvictCallback cb = nullptr,
      void* const cbCtx = nullptr) noexcept {
    if (target == nullptr || buckets_ == nullptr || bucketCap_ == 0U) return false;
    const std::size_t mask = bucketCap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(target->hash) & mask;
    for (std::size_t probe = 0U; probe < bucketCap_; ++probe) {
      Bucket& b = buckets_[idx];
      if (b.state == BucketState::Empty) return false;
      if (b.state == BucketState::Occupied && b.entry == target) {
        b.state = BucketState::Tombstone;
        b.entry = nullptr;
        ++tombstones_;
        unlinkNode(target);
        --count_;
        std::uint64_t entryBytes = 0U;
        if (ofsl::runtime::l0::checked_add_u64(
                static_cast<std::uint64_t>(target->keyLen),
                static_cast<std::uint64_t>(target->valueLen),
                &entryBytes)
            && usedBytes_ >= entryBytes) {
          usedBytes_ -= entryBytes;
        } else {
          usedBytes_ = 0U;
        }
        const std::size_t scrubbedLen = target->valueLen;
        if (target->value != nullptr) {
          ofsl::runtime::l0::secure_zero(target->value, scrubbedLen);
          if (cb != nullptr) cb(cbCtx, target->value, scrubbedLen);
        }
        delete target;
        return true;
      }
      idx = (idx + 1U) & mask;
    }
    return false;
  }

  // 逐一安全清零并释放全部条目。
  std::size_t clearAll(EvictCallback cb = nullptr, void* const cbCtx = nullptr) noexcept {
    std::size_t cleared = 0U;
    CacheEntry* cur = head_;
    while (cur != nullptr) {
      CacheEntry* const nxt = cur->next;
      const std::size_t scrubbedLen = cur->valueLen;
      if (cur->value != nullptr) {
        ofsl::runtime::l0::secure_zero(cur->value, scrubbedLen);
        if (cb != nullptr) cb(cbCtx, cur->value, scrubbedLen);
      }
      delete cur;
      ++cleared;
      cur = nxt;
    }
    head_ = nullptr;
    tail_ = nullptr;
    count_ = 0U;
    usedBytes_ = 0U;
    tombstones_ = 0U;
    if (buckets_ != nullptr) {
      for (std::size_t i = 0U; i < bucketCap_; ++i) {
        buckets_[i].state = BucketState::Empty;
        buckets_[i].entry = nullptr;
      }
    }
    return cleared;
  }

private:
  enum class BucketState : std::uint8_t { Empty = 0U, Occupied = 1U, Tombstone = 2U };

  struct Bucket final {
    BucketState state = BucketState::Empty;
    CacheEntry* entry = nullptr;
  };

  void pushFrontNode(CacheEntry* const node) noexcept {
    node->prev = nullptr;
    node->next = head_;
    if (head_ != nullptr) head_->prev = node;
    head_ = node;
    if (tail_ == nullptr) tail_ = node;
  }

  void unlinkNode(CacheEntry* const node) noexcept {
    if (node->prev != nullptr) node->prev->next = node->next;
    else head_ = node->next;
    if (node->next != nullptr) node->next->prev = node->prev;
    else tail_ = node->prev;
    node->prev = nullptr;
    node->next = nullptr;
  }

  bool ensureCapacityForInsert() noexcept {
    if (buckets_ == nullptr) {
      return rehash(kInitialBucketCount);
    }
    // 负载（含墓碑）超过 65% 时触发重散列；若纯墓碑过多则原地重建释放墓碑。
    if ((count_ + tombstones_ + 1U) * 10U >= bucketCap_ * 65U / 10U) {
      const std::size_t nextCap = ((count_ + 1U) * 2U >= bucketCap_)
          ? (bucketCap_ * 2U)
          : bucketCap_;
      return rehash(nextCap);
    }
    return true;
  }

  bool rehash(const std::size_t newCap) noexcept {
    if (newCap < kInitialBucketCount || (newCap & (newCap - 1U)) != 0U) return false;
    Bucket* const nextBuckets = new (std::nothrow) Bucket[newCap]{};
    if (nextBuckets == nullptr) return false;
    const std::size_t mask = newCap - 1U;
    for (CacheEntry* cur = head_; cur != nullptr; cur = cur->next) {
      std::size_t idx = static_cast<std::size_t>(cur->hash) & mask;
      while (nextBuckets[idx].state == BucketState::Occupied) {
        idx = (idx + 1U) & mask;
      }
      nextBuckets[idx].state = BucketState::Occupied;
      nextBuckets[idx].entry = cur;
    }
    delete[] buckets_;
    buckets_ = nextBuckets;
    bucketCap_ = newCap;
    tombstones_ = 0U;
    return true;
  }

  Bucket* buckets_ = nullptr;
  std::size_t bucketCap_ = 0U;
  std::size_t count_ = 0U;
  std::size_t tombstones_ = 0U;
  std::uint64_t usedBytes_ = 0U;
  CacheEntry* head_ = nullptr;
  CacheEntry* tail_ = nullptr;
};

// 编码 CacheGetResult Canonical JSON（键严格字典序：found, remainingTtlMs, sizeBytes, valueBase64）。
inline ofsn_status_t encodeCacheGetResultJson(
    const bool found,
    const std::uint8_t* const valueBytes,
    const std::size_t valueLen,
    const bool hasRemainingTtl,
    const std::uint64_t remainingTtlMs,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  CanonicalBuffer buf;
  bool ok = buf.appendLit("{\"found\":") && buf.appendBool(found)
      && buf.appendLit(",\"remainingTtlMs\":");
  if (ok) {
    ok = hasRemainingTtl ? buf.appendUInt64Quoted(remainingTtlMs) : buf.appendLit("null");
  }
  ok = ok && buf.appendLit(",\"sizeBytes\":")
      && buf.appendUInt64Quoted(static_cast<std::uint64_t>(valueLen))
      && buf.appendLit(",\"valueBase64\":");
  if (ok) {
    ok = found ? buf.appendBase64Quoted(valueBytes, valueLen) : buf.appendLit("null");
  }
  ok = ok && buf.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(buf, outBuf, outCap, outLen);
}

// 编码 CacheStats Canonical JSON（键严格字典序）。
inline ofsn_status_t encodeCacheStatsJson(
    const CacheStats& st,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  CanonicalBuffer buf;
  const bool ok = buf.appendLit("{\"entries\":") && buf.appendUInt64Quoted(st.entries)
      && buf.appendLit(",\"evictions\":") && buf.appendUInt64Quoted(st.evictions)
      && buf.appendLit(",\"expiredEvictions\":") && buf.appendUInt64Quoted(st.expiredEvictions)
      && buf.appendLit(",\"hits\":") && buf.appendUInt64Quoted(st.hits)
      && buf.appendLit(",\"maxBytes\":") && buf.appendUInt64Quoted(st.maxBytes)
      && buf.appendLit(",\"maxEntries\":") && buf.appendUInt64Quoted(st.maxEntries)
      && buf.appendLit(",\"misses\":") && buf.appendUInt64Quoted(st.misses)
      && buf.appendLit(",\"usedBytes\":") && buf.appendUInt64Quoted(st.usedBytes)
      && buf.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(buf, outBuf, outCap, outLen);
}

}  // namespace ofsl::cache::detail

#endif  // OPENFSN_OFSL_CPP_CORE_CACHE_CACHE_INTERNAL_HPP_

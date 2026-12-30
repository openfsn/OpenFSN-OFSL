// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore 内部零未授权 STL、零异常 Canonical JSON 编解码与输入白名单校验辅助头。
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_CODEC_HPP_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_CODEC_HPP_

#include "hardware_keystore_core.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>

namespace ofsl::hardware_keystore::detail {

inline constexpr std::size_t kMaxOptionsJsonBytes = 32'768U;
inline constexpr std::size_t kMaxOutJsonBytes = 32'768U;
inline constexpr std::size_t kMaxPayloadBytes = 1024U * 1024U;
inline constexpr std::size_t kMaxAliasBytes = 128U;
inline constexpr std::size_t kMaxPrincipalIdBytes = 256U;
inline constexpr std::size_t kMaxMetaTextBytes = 512U;
inline constexpr std::size_t kMaxSpkiBase64Bytes = 8'192U;
inline constexpr std::size_t kMaxSignatureHexBytes = 512U;

inline bool containsControlChar(const char* const data, const std::size_t len) noexcept {
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    if (c < 0x20U || c == 0x7FU) return true;
  }
  return false;
}

// 严格密钥别名白名单校验：仅允许 [A-Za-z0-9._:@/-]，禁止 ".."、首字符 "."/"/" 与任何控制符。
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

// 严格主体标识校验：非空、合法 UTF-8、长度受限且无控制符。
inline bool isValidPrincipalId(const char* const data, const std::size_t len) noexcept {
  if (data == nullptr || len == 0U || len > kMaxPrincipalIdBytes) return false;
  if (containsControlChar(data, len)) return false;
  return ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(data), len);
}

inline bool isValidMetaText(const char* const data, const std::size_t len) noexcept {
  if (data == nullptr || len == 0U || len > kMaxMetaTextBytes) return false;
  if (containsControlChar(data, len)) return false;
  return ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(data), len);
}

inline int hexCharToNibble(const char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline bool decodeHexStrict(
    const char* const hex,
    const std::size_t hexLen,
    ofsl::ofstd::ValueStorage<std::uint8_t>& outBytes) {
  outBytes.clear();
  if (hex == nullptr || hexLen == 0U || (hexLen % 2U) != 0U || hexLen > kMaxSignatureHexBytes) {
    return false;
  }
  const std::size_t byteLen = hexLen / 2U;
  outBytes.resize(byteLen);
  for (std::size_t i = 0U; i < byteLen; ++i) {
    const int hi = hexCharToNibble(hex[i * 2U]);
    const int lo = hexCharToNibble(hex[i * 2U + 1U]);
    if (hi < 0 || lo < 0) {
      outBytes.clear();
      return false;
    }
    outBytes[i] = static_cast<std::uint8_t>((hi << 4) | lo);
  }
  return true;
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

// 紧凑 Canonical JSON 序列化缓冲（键按 UTF-8 字典序写入，int64/uint64 编码为十进制字符串）。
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

  // OFSL v2 Canonical JSON 契约要求 int64 以十进制字符串编码，防止 JS Number 精度丢失。
  bool appendInt64Quoted(const std::int64_t value) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    if (res.ec != std::errc{}) return false;
    return appendChar('"') && append(buf, static_cast<std::size_t>(res.ptr - buf)) && appendChar('"');
  }

  // OFSL v2 Canonical JSON 契约要求 uint64 以十进制字符串编码。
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

// 严格 RFC 8259 JSON 游标（零异常、零未授权 STL）。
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

  bool parseInt32(std::int32_t* const out) noexcept {
    skipWs();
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
    std::int32_t val = 0;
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

struct ParsedGenerateOptions final {
  char alias[kMaxAliasBytes + 1U]{};
  std::size_t aliasLen = 0U;
  char principalId[kMaxPrincipalIdBytes + 1U]{};
  std::size_t principalIdLen = 0U;
  std::int32_t algorithm = 0;
  bool requireBiometric = false;
  bool overwrite = false;
};

struct ParsedSignOptions final {
  bool present = false;
  bool hasReason = false;
  char reason[kMaxMetaTextBytes + 1U]{};
  std::size_t reasonLen = 0U;
  bool hasSessionContext = false;
  char sessionContext[kMaxMetaTextBytes + 1U]{};
  std::size_t sessionContextLen = 0U;
  bool hasAllowDevicePinFallback = false;
  bool allowDevicePinFallback = false;
};

// 解析 HardwareKeyGenerateOptions JSON（严格校验字段名、重复键与类型，overwrite 允许 null 或省略）。
inline ofsn_status_t parseGenerateOptionsJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedGenerateOptions* const out) noexcept {
  *out = ParsedGenerateOptions{};
  if (input == nullptr || inputLen == 0U || inputLen > kMaxOptionsJsonBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!ofsl::runtime::is_valid_utf8(input, len)) return OFSN_ERR_INVALID_ARG;

  StrictJsonCursor cur(input, len);
  if (!cur.consume('{')) return OFSN_ERR_INVALID_ARG;

  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kRequiredMask = (1U << 0U) | (1U << 1U) | (1U << 2U) | (1U << 3U);

  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_ERR_INVALID_ARG;

  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) return OFSN_ERR_INVALID_ARG;
    if (!cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (std::strcmp(key, "alias") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      if (!cur.parseString(out->alias, sizeof(out->alias), &out->aliasLen)) {
        return OFSN_HARDWARE_KEYSTORE_ERR_INVALID_ALIAS;
      }
    } else if (std::strcmp(key, "principalId") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      if (!cur.parseString(out->principalId, sizeof(out->principalId), &out->principalIdLen)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "algorithm") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      if (!cur.parseInt32(&out->algorithm)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "requireBiometric") == 0) {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 3U);
      if (!cur.parseBool(&out->requireBiometric)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "overwrite") == 0) {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 4U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
        out->overwrite = false;
      } else if (!cur.parseBool(&out->overwrite)) {
        return OFSN_ERR_INVALID_ARG;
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

// 解析可选的 HardwareKeySignOptions | null。
inline ofsn_status_t parseSignOptionsJson(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedSignOptions* const out) noexcept {
  *out = ParsedSignOptions{};
  if (input == nullptr && inputLen == 0U) return OFSN_OK;
  if (inputLen == 0U) return OFSN_OK;
  if (input == nullptr || inputLen > kMaxOptionsJsonBytes) return OFSN_ERR_INVALID_ARG;

  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!ofsl::runtime::is_valid_utf8(input, len)) return OFSN_ERR_INVALID_ARG;

  StrictJsonCursor cur(input, len);
  cur.skipWs();
  char first = '\0';
  if (!cur.peek(&first)) return OFSN_ERR_INVALID_ARG;
  if (first == 'n') {
    if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }

  if (!cur.consume('{')) return OFSN_ERR_INVALID_ARG;
  out->present = true;
  std::uint32_t seenMask = 0U;

  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch)) return OFSN_ERR_INVALID_ARG;
  if (ch == '}') {
    cur.consume('}');
    cur.skipWs();
    return cur.atEnd() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }

  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) return OFSN_ERR_INVALID_ARG;
    if (!cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (std::strcmp(key, "reason") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
      } else {
        if (!cur.parseString(out->reason, sizeof(out->reason), &out->reasonLen)) return OFSN_ERR_INVALID_ARG;
        if (!isValidMetaText(out->reason, out->reasonLen)) return OFSN_ERR_INVALID_ARG;
        out->hasReason = true;
      }
    } else if (std::strcmp(key, "sessionContext") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
      } else {
        if (!cur.parseString(out->sessionContext, sizeof(out->sessionContext), &out->sessionContextLen)) {
          return OFSN_ERR_INVALID_ARG;
        }
        if (!isValidMetaText(out->sessionContext, out->sessionContextLen)) return OFSN_ERR_INVALID_ARG;
        out->hasSessionContext = true;
      }
    } else if (std::strcmp(key, "allowDevicePinFallback") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
      } else {
        if (!cur.parseBool(&out->allowDevicePinFallback)) return OFSN_ERR_INVALID_ARG;
        out->hasAllowDevicePinFallback = true;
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
  return cur.atEnd() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

// 按 UTF-8 字典序序列化 HardwareKeyPublicInfo（8 字段，严禁包含私钥字段）。
inline ofsn_status_t encodePublicInfoJson(
    const HardwareKeyPublicInfo& info,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  CanonicalBuffer buf;
  const bool ok = buf.appendLit("{\"algorithm\":")
      && buf.appendInt32(static_cast<std::int32_t>(info.algorithm))
      && buf.appendLit(",\"alias\":")
      && buf.appendJsonString(info.alias.data(), info.alias.size())
      && buf.appendLit(",\"createdAtUnixSec\":")
      && buf.appendInt64Quoted(info.createdAtUnixSec)
      && buf.appendLit(",\"exportable\":")
      && buf.appendBool(false)
      && buf.appendLit(",\"principalId\":")
      && buf.appendJsonString(info.principalId.data(), info.principalId.size())
      && buf.appendLit(",\"protectionLevel\":")
      && buf.appendInt32(static_cast<std::int32_t>(info.protectionLevel))
      && buf.appendLit(",\"publicKeySpkiBase64\":")
      && buf.appendJsonString(info.publicKeySpkiBase64.data(), info.publicKeySpkiBase64.size())
      && buf.appendLit(",\"requireBiometric\":")
      && buf.appendBool(info.requireBiometric)
      && buf.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(buf, outBuf, outCap, outLen);
}

// 按 UTF-8 字典序序列化 HardwareKeySignResult（3 字段）。
inline ofsn_status_t encodeSignResultJson(
    const HardwareKeySignResult& result,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  CanonicalBuffer buf;
  const bool ok = buf.appendLit("{\"algorithm\":")
      && buf.appendInt32(static_cast<std::int32_t>(result.algorithm))
      && buf.appendLit(",\"signCounter\":")
      && buf.appendUInt64Quoted(result.signCounter)
      && buf.appendLit(",\"signatureHex\":")
      && buf.appendJsonString(result.signatureHex.data(), result.signatureHex.size())
      && buf.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(buf, outBuf, outCap, outLen);
}

// 按 UTF-8 字典序序列化 HardwareKeyVerifyResult（3 字段）。
inline ofsn_status_t encodeVerifyResultJson(
    const std::int32_t algorithm,
    const bool valid,
    const char* const reason,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  CanonicalBuffer buf;
  bool ok = buf.appendLit("{\"algorithm\":")
      && buf.appendInt32(algorithm)
      && buf.appendLit(",\"reason\":");
  if (ok) {
    ok = (reason != nullptr)
        ? buf.appendJsonString(reason, std::strlen(reason))
        : buf.appendLit("null");
  }
  ok = ok && buf.appendLit(",\"valid\":") && buf.appendBool(valid) && buf.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(buf, outBuf, outCap, outLen);
}

}  // namespace ofsl::hardware_keystore::detail

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_CODEC_HPP_

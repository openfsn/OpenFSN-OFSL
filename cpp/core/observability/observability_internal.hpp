// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// observability 内部共享无未授权 STL 原语：紧凑缓冲、严格 JSON 游标、CRLF/ANSI 清理与敏感凭据脱敏。
#ifndef OPENFSN_OFSL_CPP_CORE_OBSERVABILITY_OBSERVABILITY_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_OBSERVABILITY_OBSERVABILITY_INTERNAL_HPP_

#include "observability_core.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>

namespace ofsl::observability::detail {

inline constexpr std::size_t kMaxOptionsJsonBytes = 32'768U;
inline constexpr std::size_t kMaxLabelsJsonBytes = 32'768U;
inline constexpr std::size_t kMaxOutBytes = 8U * 1024U * 1024U;
inline constexpr std::size_t kMaxStacktraceInputBytes = 1024U * 1024U;
inline constexpr std::size_t kMaxSeriesHardLimit = 4'096U;
inline constexpr std::size_t kMaxTraceStateMembers = 32U;
inline constexpr std::size_t kMaxTraceStateBytes = 512U;

inline char asciiLower(const char c) noexcept {
  return (c >= 'A' && c <= 'Z') ? static_cast<char>(c + ('a' - 'A')) : c;
}

inline bool isLowerHexChar(const char c) noexcept {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
}

inline bool isAnyHexChar(const char c) noexcept {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

inline bool isAsciiAlnum(const char c) noexcept {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}

inline int hexNibble(const char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline std::uint64_t fnv1aHash64(const char* const data, const std::size_t len) noexcept {
  std::uint64_t h = UINT64_C(14695981039346656037);
  for (std::size_t i = 0U; i < len; ++i) {
    h ^= static_cast<std::uint8_t>(data[i]);
    h *= UINT64_C(1099511628211);
  }
  return h == 0U ? UINT64_C(1) : h;
}

inline bool equalsIgnoreCaseSlice(
    const char* const data,
    const std::size_t len,
    const std::size_t offset,
    const char* const lit) noexcept {
  const std::size_t n = std::strlen(lit);
  if (offset + n > len) return false;
  for (std::size_t i = 0U; i < n; ++i) {
    if (asciiLower(data[offset + i]) != asciiLower(lit[i])) return false;
  }
  return true;
}

inline bool isWordBoundaryBefore(const char* const data, const std::size_t offset) noexcept {
  if (offset == 0U) return true;
  const char prev = data[offset - 1U];
  return !isAsciiAlnum(prev) && prev != '_';
}

// 紧凑文本/JSON 动态缓冲（零未授权 STL、零异常、受控扩容上限）。
class TextBuffer final {
public:
  TextBuffer() noexcept = default;
  ~TextBuffer() noexcept {
    delete[] data_;
    data_ = nullptr;
  }
  TextBuffer(const TextBuffer&) = delete;
  TextBuffer& operator=(const TextBuffer&) = delete;

  void clear() noexcept { size_ = 0U; }

  bool append(const char* const src, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (len > kMaxOutBytes || size_ > kMaxOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = (capacity_ == 0U) ? 256U : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxOutBytes / 2U) ? (nextCap * 2U) : kMaxOutBytes;
      }
      if (nextCap < needed) return false;
      char* const next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0U && data_ != nullptr) std::memcpy(next, data_, size_);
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

  bool appendUInt32(const std::uint32_t v) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), v, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendUInt64(const std::uint64_t v) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), v, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendDouble(const double v) noexcept {
    if (!std::isfinite(v)) return false;
    const double normalized = (v == 0.0) ? 0.0 : v;
    char buf[64]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), normalized, std::chars_format::general, 12);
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
  std::size_t capacity_ = 0U;
};

inline ofsn_status_t writeOutputBytes(
    const char* const data,
    const std::size_t len,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(len);
  if (outBuf == nullptr && outCap == 0U) return OFSN_OK;
  if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U && data != nullptr) std::memcpy(outBuf, data, len);
  return OFSN_OK;
}

inline ofsn_status_t writeBufferOutput(
    const TextBuffer& buf,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  return writeOutputBytes(buf.data(), buf.size(), outBuf, outCap, outLen);
}

// 严格 RFC 8259 JSON 游标（零未授权 STL，拒未知键与畸形字面量）。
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

  bool parseUInt32(std::uint32_t* const out) noexcept {
    skipWs();
    if (pos_ >= len_) return false;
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
    std::uint32_t val = 0U;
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
      if (!appendUtf8(cp, out, outCap, &written)) return false;
    }
    return false;
  }

private:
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

inline bool isHorizSpace(const char c) noexcept {
  return c == ' ' || c == '\t';
}

// 按 UTF-8 码点边界安全截断，防止多字节序列从中段切裂导致非法 UTF-8。
inline std::size_t utf8SafeTruncateLength(
    const char* const data,
    const std::size_t len,
    const std::size_t maxBytes) noexcept {
  if (data == nullptr || len <= maxBytes) return len;
  std::size_t cut = maxBytes;
  while (cut > 0U && (static_cast<unsigned char>(data[cut]) & 0xC0U) == 0x80U) {
    --cut;
  }
  return cut;
}

// 跳过 ST-终止的控制字符串序列（OSC/DCS/APC/PM/SOS），支持 BEL、7-bit ST(ESC \) 与 UTF-8 C1 ST(0xC2 0x9C)。
inline void skipStTerminatedSequence(const char* const src, const std::size_t len, std::size_t& i) noexcept {
  while (i < len) {
    const unsigned char b = static_cast<unsigned char>(src[i]);
    if (b == 0x07U) {
      ++i;
      return;
    }
    if (b == 0x1BU && i + 1U < len && src[i + 1U] == '\\') {
      i += 2U;
      return;
    }
    if (b == 0xC2U && i + 1U < len && static_cast<unsigned char>(src[i + 1U]) == 0x9CU) {
      i += 2U;
      return;
    }
    ++i;
  }
}

// 跳过 CSI 参数/中间字节直至终结符 (0x40..0x7E)。
inline void skipCsiBody(const char* const src, const std::size_t len, std::size_t& i) noexcept {
  while (i < len) {
    const unsigned char ch = static_cast<unsigned char>(src[i++]);
    if (ch >= 0x40U && ch <= 0x7EU) return;
  }
}

// 过滤 7-bit ANSI/ESC（CSI/OSC/DCS/APC/PM/SOS/2字节 ESC）、UTF-8 C1（含 C1 CSI/OSC）、
// U+2028/U+2029、全量 Unicode BiDi 控制符以及 ASCII 控制字符（防日志/指标/终端注入与视觉欺骗）。
inline bool stripAnsiAndControls(const char* const src, const std::size_t len, TextBuffer& out) noexcept {
  out.clear();
  std::size_t i = 0U;
  while (i < len) {
    const unsigned char c = static_cast<unsigned char>(src[i]);
    // 7-bit ESC 序列
    if (c == 0x1BU) {
      ++i;
      if (i >= len) break;
      const unsigned char nxt = static_cast<unsigned char>(src[i]);
      if (nxt == '[') {
        ++i;
        skipCsiBody(src, len, i);
        continue;
      }
      if (nxt == ']' || nxt == 'P' || nxt == '_' || nxt == '^' || nxt == 'X') {
        ++i;
        skipStTerminatedSequence(src, len, i);
        continue;
      }
      // nF 与 2 字节 ESC 序列（可选 0x20..0x2F 中间字节 + 0x30..0x7E 终结字节）
      while (i < len && static_cast<unsigned char>(src[i]) >= 0x20U
             && static_cast<unsigned char>(src[i]) <= 0x2FU) {
        ++i;
      }
      if (i < len && static_cast<unsigned char>(src[i]) >= 0x30U
          && static_cast<unsigned char>(src[i]) <= 0x7EU) {
        ++i;
      }
      continue;
    }

    // UTF-8 C1 控制符：U+0080..U+009F (0xC2 0x80..0x9F)
    if (c == 0xC2U && i + 1U < len) {
      const unsigned char c1 = static_cast<unsigned char>(src[i + 1U]);
      if (c1 >= 0x80U && c1 <= 0x9FU) {
        i += 2U;
        if (c1 == 0x9BU) {
          skipCsiBody(src, len, i);
        } else if (c1 == 0x9DU || c1 == 0x90U || c1 == 0x98U || c1 == 0x9EU || c1 == 0x9FU) {
          skipStTerminatedSequence(src, len, i);
        }
        continue;
      }
    }

    // U+061C (Arabic Letter Mark BiDi 控制符): 0xD8 0x9C
    if (c == 0xD8U && i + 1U < len && static_cast<unsigned char>(src[i + 1U]) == 0x9CU) {
      i += 2U;
      continue;
    }

    // 3 字节 UTF-8 行/段分隔符与全部 BiDi 控制符 (0xE2 0x80/0x81 ...)
    if (c == 0xE2U && i + 2U < len) {
      const unsigned char b1 = static_cast<unsigned char>(src[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(src[i + 2U]);
      if (b1 == 0x80U) {
        if (b2 == 0xA8U || b2 == 0xA9U) {
          // U+2028 / U+2029 行/段分隔符：替换为空格防注入行拆分
          if (!out.appendChar(' ')) return false;
          i += 3U;
          continue;
        }
        if (b2 == 0x8EU || b2 == 0x8FU || (b2 >= 0xAAU && b2 <= 0xAEU)) {
          // U+200E/U+200F/U+202A..U+202E BiDi 控制符
          i += 3U;
          continue;
        }
      } else if (b1 == 0x81U && b2 >= 0xA6U && b2 <= 0xA9U) {
        // U+2066..U+2069 BiDi Isolate 控制符
        i += 3U;
        continue;
      }
    }

    if (c == '\r' || c == '\n' || c == '\t') {
      if (!out.appendChar(' ')) return false;
      ++i;
      continue;
    }
    if (c < 0x20U || c == 0x7FU) {
      ++i;
      continue;
    }
    if (!out.appendChar(static_cast<char>(c))) return false;
    ++i;
  }
  return true;
}

inline bool isSecretValueStopChar(const char c) noexcept {
  return c == ' ' || c == '\t' || c == ',' || c == ';' || c == '&'
      || c == '"' || c == '\'' || c == ')' || c == ']' || c == '}' || c == '<' || c == '>';
}

inline bool isSecretKeyIdentChar(const char c) noexcept {
  return isAsciiAlnum(c) || c == '_' || c == '-';
}

inline bool containsSensitiveKeyword(const char* const src, const std::size_t len) noexcept {
  static constexpr const char* kWords[] = {
      "bearer", "basic", "token", "password", "passwd", "secret",
      "api_key", "api-key", "apikey", "authorization", "jwt", "cookie",
      "private_key", "private-key"};
  for (std::size_t i = 0U; i < len; ++i) {
    for (const char* const w : kWords) {
      if (equalsIgnoreCaseSlice(src, len, i, w)) return true;
    }
  }
  return false;
}

inline bool isAuthorizationHeaderKey(const char* const key, const std::size_t len) noexcept {
  static constexpr char kAuth[] = "authorization";
  static constexpr std::size_t kAuthLen = 13U;
  if (len < kAuthLen) return false;
  if (!equalsIgnoreCaseSlice(key, len, len - kAuthLen, kAuth)) return false;
  if (len == kAuthLen) return true;
  const char prev = key[len - kAuthLen - 1U];
  return prev == '-' || prev == '_';
}

inline bool isSensitiveKvKeyName(const char* const key, const std::size_t len) noexcept {
  if (key == nullptr || len == 0U || len > 64U) return false;
  static constexpr const char* kKeyRoots[] = {
      "authorization", "password", "passwd", "passphrase", "secret", "token",
      "api_key", "api-key", "apikey", "jwt", "cookie", "private_key", "private-key", "credential"};
  for (std::size_t pos = 0U; pos < len; ++pos) {
    // 仅在键起点或 '_'/'-' 分段边界后匹配敏感词根，避免误杀无关字段名。
    if (pos > 0U && key[pos - 1U] != '_' && key[pos - 1U] != '-') continue;
    for (const char* const root : kKeyRoots) {
      const std::size_t rLen = std::strlen(root);
      if (pos + rLen <= len && equalsIgnoreCaseSlice(key, len, pos, root)) {
        const bool endBoundary = (pos + rLen == len)
            || key[pos + rLen] == '_' || key[pos + rLen] == '-';
        if (endBoundary) return true;
      }
    }
  }
  return false;
}

inline bool matchAuthSchemeWithSpace(
    const char* const src,
    const std::size_t len,
    const std::size_t pos,
    std::size_t* const outAfterWs) noexcept {
  static constexpr const char* kSchemes[] = {"bearer", "basic", "digest", "token"};
  for (const char* const scheme : kSchemes) {
    const std::size_t sLen = std::strlen(scheme);
    if (equalsIgnoreCaseSlice(src, len, pos, scheme)
        && pos + sLen < len && isHorizSpace(src[pos + sLen])) {
      std::size_t wsEnd = pos + sLen;
      while (wsEnd < len && isHorizSpace(src[wsEnd])) ++wsEnd;
      if (outAfterWs != nullptr) *outAfterWs = wsEnd;
      return true;
    }
  }
  return false;
}

// 消费并脱敏一个引号或非引号敏感值（引号内正确跳过转义字符，避免 \" 提前截断）。
inline bool redactSingleValue(
    const char* const src,
    const std::size_t len,
    std::size_t& pos,
    const bool allowAuthSchemeInsideQuotes,
    TextBuffer& out,
    std::uint32_t* const outRedactedCount) noexcept {
  if (pos >= len) return true;
  if (src[pos] == '"' || src[pos] == '\'') {
    const char quote = src[pos++];
    if (!out.appendChar(quote)) return false;
    std::size_t innerPos = pos;
    if (allowAuthSchemeInsideQuotes) {
      std::size_t schemeWsEnd = innerPos;
      if (matchAuthSchemeWithSpace(src, len, innerPos, &schemeWsEnd)) {
        if (!out.append(src + innerPos, schemeWsEnd - innerPos)) return false;
        innerPos = schemeWsEnd;
      }
    }
    const std::size_t valStart = innerPos;
    std::size_t scan = innerPos;
    while (scan < len && src[scan] != quote) {
      if (src[scan] == '\\' && scan + 1U < len) {
        scan += 2U;
      } else {
        ++scan;
      }
    }
    if (scan > valStart) {
      if (!out.appendLit("<redacted>")) return false;
      if (outRedactedCount != nullptr) ++(*outRedactedCount);
    }
    if (scan < len && src[scan] == quote) {
      if (!out.appendChar(quote)) return false;
      ++scan;
    }
    pos = scan;
    return true;
  }

  const std::size_t valStart = pos;
  while (pos < len && !isSecretValueStopChar(src[pos])) ++pos;
  if (pos > valStart) {
    if (!out.appendLit("<redacted>")) return false;
    if (outRedactedCount != nullptr) ++(*outRedactedCount);
  }
  return true;
}

// 脱敏敏感凭据：完整覆盖 Authorization 方案头（Bearer/Basic/Digest/Token）、JSON 键值、
// 下划线/连字符复合后缀键（access_token/client_secret/db_password/x-api-key/jwt/cookie/private_key）
// 及键与分隔符含水平空白的凭据赋值。
inline bool redactSecretsInText(
    const char* const src,
    const std::size_t len,
    TextBuffer& out,
    std::uint32_t* const outRedactedCount) noexcept {
  out.clear();
  std::size_t i = 0U;
  while (i < len) {
    if (isSecretKeyIdentChar(src[i]) && (i == 0U || !isSecretKeyIdentChar(src[i - 1U]))) {
      std::size_t keyEnd = i;
      while (keyEnd < len && isSecretKeyIdentChar(src[keyEnd])) ++keyEnd;
      const std::size_t keyLen = keyEnd - i;

      // 1. 裸授权方案：Bearer <tok> / Basic <tok> / Digest <tok>
      if ((keyLen == 6U && equalsIgnoreCaseSlice(src, len, i, "bearer"))
          || (keyLen == 5U && equalsIgnoreCaseSlice(src, len, i, "basic"))
          || (keyLen == 6U && equalsIgnoreCaseSlice(src, len, i, "digest"))) {
        if (keyEnd < len && isHorizSpace(src[keyEnd])) {
          std::size_t wsEnd = keyEnd;
          while (wsEnd < len && isHorizSpace(src[wsEnd])) ++wsEnd;
          if (wsEnd < len && !isSecretValueStopChar(src[wsEnd])) {
            if (!out.append(src + i, wsEnd - i)) return false;
            i = wsEnd;
            if (!redactSingleValue(src, len, i, false, out, outRedactedCount)) return false;
            continue;
          }
        }
      }

      // 2. 敏感键 + 可选闭合引号 + 可选空白 + (':' | '=') + 可选空白 + [可选认证方案] + 凭据值
      if (isSensitiveKvKeyName(src + i, keyLen)) {
        std::size_t cursor = keyEnd;
        if (cursor < len && (src[cursor] == '"' || src[cursor] == '\'')) ++cursor;
        while (cursor < len && isHorizSpace(src[cursor])) ++cursor;
        if (cursor < len && (src[cursor] == '=' || src[cursor] == ':')) {
          ++cursor;
          while (cursor < len && isHorizSpace(src[cursor])) ++cursor;
          const bool isAuthKey = isAuthorizationHeaderKey(src + i, keyLen);
          if (isAuthKey && cursor < len && src[cursor] != '"' && src[cursor] != '\'') {
            std::size_t schemeWsEnd = cursor;
            if (matchAuthSchemeWithSpace(src, len, cursor, &schemeWsEnd)
                && schemeWsEnd < len
                && (src[schemeWsEnd] == '"' || src[schemeWsEnd] == '\''
                    || !isSecretValueStopChar(src[schemeWsEnd]))) {
              if (!out.append(src + i, schemeWsEnd - i)) return false;
              i = schemeWsEnd;
              if (!redactSingleValue(src, len, i, false, out, outRedactedCount)) return false;
              continue;
            }
          }
          if (cursor < len) {
            const char vFirst = src[cursor];
            const bool hasValue = (vFirst == '"' || vFirst == '\'')
                || !isSecretValueStopChar(vFirst);
            if (hasValue) {
              if (!out.append(src + i, cursor - i)) return false;
              i = cursor;
              if (!redactSingleValue(src, len, i, isAuthKey, out, outRedactedCount)) return false;
              continue;
            }
          }
        }
      }

      // 非敏感完整标识符直接整体透出，保证线性扫描且不从单词中部误触发。
      if (!out.append(src + i, keyLen)) return false;
      i = keyEnd;
      continue;
    }

    if (!out.appendChar(src[i])) return false;
    ++i;
  }
  return true;
}

}  // namespace ofsl::observability::detail

#endif  // OPENFSN_OFSL_CPP_CORE_OBSERVABILITY_OBSERVABILITY_INTERNAL_HPP_

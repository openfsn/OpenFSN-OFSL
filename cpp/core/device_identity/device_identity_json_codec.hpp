// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
// device_identity 纯计算 Core 内部零 STL / 零异常 JSON 编解码与严格输入校验辅助头。
#ifndef OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_JSON_CODEC_HPP_
#define OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_JSON_CODEC_HPP_

#include "../../runtime/ofsn_status.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>

namespace ofsl::device_identity::detail {

inline constexpr std::size_t kMaxJsonInputBytes = 262'144U;
inline constexpr std::size_t kMaxJsonOutBytes = 65'536U;
inline constexpr std::size_t kMaxComponentArrayLen = 64U;
inline constexpr std::size_t kMaxVersionBytes = 64U;
inline constexpr std::size_t kMaxSourceTagBytes = 256U;
inline constexpr std::size_t kKindMin = 1U;
inline constexpr std::size_t kKindMax = 10U;
inline constexpr char kSupportedSchemaVersion[] = "ofsl.fp.v1";

// RFC-0057 附录 A 权威基准权重表（独立维护，避免跨 binaryUnit 耦合）。
inline std::uint32_t authoritativeWeight(const std::int32_t kind) noexcept {
  switch (kind) {
    case 1: return 35U;  // TPM_EK_DIGEST
    case 2: return 25U;  // SYSTEM_SERIAL
    case 3: return 20U;  // MAINBOARD_SERIAL
    case 4: return 15U;  // DISK_SERIAL
    case 5: return 10U;  // PERMANENT_MAC
    case 6: return 15U;  // APP_SCOPED_ID
    case 7: return 5U;   // OS_MACHINE_ID
    case 8: return 5U;   // CPU_SIGNATURE
    case 9: return 3U;   // PCI_TOPOLOGY
    case 10: return 2U;  // EDID_PANEL
    default: return 0U;
  }
}

inline bool authoritativeUnique(const std::int32_t kind) noexcept {
  return kind >= 1 && kind <= 6;
}

// 严格 UTF-8 字节序列校验（拒绝过长编码、代理项与超范围码点）。
inline bool isValidStrictUtf8(const std::uint8_t* const data, const std::size_t len) noexcept {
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

inline bool isLowerHex64(const char* const str, const std::size_t len) noexcept {
  if (str == nullptr || len != 64U) return false;
  for (std::size_t i = 0U; i < 64U; ++i) {
    const unsigned char c = static_cast<unsigned char>(str[i]);
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  }
  return true;
}

// 零 STL / 零异常的紧凑 Canonical JSON 输出缓冲（键严格按 UTF-8 字典序输出）。
class CanonicalBuffer final {
public:
  CanonicalBuffer() noexcept = default;
  ~CanonicalBuffer() noexcept { delete[] data_; }
  CanonicalBuffer(const CanonicalBuffer&) = delete;
  CanonicalBuffer& operator=(const CanonicalBuffer&) = delete;

  bool append(const char* const src, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (len > kMaxJsonOutBytes || size_ > kMaxJsonOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = (capacity_ == 0U) ? 256U : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxJsonOutBytes / 2U) ? (nextCap * 2U) : kMaxJsonOutBytes;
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

  bool appendUInt32(const std::uint32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendInt32(const std::int32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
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

  bool appendKindArray(const std::int32_t* const items, const std::size_t count) noexcept {
    if (!appendChar('[')) return false;
    for (std::size_t i = 0U; i < count; ++i) {
      if (i > 0U && !appendChar(',')) return false;
      if (!appendInt32(items[i])) return false;
    }
    return appendChar(']');
  }

  bool appendReasonArray(const char* const* const items, const std::size_t count) noexcept {
    if (!appendChar('[')) return false;
    for (std::size_t i = 0U; i < count; ++i) {
      if (i > 0U && !appendChar(',')) return false;
      if (!appendJsonString(items[i], std::strlen(items[i]))) return false;
    }
    return appendChar(']');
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
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0U) std::memcpy(outBuf, buf.data(), buf.size());
  return OFSN_OK;
}

// 严格 RFC 8259 JSON 词法扫描器（零 STL、零异常、无回溯）。
class StrictJsonCursor final {
public:
  StrictJsonCursor(const std::uint8_t* const data, const std::size_t len) noexcept
      : data_(data), len_(len) {}

  void skipWs() noexcept {
    while (pos_ < len_) {
      const std::uint8_t c = data_[pos_];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
        ++pos_;
      } else {
        break;
      }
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
    if (pos_ + n > len_) return false;
    if (std::memcmp(data_ + pos_, lit, n) != 0) return false;
    pos_ += n;
    return true;
  }

  bool parseBool(bool* const out) noexcept {
    skipWs();
    if (consumeLiteral("true")) {
      *out = true;
      return true;
    }
    if (consumeLiteral("false")) {
      *out = false;
      return true;
    }
    return false;
  }

  bool parseUInt32(std::uint32_t* const out) noexcept {
    skipWs();
    if (pos_ >= len_) return false;
    const char first = static_cast<char>(data_[pos_]);
    if (first < '0' || first > '9') return false;
    std::uint64_t val = 0ULL;
    if (first == '0') {
      ++pos_;
      if (pos_ < len_) {
        const char next = static_cast<char>(data_[pos_]);
        if ((next >= '0' && next <= '9') || next == '.' || next == 'e' || next == 'E') {
          return false;
        }
      }
      *out = 0U;
      return true;
    }
    while (pos_ < len_) {
      const char c = static_cast<char>(data_[pos_]);
      if (c >= '0' && c <= '9') {
        val = val * 10ULL + static_cast<std::uint64_t>(c - '0');
        if (val > static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)())) {
          return false;
        }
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

  // 解析 JSON 字符串到定长缓冲（禁止内嵌 NUL，校验并解码 \uXXXX 与 UTF-16 代理对）。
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

struct ParsedComponentSlot final {
  std::int32_t kind = 0;
  char digestHex[65]{};
  std::uint32_t weight = 0U;
  bool uniqueSignal = false;
  bool degraded = false;
  char sourceTag[kMaxSourceTagBytes]{};
};

struct NormalizedSnapshot final {
  char schemaVersion[kMaxVersionBytes]{};
  char blacklistVersion[kMaxVersionBytes]{};
  std::int32_t declaredConfidence = 1;
  bool declaredInsufficientEntropy = true;
  std::uint32_t declaredUniqueSignalCount = 0U;
  std::uint32_t declaredTotalWeight = 0U;
  bool tpmAvailable = false;
  bool tpmRateLimited = false;

  bool hasSlot[kKindMax + 1U]{};
  ParsedComponentSlot slots[kKindMax + 1U]{};
  bool hasDuplicateKind = false;
};

struct ParsedComparePolicy final {
  std::uint32_t minMatchScorePermille = 700U;
  std::uint32_t minMatchedUniqueSignals = 1U;
  bool requireTpmMatchIfPresent = true;
  bool allowDegradedFallback = false;
  bool hasMaxChangedComponents = false;
  std::uint32_t maxChangedComponents = 0U;
};

// 解析单条 HardwareComponentDigest 对象（6 个必填字段，严格拒未知/重复键）。
inline bool parseComponentDigestObject(StrictJsonCursor& cur, ParsedComponentSlot* const out) noexcept {
  *out = ParsedComponentSlot{};
  if (!cur.consume('{')) return false;

  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kAllFieldsMask = (1U << 6U) - 1U;

  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return false;

  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) return false;
    if (!cur.consume(':')) return false;

    if (std::strcmp(key, "kind") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return false;
      seenMask |= (1U << 0U);
      std::uint32_t kv = 0U;
      if (!cur.parseUInt32(&kv) || kv < kKindMin || kv > kKindMax) return false;
      out->kind = static_cast<std::int32_t>(kv);
    } else if (std::strcmp(key, "digestHex") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return false;
      seenMask |= (1U << 1U);
      std::size_t hexLen = 0U;
      if (!cur.parseString(out->digestHex, sizeof(out->digestHex), &hexLen)) return false;
      if (!isLowerHex64(out->digestHex, hexLen)) return false;
    } else if (std::strcmp(key, "weight") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return false;
      seenMask |= (1U << 2U);
      if (!cur.parseUInt32(&out->weight)) return false;
    } else if (std::strcmp(key, "uniqueSignal") == 0) {
      if ((seenMask & (1U << 3U)) != 0U) return false;
      seenMask |= (1U << 3U);
      if (!cur.parseBool(&out->uniqueSignal)) return false;
    } else if (std::strcmp(key, "degraded") == 0) {
      if ((seenMask & (1U << 4U)) != 0U) return false;
      seenMask |= (1U << 4U);
      if (!cur.parseBool(&out->degraded)) return false;
    } else if (std::strcmp(key, "sourceTag") == 0) {
      if ((seenMask & (1U << 5U)) != 0U) return false;
      seenMask |= (1U << 5U);
      std::size_t tagLen = 0U;
      if (!cur.parseString(out->sourceTag, sizeof(out->sourceTag), &tagLen)) return false;
      if (tagLen == 0U
          || !isValidStrictUtf8(reinterpret_cast<const std::uint8_t*>(out->sourceTag), tagLen)) {
        return false;
      }
    } else {
      return false;
    }

    cur.skipWs();
    if (!cur.peek(&ch)) return false;
    if (ch == ',') {
      cur.consume(',');
      continue;
    }
    if (ch == '}') {
      cur.consume('}');
      break;
    }
    return false;
  }

  return seenMask == kAllFieldsMask;
}

// 解析并按 RFC-0057 权威权重表规范化 HardwareFingerprintSnapshot JSON。
inline ofsn_status_t parseAndNormalizeSnapshot(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    NormalizedSnapshot* const out) noexcept {
  *out = NormalizedSnapshot{};
  if (input == nullptr || inputLen == 0U || inputLen > kMaxJsonInputBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!isValidStrictUtf8(input, len)) return OFSN_ERR_INVALID_ARG;

  StrictJsonCursor cur(input, len);
  if (!cur.consume('{')) return OFSN_ERR_INVALID_ARG;

  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kAllFieldsMask = (1U << 9U) - 1U;

  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_ERR_INVALID_ARG;

  while (true) {
    char key[32]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) return OFSN_ERR_INVALID_ARG;
    if (!cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (std::strcmp(key, "schemaVersion") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      std::size_t vLen = 0U;
      if (!cur.parseString(out->schemaVersion, sizeof(out->schemaVersion), &vLen) || vLen == 0U) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "blacklistVersion") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      std::size_t vLen = 0U;
      if (!cur.parseString(out->blacklistVersion, sizeof(out->blacklistVersion), &vLen) || vLen == 0U) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "confidence") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      std::uint32_t cv = 0U;
      if (!cur.parseUInt32(&cv) || cv < 1U || cv > 3U) return OFSN_ERR_INVALID_ARG;
      out->declaredConfidence = static_cast<std::int32_t>(cv);
    } else if (std::strcmp(key, "insufficientEntropy") == 0) {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 3U);
      if (!cur.parseBool(&out->declaredInsufficientEntropy)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "uniqueSignalCount") == 0) {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 4U);
      if (!cur.parseUInt32(&out->declaredUniqueSignalCount)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "totalWeight") == 0) {
      if ((seenMask & (1U << 5U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 5U);
      if (!cur.parseUInt32(&out->declaredTotalWeight)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "tpmAvailable") == 0) {
      if ((seenMask & (1U << 6U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 6U);
      if (!cur.parseBool(&out->tpmAvailable)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "tpmRateLimited") == 0) {
      if ((seenMask & (1U << 7U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 7U);
      if (!cur.parseBool(&out->tpmRateLimited)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "componentDigests") == 0) {
      if ((seenMask & (1U << 8U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 8U);
      if (!cur.consume('[')) return OFSN_ERR_INVALID_ARG;
      cur.skipWs();
      char arrCh = '\0';
      if (!cur.peek(&arrCh)) return OFSN_ERR_INVALID_ARG;
      if (arrCh == ']') {
        cur.consume(']');
      } else {
        std::size_t itemCount = 0U;
        while (true) {
          if (itemCount >= kMaxComponentArrayLen) return OFSN_ERR_INVALID_ARG;
          ParsedComponentSlot item{};
          if (!parseComponentDigestObject(cur, &item)) return OFSN_ERR_INVALID_ARG;
          ++itemCount;

          // 按 RFC-0057 权威权重表强制重算，防调用方篡改权重或伪造 uniqueSignal。
          item.weight = authoritativeWeight(item.kind);
          item.uniqueSignal = authoritativeUnique(item.kind);

          const std::size_t idx = static_cast<std::size_t>(item.kind);
          if (out->hasSlot[idx]) {
            out->hasDuplicateKind = true;
            if (out->slots[idx].degraded && !item.degraded) {
              out->slots[idx] = item;
            }
          } else {
            out->slots[idx] = item;
            out->hasSlot[idx] = true;
          }

          cur.skipWs();
          if (!cur.peek(&arrCh)) return OFSN_ERR_INVALID_ARG;
          if (arrCh == ',') {
            cur.consume(',');
            continue;
          }
          if (arrCh == ']') {
            cur.consume(']');
            break;
          }
          return OFSN_ERR_INVALID_ARG;
        }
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
  if (!cur.atEnd() || seenMask != kAllFieldsMask) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

// 解析可选的 DeviceIdentityComparePolicy | null（支持 null 或全部 5 字段严格对象）。
inline ofsn_status_t parseComparePolicy(
    const std::uint8_t* const input,
    const std::uint64_t inputLen,
    ParsedComparePolicy* const out) noexcept {
  *out = ParsedComparePolicy{};
  if (input == nullptr && inputLen == 0U) return OFSN_OK;
  if (input == nullptr || inputLen == 0U || inputLen > kMaxJsonInputBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t len = static_cast<std::size_t>(inputLen);
  if (!isValidStrictUtf8(input, len)) return OFSN_ERR_INVALID_ARG;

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
  std::uint32_t seenMask = 0U;
  constexpr std::uint32_t kAllFieldsMask = (1U << 5U) - 1U;

  cur.skipWs();
  char ch = '\0';
  if (!cur.peek(&ch) || ch == '}') return OFSN_ERR_INVALID_ARG;

  while (true) {
    char key[40]{};
    std::size_t keyLen = 0U;
    if (!cur.parseString(key, sizeof(key), &keyLen)) return OFSN_ERR_INVALID_ARG;
    if (!cur.consume(':')) return OFSN_ERR_INVALID_ARG;

    if (std::strcmp(key, "minMatchScorePermille") == 0) {
      if ((seenMask & (1U << 0U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 0U);
      if (!cur.parseUInt32(&out->minMatchScorePermille) || out->minMatchScorePermille > 1000U) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else if (std::strcmp(key, "minMatchedUniqueSignals") == 0) {
      if ((seenMask & (1U << 1U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 1U);
      if (!cur.parseUInt32(&out->minMatchedUniqueSignals)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "requireTpmMatchIfPresent") == 0) {
      if ((seenMask & (1U << 2U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 2U);
      if (!cur.parseBool(&out->requireTpmMatchIfPresent)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "allowDegradedFallback") == 0) {
      if ((seenMask & (1U << 3U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 3U);
      if (!cur.parseBool(&out->allowDegradedFallback)) return OFSN_ERR_INVALID_ARG;
    } else if (std::strcmp(key, "maxChangedComponents") == 0) {
      if ((seenMask & (1U << 4U)) != 0U) return OFSN_ERR_INVALID_ARG;
      seenMask |= (1U << 4U);
      cur.skipWs();
      char optCh = '\0';
      if (!cur.peek(&optCh)) return OFSN_ERR_INVALID_ARG;
      if (optCh == 'n') {
        if (!cur.consumeLiteral("null")) return OFSN_ERR_INVALID_ARG;
        out->hasMaxChangedComponents = false;
        out->maxChangedComponents = 0U;
      } else {
        if (!cur.parseUInt32(&out->maxChangedComponents)) return OFSN_ERR_INVALID_ARG;
        out->hasMaxChangedComponents = true;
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
  if (!cur.atEnd() || seenMask != kAllFieldsMask) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

}  // namespace ofsl::device_identity::detail

#endif  // OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_JSON_CODEC_HPP_

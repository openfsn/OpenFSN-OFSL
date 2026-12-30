// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_JSON_COMMON_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_JSON_COMMON_H_

// hardware 扩展 Core 共享的零 STL / 零异常规范 JSON 编解码与 UTC 格式化基础设施。

#include "../../pal/hardware/hardware_extended_pal.hpp"
#include "../../runtime/ofsn_clock_provider.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>

namespace ofsl::hardware::ext_detail {

inline constexpr std::size_t kMaxExtJsonOutBytes = 262'144u;
inline constexpr std::uint32_t kMaxQueryAgeMs = 60'000u;
inline constexpr std::uint32_t kDefaultMaxItems = 256u;
inline constexpr std::uint32_t kHardMaxItems = 4'096u;

class JsonWriter final {
public:
  JsonWriter() noexcept = default;
  ~JsonWriter() noexcept {
    if (data_ != nullptr) {
      ofsl::runtime::l0::secure_zero(data_, capacity_);
      delete[] data_;
      data_ = nullptr;
    }
  }
  JsonWriter(const JsonWriter&) = delete;
  JsonWriter& operator=(const JsonWriter&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0u) return true;
    if (src == nullptr) return false;
    if (len > kMaxExtJsonOutBytes || size_ > kMaxExtJsonOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0u ? 1024u : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxExtJsonOutBytes / 2u) ? (nextCap * 2u) : kMaxExtJsonOutBytes;
      }
      if (nextCap < needed) return false;
      char* next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0u) std::memcpy(next, data_, size_);
      if (data_ != nullptr) {
        ofsl::runtime::l0::secure_zero(data_, capacity_);
        delete[] data_;
      }
      data_ = next;
      capacity_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* lit) noexcept { return lit != nullptr && append(lit, std::strlen(lit)); }
  bool appendChar(char c) noexcept { return append(&c, 1u); }
  bool appendBool(bool v) noexcept { return appendLit(v ? "true" : "false"); }

  bool appendInt32(std::int32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendUInt32(std::uint32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendUInt64(std::uint64_t value) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendFloat64(double value) noexcept {
    if (!std::isfinite(value)) return appendLit("null");
    char buf[64]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value);
    if (res.ec == std::errc{}) {
      return append(buf, static_cast<std::size_t>(res.ptr - buf));
    }
    const int n = std::snprintf(buf, sizeof(buf), "%.15g", value);
    return n > 0 && static_cast<std::size_t>(n) < sizeof(buf) && append(buf, static_cast<std::size_t>(n));
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0u; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
          : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
      if (esc != nullptr) {
        if (!appendLit(esc)) return false;
      } else if (c < 0x20u) {
        const char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4u) & 0x0Fu], kHex[c & 0x0Fu]};
        if (!append(u, 6u)) return false;
      } else {
        if (!appendChar(static_cast<char>(c))) return false;
      }
    }
    return appendChar('"');
  }

  bool appendJsonCStr(const char* src) noexcept {
    if (src == nullptr) return appendLit("null");
    const std::size_t len = std::strlen(src);
    if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(src), len)) {
      return appendLit("null");
    }
    return appendJsonString(src, len);
  }

  bool appendOptionalCStr(bool present, const char* src) noexcept {
    if (!present || src == nullptr || src[0] == '\0') return appendLit("null");
    return appendJsonCStr(src);
  }

  bool appendOptionalBool(bool present, bool v) noexcept {
    return present ? appendBool(v) : appendLit("null");
  }

  bool appendOptionalUInt32(bool present, std::uint32_t v) noexcept {
    return present ? appendUInt32(v) : appendLit("null");
  }

  bool appendOptionalUInt64(bool present, std::uint64_t v) noexcept {
    return present ? appendUInt64(v) : appendLit("null");
  }

  bool appendOptionalFloat64(bool present, double v) noexcept {
    return (present && std::isfinite(v)) ? appendFloat64(v) : appendLit("null");
  }

  const char* data() const noexcept { return data_; }
  std::size_t size() const noexcept { return size_; }

private:
  char* data_ = nullptr;
  std::size_t size_ = 0u;
  std::size_t capacity_ = 0u;
};

inline ofsn_status_t writeJsonOutput(
    const JsonWriter& buf,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(buf.size());
  if (outBuf == nullptr && outCap == 0u) return OFSN_OK;
  if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0u) std::memcpy(outBuf, buf.data(), buf.size());
  return OFSN_OK;
}

// 确定性公历日期换算（Howard Hinnant 算法），零本地时区依赖。
struct CivilDate final {
  std::int64_t year = 1970;
  std::uint32_t month = 1u;
  std::uint32_t day = 1u;
};

inline CivilDate civilDateFromDays(std::int64_t days) noexcept {
  days += 719468;
  const std::int64_t era = (days >= 0 ? days : days - 146096) / 146097;
  const std::uint32_t doe = static_cast<std::uint32_t>(days - era * 146097);
  const std::uint32_t yoe = (doe - doe / 1460u + doe / 36524u - doe / 146096u) / 365u;
  const std::int64_t y = static_cast<std::int64_t>(yoe) + era * 400;
  const std::uint32_t doy = doe - (365u * yoe + yoe / 4u - yoe / 100u);
  const std::uint32_t mp = (5u * doy + 2u) / 153u;
  const std::uint32_t d = doy - (153u * mp + 2u) / 5u + 1u;
  const std::uint32_t m = mp < 10u ? mp + 3u : mp - 9u;
  return CivilDate{y + (m <= 2u ? 1 : 0), m, d};
}

// 读取单调时钟毫秒数（kind=2，std::chrono::steady_clock），仅用于 TPM 滑动限流；失败直接报错，严禁回退壁钟。
inline ofsn_status_t currentMonotonicMs(std::uint64_t* outMs) noexcept {
  if (outMs == nullptr) return OFSN_ERR_NULL_PTR;
  *outMs = 0u;
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  const ofsn_status_t st = ofsn_pal_clock_get_time(2, &seconds, &nanoseconds);
  if (st != OFSN_OK) return st;
  if (nanoseconds < 0) {
    --seconds;
    nanoseconds += 1'000'000'000;
  }
  if (nanoseconds < 0 || nanoseconds >= 1'000'000'000) return OFSN_ERR_INTERNAL;
  const std::int64_t clampedSec = seconds < 0 ? 0 : seconds;
  *outMs = static_cast<std::uint64_t>(clampedSec) * 1000ull
      + static_cast<std::uint64_t>(nanoseconds / 1'000'000);
  return OFSN_OK;
}

// 壁钟（kind=1）仅用于序列化元数据 observedAtUtc，禁止用于限流计时。
inline ofsn_status_t getObservedUtc(char outUtc[25]) noexcept {
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  const ofsn_status_t st = ofsn_pal_clock_get_time(1, &seconds, &nanoseconds);
  if (st != OFSN_OK) return st;
  if (nanoseconds < 0) {
    --seconds;
    nanoseconds += 1'000'000'000;
  }
  if (nanoseconds < 0 || nanoseconds >= 1'000'000'000) return OFSN_ERR_INTERNAL;
  std::int64_t days = seconds / 86'400;
  std::int64_t daySec = seconds % 86'400;
  if (daySec < 0) {
    --days;
    daySec += 86'400;
  }
  const CivilDate date = civilDateFromDays(days);
  if (date.year < 0 || date.year > 9'999) return OFSN_ERR_INTERNAL;
  const std::uint32_t hour = static_cast<std::uint32_t>(daySec / 3'600);
  daySec %= 3'600;
  const std::uint32_t minute = static_cast<std::uint32_t>(daySec / 60);
  const std::uint32_t second = static_cast<std::uint32_t>(daySec % 60);
  const std::uint32_t millis = static_cast<std::uint32_t>(nanoseconds / 1'000'000);
  const int written = std::snprintf(
      outUtc,
      25u,
      "%04u-%02u-%02uT%02u:%02u:%02u.%03uZ",
      static_cast<unsigned>(date.year),
      static_cast<unsigned>(date.month),
      static_cast<unsigned>(date.day),
      static_cast<unsigned>(hour),
      static_cast<unsigned>(minute),
      static_cast<unsigned>(second),
      static_cast<unsigned>(millis));
  return written == 24 ? OFSN_OK : OFSN_ERR_INTERNAL;
}

// 序列化 PlatformQueryMeta（严格按 UTF-8 字典序：ageMs, coverage, issues, observedAtUtc, source, visibility）。
inline bool appendPlatformQueryMeta(
    JsonWriter& w,
    std::int32_t source,
    std::int32_t visibility,
    const char* observedAtUtc,
    std::int32_t coverage,
    const pal::PalIssueList& issues) noexcept {
  if (!w.appendLit("{\"ageMs\":0,\"coverage\":")
      || !w.appendInt32(coverage)
      || !w.appendLit(",\"issues\":[")) {
    return false;
  }
  for (std::size_t i = 0u; i < issues.count; ++i) {
    if (i > 0u && !w.appendChar(',')) return false;
    const pal::PalFieldIssue& iss = issues.items[i];
    const char* field = iss.field[0] != '\0' ? iss.field : "hardware";
    const char* msg = iss.message[0] != '\0' ? iss.message : "字段观测降级";
    if (!w.appendLit("{\"code\":") || !w.appendInt32(iss.code)
        || !w.appendLit(",\"field\":") || !w.appendJsonCStr(field)
        || !w.appendLit(",\"message\":") || !w.appendJsonCStr(msg)
        || !w.appendLit(",\"reason\":") || !w.appendInt32(iss.reason)
        || !w.appendLit(",\"severity\":") || !w.appendInt32(iss.severity)
        || !w.appendChar('}')) {
      return false;
    }
  }
  return w.appendLit("],\"observedAtUtc\":")
      && w.appendJsonCStr(observedAtUtc)
      && w.appendLit(",\"source\":") && w.appendInt32(source)
      && w.appendLit(",\"visibility\":") && w.appendInt32(visibility)
      && w.appendChar('}');
}

// 轻量严格 JSON 词法读取器（仅用于解码已知窄契约输入对象，零 STL、零异常）。
struct JsonCursor final {
  const char* ptr = nullptr;
  std::size_t len = 0u;
  std::size_t pos = 0u;

  void skipWs() noexcept {
    while (pos < len) {
      const char c = ptr[pos];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
        ++pos;
      } else {
        break;
      }
    }
  }

  bool consumeLit(const char* lit) noexcept {
    skipWs();
    const std::size_t n = std::strlen(lit);
    if (len - pos < n) return false;
    if (std::memcmp(ptr + pos, lit, n) != 0) return false;
    pos += n;
    return true;
  }

  bool consumeChar(char ch) noexcept {
    skipWs();
    if (pos >= len || ptr[pos] != ch) return false;
    ++pos;
    return true;
  }

  bool readKey(char* outKey, std::size_t outCap) noexcept {
    skipWs();
    if (pos >= len || ptr[pos] != '"') return false;
    ++pos;
    std::size_t written = 0u;
    while (pos < len && ptr[pos] != '"') {
      const char c = ptr[pos++];
      if (c == '\\' || static_cast<unsigned char>(c) < 0x20u) return false;
      if (written + 1u >= outCap) return false;
      outKey[written++] = c;
    }
    if (pos >= len || ptr[pos] != '"') return false;
    ++pos;
    outKey[written] = '\0';
    return true;
  }

  bool readUInt32(std::uint32_t* outVal) noexcept {
    skipWs();
    if (pos >= len || ptr[pos] < '0' || ptr[pos] > '9') return false;
    const std::size_t start = pos;
    if (ptr[pos] == '0' && pos + 1u < len && ptr[pos + 1u] >= '0' && ptr[pos + 1u] <= '9') {
      return false;
    }
    std::uint64_t acc = 0u;
    while (pos < len && ptr[pos] >= '0' && ptr[pos] <= '9') {
      acc = acc * 10u + static_cast<std::uint64_t>(ptr[pos++] - '0');
      if (acc > 0xFFFFFFFFull) return false;
    }
    if (pos == start) return false;
    *outVal = static_cast<std::uint32_t>(acc);
    return true;
  }

  bool readInt32(std::int32_t* outVal) noexcept {
    skipWs();
    if (pos >= len) return false;
    bool neg = false;
    if (ptr[pos] == '-') {
      neg = true;
      ++pos;
    }
    if (pos >= len || ptr[pos] < '0' || ptr[pos] > '9') return false;
    if (ptr[pos] == '0' && pos + 1u < len && ptr[pos + 1u] >= '0' && ptr[pos + 1u] <= '9') {
      return false;
    }
    std::uint64_t acc = 0u;
    while (pos < len && ptr[pos] >= '0' && ptr[pos] <= '9') {
      acc = acc * 10u + static_cast<std::uint64_t>(ptr[pos++] - '0');
      if (acc > 2147483648ull) return false;
    }
    if (!neg && acc > 2147483647ull) return false;
    *outVal = neg ? static_cast<std::int32_t>(-static_cast<std::int64_t>(acc))
                  : static_cast<std::int32_t>(acc);
    return true;
  }

  bool readBool(bool* outVal) noexcept {
    if (consumeLit("true")) {
      *outVal = true;
      return true;
    }
    if (consumeLit("false")) {
      *outVal = false;
      return true;
    }
    return false;
  }

  bool atEnd() noexcept {
    skipWs();
    return pos == len;
  }
};

inline bool parseQueryObject(JsonCursor& cur, std::uint32_t* outMaxAgeMs) noexcept {
  if (!cur.consumeChar('{')) return false;
  bool seenMaxAge = false;
  std::uint32_t maxAge = 0u;
  char key[32]{};
  if (!cur.readKey(key, sizeof(key))) return false;
  if (std::strcmp(key, "maxAgeMs") != 0) return false;
  if (!cur.consumeChar(':') || !cur.readUInt32(&maxAge)) return false;
  seenMaxAge = true;
  if (!cur.consumeChar('}')) return false;
  if (!seenMaxAge || maxAge > kMaxQueryAgeMs) return false;
  *outMaxAgeMs = maxAge;
  return true;
}

inline ofsn_status_t parseOptionalQueryOptions(
    const std::uint8_t* buf,
    std::uint64_t len,
    std::uint32_t* outMaxAgeMs) noexcept {
  *outMaxAgeMs = 0u;
  if (len == 0u) return OFSN_ERR_INVALID_ARG;
  if (buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (len > 4096u) return OFSN_ERR_INVALID_ARG;
  JsonCursor cur{reinterpret_cast<const char*>(buf), static_cast<std::size_t>(len), 0u};
  if (cur.consumeLit("null")) {
    return cur.atEnd() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (!parseQueryObject(cur, outMaxAgeMs) || !cur.atEnd()) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

inline ofsn_status_t parseOptionalFingerprintOptions(
    const std::uint8_t* buf,
    std::uint64_t len,
    std::uint32_t* outMaxAgeMs,
    bool* outIncludeTpm,
    bool* outIncludeDeep) noexcept {
  *outMaxAgeMs = 0u;
  *outIncludeTpm = true;
  *outIncludeDeep = false;
  if (len == 0u) return OFSN_ERR_INVALID_ARG;
  if (buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (len > 4096u) return OFSN_ERR_INVALID_ARG;
  JsonCursor cur{reinterpret_cast<const char*>(buf), static_cast<std::size_t>(len), 0u};
  if (cur.consumeLit("null")) {
    return cur.atEnd() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (!cur.consumeChar('{')) return OFSN_ERR_INVALID_ARG;
  bool seenMaxAge = false;
  bool seenTpm = false;
  bool seenDeep = false;
  bool first = true;
  while (true) {
    cur.skipWs();
    if (cur.pos < cur.len && cur.ptr[cur.pos] == '}') {
      ++cur.pos;
      break;
    }
    if (!first && !cur.consumeChar(',')) return OFSN_ERR_INVALID_ARG;
    first = false;
    char key[32]{};
    if (!cur.readKey(key, sizeof(key)) || !cur.consumeChar(':')) return OFSN_ERR_INVALID_ARG;
    if (std::strcmp(key, "maxAgeMs") == 0) {
      if (seenMaxAge || !cur.readUInt32(outMaxAgeMs)) return OFSN_ERR_INVALID_ARG;
      seenMaxAge = true;
    } else if (std::strcmp(key, "includeTpm") == 0) {
      if (seenTpm || !cur.readBool(outIncludeTpm)) return OFSN_ERR_INVALID_ARG;
      seenTpm = true;
    } else if (std::strcmp(key, "includeDeepSignals") == 0) {
      if (seenDeep || !cur.readBool(outIncludeDeep)) return OFSN_ERR_INVALID_ARG;
      seenDeep = true;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }
  }
  if (!seenMaxAge || !seenTpm || !seenDeep || !cur.atEnd()) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

inline ofsn_status_t parseOptionalListOptions(
    const std::uint8_t* buf,
    std::uint64_t len,
    std::uint32_t* outMaxAgeMs,
    std::uint32_t* outMaxItems) noexcept {
  *outMaxAgeMs = 0u;
  *outMaxItems = kDefaultMaxItems;
  if (len == 0u) return OFSN_ERR_INVALID_ARG;
  if (buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (len > 4096u) return OFSN_ERR_INVALID_ARG;
  JsonCursor cur{reinterpret_cast<const char*>(buf), static_cast<std::size_t>(len), 0u};
  if (cur.consumeLit("null")) {
    return cur.atEnd() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (!cur.consumeChar('{')) return OFSN_ERR_INVALID_ARG;
  bool seenQuery = false;
  bool seenMaxItems = false;
  bool first = true;
  while (true) {
    cur.skipWs();
    if (cur.pos < cur.len && cur.ptr[cur.pos] == '}') {
      ++cur.pos;
      break;
    }
    if (!first && !cur.consumeChar(',')) return OFSN_ERR_INVALID_ARG;
    first = false;
    char key[32]{};
    if (!cur.readKey(key, sizeof(key)) || !cur.consumeChar(':')) return OFSN_ERR_INVALID_ARG;
    if (std::strcmp(key, "query") == 0) {
      if (seenQuery) return OFSN_ERR_INVALID_ARG;
      if (cur.consumeLit("null")) {
        *outMaxAgeMs = 0u;
      } else if (!parseQueryObject(cur, outMaxAgeMs)) {
        return OFSN_ERR_INVALID_ARG;
      }
      seenQuery = true;
    } else if (std::strcmp(key, "maxItems") == 0) {
      if (seenMaxItems || !cur.readUInt32(outMaxItems)) return OFSN_ERR_INVALID_ARG;
      seenMaxItems = true;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }
  }
  if (!seenQuery || !seenMaxItems || !cur.atEnd()) return OFSN_ERR_INVALID_ARG;
  if (*outMaxItems < 1u || *outMaxItems > kHardMaxItems) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

inline ofsn_status_t parseIdentifierKindsJson(
    const std::uint8_t* buf,
    std::uint64_t len,
    std::int32_t outKinds[pal::kMaxPalIdentifierKinds],
    std::size_t* outCount) noexcept {
  *outCount = 0u;
  if (len == 0u) return OFSN_ERR_INVALID_ARG;
  if (buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (len > 4096u) return OFSN_ERR_INVALID_ARG;
  JsonCursor cur{reinterpret_cast<const char*>(buf), static_cast<std::size_t>(len), 0u};
  if (!cur.consumeChar('[')) return OFSN_ERR_INVALID_ARG;
  std::size_t count = 0u;
  bool first = true;
  while (true) {
    cur.skipWs();
    if (cur.pos < cur.len && cur.ptr[cur.pos] == ']') {
      ++cur.pos;
      break;
    }
    if (!first && !cur.consumeChar(',')) return OFSN_ERR_INVALID_ARG;
    first = false;
    std::int32_t kind = 0;
    if (!cur.readInt32(&kind)) return OFSN_ERR_INVALID_ARG;
    // IdentifierKind 闭集为 1..7（ANDROID_ID..NETWORK_MAC）。
    if (kind < 1 || kind > 7) return OFSN_ERR_INVALID_ARG;
    if (count >= pal::kMaxPalIdentifierKinds) return OFSN_ERR_INVALID_ARG;
    for (std::size_t j = 0u; j < count; ++j) {
      if (outKinds[j] == kind) return OFSN_ERR_INVALID_ARG;
    }
    outKinds[count++] = kind;
  }
  if (count == 0u || !cur.atEnd()) return OFSN_ERR_INVALID_ARG;
  *outCount = count;
  return OFSN_OK;
}

}  // namespace ofsl::hardware::ext_detail

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_JSON_COMMON_H_

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// platform Process.info 共享 Core（从 app_capabilities_core.cpp 拆分；零 STL findings、零异常）。

#include "platform_core.h"

#include "../../pal/platform/process_info_provider.hpp"
#include "../../runtime/ofsn_clock_provider.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>

namespace ofsl::platform {
namespace {

using ofsl::runtime::is_valid_utf8;

constexpr std::size_t kMaxJsonOut = 65'536u;
constexpr std::size_t kMaxProcName = 255u, kMaxProcArg = 256u, kMaxProcArgs = 16u;

class ByteBuffer final {
public:
  ByteBuffer() noexcept = default;
  ~ByteBuffer() noexcept { delete[] data_; }
  ByteBuffer(const ByteBuffer&) = delete;
  ByteBuffer& operator=(const ByteBuffer&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0) return true;
    if (len > kMaxJsonOut || size_ > kMaxJsonOut - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0 ? 512u : capacity_;
      while (nextCap < needed) nextCap = (nextCap <= kMaxJsonOut / 2u) ? (nextCap * 2u) : kMaxJsonOut;
      char* next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0) std::memcpy(next, data_, size_);
      delete[] data_;
      data_ = next;
      capacity_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* lit) noexcept { return append(lit, std::strlen(lit)); }
  bool appendChar(char c) noexcept { return append(&c, 1); }

  bool appendInt32(std::int32_t value) noexcept {
    char buf[32]{};
    const int n = std::snprintf(buf, sizeof(buf), "%d", value);
    return n > 0 && static_cast<std::size_t>(n) < sizeof(buf) && append(buf, static_cast<std::size_t>(n));
  }

  bool formatJsonUInt64Quoted(std::uint64_t value) noexcept {
    char buf[32]{};
    const int n = std::snprintf(buf, sizeof(buf), "\"%llu\"", static_cast<unsigned long long>(value));
    return n > 0 && static_cast<std::size_t>(n) < sizeof(buf) && append(buf, static_cast<std::size_t>(n));
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
          : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
      if (esc != nullptr) { if (!appendLit(esc)) return false; }
      else if (c < 0x20u) {
        char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4u) & 0x0Fu], kHex[c & 0x0Fu]};
        if (!append(u, 6)) return false;
      } else if (!appendChar(static_cast<char>(c))) return false;
    }
    return appendChar('"');
  }

  const char* data() const noexcept { return data_; }
  std::size_t size() const noexcept { return size_; }

private:
  char* data_ = nullptr;
  std::size_t size_ = 0;
  std::size_t capacity_ = 0;
};

void skipWs(const char* p, std::size_t n, std::size_t* i) noexcept {
  while (*i < n && (p[*i] == ' ' || p[*i] == '\t' || p[*i] == '\r' || p[*i] == '\n')) ++(*i);
}

bool consumeLit(const char* p, std::size_t n, std::size_t* i, const char* s, std::size_t len) noexcept {
  if (*i + len > n || std::memcmp(p + *i, s, len) != 0) return false;
  *i += len;
  return true;
}

bool hasControlChar(const char* data, std::size_t len) noexcept {
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(data[i]);
    if (c < 0x20u || c == 0x7fu) return true;
  }
  return false;
}

ofsn_status_t validateZeroAgeQueryJson(const std::uint8_t* query, std::uint64_t queryLen) noexcept {
  if (query == nullptr && queryLen != 0) return OFSN_ERR_NULL_PTR;
  if (queryLen == 0 || queryLen > 1024u) return OFSN_ERR_INVALID_ARG;
  const char* p = reinterpret_cast<const char*>(query);
  const auto n = static_cast<std::size_t>(queryLen);
  std::size_t i = 0;
  skipWs(p, n, &i);
  if (consumeLit(p, n, &i, "null", 4)) { skipWs(p, n, &i); return i == n ? OFSN_OK : OFSN_ERR_INVALID_ARG; }
  if (i >= n || p[i++] != '{') return OFSN_ERR_INVALID_ARG;
  skipWs(p, n, &i);
  if (!consumeLit(p, n, &i, "\"maxAgeMs\"", 10)) return OFSN_ERR_INVALID_ARG;
  skipWs(p, n, &i);
  if (i >= n || p[i++] != ':') return OFSN_ERR_INVALID_ARG;
  skipWs(p, n, &i);
  if (i >= n || p[i++] != '0' || (i < n && p[i] >= '0' && p[i] <= '9')) return OFSN_ERR_INVALID_ARG;
  skipWs(p, n, &i);
  if (i >= n || p[i++] != '}') return OFSN_ERR_INVALID_ARG;
  skipWs(p, n, &i);
  return i == n ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

bool formatCurrentUtcMs(char outBuf[32], std::size_t* outLen) noexcept {
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  if (ofsn_pal_clock_get_time(1, &seconds, &nanoseconds) != OFSN_OK) return false;
  if (nanoseconds < 0 || nanoseconds >= 1'000'000'000) return false;
  constexpr std::int64_t kSecPerDay = 86'400;
  std::int64_t days = seconds / kSecPerDay, rem = seconds % kSecPerDay;
  if (rem < 0) { rem += kSecPerDay; days -= 1; }
  const std::int64_t z = days + 719468;
  const std::int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const auto doe = static_cast<std::uint64_t>(z - era * 146097);
  const std::uint64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  std::int64_t year = static_cast<std::int64_t>(yoe) + era * 400;
  const std::uint64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const std::uint64_t mp = (5 * doy + 2) / 153;
  const std::uint64_t day = doy - (153 * mp + 2) / 5 + 1;
  const std::uint64_t month = mp < 10 ? (mp + 3) : (mp - 9);
  if (month <= 2) year += 1;
  if (year < 0 || year > 9999) return false;
  const int n = std::snprintf(
      outBuf, 32, "%04d-%02u-%02uT%02u:%02u:%02u.%03uZ",
      static_cast<int>(year), static_cast<unsigned int>(month), static_cast<unsigned int>(day),
      static_cast<unsigned int>(rem / 3600), static_cast<unsigned int>((rem % 3600) / 60),
      static_cast<unsigned int>(rem % 60), static_cast<unsigned int>(nanoseconds / 1'000'000));
  if (n != 24) return false;
  *outLen = 24;
  return true;
}

ofsn_status_t writeJsonResult(
    const ByteBuffer& buf, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(buf.size());
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0) std::memcpy(outBuf, buf.data(), buf.size());
  return OFSN_OK;
}

bool sanitizeLastPathSegment(const char* raw, std::size_t rawLen, const char** outPtr, std::size_t* outLen) noexcept {
  if (raw == nullptr || rawLen == 0) return false;
  std::size_t end = rawLen;
  while (end > 0 && (raw[end - 1] == '/' || raw[end - 1] == '\\')) --end;
  if (end == 0) return false;
  std::size_t start = end;
  while (start > 0 && raw[start - 1] != '/' && raw[start - 1] != '\\') --start;
  const std::size_t segLen = end - start;
  if (segLen == 0 || segLen > kMaxProcName) return false;
  const char* seg = raw + start;
  if (hasControlChar(seg, segLen) || !is_valid_utf8(reinterpret_cast<const std::uint8_t*>(seg), segLen)) {
    return false;
  }
  *outPtr = seg;
  *outLen = segLen;
  return true;
}

bool containsIcase(const char* h, std::size_t hLen, const char* needle, std::size_t nLen) noexcept {
  if (hLen < nLen) return false;
  const auto lo = [](char c) noexcept { return (c >= 'A' && c <= 'Z') ? static_cast<char>(c + 32) : c; };
  for (std::size_t i = 0; i <= hLen - nLen; ++i) {
    bool ok = true;
    for (std::size_t j = 0; j < nLen; ++j) if (lo(h[i + j]) != lo(needle[j])) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}

bool isWhitelistedProcessArg(const char* arg, std::size_t len) noexcept {
  if (arg == nullptr || len == 0 || len > kMaxProcArg || hasControlChar(arg, len)
      || !is_valid_utf8(reinterpret_cast<const std::uint8_t*>(arg), len)) {
    return false;
  }
  const bool hasPrefix = (len > 11 && std::memcmp(arg, "--ofsl-app-", 11) == 0)
      || (len > 14 && std::memcmp(arg, "--openfsn-app-", 14) == 0)
      || (len > 6 && std::memcmp(arg, "--app-", 6) == 0);
  if (!hasPrefix) return false;
  return !containsIcase(arg, len, "token", 5) && !containsIcase(arg, len, "secret", 6)
      && !containsIcase(arg, len, "password", 8) && !containsIcase(arg, len, "key", 3);
}

}  // namespace

ofsn_status_t processInfo(
    const ofsn_context_t* auth, const std::uint8_t* query, std::uint64_t query_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if ((query == nullptr && query_len != 0) || (out_buf == nullptr && out_cap != 0)) return OFSN_ERR_NULL_PTR;

  const ofsn_status_t queryStatus = validateZeroAgeQueryJson(query, query_len);
  if (queryStatus != OFSN_OK) return queryStatus;

  pal::RawProcessInfo raw{};
  const ofsn_status_t palStatus = pal::queryPlatformProcessInfo(&raw);
  if (palStatus != OFSN_OK) return palStatus;

  const char* exeName = nullptr;
  std::size_t exeLen = 0;
  const bool hasExe = sanitizeLastPathSegment(raw.executableName, raw.executableNameLen, &exeName, &exeLen);
  const char* cwdName = nullptr;
  std::size_t cwdLen = 0;
  const bool hasCwd = sanitizeLastPathSegment(raw.workingDirName, raw.workingDirNameLen, &cwdName, &cwdLen);

  char utcBuf[32]{};
  std::size_t utcLen = 0;
  if (!formatCurrentUtcMs(utcBuf, &utcLen)) return OFSN_ERR_INTERNAL;

  ByteBuffer json;
  bool ok = json.appendLit("{\"data\":{\"executableName\":")
      && (hasExe ? json.appendJsonString(exeName, exeLen) : json.appendLit("null"))
      && json.appendLit(",\"processId\":")
      && (raw.hasProcessId ? json.formatJsonUInt64Quoted(raw.processId) : json.appendLit("null"))
      && json.appendLit(",\"uptimeMs\":")
      && (raw.hasUptimeMs ? json.formatJsonUInt64Quoted(raw.uptimeMs) : json.appendLit("null"))
      && json.appendLit(",\"whitelistedArguments\":[");
  if (ok) {
    std::size_t emitted = 0, offset = 0;
    const std::size_t total = raw.rawArgsTotalBytes <= sizeof(raw.rawArgsBuf) ? raw.rawArgsTotalBytes : sizeof(raw.rawArgsBuf);
    while (offset < total && emitted < kMaxProcArgs) {
      std::size_t end = offset;
      while (end < total && raw.rawArgsBuf[end] != '\0') ++end;
      const std::size_t argLen = end - offset;
      if (isWhitelistedProcessArg(raw.rawArgsBuf + offset, argLen)) {
        if (emitted > 0 && !json.appendChar(',')) { ok = false; break; }
        if (!json.appendJsonString(raw.rawArgsBuf + offset, argLen)) { ok = false; break; }
        ++emitted;
      }
      offset = end + 1;
    }
    if (ok) ok = json.appendChar(']');
  }
  if (ok) {
    ok = json.appendLit(",\"workingDirectoryName\":")
        && (hasCwd ? json.appendJsonString(cwdName, cwdLen) : json.appendLit("null"))
        && json.appendLit("},\"meta\":{\"ageMs\":0,\"coverage\":1,\"issues\":[],\"observedAtUtc\":")
        && json.appendJsonString(utcBuf, utcLen)
        && json.appendLit(",\"source\":") && json.appendInt32(raw.source)
        && json.appendLit(",\"visibility\":") && json.appendInt32(static_cast<std::int32_t>(Visibility::AUTHORIZED))
        && json.appendLit("}}");
  }
  return ok ? writeJsonResult(json, out_buf, out_cap, out_len) : OFSN_ERR_RESOURCE_EXHAUSTED;
}

}  // namespace ofsl::platform

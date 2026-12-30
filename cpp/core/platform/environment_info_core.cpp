// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// platform P019 非敏感语言/区域/时区/24 小时制/换行符环境摘要共享 Core（零未授权 STL、零异常）。
#include "platform_core.h"

#include "../../pal/platform/environment_provider.hpp"
#include "../../runtime/ofsn_clock_provider.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>

namespace ofsl::platform {
namespace {

constexpr std::size_t kMaxJsonOutBytes = 65'536U;
constexpr const char kPermEnvInfoRead[] = "platform.environment.info.read";
constexpr std::uint64_t kPermEnvInfoReadLen = sizeof(kPermEnvInfoRead) - 1U;

class CanonicalBuf final {
 public:
  CanonicalBuf() noexcept = default;
  ~CanonicalBuf() noexcept { delete[] data_; }
  CanonicalBuf(const CanonicalBuf&) = delete;
  CanonicalBuf& operator=(const CanonicalBuf&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0U) return true;
    if (src == nullptr || len > kMaxJsonOutBytes || size_ > kMaxJsonOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0U ? 512U : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxJsonOutBytes / 2U) ? (nextCap * 2U) : kMaxJsonOutBytes;
      }
      if (nextCap < needed) return false;
      char* next = new (std::nothrow) char[nextCap];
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

  bool appendLit(const char* lit) noexcept { return lit != nullptr && append(lit, std::strlen(lit)); }
  bool appendChar(char c) noexcept { return append(&c, 1U); }

  bool appendInt32(std::int32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0U; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
          : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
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

void skipWs(const char* p, std::size_t n, std::size_t* i) noexcept {
  while (*i < n && (p[*i] == ' ' || p[*i] == '\t' || p[*i] == '\r' || p[*i] == '\n')) ++(*i);
}

// 校验可选 QueryOptions JSON：允许空输入、null 或 {"maxAgeMs":<uint32>}。
ofsn_status_t validateQueryJson(const std::uint8_t* query, std::uint64_t queryLen) noexcept {
  if (query == nullptr && queryLen != 0U) return OFSN_ERR_NULL_PTR;
  if (queryLen == 0U) return OFSN_OK;
  if (queryLen > 1024U) return OFSN_ERR_INVALID_ARG;
  const char* p = reinterpret_cast<const char*>(query);
  const auto n = static_cast<std::size_t>(queryLen);
  std::size_t i = 0U;
  skipWs(p, n, &i);
  if (i + 4U <= n && std::memcmp(p + i, "null", 4U) == 0) {
    i += 4U;
    skipWs(p, n, &i);
    return i == n ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (i >= n || p[i++] != '{') return OFSN_ERR_INVALID_ARG;
  skipWs(p, n, &i);
  if (i + 10U > n || std::memcmp(p + i, "\"maxAgeMs\"", 10U) != 0) return OFSN_ERR_INVALID_ARG;
  i += 10U;
  skipWs(p, n, &i);
  if (i >= n || p[i++] != ':') return OFSN_ERR_INVALID_ARG;
  skipWs(p, n, &i);
  if (i >= n || p[i] < '0' || p[i] > '9') return OFSN_ERR_INVALID_ARG;
  std::uint64_t val = 0U;
  if (p[i] == '0') {
    ++i;
    if (i < n && p[i] >= '0' && p[i] <= '9') return OFSN_ERR_INVALID_ARG;
  } else {
    while (i < n && p[i] >= '0' && p[i] <= '9') {
      val = val * 10U + static_cast<std::uint64_t>(p[i++] - '0');
      if (val > 0xFFFFFFFFULL) return OFSN_ERR_INVALID_ARG;
    }
  }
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
  std::int64_t days = seconds / kSecPerDay;
  std::int64_t rem = seconds % kSecPerDay;
  if (rem < 0) { rem += kSecPerDay; days -= 1; }
  const std::int64_t z = days + 719468;
  const std::int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const auto doe = static_cast<std::uint64_t>(z - era * 146097);
  const std::uint64_t yoe = (doe - doe / 1460U + doe / 36524U - doe / 146096U) / 365U;
  std::int64_t year = static_cast<std::int64_t>(yoe) + era * 400;
  const std::uint64_t doy = doe - (365U * yoe + yoe / 4U - yoe / 100U);
  const std::uint64_t mp = (5U * doy + 2U) / 153U;
  const std::uint64_t day = doy - (153U * mp + 2U) / 5U + 1U;
  const std::uint64_t month = mp < 10U ? (mp + 3U) : (mp - 9U);
  if (month <= 2U) year += 1;
  if (year < 0 || year > 9999) return false;
  const int n = std::snprintf(
      outBuf, 32, "%04d-%02u-%02uT%02u:%02u:%02u.%03uZ",
      static_cast<int>(year), static_cast<unsigned int>(month), static_cast<unsigned int>(day),
      static_cast<unsigned int>(rem / 3600), static_cast<unsigned int>((rem % 3600) / 60),
      static_cast<unsigned int>(rem % 60), static_cast<unsigned int>(nanoseconds / 1'000'000));
  if (n != 24) return false;
  *outLen = 24U;
  return true;
}

bool isSafeTokenText(const char* s, std::size_t maxLen, std::size_t* outLen) noexcept {
  if (s == nullptr) return false;
  std::size_t len = 0U;
  while (len < maxLen && s[len] != '\0') {
    const unsigned char c = static_cast<unsigned char>(s[len]);
    if (c < 0x20U || c == 0x7FU) return false;
    ++len;
  }
  if (len == 0U || s[len] != '\0') return false;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(s), len)) return false;
  *outLen = len;
  return true;
}

ofsn_status_t writeJsonOutput(
    const CanonicalBuf& buf,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  *out_len = static_cast<std::uint64_t>(buf.size());
  if (out_buf == nullptr && out_cap == 0U) return OFSN_OK;
  if (out_cap < *out_len) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*out_len > 0U) std::memcpy(out_buf, buf.data(), buf.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t environmentInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if ((query == nullptr && query_len != 0U) || (out_buf == nullptr && out_cap != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (auth == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeSt = ofsn_context_check_authorization_route_v1(
      auth, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeSt != OFSN_OK) return routeSt;
  std::int32_t allowed = 0;
  const ofsn_status_t permSt = ofsn_context_has_permission(auth, kPermEnvInfoRead, kPermEnvInfoReadLen, &allowed);
  if (permSt != OFSN_OK) return permSt;
  if (allowed == 0) return OFSN_ERR_PERMISSION_DENIED;

  const ofsn_status_t qSt = validateQueryJson(query, query_len);
  if (qSt != OFSN_OK) return qSt;

  pal::RawEnvironmentInfo raw{};
  const ofsn_status_t palSt = pal::queryPlatformEnvironmentInfo(&raw);
  if (palSt != OFSN_OK) return palSt;

  char utcBuf[32]{};
  std::size_t utcLen = 0U;
  if (!formatCurrentUtcMs(utcBuf, &utcLen)) return OFSN_ERR_INTERNAL;

  const char* lineEnding = "\n";
  std::size_t lineEndingLen = 1U;
  if (raw.lineEndingLen == 2U && raw.lineEnding[0] == '\r' && raw.lineEnding[1] == '\n') {
    lineEnding = "\r\n";
    lineEndingLen = 2U;
  }

  std::size_t regionLen = 0U;
  const bool validRegion = raw.hasRegion && isSafeTokenText(raw.region, sizeof(raw.region) - 1U, &regionLen);
  std::size_t tzLen = 0U;
  const bool validTz = raw.hasTimeZoneId && isSafeTokenText(raw.timeZoneId, sizeof(raw.timeZoneId) - 1U, &tzLen);
  const std::int32_t coverage = (raw.coverage == 1 || raw.coverage == 2) ? raw.coverage : 2;
  const std::int32_t source = (raw.source >= 1 && raw.source <= 7) ? raw.source : 7;

  CanonicalBuf json;
  // data 键严格按 UTF-8 字典序：is24HourPreferred, lineEnding, preferredLanguages, region, timeZoneId
  bool ok = json.appendLit("{\"data\":{\"is24HourPreferred\":")
      && (raw.hasIs24HourPreferred ? json.appendLit(raw.is24HourPreferred ? "true" : "false") : json.appendLit("null"))
      && json.appendLit(",\"lineEnding\":") && json.appendJsonString(lineEnding, lineEndingLen)
      && json.appendLit(",\"preferredLanguages\":[");
  if (ok) {
    const std::size_t langCount = raw.preferredLanguageCount <= pal::kMaxPreferredLanguages
        ? raw.preferredLanguageCount : pal::kMaxPreferredLanguages;
    std::size_t emitted = 0U;
    for (std::size_t i = 0U; i < langCount; ++i) {
      std::size_t lLen = 0U;
      if (!isSafeTokenText(raw.preferredLanguages[i], sizeof(raw.preferredLanguages[i]) - 1U, &lLen)) continue;
      if (emitted > 0U && !json.appendChar(',')) { ok = false; break; }
      if (!json.appendJsonString(raw.preferredLanguages[i], lLen)) { ok = false; break; }
      ++emitted;
    }
    if (ok) ok = json.appendChar(']');
  }
  if (ok) {
    ok = json.appendLit(",\"region\":")
        && (validRegion ? json.appendJsonString(raw.region, regionLen) : json.appendLit("null"))
        && json.appendLit(",\"timeZoneId\":")
        && (validTz ? json.appendJsonString(raw.timeZoneId, tzLen) : json.appendLit("null"))
        && json.appendLit("},\"meta\":{\"ageMs\":0,\"coverage\":")
        && json.appendInt32(coverage)
        && json.appendLit(",\"issues\":[],\"observedAtUtc\":")
        && json.appendJsonString(utcBuf, utcLen)
        && json.appendLit(",\"source\":") && json.appendInt32(source)
        && json.appendLit(",\"visibility\":") && json.appendInt32(static_cast<std::int32_t>(Visibility::AUTHORIZED))
        && json.appendLit("}}");
  }
  return ok ? writeJsonOutput(json, out_buf, out_cap, out_len) : OFSN_ERR_RESOURCE_EXHAUSTED;
}

}  // namespace ofsl::platform

// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// platform 白名单环境变量与受管应用目录解析共享 Core（零 STL findings、零异常）。

#include "platform_core.h"

#include "../../pal/platform/app_directory_provider.hpp"
#include "../../pal/platform/environment_provider.hpp"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_clock_provider.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <new>

namespace ofsl::platform {
namespace {

constexpr std::size_t kMaxEnvNameBytes = 256;
constexpr std::size_t kMaxEnvValueBytes = 16'384;
constexpr std::size_t kMaxAppIdBytes = 64;
constexpr std::size_t kMaxPathBytes = 8'192;
constexpr std::size_t kMaxJsonOutputBytes = 65'536;

class ByteBuffer final {
public:
  ByteBuffer() noexcept = default;
  ~ByteBuffer() noexcept { delete[] data_; }
  ByteBuffer(const ByteBuffer&) = delete;
  ByteBuffer& operator=(const ByteBuffer&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0) return true;
    if (len > kMaxJsonOutputBytes || size_ > kMaxJsonOutputBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0 ? 256 : capacity_;
      while (nextCap < needed) {
        if (nextCap >= kMaxJsonOutputBytes) {
          nextCap = kMaxJsonOutputBytes;
          break;
        }
        nextCap = (nextCap <= kMaxJsonOutputBytes / 2) ? (nextCap * 2) : kMaxJsonOutputBytes;
      }
      if (nextCap < needed) return false;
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

  bool appendLit(const char* lit) noexcept {
    return append(lit, std::strlen(lit));
  }

  bool appendChar(char c) noexcept {
    return append(&c, 1);
  }

  bool appendInt32(std::int32_t value) noexcept {
    char buf[32]{};
    const int n = std::snprintf(buf, sizeof(buf), "%d", value);
    return n > 0 && static_cast<std::size_t>(n) < sizeof(buf)
        && append(buf, static_cast<std::size_t>(n));
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      switch (c) {
        case '"': if (!appendLit("\\\"")) return false; break;
        case '\\': if (!appendLit("\\\\")) return false; break;
        case '\b': if (!appendLit("\\b")) return false; break;
        case '\f': if (!appendLit("\\f")) return false; break;
        case '\n': if (!appendLit("\\n")) return false; break;
        case '\r': if (!appendLit("\\r")) return false; break;
        case '\t': if (!appendLit("\\t")) return false; break;
        default:
          if (c < 0x20u) {
            char esc[6] = {'\\', 'u', '0', '0', kHex[(c >> 4u) & 0x0Fu], kHex[c & 0x0Fu]};
            if (!append(esc, 6)) return false;
          } else {
            if (!appendChar(static_cast<char>(c))) return false;
          }
          break;
      }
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

bool isJsonWs(char c) noexcept {
  return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

// 敏感接口强制 maxAgeMs == 0，支持 canonical JSON null 或 {"maxAgeMs":0}。
ofsn_status_t validateZeroAgeQueryJson(const std::uint8_t* query, std::uint64_t queryLen) noexcept {
  if (query == nullptr && queryLen != 0) return OFSN_ERR_NULL_PTR;
  if (queryLen == 0 || queryLen > 1024) return OFSN_ERR_INVALID_ARG;
  const char* p = reinterpret_cast<const char*>(query);
  std::size_t i = 0;
  const auto n = static_cast<std::size_t>(queryLen);
  while (i < n && isJsonWs(p[i])) ++i;
  if (i + 4 <= n && std::memcmp(p + i, "null", 4) == 0) {
    i += 4;
    while (i < n && isJsonWs(p[i])) ++i;
    return i == n ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (i >= n || p[i] != '{') return OFSN_ERR_INVALID_ARG;
  ++i;
  while (i < n && isJsonWs(p[i])) ++i;
  constexpr const char* kKey = "\"maxAgeMs\"";
  constexpr std::size_t kKeyLen = 10;
  if (i + kKeyLen > n || std::memcmp(p + i, kKey, kKeyLen) != 0) return OFSN_ERR_INVALID_ARG;
  i += kKeyLen;
  while (i < n && isJsonWs(p[i])) ++i;
  if (i >= n || p[i] != ':') return OFSN_ERR_INVALID_ARG;
  ++i;
  while (i < n && isJsonWs(p[i])) ++i;
  if (i >= n || p[i] != '0') return OFSN_ERR_INVALID_ARG;
  ++i;
  if (i < n && p[i] >= '0' && p[i] <= '9') return OFSN_ERR_INVALID_ARG;
  while (i < n && isJsonWs(p[i])) ++i;
  if (i >= n || p[i] != '}') return OFSN_ERR_INVALID_ARG;
  ++i;
  while (i < n && isJsonWs(p[i])) ++i;
  return i == n ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

bool formatCurrentUtcMs(char outBuf[32], std::size_t* outLen) noexcept {
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  if (ofsn_pal_clock_get_time(1, &seconds, &nanoseconds) != OFSN_OK) return false;
  if (nanoseconds < 0 || nanoseconds >= 1'000'000'000) return false;
  // Howard Hinnant 公历分解算法（严格 UTC，无平台 localtime/gmtime 依赖）。
  constexpr std::int64_t kSecPerDay = 86'400;
  std::int64_t days = seconds / kSecPerDay;
  std::int64_t rem = seconds % kSecPerDay;
  if (rem < 0) {
    rem += kSecPerDay;
    days -= 1;
  }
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
  const auto hour = static_cast<unsigned int>(rem / 3600);
  const auto minute = static_cast<unsigned int>((rem % 3600) / 60);
  const auto second = static_cast<unsigned int>(rem % 60);
  const auto millis = static_cast<unsigned int>(nanoseconds / 1'000'000);
  const int n = std::snprintf(
      outBuf, 32, "%04d-%02u-%02uT%02u:%02u:%02u.%03uZ",
      static_cast<int>(year), static_cast<unsigned int>(month), static_cast<unsigned int>(day),
      hour, minute, second, millis);
  if (n != 24) return false;
  *outLen = 24;
  return true;
}

bool appendMetaJson(ByteBuffer& out, std::int32_t source, std::int32_t visibility,
                    const char* utc, std::size_t utcLen) noexcept {
  return out.appendLit("{\"ageMs\":0,\"coverage\":1,\"issues\":[],\"observedAtUtc\":")
      && out.appendJsonString(utc, utcLen)
      && out.appendLit(",\"source\":")
      && out.appendInt32(source)
      && out.appendLit(",\"visibility\":")
      && out.appendInt32(visibility)
      && out.appendChar('}');
}

bool isValidEnvNameChars(const char* name, std::size_t len) noexcept {
  if (name == nullptr || len == 0 || len > kMaxEnvNameBytes) return false;
  const unsigned char first = static_cast<unsigned char>(name[0]);
  if (!((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || first == '_')) {
    return false;
  }
  for (std::size_t i = 1; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(name[i]);
    const bool ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
        || (c >= '0' && c <= '9') || c == '_';
    if (!ok) return false;
  }
  return true;
}

bool containsAsciiIgnoreCase(const char* value, std::size_t valueLen, const char* upperNeedle) noexcept {
  const std::size_t needleLen = std::strlen(upperNeedle);
  if (needleLen == 0 || valueLen < needleLen) return false;
  for (std::size_t i = 0; i <= valueLen - needleLen; ++i) {
    bool matched = true;
    for (std::size_t j = 0; j < needleLen; ++j) {
      char c = value[i + j];
      if (c >= 'a' && c <= 'z') c = static_cast<char>(c - ('a' - 'A'));
      if (c != upperNeedle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

bool hasSensitiveEnvKeyword(const char* name, std::size_t len) noexcept {
  static constexpr const char* kSensitiveSubstrings[] = {
      "SECRET", "TOKEN", "PASSWORD", "PASSWD", "KEY",
      "CREDENTIAL", "AUTH", "COOKIE", "PRIVATE",
  };
  for (const char* kw : kSensitiveSubstrings) {
    if (containsAsciiIgnoreCase(name, len, kw)) return true;
  }
  return false;
}

bool isWhitelistedEnvName(const char* name, std::size_t len) noexcept {
  if (len == 0 || len > kMaxEnvNameBytes) return false;
  if (hasSensitiveEnvKeyword(name, len)) return false;

  char normalized[kMaxEnvNameBytes + 1]{};
  for (std::size_t i = 0; i < len; ++i) {
    const char c = name[i];
    normalized[i] = (c >= 'a' && c <= 'z') ? static_cast<char>(c - ('a' - 'A')) : c;
  }
  normalized[len] = '\0';

  if (len > 9 && std::memcmp(normalized, "OFSL_APP_", 9) == 0) return true;
  if (len > 12 && std::memcmp(normalized, "OPENFSN_APP_", 12) == 0) return true;
  if (len > 4 && std::memcmp(normalized, "APP_", 4) == 0) return true;

  static constexpr const char* kAllowedExact[] = {
      "TZ", "LANG", "LC_ALL", "NO_COLOR", "NODE_ENV", "OFSL_ENV",
  };
  for (const char* allowed : kAllowedExact) {
#if defined(_WIN32)
    if (std::strcmp(normalized, allowed) == 0) return true;
#else
    if (len == std::strlen(allowed) && std::memcmp(name, allowed, len) == 0) return true;
#endif
  }
  return false;
}

bool isReservedWindowsName(const char* id, std::size_t len) noexcept {
  std::size_t stemLen = 0;
  while (stemLen < len && id[stemLen] != '.') ++stemLen;
  if (stemLen < 3 || stemLen > 4) return false;
  char upper[5]{};
  for (std::size_t i = 0; i < stemLen; ++i) {
    const char c = id[i];
    upper[i] = (c >= 'a' && c <= 'z') ? static_cast<char>(c - ('a' - 'A')) : c;
  }
  upper[stemLen] = '\0';
  if (stemLen == 3) {
    return std::strcmp(upper, "CON") == 0 || std::strcmp(upper, "PRN") == 0
        || std::strcmp(upper, "AUX") == 0 || std::strcmp(upper, "NUL") == 0;
  }
  return (std::memcmp(upper, "COM", 3) == 0 || std::memcmp(upper, "LPT", 3) == 0)
      && upper[3] >= '1' && upper[3] <= '9';
}

bool isValidAppId(const char* id, std::size_t len) noexcept {
  if (id == nullptr || len == 0 || len > kMaxAppIdBytes) return false;
  const auto isAlnumLower = [](char c) noexcept {
    return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
  };
  if (!isAlnumLower(id[0]) || !isAlnumLower(id[len - 1])) return false;
  for (std::size_t i = 0; i < len; ++i) {
    const char c = id[i];
    if (!(isAlnumLower(c) || c == '.' || c == '_' || c == '-')) return false;
    if (c == '.' && i + 1 < len && id[i + 1] == '.') return false;
  }
  return !isReservedWindowsName(id, len);
}

ofsn_status_t writeJsonResult(
    const ByteBuffer& buffer, std::uint8_t* outBuf, std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(buffer.size());
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0) std::memcpy(outBuf, buffer.data(), buffer.size());
  return OFSN_OK;
}

bool isValidResolvedBasePath(const char* path, std::size_t len, char sep) noexcept {
  if (path == nullptr || len == 0 || len > kMaxPathBytes) return false;
  for (std::size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(path[i]);
    if (c < 0x20u || c == 0x7fu) return false;
  }
  std::size_t segStart = 0;
  if (sep == '\\') {
    // Windows 仅允许显式盘符绝对路径（拒绝 UNC \\server\share 与相对路径）。
    if (len < 3) return false;
    const unsigned char drive = static_cast<unsigned char>(path[0]);
    const bool isDrive = (drive >= 'A' && drive <= 'Z') || (drive >= 'a' && drive <= 'z');
    if (!isDrive || path[1] != ':' || (path[2] != '\\' && path[2] != '/')) return false;
    segStart = 3;
    if (len == 3) return true;
  } else if (sep == '/') {
    if (path[0] != '/') return false;
    segStart = 1;
    if (len == 1) return true;
  } else {
    return false;
  }
  while (segStart <= len) {
    std::size_t segEnd = segStart;
    while (segEnd < len && path[segEnd] != '/' && path[segEnd] != '\\') ++segEnd;
    const std::size_t segLen = segEnd - segStart;
    if (segLen == 0) {
      // 仅允许末尾单个尾随分隔符之外不得出现空段（双斜杠）。
      if (segEnd == len) break;
      return false;
    }
    if ((segLen == 1 && path[segStart] == '.')
        || (segLen == 2 && path[segStart] == '.' && path[segStart + 1] == '.')) {
      return false;
    }
    if (segEnd == len) break;
    segStart = segEnd + 1;
  }
  return true;
}

}  // namespace

ofsn_status_t environmentReadVariable(
    const ofsn_context_t* auth,
    const char* name,
    std::uint64_t name_len,
    const OptionalQueryOptions& query,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if (name == nullptr && name_len != 0) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;

  // 敏感接口强制 maxAgeMs == 0（nullopt 或显式 0）。
  if (query.has_value() && query->maxAgeMs != 0) return OFSN_ERR_INVALID_ARG;
  if (name_len > kMaxEnvNameBytes || !isValidEnvNameChars(name, static_cast<std::size_t>(name_len))) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (auth == nullptr) return OFSN_ERR_PERMISSION_DENIED;

  const auto nLen = static_cast<std::size_t>(name_len);
  constexpr const char* kEnvPrefix = "env://ofsl/";
  constexpr std::size_t kEnvPrefixLen = 11;
  char uriBuf[kEnvPrefixLen + kMaxEnvNameBytes + 1]{};
  std::memcpy(uriBuf, kEnvPrefix, kEnvPrefixLen);
#if defined(_WIN32)
  // Windows 环境变量名不区分大小写；向受管授权传递统一大写规范 URI，杜绝小写别名绕过 deny。
  for (std::size_t i = 0; i < nLen; ++i) {
    const char c = name[i];
    uriBuf[kEnvPrefixLen + i] = (c >= 'a' && c <= 'z') ? static_cast<char>(c - ('a' - 'A')) : c;
  }
#else
  std::memcpy(uriBuf + kEnvPrefixLen, name, nLen);
#endif
  // 强制走 managed_r1 受管 URI 逐操作复验，拒绝 legacy_literal 或未授权上下文。
  const ofsn_status_t authStatus = ofsl::runtime::verifyPlatformManagedOperation(
      auth,
      "platform.environment.variable.read",
      34,
      uriBuf,
      static_cast<std::uint64_t>(kEnvPrefixLen + nLen));
  if (authStatus != OFSN_OK) return authStatus;

  if (!isWhitelistedEnvName(name, nLen)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }

  std::int32_t source = static_cast<std::int32_t>(Source::UNKNOWN);
  bool exists = false;
  std::size_t valueLen = 0;
  char* valueBuf = nullptr;
  std::size_t valueCap = 0;
  ofsn_status_t palStatus = OFSN_ERR_BUFFER_TOO_SMALL;
  for (int attempt = 0; attempt < 4; ++attempt) {
    palStatus = pal::readPlatformEnvironmentVariable(
        name, nLen, &source, &exists, valueBuf, valueCap, &valueLen);
    if (palStatus != OFSN_ERR_BUFFER_TOO_SMALL) break;
    if (valueLen > kMaxEnvValueBytes) {
      delete[] valueBuf;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    delete[] valueBuf;
    valueBuf = new (std::nothrow) char[valueLen + 1];
    if (valueBuf == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    valueCap = valueLen;
  }
  if (palStatus == OFSN_ERR_BUFFER_TOO_SMALL) {
    delete[] valueBuf;
    return OFSN_ERR_BUSY;
  }
  if (palStatus != OFSN_OK) {
    delete[] valueBuf;
    return palStatus;
  }
  if (exists && valueLen > 0) {
    if (valueBuf == nullptr
        || !ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(valueBuf), valueLen)) {
      delete[] valueBuf;
      return OFSN_ERR_INTERNAL;
    }
  }

  char utcBuf[32]{};
  std::size_t utcLen = 0;
  if (!formatCurrentUtcMs(utcBuf, &utcLen)) {
    delete[] valueBuf;
    return OFSN_ERR_INTERNAL;
  }

  ByteBuffer json;
  bool ok = json.appendLit("{\"data\":{\"exists\":")
      && json.appendLit(exists ? "true" : "false")
      && json.appendLit(",\"name\":")
      && json.appendJsonString(name, nLen)
      && json.appendLit(",\"value\":");
  if (ok) {
    if (!exists) ok = json.appendLit("null");
    else ok = json.appendJsonString(valueBuf != nullptr ? valueBuf : "", valueLen);
  }
  delete[] valueBuf;
  if (!ok || !json.appendLit("},\"meta\":")
      || !appendMetaJson(json, source, static_cast<std::int32_t>(Visibility::AUTHORIZED), utcBuf, utcLen)
      || !json.appendChar('}')) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return writeJsonResult(json, out_buf, out_cap, out_len);
}

ofsn_status_t appDirectoryResolve(
    const ofsn_context_t* auth,
    std::int32_t kind,
    const char* app_id,
    std::uint64_t app_id_len,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if (app_id == nullptr && app_id_len != 0) return OFSN_ERR_NULL_PTR;
  if (query == nullptr && query_len != 0) return OFSN_ERR_NULL_PTR;
  if (out_buf == nullptr && out_cap != 0) return OFSN_ERR_NULL_PTR;
  if (kind < 1 || kind > 12) return OFSN_ERR_INVALID_ARG;

  const ofsn_status_t queryStatus = validateZeroAgeQueryJson(query, query_len);
  if (queryStatus != OFSN_OK) return queryStatus;
  if (app_id_len > kMaxAppIdBytes || !isValidAppId(app_id, static_cast<std::size_t>(app_id_len))) {
    return OFSN_ERR_INVALID_ARG;
  }
  const auto idLen = static_cast<std::size_t>(app_id_len);

  std::int32_t source = static_cast<std::int32_t>(Source::UNKNOWN);
  std::size_t baseLen = 0;
  char sep = '/';
  char* baseBuf = nullptr;
  std::size_t baseCap = 0;
  const auto palKind = static_cast<pal::AppDirectoryKind>(kind);
  ofsn_status_t palStatus = OFSN_ERR_BUFFER_TOO_SMALL;
  for (int attempt = 0; attempt < 4; ++attempt) {
    palStatus = pal::resolvePlatformAppBaseDirectory(
        palKind, &source, baseBuf, baseCap, &baseLen, &sep);
    if (palStatus != OFSN_ERR_BUFFER_TOO_SMALL) break;
    if (baseLen == 0 || baseLen > kMaxPathBytes) {
      delete[] baseBuf;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    delete[] baseBuf;
    baseBuf = new (std::nothrow) char[baseLen + 1];
    if (baseBuf == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    baseCap = baseLen;
  }
  if (palStatus == OFSN_ERR_BUFFER_TOO_SMALL) {
    delete[] baseBuf;
    return OFSN_ERR_BUSY;
  }
  if (palStatus != OFSN_OK) {
    delete[] baseBuf;
    return palStatus;
  }
  if (baseBuf == nullptr || baseLen == 0
      || !ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(baseBuf), baseLen)
      || !isValidResolvedBasePath(baseBuf, baseLen, sep)) {
    delete[] baseBuf;
    return OFSN_ERR_INTERNAL;
  }

  ByteBuffer fullPath;
  bool pathOk = fullPath.append(baseBuf, baseLen);
  delete[] baseBuf;
  if (kind >= 1 && kind <= 5) {
    if (pathOk && !(fullPath.size() > 0 && fullPath.data()[fullPath.size() - 1] == sep)) {
      pathOk = fullPath.appendChar(sep);
    }
    pathOk = pathOk && fullPath.appendLit("OpenFSN") && fullPath.appendChar(sep)
        && fullPath.append(app_id, idLen);
    const char* subKind = nullptr;
    switch (palKind) {
      case pal::AppDirectoryKind::CONFIG: subKind = "config"; break;
      case pal::AppDirectoryKind::DATA: subKind = "data"; break;
      case pal::AppDirectoryKind::CACHE: subKind = "cache"; break;
      case pal::AppDirectoryKind::LOGS: subKind = "logs"; break;
      case pal::AppDirectoryKind::TEMP: subKind = nullptr; break;
      default: subKind = nullptr; break;
    }
    if (pathOk && subKind != nullptr) {
      pathOk = fullPath.appendChar(sep) && fullPath.appendLit(subKind);
    }
  }
  if (!pathOk) return OFSN_ERR_RESOURCE_EXHAUSTED;

  char utcBuf[32]{};
  std::size_t utcLen = 0;
  if (!formatCurrentUtcMs(utcBuf, &utcLen)) return OFSN_ERR_INTERNAL;

  ByteBuffer json;
  const bool ok = json.appendLit("{\"data\":{\"appId\":")
      && json.appendJsonString(app_id, idLen)
      && json.appendLit(",\"kind\":")
      && json.appendInt32(kind)
      && json.appendLit(",\"path\":")
      && json.appendJsonString(fullPath.data(), fullPath.size())
      && json.appendLit("},\"meta\":")
      && appendMetaJson(json, source, static_cast<std::int32_t>(Visibility::AUTHORIZED), utcBuf, utcLen)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonResult(json, out_buf, out_cap, out_len);
}

}  // namespace ofsl::platform

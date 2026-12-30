// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Linux 平台 P019 非敏感语言/地区/时区/24 小时制/换行符环境摘要 PAL（O_NONBLOCK|O_NOFOLLOW|O_CLOEXEC 与 readlink）。
#include "../environment_provider.hpp"

#include <cstdlib>
#include <cstring>

#if defined(__linux__)
#include <fcntl.h>
#include <langinfo.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace ofsl::platform::pal {
namespace {

#if defined(__linux__)

bool isAlpha(char c) noexcept { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); }
bool isAlnum(char c) noexcept { return isAlpha(c) || (c >= '0' && c <= '9'); }

void pushUniqueLang(RawEnvironmentInfo* out, const char* tag) noexcept {
  if (tag == nullptr || tag[0] == '\0' || out->preferredLanguageCount >= kMaxPreferredLanguages) return;
  for (std::size_t i = 0U; i < out->preferredLanguageCount; ++i) {
    if (std::strcmp(out->preferredLanguages[i], tag) == 0) return;
  }
  const std::size_t len = std::strlen(tag);
  if (len == 0U || len >= sizeof(out->preferredLanguages[0])) return;
  std::memcpy(out->preferredLanguages[out->preferredLanguageCount], tag, len + 1U);
  ++out->preferredLanguageCount;
}

void parsePosixLocaleSegment(RawEnvironmentInfo* out, const char* raw, std::size_t rawLen) noexcept {
  if (raw == nullptr || rawLen == 0U || rawLen > 64U) return;
  char clean[48]{};
  std::size_t len = 0U;
  for (std::size_t i = 0U; i < rawLen && len < sizeof(clean) - 1U; ++i) {
    const unsigned char c = static_cast<unsigned char>(raw[i]);
    if (c == '.' || c == '@') break;
    if (c < 0x20U || c == 0x7FU) return;
    if (c == '_') clean[len++] = '-';
    else if (isAlnum(static_cast<char>(c)) || c == '-') clean[len++] = static_cast<char>(c);
    else return;
  }
  clean[len] = '\0';
  if (len < 2U || std::strcmp(clean, "C") == 0 || std::strcmp(clean, "POSIX") == 0) return;
  pushUniqueLang(out, clean);
  if (!out->hasRegion) {
    const char* dash = std::strchr(clean, '-');
    if (dash != nullptr && std::strlen(dash + 1) == 2U && isAlpha(dash[1]) && isAlpha(dash[2])) {
      char r0 = dash[1];
      char r1 = dash[2];
      if (r0 >= 'a' && r0 <= 'z') r0 = static_cast<char>(r0 - 32);
      if (r1 >= 'a' && r1 <= 'z') r1 = static_cast<char>(r1 - 32);
      out->region[0] = r0;
      out->region[1] = r1;
      out->region[2] = '\0';
      out->hasRegion = true;
    }
  }
}

void collectLanguagesFromEnv(RawEnvironmentInfo* out, const char* envName, bool splitColon) noexcept {
  const char* val = std::getenv(envName);
  if (val == nullptr || val[0] == '\0') return;
  const std::size_t totalLen = std::strlen(val);
  if (totalLen > 512U) return;
  if (!splitColon) {
    parsePosixLocaleSegment(out, val, totalLen);
    return;
  }
  std::size_t pos = 0U;
  while (pos < totalLen) {
    std::size_t end = pos;
    while (end < totalLen && val[end] != ':') ++end;
    parsePosixLocaleSegment(out, val + pos, end - pos);
    pos = end + 1U;
  }
}

bool setSanitizedTimeZone(RawEnvironmentInfo* out, const char* raw) noexcept {
  if (raw == nullptr) return false;
  while (*raw == ':' || *raw == ' ' || *raw == '\t') ++raw;
  std::size_t len = std::strlen(raw);
  while (len > 0U && (raw[len - 1U] == '\n' || raw[len - 1U] == '\r' || raw[len - 1U] == ' ' || raw[len - 1U] == '\t')) {
    --len;
  }
  if (len == 0U || len >= sizeof(out->timeZoneId)) return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(raw[i]);
    if (c < 0x20U || c == 0x7FU) return false;
    if (c == '.' && i + 1U < len && raw[i + 1U] == '.') return false;
  }
  std::memcpy(out->timeZoneId, raw, len);
  out->timeZoneId[len] = '\0';
  out->hasTimeZoneId = true;
  return true;
}

#endif

}  // namespace

ofsn_status_t queryPlatformEnvironmentInfo(RawEnvironmentInfo* outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfo = RawEnvironmentInfo{};
  outInfo->source = static_cast<std::int32_t>(CapabilitySource::LINUX);
  outInfo->coverage = 1;
  outInfo->lineEnding[0] = '\n';
  outInfo->lineEnding[1] = '\0';
  outInfo->lineEndingLen = 1U;
#if defined(__linux__)
  collectLanguagesFromEnv(outInfo, "LANGUAGE", true);
  collectLanguagesFromEnv(outInfo, "LC_ALL", false);
  collectLanguagesFromEnv(outInfo, "LC_MESSAGES", false);
  collectLanguagesFromEnv(outInfo, "LANG", false);
  if (outInfo->preferredLanguageCount == 0U) {
    pushUniqueLang(outInfo, "en-US");
  }

  bool gotTz = setSanitizedTimeZone(outInfo, std::getenv("TZ"));
  if (!gotTz) {
    const int fd = open("/etc/timezone", O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
    if (fd >= 0) {
      struct stat st{};
      char tzBuf[96]{};
      if (fstat(fd, &st) == 0 && S_ISREG(st.st_mode)) {
        const ssize_t n = read(fd, tzBuf, sizeof(tzBuf) - 1U);
        if (n > 0) {
          tzBuf[n] = '\0';
          gotTz = setSanitizedTimeZone(outInfo, tzBuf);
        }
      }
      close(fd);
    }
  }
  if (!gotTz) {
    char linkBuf[256]{};
    const ssize_t n = readlink("/etc/localtime", linkBuf, sizeof(linkBuf) - 1U);
    if (n > 0) {
      linkBuf[n] = '\0';
      const char* marker = std::strstr(linkBuf, "zoneinfo/");
      if (marker != nullptr) {
        gotTz = setSanitizedTimeZone(outInfo, marker + 9U);
      }
    }
  }
  if (!gotTz) {
    setSanitizedTimeZone(outInfo, "UTC");
  }

  const char* tfmt = nl_langinfo(T_FMT);
  if (tfmt != nullptr && tfmt[0] != '\0') {
    if (std::strstr(tfmt, "%H") != nullptr || std::strstr(tfmt, "%k") != nullptr
        || std::strstr(tfmt, "%R") != nullptr || std::strstr(tfmt, "%T") != nullptr) {
      outInfo->hasIs24HourPreferred = true;
      outInfo->is24HourPreferred = true;
    } else if (std::strstr(tfmt, "%I") != nullptr || std::strstr(tfmt, "%l") != nullptr
        || std::strstr(tfmt, "%r") != nullptr || std::strstr(tfmt, "%p") != nullptr) {
      outInfo->hasIs24HourPreferred = true;
      outInfo->is24HourPreferred = false;
    }
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

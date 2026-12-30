// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// macOS 平台 P019 非敏感语言/地区/时区/换行符环境摘要 PAL。
#include "../environment_provider.hpp"

#include <cstdlib>
#include <cstring>

#if defined(__APPLE__)
#include <unistd.h>
#endif

namespace ofsl::platform::pal {
namespace {

void copySafe(char* dst, std::size_t cap, const char* src) noexcept {
  if (dst == nullptr || cap == 0U || src == nullptr) return;
  std::size_t i = 0U;
  while (i + 1U < cap && src[i] != '\0') { dst[i] = src[i]; ++i; }
  dst[i] = '\0';
}

}  // namespace

ofsn_status_t queryPlatformEnvironmentInfo(RawEnvironmentInfo* outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfo = RawEnvironmentInfo{};
  outInfo->source = static_cast<std::int32_t>(CapabilitySource::MACOS);
  outInfo->coverage = 1;
  outInfo->lineEnding[0] = '\n';
  outInfo->lineEnding[1] = '\0';
  outInfo->lineEndingLen = 1U;
  const char* lang = std::getenv("LC_ALL");
  if (lang == nullptr || lang[0] == '\0') lang = std::getenv("LANG");
  if (lang != nullptr && lang[0] != '\0' && std::strcmp(lang, "C") != 0 && std::strcmp(lang, "POSIX") != 0) {
    char tag[48]{};
    std::size_t n = 0U;
    for (std::size_t i = 0U; lang[i] != '\0' && lang[i] != '.' && lang[i] != '@' && n + 1U < sizeof(tag); ++i) {
      tag[n++] = (lang[i] == '_') ? '-' : lang[i];
    }
    tag[n] = '\0';
    if (n >= 2U) {
      copySafe(outInfo->preferredLanguages[0], sizeof(outInfo->preferredLanguages[0]), tag);
      outInfo->preferredLanguageCount = 1U;
    }
  }
  if (outInfo->preferredLanguageCount == 0U) {
    copySafe(outInfo->preferredLanguages[0], sizeof(outInfo->preferredLanguages[0]), "en-US");
    outInfo->preferredLanguageCount = 1U;
  }
  const char* tz = std::getenv("TZ");
  if (tz != nullptr && tz[0] != '\0') {
    if (tz[0] == ':') ++tz;
    copySafe(outInfo->timeZoneId, sizeof(outInfo->timeZoneId), tz);
    outInfo->hasTimeZoneId = (outInfo->timeZoneId[0] != '\0');
  }
#if defined(__APPLE__)
  if (!outInfo->hasTimeZoneId) {
    char linkBuf[256]{};
    const ssize_t n = readlink("/etc/localtime", linkBuf, sizeof(linkBuf) - 1U);
    if (n > 0) {
      linkBuf[n] = '\0';
      const char* m = std::strstr(linkBuf, "zoneinfo/");
      if (m != nullptr) {
        copySafe(outInfo->timeZoneId, sizeof(outInfo->timeZoneId), m + 9U);
        outInfo->hasTimeZoneId = (outInfo->timeZoneId[0] != '\0');
      }
    }
  }
#endif
  if (!outInfo->hasTimeZoneId) {
    copySafe(outInfo->timeZoneId, sizeof(outInfo->timeZoneId), "UTC");
    outInfo->hasTimeZoneId = true;
  }
  return OFSN_OK;
}

}  // namespace ofsl::platform::pal

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Windows 平台 P019 非敏感语言/地区/时区/24 小时制/换行符环境摘要 PAL（零 libuv 依赖、零外部库）。
#include "../environment_provider.hpp"

#include <cstring>
#include <cwchar>
#include <new>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#endif

namespace ofsl::platform::pal {
namespace {

#if defined(_WIN32)

bool wideToUtf8Bounded(const wchar_t* src, char* dst, std::size_t cap) noexcept {
  if (dst == nullptr || cap == 0U) return false;
  dst[0] = '\0';
  if (src == nullptr || src[0] == L'\0') return false;
  const int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, src, -1, dst, static_cast<int>(cap), nullptr, nullptr);
  if (n <= 1) {
    dst[0] = '\0';
    return false;
  }
  dst[cap - 1U] = '\0';
  return true;
}

void pushUniqueLanguage(RawEnvironmentInfo* out, const char* lang) noexcept {
  if (lang == nullptr || lang[0] == '\0' || out->preferredLanguageCount >= kMaxPreferredLanguages) return;
  for (std::size_t i = 0U; i < out->preferredLanguageCount; ++i) {
    if (std::strcmp(out->preferredLanguages[i], lang) == 0) return;
  }
  const std::size_t len = std::strlen(lang);
  if (len == 0U || len >= sizeof(out->preferredLanguages[0])) return;
  std::memcpy(out->preferredLanguages[out->preferredLanguageCount], lang, len + 1U);
  ++out->preferredLanguageCount;
}

const char* mapWindowsTimeZoneToIana(const char* winTz) noexcept {
  struct TzMap { const char* win; const char* iana; };
  static constexpr TzMap kMap[] = {
      {"UTC", "Etc/UTC"},
      {"Coordinated Universal Time", "Etc/UTC"},
      {"GMT Standard Time", "Europe/London"},
      {"Greenwich Standard Time", "Atlantic/Reykjavik"},
      {"W. Europe Standard Time", "Europe/Berlin"},
      {"Central Europe Standard Time", "Europe/Budapest"},
      {"Central European Standard Time", "Europe/Warsaw"},
      {"Romance Standard Time", "Europe/Paris"},
      {"GTB Standard Time", "Europe/Bucharest"},
      {"FLE Standard Time", "Europe/Kyiv"},
      {"Russian Standard Time", "Europe/Moscow"},
      {"Turkey Standard Time", "Europe/Istanbul"},
      {"China Standard Time", "Asia/Shanghai"},
      {"Taipei Standard Time", "Asia/Taipei"},
      {"Singapore Standard Time", "Asia/Singapore"},
      {"Tokyo Standard Time", "Asia/Tokyo"},
      {"Korea Standard Time", "Asia/Seoul"},
      {"India Standard Time", "Asia/Kolkata"},
      {"SE Asia Standard Time", "Asia/Bangkok"},
      {"Arabian Standard Time", "Asia/Dubai"},
      {"Israel Standard Time", "Asia/Jerusalem"},
      {"AUS Eastern Standard Time", "Australia/Sydney"},
      {"E. Australia Standard Time", "Australia/Brisbane"},
      {"W. Australia Standard Time", "Australia/Perth"},
      {"New Zealand Standard Time", "Pacific/Auckland"},
      {"Eastern Standard Time", "America/New_York"},
      {"Central Standard Time", "America/Chicago"},
      {"Mountain Standard Time", "America/Denver"},
      {"Pacific Standard Time", "America/Los_Angeles"},
      {"Alaskan Standard Time", "America/Anchorage"},
      {"Hawaiian Standard Time", "Pacific/Honolulu"},
      {"Atlantic Standard Time", "America/Halifax"},
      {"E. South America Standard Time", "America/Sao_Paulo"},
      {"Argentina Standard Time", "America/Argentina/Buenos_Aires"},
  };
  for (const auto& entry : kMap) {
    if (std::strcmp(winTz, entry.win) == 0) return entry.iana;
  }
  return nullptr;
}

#endif

}  // namespace

ofsn_status_t queryPlatformEnvironmentInfo(RawEnvironmentInfo* outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfo = RawEnvironmentInfo{};
  outInfo->source = static_cast<std::int32_t>(CapabilitySource::WINDOWS);
  outInfo->coverage = 1;
  outInfo->lineEnding[0] = '\r';
  outInfo->lineEnding[1] = '\n';
  outInfo->lineEnding[2] = '\0';
  outInfo->lineEndingLen = 2U;
#if defined(_WIN32)
  ULONG numLangs = 0U;
  ULONG bufChars = 0U;
  if (GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &numLangs, nullptr, &bufChars)
      && bufChars > 0U && bufChars <= 4096U) {
    wchar_t* langBuf = new (std::nothrow) wchar_t[bufChars]{};
    if (langBuf != nullptr) {
      if (GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &numLangs, langBuf, &bufChars)) {
        for (const wchar_t* p = langBuf; *p != L'\0'; p += std::wcslen(p) + 1U) {
          char u8[48]{};
          if (wideToUtf8Bounded(p, u8, sizeof(u8))) pushUniqueLanguage(outInfo, u8);
        }
      }
      delete[] langBuf;
    }
  }
  wchar_t defLocale[LOCALE_NAME_MAX_LENGTH]{};
  if (GetUserDefaultLocaleName(defLocale, LOCALE_NAME_MAX_LENGTH) > 0) {
    char u8[48]{};
    if (wideToUtf8Bounded(defLocale, u8, sizeof(u8))) pushUniqueLanguage(outInfo, u8);
  }

  wchar_t countryW[16]{};
  if (GetLocaleInfoEx(LOCALE_NAME_USER_DEFAULT, LOCALE_SISO3166CTRYNAME, countryW, 16) > 1) {
    if (wideToUtf8Bounded(countryW, outInfo->region, sizeof(outInfo->region))) {
      outInfo->hasRegion = true;
    }
  }

  DYNAMIC_TIME_ZONE_INFORMATION dtzi{};
  if (GetDynamicTimeZoneInformation(&dtzi) != TIME_ZONE_ID_INVALID) {
    char rawTz[96]{};
    if (wideToUtf8Bounded(dtzi.TimeZoneKeyName, rawTz, sizeof(rawTz))
        || wideToUtf8Bounded(dtzi.StandardName, rawTz, sizeof(rawTz))) {
      const char* mapped = mapWindowsTimeZoneToIana(rawTz);
      const char* chosen = mapped != nullptr ? mapped : rawTz;
      const std::size_t len = std::strlen(chosen);
      if (len > 0U && len < sizeof(outInfo->timeZoneId)) {
        std::memcpy(outInfo->timeZoneId, chosen, len + 1U);
        outInfo->hasTimeZoneId = true;
      }
    }
  }

  wchar_t timeFmt[64]{};
  if (GetLocaleInfoEx(LOCALE_NAME_USER_DEFAULT, LOCALE_STIMEFORMAT, timeFmt, 64) > 1) {
    bool saw24 = false;
    bool saw12 = false;
    for (std::size_t i = 0U; timeFmt[i] != L'\0'; ++i) {
      if (timeFmt[i] == L'H') saw24 = true;
      else if (timeFmt[i] == L'h') saw12 = true;
    }
    if (saw24 || saw12) {
      outInfo->hasIs24HourPreferred = true;
      outInfo->is24HourPreferred = saw24;
    }
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

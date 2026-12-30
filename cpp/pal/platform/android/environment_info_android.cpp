// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Android 平台 P019 非敏感语言/地区/时区/换行符环境摘要 PAL。
#include "../environment_provider.hpp"

#include <cstring>

namespace ofsl::platform::pal {

ofsn_status_t queryPlatformEnvironmentInfo(RawEnvironmentInfo* outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfo = RawEnvironmentInfo{};
  outInfo->source = static_cast<std::int32_t>(CapabilitySource::ANDROID);
  outInfo->coverage = 2;
  std::memcpy(outInfo->preferredLanguages[0], "en-US", 6U);
  outInfo->preferredLanguageCount = 1U;
  std::memcpy(outInfo->timeZoneId, "UTC", 4U);
  outInfo->hasTimeZoneId = true;
  outInfo->lineEnding[0] = '\n';
  outInfo->lineEnding[1] = '\0';
  outInfo->lineEndingLen = 1U;
  return OFSN_OK;
}

}  // namespace ofsl::platform::pal

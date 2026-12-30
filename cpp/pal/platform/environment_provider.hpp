#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_ENVIRONMENT_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_ENVIRONMENT_PROVIDER_HPP_

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// 环境变量与非敏感区域/语言/时区环境摘要 PAL 抽象（零 STL 依赖）。

#include "capability_provider.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::platform::pal {

inline constexpr std::size_t kMaxPreferredLanguages = 16U;

// 宿主机非敏感语言、地区、时区、时间制与换行符原始摘要（P019，严禁含 argv 或凭据）。
struct RawEnvironmentInfo final {
  std::int32_t source = static_cast<std::int32_t>(CapabilitySource::UNKNOWN);
  std::int32_t coverage = 1;  // 1=COMPLETE, 2=PARTIAL
  char preferredLanguages[kMaxPreferredLanguages][48]{};
  std::size_t preferredLanguageCount = 0U;
  bool hasRegion = false;
  char region[16]{};
  bool hasTimeZoneId = false;
  char timeZoneId[96]{};
  bool hasIs24HourPreferred = false;
  bool is24HourPreferred = false;
  char lineEnding[4]{};
  std::size_t lineEndingLen = 0U;
};

ofsn_status_t readPlatformEnvironmentVariable(
    const char* name,
    std::size_t nameLen,
    std::int32_t* outSource,
    bool* outExists,
    char* outValue,
    std::size_t outCapacity,
    std::size_t* outValueLen) noexcept;

ofsn_status_t queryPlatformEnvironmentInfo(RawEnvironmentInfo* outInfo) noexcept;

}  // namespace ofsl::platform::pal

#endif

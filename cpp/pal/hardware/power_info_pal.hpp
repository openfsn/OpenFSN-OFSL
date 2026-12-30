#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_POWER_INFO_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_POWER_INFO_PAL_HPP_

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// hardware 电源与电池状态 PAL 抽象接口（零 STL 依赖）。

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::hardware::pal {

// 电源与电池状态快照载体。
struct RawPowerInfo final {
  bool hasAcOnline = false;
  bool acOnline = false;
  bool batteryPresent = false;
  bool hasBatteryPercent = false;
  std::uint32_t batteryPercent = 0;
  bool hasCharging = false;
  bool charging = false;
  char powerSource[16]{};
  std::size_t powerSourceLen = 0;
};

ofsn_status_t queryPlatformPowerInfo(RawPowerInfo* outPower) noexcept;

}  // namespace ofsl::hardware::pal

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_POWER_INFO_PAL_HPP_

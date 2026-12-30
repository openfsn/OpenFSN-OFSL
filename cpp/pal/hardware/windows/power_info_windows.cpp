// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Windows 电源与电池状态 PAL 实现：通过 GetSystemPowerStatus 采集 AC/电池充电状态。

#include "../power_info_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace ofsl::hardware::pal {
namespace {

void setPowerSource(RawPowerInfo* out, const char* src) noexcept {
  const std::size_t len = std::strlen(src);
  if (len >= sizeof(out->powerSource)) return;
  std::memcpy(out->powerSource, src, len);
  out->powerSource[len] = '\0';
  out->powerSourceLen = len;
}

}  // namespace

ofsn_status_t queryPlatformPowerInfo(RawPowerInfo* outPower) noexcept {
  if (outPower == nullptr) return OFSN_ERR_NULL_PTR;
  *outPower = RawPowerInfo{};
#if defined(_WIN32)
  SYSTEM_POWER_STATUS sps{};
  if (GetSystemPowerStatus(&sps) == FALSE) {
    setPowerSource(outPower, "unknown");
    return OFSN_ERR_INTERNAL;
  }
  if (sps.ACLineStatus == 0) {
    outPower->hasAcOnline = true;
    outPower->acOnline = false;
  } else if (sps.ACLineStatus == 1) {
    outPower->hasAcOnline = true;
    outPower->acOnline = true;
  }

  const bool noBatteryFlag = (sps.BatteryFlag & 128u) != 0u;
  const bool unknownBattery = (sps.BatteryFlag == 255u && sps.BatteryLifePercent == 255u);
  if (!noBatteryFlag && !unknownBattery) {
    outPower->batteryPresent = true;
    if (sps.BatteryLifePercent <= 100u) {
      outPower->hasBatteryPercent = true;
      outPower->batteryPercent = static_cast<std::uint32_t>(sps.BatteryLifePercent);
    }
    if ((sps.BatteryFlag & 8u) != 0u) {
      outPower->hasCharging = true;
      outPower->charging = true;
    } else if (outPower->hasAcOnline || sps.BatteryFlag != 255u) {
      outPower->hasCharging = true;
      outPower->charging = false;
    }
  }

  if (outPower->hasAcOnline && outPower->acOnline) {
    setPowerSource(outPower, "ac");
  } else if (outPower->hasAcOnline && !outPower->acOnline) {
    setPowerSource(outPower, "battery");
  } else {
    setPowerSource(outPower, "unknown");
  }
  return OFSN_OK;
#else
  setPowerSource(outPower, "unknown");
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::hardware::pal

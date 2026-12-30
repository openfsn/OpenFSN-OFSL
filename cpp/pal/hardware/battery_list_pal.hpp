#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_BATTERY_LIST_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_BATTERY_LIST_PAL_HPP_

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// hardware P018 多物理电池只读脱敏指标 PAL 抽象接口（零 STL 依赖、严禁包含原始电池序列号）。

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::hardware::pal {

inline constexpr std::size_t kMaxBatterySlots = 16U;

struct RawBatterySlot final {
  char id[32]{};
  bool present = false;
  bool charging = false;
  bool hasLevelPercent = false;
  std::uint32_t levelPercent = 0U;
  bool hasDesignCapacityMwh = false;
  std::uint32_t designCapacityMwh = 0U;
  bool hasFullChargeCapacityMwh = false;
  std::uint32_t fullChargeCapacityMwh = 0U;
  bool hasCycleCount = false;
  std::uint32_t cycleCount = 0U;
  bool hasHealthPercent = false;
  std::uint32_t healthPercent = 0U;
};

struct RawBatteryList final {
  RawBatterySlot items[kMaxBatterySlots]{};
  std::size_t count = 0U;
};

ofsn_status_t queryPlatformBatteryList(RawBatteryList* outList) noexcept;

}  // namespace ofsl::hardware::pal

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_BATTERY_LIST_PAL_HPP_

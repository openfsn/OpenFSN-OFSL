// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Android 多物理电池只读脱敏 PAL：未接入宿主 BatteryManager JNI 桥接时诚实返回 degraded 只读空摘要。
#include "../battery_list_pal.hpp"

namespace ofsl::hardware::pal {

ofsn_status_t queryPlatformBatteryList(RawBatteryList* outList) noexcept {
  if (outList == nullptr) return OFSN_ERR_NULL_PTR;
  *outList = RawBatteryList{};
  return OFSN_OK;
}

}  // namespace ofsl::hardware::pal

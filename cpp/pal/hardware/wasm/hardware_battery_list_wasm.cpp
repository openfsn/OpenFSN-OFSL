// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Web/WASM 多物理电池只读脱敏 PAL：浏览器沙箱禁止采集多电池硬件指标，显式返回 OFSN_ERR_NOT_SUPPORTED（-5）。
#include "../battery_list_pal.hpp"

namespace ofsl::hardware::pal {

ofsn_status_t queryPlatformBatteryList(RawBatteryList* outList) noexcept {
  if (outList != nullptr) *outList = RawBatteryList{};
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::hardware::pal

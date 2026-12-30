// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// iOS 电源与电池状态 PAL 占位实现：需宿主 UIDevice/IOKit 桥接，未接入时显式返回 OFSN_ERR_NOT_SUPPORTED。

#include "../power_info_pal.hpp"

namespace ofsl::hardware::pal {

ofsn_status_t queryPlatformPowerInfo(RawPowerInfo* outPower) noexcept {
  if (outPower == nullptr) return OFSN_ERR_NULL_PTR;
  *outPower = RawPowerInfo{};
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::hardware::pal

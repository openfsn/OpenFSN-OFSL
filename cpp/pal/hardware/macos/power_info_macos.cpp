// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// macOS 电源与电池状态 PAL 占位实现：尚未接入 IOKit 桥接时显式返回 OFSN_ERR_NOT_SUPPORTED。

#include "../power_info_pal.hpp"

namespace ofsl::hardware::pal {

ofsn_status_t queryPlatformPowerInfo(RawPowerInfo* outPower) noexcept {
  if (outPower == nullptr) return OFSN_ERR_NULL_PTR;
  *outPower = RawPowerInfo{};
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::hardware::pal

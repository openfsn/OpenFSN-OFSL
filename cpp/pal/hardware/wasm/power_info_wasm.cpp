// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// WASM 电源与电池状态 PAL 兜底实现：浏览器沙箱不支持可靠获取电源与电池状态，返回 OFSN_ERR_NOT_SUPPORTED（-5）。

#include "../power_info_pal.hpp"

namespace ofsl::hardware::pal {

ofsn_status_t queryPlatformPowerInfo(RawPowerInfo* outPower) noexcept {
  if (outPower == nullptr) return OFSN_ERR_NULL_PTR;
  *outPower = RawPowerInfo{};
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::hardware::pal

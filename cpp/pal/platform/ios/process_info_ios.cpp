// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// iOS 进程信息 PAL 占位实现：需宿主 Cocoa/UIKit 桥接，未接入时显式返回 OFSN_ERR_NOT_SUPPORTED。

#include "../process_info_provider.hpp"

namespace ofsl::platform::pal {

ofsn_status_t queryPlatformProcessInfo(RawProcessInfo* outInfo) noexcept {
  if (outInfo != nullptr) {
    *outInfo = RawProcessInfo{};
    outInfo->source = static_cast<std::int32_t>(CapabilitySource::IOS);
  }
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::platform::pal

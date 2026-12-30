// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// WASM 进程信息 PAL 兜底实现：浏览器/WASM 沙箱无原生 OS 进程详情，统一返回 OFSN_ERR_NOT_SUPPORTED（-5）。

#include "../process_info_provider.hpp"

namespace ofsl::platform::pal {

ofsn_status_t queryPlatformProcessInfo(RawProcessInfo* outInfo) noexcept {
  if (outInfo != nullptr) {
    *outInfo = RawProcessInfo{};
    outInfo->source = static_cast<std::int32_t>(CapabilitySource::WEB);
  }
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::platform::pal

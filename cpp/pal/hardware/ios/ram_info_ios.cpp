// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "ram_info_ios.hpp"

#include <new>
#include <utility>

// WHY：iOS 受沙箱与宿主策略限制，本 PAL 不把不可证明的容量伪装成物理 RAM。

namespace ofsl::hardware::pal::ios {

ofsn_status_t IOSRAMInfoProvider::collect(RAMInfoObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    *out = RAMInfoObservation{};
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RAMInfoSource IOSRAMInfoProvider::source() const noexcept {
  return RAMInfoSource::IOS;
}

}  // namespace ofsl::hardware::pal::ios

namespace ofsl::hardware::pal {

RAMInfoProvider& defaultRAMInfoProvider() noexcept {
  static ios::IOSRAMInfoProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

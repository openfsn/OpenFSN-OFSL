// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "cpu_list_ios.hpp"
#include "../apple/cpu_list_apple.hpp"

// WHY：iOS 宿主类只决定 source，共享 Apple PAL 只提交沙箱允许的 sysctl 聚合事实。
namespace ofsl::hardware::pal::ios {

ofsn_status_t IOSCPUListProvider::collect(CPUListObservation* const out) const noexcept {
  return apple::collectCPUList(out);
}

CPUListSource IOSCPUListProvider::source() const noexcept {
  return CPUListSource::IOS;
}

}  // namespace ofsl::hardware::pal::ios

namespace ofsl::hardware::pal {

CPUListProvider& defaultCPUListProvider() noexcept {
  static ios::IOSCPUListProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

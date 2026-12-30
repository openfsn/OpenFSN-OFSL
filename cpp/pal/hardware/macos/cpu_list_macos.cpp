// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "cpu_list_macos.hpp"
#include "../apple/cpu_list_apple.hpp"

// WHY：macOS 宿主类只决定 source，共享 Apple PAL 只提交 sysctl 可证明的聚合事实。
namespace ofsl::hardware::pal::macos {

ofsn_status_t MacOSCPUListProvider::collect(CPUListObservation* const out) const noexcept {
  return apple::collectCPUList(out);
}

CPUListSource MacOSCPUListProvider::source() const noexcept {
  return CPUListSource::MACOS;
}

}  // namespace ofsl::hardware::pal::macos

namespace ofsl::hardware::pal {

CPUListProvider& defaultCPUListProvider() noexcept {
  static macos::MacOSCPUListProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

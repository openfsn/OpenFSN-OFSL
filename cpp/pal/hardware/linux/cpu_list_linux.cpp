// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "cpu_list_linux.hpp"
#include "../linux_family/cpu_list_linux_family.hpp"

// WHY：Linux 宿主类只决定 source，procfs/sysfs 的共同事实解析由 Linux-family PAL 复用。
namespace ofsl::hardware::pal::linux_native {

ofsn_status_t LinuxCPUListProvider::collect(CPUListObservation* const out) const noexcept {
  return linux_family::collectCPUList(out);
}

CPUListSource LinuxCPUListProvider::source() const noexcept {
  return CPUListSource::LINUX;
}

}  // namespace ofsl::hardware::pal::linux_native

namespace ofsl::hardware::pal {

CPUListProvider& defaultCPUListProvider() noexcept {
  static linux_native::LinuxCPUListProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

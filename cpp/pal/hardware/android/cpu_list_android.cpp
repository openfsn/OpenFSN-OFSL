// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "cpu_list_android.hpp"
#include "../linux_family/cpu_list_linux_family.hpp"

// WHY：Android 宿主类只决定 source，内核公开的 procfs/sysfs 事实由 Linux-family PAL 复用。
namespace ofsl::hardware::pal::android {

ofsn_status_t AndroidCPUListProvider::collect(CPUListObservation* const out) const noexcept {
  return linux_family::collectCPUList(out);
}

CPUListSource AndroidCPUListProvider::source() const noexcept {
  return CPUListSource::ANDROID;
}

}  // namespace ofsl::hardware::pal::android

namespace ofsl::hardware::pal {

CPUListProvider& defaultCPUListProvider() noexcept {
  static android::AndroidCPUListProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

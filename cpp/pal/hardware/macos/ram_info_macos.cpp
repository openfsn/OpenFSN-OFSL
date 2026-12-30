// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "ram_info_macos.hpp"

#include <sys/sysctl.h>

#include <cstdint>
#include <new>
#include <utility>

// WHY：macOS 当前只承诺 hw.memsize 的稳定来源，其余容量字段保持未知而不猜测。

namespace ofsl::hardware::pal::macos {

ofsn_status_t MacOSRAMInfoProvider::collect(RAMInfoObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    RAMInfoObservation result;
    std::uint64_t installed = 0;
    std::size_t size = sizeof(installed);
    if (sysctlbyname("hw.memsize", &installed, &size, nullptr, 0U) == 0
        && size == sizeof(installed) && installed != 0) {
      result.data.installedBytes = installed;
    }
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RAMInfoSource MacOSRAMInfoProvider::source() const noexcept {
  return RAMInfoSource::MACOS;
}

}  // namespace ofsl::hardware::pal::macos

namespace ofsl::hardware::pal {

RAMInfoProvider& defaultRAMInfoProvider() noexcept {
  static macos::MacOSRAMInfoProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

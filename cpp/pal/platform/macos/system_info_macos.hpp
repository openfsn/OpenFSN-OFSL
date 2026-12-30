#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_SYSTEM_INFO_MACOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_SYSTEM_INFO_MACOS_HPP_

// WHY：macOS 系统 API 保持独立 PAL 类，避免与 iOS 或其他宿主源码混编。

#include "../system_info_provider.hpp"

namespace ofsl::platform::pal::macos {

class MacOSSystemInfoProvider final : public SystemInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(SystemInfoObservation* out) const noexcept override;
  [[nodiscard]] SystemInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::macos

namespace openfsn::platform::pal::macos {
using MacOSSystemInfoProvider = ::ofsl::platform::pal::macos::MacOSSystemInfoProvider;
}  // namespace openfsn::platform::pal::macos

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_SYSTEM_INFO_MACOS_HPP_

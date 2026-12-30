#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_RUNTIME_INFO_MACOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_RUNTIME_INFO_MACOS_HPP_

// WHY：macOS 系统差异必须留在独立 PAL 文件中，Core 不感知宿主 API。
#include "../runtime_info_provider.hpp"

namespace ofsl::platform::pal::macos {

class MacOSRuntimeInfoProvider final : public RuntimeInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept override;
  [[nodiscard]] RuntimeInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::macos

namespace openfsn::platform::pal::macos {
using MacOSRuntimeInfoProvider = ::ofsl::platform::pal::macos::MacOSRuntimeInfoProvider;
}  // namespace openfsn::platform::pal::macos

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_RUNTIME_INFO_MACOS_HPP_

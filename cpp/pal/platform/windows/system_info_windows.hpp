#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_SYSTEM_INFO_WINDOWS_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_SYSTEM_INFO_WINDOWS_HPP_

// WHY：Windows 系统版本查询保持独立 PAL 类，由 CMake 仅在 Windows 目标引入。

#include "../system_info_provider.hpp"

namespace ofsl::platform::pal::windows {

class WindowsSystemInfoProvider final : public SystemInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(SystemInfoObservation* out) const noexcept override;
  [[nodiscard]] SystemInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::windows

namespace openfsn::platform::pal::windows {
using WindowsSystemInfoProvider = ::ofsl::platform::pal::windows::WindowsSystemInfoProvider;
}  // namespace openfsn::platform::pal::windows

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_SYSTEM_INFO_WINDOWS_HPP_

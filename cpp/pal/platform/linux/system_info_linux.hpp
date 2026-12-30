#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_SYSTEM_INFO_LINUX_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_SYSTEM_INFO_LINUX_HPP_

// WHY：Linux 文件与内核查询保持在独立 PAL 类中，由 CMake 按宿主选择。

#include "../system_info_provider.hpp"

namespace ofsl::platform::pal::linux_native {

class LinuxSystemInfoProvider final : public SystemInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(SystemInfoObservation* out) const noexcept override;
  [[nodiscard]] SystemInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::linux_native

namespace openfsn::platform::pal::linux_native {
using LinuxSystemInfoProvider = ::ofsl::platform::pal::linux_native::LinuxSystemInfoProvider;
}  // namespace openfsn::platform::pal::linux_native

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_SYSTEM_INFO_LINUX_HPP_

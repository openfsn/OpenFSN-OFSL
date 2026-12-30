#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_RAM_INFO_LINUX_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_RAM_INFO_LINUX_HPP_

// WHY：Linux RAM 来源独立收集 sysinfo 与 meminfo，统一交给 Core 做关系校验。

#include "../ram_info_provider.hpp"

namespace ofsl::hardware::pal::linux_native {

class LinuxRAMInfoProvider final : public RAMInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RAMInfoObservation* out) const noexcept override;
  [[nodiscard]] RAMInfoSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::linux_native

namespace openfsn::hardware::pal::linux_native {
using LinuxRAMInfoProvider = ::ofsl::hardware::pal::linux_native::LinuxRAMInfoProvider;
}  // namespace openfsn::hardware::pal::linux_native

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_RAM_INFO_LINUX_HPP_

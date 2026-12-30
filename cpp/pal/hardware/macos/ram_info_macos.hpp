#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_MACOS_RAM_INFO_MACOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_MACOS_RAM_INFO_MACOS_HPP_

// WHY：macOS 只报告 sysctl 可证明的 installed 字段，其余字段保持未知。

#include "../ram_info_provider.hpp"

namespace ofsl::hardware::pal::macos {

class MacOSRAMInfoProvider final : public RAMInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RAMInfoObservation* out) const noexcept override;
  [[nodiscard]] RAMInfoSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::macos

namespace openfsn::hardware::pal::macos {
using MacOSRAMInfoProvider = ::ofsl::hardware::pal::macos::MacOSRAMInfoProvider;
}  // namespace openfsn::hardware::pal::macos

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_MACOS_RAM_INFO_MACOS_HPP_

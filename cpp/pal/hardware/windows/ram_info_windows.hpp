#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_WINDOWS_RAM_INFO_WINDOWS_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_WINDOWS_RAM_INFO_WINDOWS_HPP_

// WHY：Windows RAM 事实来源独立于系统版本 PAL，避免把不同能力拼成一个 provider。

#include "../ram_info_provider.hpp"

namespace ofsl::hardware::pal::windows {

class WindowsRAMInfoProvider final : public RAMInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RAMInfoObservation* out) const noexcept override;
  [[nodiscard]] RAMInfoSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::windows

namespace openfsn::hardware::pal::windows {
using WindowsRAMInfoProvider = ::ofsl::hardware::pal::windows::WindowsRAMInfoProvider;
}  // namespace openfsn::hardware::pal::windows

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_WINDOWS_RAM_INFO_WINDOWS_HPP_

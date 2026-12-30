#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_IOS_RAM_INFO_IOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_IOS_RAM_INFO_IOS_HPP_

// WHY：iOS 在本层不猜测物理容量，未知字段交给共享 Core 生成 issue。

#include "../ram_info_provider.hpp"

namespace ofsl::hardware::pal::ios {

class IOSRAMInfoProvider final : public RAMInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RAMInfoObservation* out) const noexcept override;
  [[nodiscard]] RAMInfoSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::ios

namespace openfsn::hardware::pal::ios {
using IOSRAMInfoProvider = ::ofsl::hardware::pal::ios::IOSRAMInfoProvider;
}  // namespace openfsn::hardware::pal::ios

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_IOS_RAM_INFO_IOS_HPP_

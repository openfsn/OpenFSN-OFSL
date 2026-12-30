#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_IOS_SYSTEM_INFO_IOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_IOS_SYSTEM_INFO_IOS_HPP_

// WHY：iOS 系统查询保持独立编译单元，禁止引入 macOS 或其他宿主实现。

#include "../system_info_provider.hpp"

namespace ofsl::platform::pal::ios {

class IOSSystemInfoProvider final : public SystemInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(SystemInfoObservation* out) const noexcept override;
  [[nodiscard]] SystemInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::ios

namespace openfsn::platform::pal::ios {
using IOSSystemInfoProvider = ::ofsl::platform::pal::ios::IOSSystemInfoProvider;
}  // namespace openfsn::platform::pal::ios

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_IOS_SYSTEM_INFO_IOS_HPP_

#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_IOS_RUNTIME_INFO_IOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_IOS_RUNTIME_INFO_IOS_HPP_

// WHY：iOS 宿主边界单独编译，保持公开 Apple 桥接与共享 Core 语义隔离。
#include "../runtime_info_provider.hpp"

namespace ofsl::platform::pal::ios {

class IOSRuntimeInfoProvider final : public RuntimeInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept override;
  [[nodiscard]] RuntimeInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::ios

namespace openfsn::platform::pal::ios {
using IOSRuntimeInfoProvider = ::ofsl::platform::pal::ios::IOSRuntimeInfoProvider;
}  // namespace openfsn::platform::pal::ios

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_IOS_RUNTIME_INFO_IOS_HPP_

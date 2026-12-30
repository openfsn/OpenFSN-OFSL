#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_CAPABILITY_LIST_MACOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_CAPABILITY_LIST_MACOS_HPP_

#include "../capability_provider.hpp"

namespace ofsl::platform::pal::macos {

// WHY：宿主类独立成文件，避免条件编译把平台专有实现混入同一翻译单元。
class MacOSCapabilityProvider final : public CapabilityProvider {
public:
  [[nodiscard]] CapabilitySource source() const noexcept override;
  [[nodiscard]] const CapabilitySupport& support(CapabilityId id) const noexcept override;
};

}  // namespace ofsl::platform::pal::macos

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_MACOS_CAPABILITY_LIST_MACOS_HPP_

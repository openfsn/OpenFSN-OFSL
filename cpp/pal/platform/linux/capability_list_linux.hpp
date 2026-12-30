#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_CAPABILITY_LIST_LINUX_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_CAPABILITY_LIST_LINUX_HPP_

#include "../capability_provider.hpp"

namespace ofsl::platform::pal::linux_native {

// WHY：宿主类独立成文件，避免条件编译把平台专有实现混入同一翻译单元。
class LinuxCapabilityProvider final : public CapabilityProvider {
public:
  [[nodiscard]] CapabilitySource source() const noexcept override;
  [[nodiscard]] const CapabilitySupport& support(CapabilityId id) const noexcept override;
};

}  // namespace ofsl::platform::pal::linux_native

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_CAPABILITY_LIST_LINUX_HPP_

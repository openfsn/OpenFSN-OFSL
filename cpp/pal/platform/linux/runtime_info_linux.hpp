#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_RUNTIME_INFO_LINUX_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_RUNTIME_INFO_LINUX_HPP_

// WHY：Linux 进程架构和 libc 观测保持在独立 PAL 文件中，避免跨宿主条件分支泄漏。
#include "../runtime_info_provider.hpp"

namespace ofsl::platform::pal::linux_native {

class LinuxRuntimeInfoProvider final : public RuntimeInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept override;
  [[nodiscard]] RuntimeInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::linux_native

namespace openfsn::platform::pal::linux_native {
using LinuxRuntimeInfoProvider = ::ofsl::platform::pal::linux_native::LinuxRuntimeInfoProvider;
}  // namespace openfsn::platform::pal::linux_native

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_LINUX_RUNTIME_INFO_LINUX_HPP_

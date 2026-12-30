#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_RUNTIME_INFO_WINDOWS_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_RUNTIME_INFO_WINDOWS_HPP_

// WHY：Windows 进程架构需要独立 PAL 文件承载系统查询，避免与其它宿主 API 混编。
#include "../runtime_info_provider.hpp"

namespace ofsl::platform::pal::windows {

class WindowsRuntimeInfoProvider final : public RuntimeInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept override;
  [[nodiscard]] RuntimeInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::windows

namespace openfsn::platform::pal::windows {
using WindowsRuntimeInfoProvider = ::ofsl::platform::pal::windows::WindowsRuntimeInfoProvider;
}  // namespace openfsn::platform::pal::windows

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_WINDOWS_RUNTIME_INFO_WINDOWS_HPP_

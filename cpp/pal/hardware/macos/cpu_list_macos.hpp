#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_MACOS_CPU_LIST_MACOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_MACOS_CPU_LIST_MACOS_HPP_

#include "../cpu_list_provider.hpp"

namespace ofsl::hardware::pal::macos {

// WHY：macOS CPU 类型独立保留，系统专用依赖只进入对应宿主源集。
class MacOSCPUListProvider final : public CPUListProvider {
public:
  [[nodiscard]] ofsn_status_t collect(CPUListObservation* out) const noexcept override;
  [[nodiscard]] CPUListSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::macos

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_MACOS_CPU_LIST_MACOS_HPP_

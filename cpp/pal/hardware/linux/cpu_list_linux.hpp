#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_CPU_LIST_LINUX_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_CPU_LIST_LINUX_HPP_

#include "../cpu_list_provider.hpp"

namespace ofsl::hardware::pal::linux_native {

// WHY：Linux CPU 类型独立保留，后续真实实现无需向其他宿主引入条件编译。
class LinuxCPUListProvider final : public CPUListProvider {
public:
  [[nodiscard]] ofsn_status_t collect(CPUListObservation* out) const noexcept override;
  [[nodiscard]] CPUListSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::linux_native

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_CPU_LIST_LINUX_HPP_

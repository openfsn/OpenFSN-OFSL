#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_IOS_CPU_LIST_IOS_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_IOS_CPU_LIST_IOS_HPP_

#include "../cpu_list_provider.hpp"

namespace ofsl::hardware::pal::ios {

// WHY：iOS CPU 类型独立保留，移动沙箱适配不会污染其他宿主实现。
class IOSCPUListProvider final : public CPUListProvider {
public:
  [[nodiscard]] ofsn_status_t collect(CPUListObservation* out) const noexcept override;
  [[nodiscard]] CPUListSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::ios

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_IOS_CPU_LIST_IOS_HPP_

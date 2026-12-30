#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_ANDROID_CPU_LIST_ANDROID_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_ANDROID_CPU_LIST_ANDROID_HPP_

#include "../cpu_list_provider.hpp"

namespace ofsl::hardware::pal::android {

// WHY：Android CPU 类型独立保留，JNI 或系统桥接不会扩散到共享 PAL 契约。
class AndroidCPUListProvider final : public CPUListProvider {
public:
  [[nodiscard]] ofsn_status_t collect(CPUListObservation* out) const noexcept override;
  [[nodiscard]] CPUListSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::android

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_ANDROID_CPU_LIST_ANDROID_HPP_

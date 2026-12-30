#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_ANDROID_RAM_INFO_ANDROID_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_ANDROID_RAM_INFO_ANDROID_HPP_

// WHY：Android 只报告 OS 可见内存，禁止把 totalMem 冒充物理安装量。

#include "../ram_info_provider.hpp"

namespace ofsl::hardware::pal::android {

class AndroidRAMInfoProvider final : public RAMInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RAMInfoObservation* out) const noexcept override;
  [[nodiscard]] RAMInfoSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::android

namespace openfsn::hardware::pal::android {
using AndroidRAMInfoProvider = ::ofsl::hardware::pal::android::AndroidRAMInfoProvider;
}  // namespace openfsn::hardware::pal::android

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_ANDROID_RAM_INFO_ANDROID_HPP_

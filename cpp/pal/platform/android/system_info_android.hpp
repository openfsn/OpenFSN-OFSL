#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_SYSTEM_INFO_ANDROID_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_SYSTEM_INFO_ANDROID_HPP_

// WHY：Android 系统 API 保持在独立 PAL 类中，避免与其他宿主源码混编。

#include "../system_info_provider.hpp"

namespace ofsl::platform::pal::android {

class AndroidSystemInfoProvider final : public SystemInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(SystemInfoObservation* out) const noexcept override;
  [[nodiscard]] SystemInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::android

namespace openfsn::platform::pal::android {
using AndroidSystemInfoProvider = ::ofsl::platform::pal::android::AndroidSystemInfoProvider;
}  // namespace openfsn::platform::pal::android

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_SYSTEM_INFO_ANDROID_HPP_

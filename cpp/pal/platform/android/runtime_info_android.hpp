#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_RUNTIME_INFO_ANDROID_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_RUNTIME_INFO_ANDROID_HPP_

// WHY：Android 只保留薄的进程构建信息适配，JNI/系统对象不进入共享 Core。
#include "../runtime_info_provider.hpp"

namespace ofsl::platform::pal::android {

class AndroidRuntimeInfoProvider final : public RuntimeInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept override;
  [[nodiscard]] RuntimeInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::android

namespace openfsn::platform::pal::android {
using AndroidRuntimeInfoProvider = ::ofsl::platform::pal::android::AndroidRuntimeInfoProvider;
}  // namespace openfsn::platform::pal::android

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_ANDROID_RUNTIME_INFO_ANDROID_HPP_

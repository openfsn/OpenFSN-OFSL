#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_CAPABILITY_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_CAPABILITY_PROVIDER_HPP_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <optional>
#include <string>

namespace ofsl::platform::pal {

enum class CapabilitySource : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

// WHY：保留既有宿主声明的过渡别名，底层枚举仍只有 CapabilitySource 一份。
using Source = CapabilitySource;

enum class CapabilityId : std::uint8_t {
  P001 = 1,
  P002 = 2,
  P003 = 3,
  P004 = 4,
  P005 = 5,
  P006 = 6,
  P007 = 7,
  P008 = 8,
  P009 = 9,
  P010 = 10,
  P011 = 11,
  P012 = 12,
  P013 = 13,
  P014 = 14,
  P015 = 15,
  P016 = 16,
  P017 = 17,
  P018 = 18,
  P019 = 19,
  P020 = 20,
  P021 = 21,
  P022 = 22,
  P023 = 23,
  P024 = 24,
  P025 = 25,
};

// WHY：PAL 只提供宿主来源和静态元数据，25项名称与类别由共享 Core 固定，避免宿主重复契约。
struct CapabilitySupport final {
  bool available = false;
  std::optional<bool> requiresPermission;
  std::optional<std::string> version;
  std::optional<std::string> notes;
};

class CapabilityProvider {
public:
  virtual ~CapabilityProvider() noexcept = default;

  virtual CapabilitySource source() const noexcept = 0;

  virtual const CapabilitySupport& support(CapabilityId id) const noexcept = 0;
};

// WHY：宿主由 CMake 唯一选择，静态能力表不触发设备探测或额外权限请求。
CapabilityProvider& defaultCapabilityProvider() noexcept;

}  // namespace ofsl::platform::pal

namespace openfsn::platform::pal {
using CapabilitySource = ::ofsl::platform::pal::CapabilitySource;
using CapabilityId = ::ofsl::platform::pal::CapabilityId;
using CapabilityProvider = ::ofsl::platform::pal::CapabilityProvider;
using CapabilitySupport = ::ofsl::platform::pal::CapabilitySupport;
}  // namespace openfsn::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_CAPABILITY_PROVIDER_HPP_

#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_SYSTEM_INFO_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_SYSTEM_INFO_PROVIDER_HPP_

#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <optional>
#include <string>

namespace ofsl::platform::pal {

enum class SystemInfoSource : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

struct SystemInfo final {
  std::optional<std::string> family;
  std::optional<std::string> name;
  std::optional<std::string> version;
  std::optional<std::string> buildNumber;
  std::optional<std::string> kernelName;
  std::optional<std::string> kernelVersion;
};

using SystemInfoObservation = SystemInfo;

class SystemInfoProvider {
public:
  virtual ~SystemInfoProvider() noexcept = default;

  virtual ofsn_status_t collect(SystemInfoObservation* out) const noexcept = 0;

  virtual SystemInfoSource source() const noexcept = 0;
};

// WHY：由通用 CMake 宿主选择唯一 PAL 实例，避免跨宿主链接多个默认 provider。
SystemInfoProvider& defaultSystemInfoProvider() noexcept;

}  // namespace ofsl::platform::pal

namespace openfsn::platform::pal {
using SystemInfoSource = ::ofsl::platform::pal::SystemInfoSource;
using SystemInfo = ::ofsl::platform::pal::SystemInfo;
using SystemInfoObservation = ::ofsl::platform::pal::SystemInfoObservation;
using SystemInfoProvider = ::ofsl::platform::pal::SystemInfoProvider;
}  // namespace openfsn::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_SYSTEM_INFO_PROVIDER_HPP_

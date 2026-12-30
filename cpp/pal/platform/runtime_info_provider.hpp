#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_RUNTIME_INFO_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_RUNTIME_INFO_PROVIDER_HPP_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <optional>
#include <string>

namespace ofsl::platform::pal {

// WHY：PAL 只返回一次宿主观测，避免在各平台复制查询归一、字段校验和 wire 编码。
enum class RuntimeInfoSource : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

struct RuntimeInfo final {
  std::optional<std::string> executionKind;
  std::optional<std::string> processArchitecture;
  std::optional<std::uint32_t> pointerBits;
  std::optional<std::string> byteOrder;
  std::optional<std::string> runtimeName;
  std::optional<std::string> runtimeVersion;
};

using RuntimeInfoObservation = RuntimeInfo;

class RuntimeInfoProvider {
public:
  virtual ~RuntimeInfoProvider() noexcept = default;

  // WHY：返回既有 OFSN status，避免把宿主 errno、异常或私有码暴露给 Core。
  virtual ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept = 0;

  virtual RuntimeInfoSource source() const noexcept = 0;
};

// WHY：宿主选择由 CMake 决定，Core 从被选中的 Provider 读取 source 而不依赖全局平台状态。
RuntimeInfoProvider& defaultRuntimeInfoProvider() noexcept;

}  // namespace ofsl::platform::pal

namespace openfsn::platform::pal {
using RuntimeInfoSource = ::ofsl::platform::pal::RuntimeInfoSource;
using RuntimeInfo = ::ofsl::platform::pal::RuntimeInfo;
using RuntimeInfoObservation = ::ofsl::platform::pal::RuntimeInfoObservation;
using RuntimeInfoProvider = ::ofsl::platform::pal::RuntimeInfoProvider;
}  // namespace openfsn::platform::pal

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_RUNTIME_INFO_PROVIDER_HPP_

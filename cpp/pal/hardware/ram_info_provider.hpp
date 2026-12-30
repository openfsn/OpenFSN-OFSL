#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_RAM_INFO_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_RAM_INFO_PROVIDER_HPP_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "../../runtime/ofsn_status.h"

#include <array>
#include <cstdint>
#include <optional>

namespace ofsl::hardware::pal {

enum class RAMInfoSource : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

struct RAMInfo final {
  std::optional<std::uint64_t> installedBytes;
  std::optional<std::uint64_t> usableBytes;
  std::optional<std::uint64_t> availableBytes;
  std::optional<std::uint64_t> swapTotalBytes;
  std::optional<std::uint64_t> swapFreeBytes;
};

// WHY：来源换算溢出是 P006 的字段级事实，不扩展公共 PlatformQueryMeta 或错误枚举。
struct RAMInfoObservation final {
  RAMInfo data;
  std::array<bool, 5> invalidSource{};
};

class RAMInfoProvider {
public:
  virtual ~RAMInfoProvider() noexcept = default;

  virtual ofsn_status_t collect(RAMInfoObservation* out) const noexcept = 0;

  virtual RAMInfoSource source() const noexcept = 0;
};

// WHY：宿主选择由 CMake 固定，避免一个链接单元出现多个默认 RAM provider。
RAMInfoProvider& defaultRAMInfoProvider() noexcept;

}  // namespace ofsl::hardware::pal

namespace openfsn::hardware::pal {
using RAMInfoSource = ::ofsl::hardware::pal::RAMInfoSource;
using RAMInfo = ::ofsl::hardware::pal::RAMInfo;
using RAMInfoObservation = ::ofsl::hardware::pal::RAMInfoObservation;
using RAMInfoProvider = ::ofsl::hardware::pal::RAMInfoProvider;
}  // namespace openfsn::hardware::pal

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_RAM_INFO_PROVIDER_HPP_

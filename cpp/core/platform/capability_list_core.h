// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#ifndef OPENFSN_OFSL_CPP_CORE_PLATFORM_CAPABILITY_LIST_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_PLATFORM_CAPABILITY_LIST_CORE_H_

#include "platform_query_common.h"
#include "../../pal/platform/capability_provider.hpp"

#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace ofsl::platform {

struct CapabilityInfo final {
  DeviceCategory category = DeviceCategory::OTHER;
  std::string name;
  bool available = false;
  Source source = Source::UNKNOWN;
  std::optional<std::string> reason;
  std::optional<std::string> version;
  std::optional<bool> requiresPermission;
  std::optional<std::string> notes;
};

struct CapabilityListResult final {
  PlatformQueryMeta meta;
  std::vector<CapabilityInfo> items;
  bool truncated = false;
  std::optional<std::uint64_t> totalCount;
};

class CapabilityListError final : public std::runtime_error {
public:
  CapabilityListError(ofsn_status_t status, const char* message);

  [[nodiscard]] ofsn_status_t status() const noexcept;

private:
  ofsn_status_t status_;
};

class CapabilityListCore final {
public:
  [[nodiscard]] ListOptions normalizeOptions(std::optional<ListOptions> options) const;
  [[nodiscard]] ListOptions normalizeOptionsJson(
      const ofsl::ofstd::ByteStorage& options) const;
  [[nodiscard]] CapabilityListResult list(
      std::optional<DeviceCategory> category,
      std::optional<ListOptions> options,
      const pal::CapabilityProvider& provider) const;
  [[nodiscard]] ofsl::ofstd::ByteStorage encode(
      const CapabilityListResult& result) const;

  // WHY：两个 carrier 必须分别解码，才能与生成器多参数 ABI 保持一一对应。
  [[nodiscard]] ofsn_status_t listJson(
      const std::uint8_t* categoryBuf,
      std::uint64_t categoryLen,
      const std::uint8_t* optionsBuf,
      std::uint64_t optionsLen,
      const pal::CapabilityProvider& provider,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen) const noexcept;
};

}  // namespace ofsl::platform

namespace openfsn::platform {
using CapabilityInfo = ::ofsl::platform::CapabilityInfo;
using CapabilityListError = ::ofsl::platform::CapabilityListError;
using CapabilityListResult = ::ofsl::platform::CapabilityListResult;
using CapabilityListCore = ::ofsl::platform::CapabilityListCore;
}  // namespace openfsn::platform

#endif  // OPENFSN_OFSL_CPP_CORE_PLATFORM_CAPABILITY_LIST_CORE_H_

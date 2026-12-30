#ifndef OPENFSN_OFSL_CPP_CORE_PLATFORM_SYSTEM_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_PLATFORM_SYSTEM_CORE_H_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
// WHY：系统字段归一、错误优先级与 OFSTD JSON 编码必须由共享 Core 统一，PAL 仅负责采集。

#include "platform_query_common.h"
#include "../../pal/platform/system_info_provider.hpp"

#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>

namespace ofsl::platform {

using SystemInfo = pal::SystemInfo;

struct SystemInfoResult final {
  PlatformQueryMeta meta;
  SystemInfo data;
};

class SystemInfoError final : public std::runtime_error {
public:
  SystemInfoError(ofsn_status_t status, const char* message);

  [[nodiscard]] ofsn_status_t status() const noexcept;

private:
  ofsn_status_t status_;
};

class SystemCore final {
public:
  [[nodiscard]] QueryOptions normalizeQuery(std::optional<QueryOptions> query) const;
  [[nodiscard]] QueryOptions normalizeQueryJson(
      const ofsl::ofstd::ByteStorage& query) const;
  [[nodiscard]] SystemInfo normalize(SystemInfo info) const;
  [[nodiscard]] SystemInfoResult query(
      std::optional<QueryOptions> query,
      const pal::SystemInfoProvider& provider) const;
  [[nodiscard]] ofsl::ofstd::ByteStorage encode(
      const SystemInfoResult& result) const;

  [[nodiscard]] ofsn_status_t queryJson(
      const std::uint8_t* queryBuf,
      std::uint64_t queryLen,
      const pal::SystemInfoProvider& provider,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen) const noexcept;
};

}  // namespace ofsl::platform

namespace openfsn::platform {
using SystemCore = ::ofsl::platform::SystemCore;
using SystemInfo = ::ofsl::platform::SystemInfo;
using SystemInfoError = ::ofsl::platform::SystemInfoError;
using SystemInfoResult = ::ofsl::platform::SystemInfoResult;
}  // namespace openfsn::platform

#endif  // OPENFSN_OFSL_CPP_CORE_PLATFORM_SYSTEM_CORE_H_

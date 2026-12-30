#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_RAM_INFO_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_RAM_INFO_CORE_H_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
// WHY：RAM 数值关系、空值 issues 和 canonical JSON 统一由 Core 负责，PAL 只返回事实快照。

#include "hardware_query_common.h"
#include "../../pal/hardware/ram_info_provider.hpp"

#include <cstdint>
#include <optional>
#include <stdexcept>

namespace ofsl::hardware {

using RAMInfo = pal::RAMInfo;

struct RAMInfoResult final {
  PlatformQueryMeta meta;
  RAMInfo data;
};

class RAMInfoError final : public std::runtime_error {
public:
  RAMInfoError(ofsn_status_t status, const char* message);

  [[nodiscard]] ofsn_status_t status() const noexcept;

private:
  ofsn_status_t status_;
};

class RAMCore final {
public:
  [[nodiscard]] QueryOptions normalizeQuery(std::optional<QueryOptions> query) const;
  [[nodiscard]] QueryOptions normalizeQueryJson(
      const ofsl::ofstd::ByteStorage& query) const;
  [[nodiscard]] RAMInfo normalize(RAMInfo info) const;
  [[nodiscard]] RAMInfoResult query(
      std::optional<QueryOptions> query,
      const pal::RAMInfoProvider& provider) const;
  [[nodiscard]] ofsl::ofstd::ByteStorage encode(
      const RAMInfoResult& result) const;

  [[nodiscard]] ofsn_status_t queryJson(
      const std::uint8_t* queryBuf,
      std::uint64_t queryLen,
      const pal::RAMInfoProvider& provider,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen) const noexcept;
};

}  // namespace ofsl::hardware

namespace openfsn::hardware {
using RAMCore = ::ofsl::hardware::RAMCore;
using RAMInfo = ::ofsl::hardware::RAMInfo;
using RAMInfoError = ::ofsl::hardware::RAMInfoError;
using RAMInfoResult = ::ofsl::hardware::RAMInfoResult;
}  // namespace openfsn::hardware

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_RAM_INFO_CORE_H_

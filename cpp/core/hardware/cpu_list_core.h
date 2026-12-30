#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_CPU_LIST_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_CPU_LIST_CORE_H_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
// WHY：CPU 拓扑归一、物理封装语义和 canonical JSON 必须由共享 Core 统一，PAL 只返回一次事实快照。

#include "hardware_query_common.h"
#include "../../pal/hardware/cpu_list_provider.hpp"

#include <cstdint>
#include <optional>
#include <stdexcept>

namespace ofsl::hardware {

using CPUInfo = pal::CPUInfoObservation;

struct CPUListResult final {
  PlatformQueryMeta meta;
  std::vector<CPUInfo> items;
  bool truncated = false;
  std::optional<std::uint64_t> totalCount;
};

class CPUListError final : public std::runtime_error {
public:
  CPUListError(ofsn_status_t status, const char* message);

  [[nodiscard]] ofsn_status_t status() const noexcept;

private:
  ofsn_status_t status_;
};

class CPUListCore final {
public:
  [[nodiscard]] ListOptions normalizeOptions(std::optional<ListOptions> options) const;
  [[nodiscard]] ListOptions normalizeOptionsJson(
      const ofsl::ofstd::ByteStorage& options) const;
  [[nodiscard]] CPUListResult list(
      std::optional<ListOptions> options,
      const pal::CPUListProvider& provider) const;
  [[nodiscard]] ofsl::ofstd::ByteStorage encode(
      const CPUListResult& result) const;

  [[nodiscard]] ofsn_status_t listJson(
      const std::uint8_t* optionsBuf,
      std::uint64_t optionsLen,
      const pal::CPUListProvider& provider,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen) const noexcept;
};

}  // namespace ofsl::hardware

namespace openfsn::hardware {
using CPUInfo = ::ofsl::hardware::CPUInfo;
using CPUListCore = ::ofsl::hardware::CPUListCore;
using CPUListError = ::ofsl::hardware::CPUListError;
using CPUListResult = ::ofsl::hardware::CPUListResult;
}  // namespace openfsn::hardware

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_CPU_LIST_CORE_H_

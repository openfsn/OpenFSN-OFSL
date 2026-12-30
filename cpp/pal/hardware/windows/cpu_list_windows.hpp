#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_WINDOWS_CPU_LIST_WINDOWS_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_WINDOWS_CPU_LIST_WINDOWS_HPP_

#include "../cpu_list_provider.hpp"

#include <cstdint>
#include <optional>
#include <vector>

namespace ofsl::hardware::pal::windows {

namespace detail {

struct GroupMask final {
  std::uint16_t group;
  std::uint64_t mask;
};

struct ProcessorRelationship final {
  std::vector<GroupMask> groupMasks;
};

struct PackageSummary final {
  std::uint32_t physicalCores;
  std::uint32_t logicalProcessors;
};

[[nodiscard]] std::optional<std::vector<PackageSummary>> summarizePackages(
    const std::vector<ProcessorRelationship>& packages,
    const std::vector<ProcessorRelationship>& cores,
    std::uint32_t activeLogicalProcessors) noexcept;

}  // namespace detail

// WHY：Windows CPU 类型独立于其他宿主，避免平台头文件进入通用 PAL 接口。
class WindowsCPUListProvider final : public CPUListProvider {
public:
  [[nodiscard]] ofsn_status_t collect(CPUListObservation* out) const noexcept override;
  [[nodiscard]] CPUListSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::windows

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_WINDOWS_CPU_LIST_WINDOWS_HPP_

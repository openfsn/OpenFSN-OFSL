#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_CPU_LIST_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_CPU_LIST_PROVIDER_HPP_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::hardware::pal {

enum class CPUListSource : std::int32_t {
  WINDOWS = 1,
  LINUX = 2,
  MACOS = 3,
  IOS = 4,
  ANDROID = 5,
  WEB = 6,
  UNKNOWN = 7,
};

struct CPUCacheObservation final {
  std::optional<std::uint32_t> level;
  std::optional<std::uint64_t> sizeBytes;
  std::optional<std::uint32_t> lineBytes;
};

struct CPUInfoObservation final {
  std::optional<std::string> manufacturer;
  std::optional<std::string> model;
  std::optional<std::string> architecture;
  std::optional<std::uint32_t> physicalCores;
  std::optional<std::uint32_t> logicalProcessors;
  std::optional<std::uint64_t> baseFrequencyHz;
  std::optional<std::uint64_t> maxFrequencyHz;
  std::optional<std::vector<CPUCacheObservation>> caches;
  std::optional<std::vector<std::string>> instructionSets;
};

// WHY：聚合观测必须显式交给 Core 产生 items/PARTIAL，PAL 不伪装物理封装。
struct CPUListObservation final {
  std::vector<CPUInfoObservation> items;
  bool topologyAggregated = false;
};

class CPUListProvider {
public:
  virtual ~CPUListProvider() noexcept = default;

  virtual ofsn_status_t collect(CPUListObservation* out) const noexcept = 0;

  virtual CPUListSource source() const noexcept = 0;
};

// WHY：宿主由 CMake 唯一选择，避免多个默认 CPU provider 进入同一链接单元。
CPUListProvider& defaultCPUListProvider() noexcept;

}  // namespace ofsl::hardware::pal

namespace openfsn::hardware::pal {
using CPUListSource = ::ofsl::hardware::pal::CPUListSource;
using CPUCacheObservation = ::ofsl::hardware::pal::CPUCacheObservation;
using CPUInfoObservation = ::ofsl::hardware::pal::CPUInfoObservation;
using CPUListObservation = ::ofsl::hardware::pal::CPUListObservation;
using CPUListProvider = ::ofsl::hardware::pal::CPUListProvider;
}  // namespace openfsn::hardware::pal

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_CPU_LIST_PROVIDER_HPP_

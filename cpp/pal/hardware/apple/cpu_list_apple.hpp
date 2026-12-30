#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_APPLE_CPU_LIST_APPLE_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_APPLE_CPU_LIST_APPLE_HPP_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "../cpu_list_provider.hpp"
#include "../cpu_architecture.hpp"

#include <sys/sysctl.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <new>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::hardware::pal::apple {
namespace detail {

inline constexpr std::size_t kMaxSysctlStringBytes = 4096U;

inline std::optional<std::string> readSysctlString(const char* const name) {
  std::size_t size = 0U;
  if (sysctlbyname(name, nullptr, &size, nullptr, 0U) != 0
      || size == 0U || size > kMaxSysctlStringBytes) {
    return std::nullopt;
  }
  std::string value(size, '\0');
  if (sysctlbyname(name, value.data(), &size, nullptr, 0U) != 0 || size > value.size()) {
    return std::nullopt;
  }
  value.resize(size);
  while (!value.empty() && value.back() == '\0') value.pop_back();
  if (value.empty()) return std::nullopt;
  return value;
}

inline std::optional<std::uint64_t> readSysctlUnsigned(const char* const name) noexcept {
  std::size_t size = 0U;
  if (sysctlbyname(name, nullptr, &size, nullptr, 0U) != 0
      || size == 0U || size > sizeof(std::uint64_t)) {
    return std::nullopt;
  }
  std::array<std::byte, sizeof(std::uint64_t)> bytes{};
  if (sysctlbyname(name, bytes.data(), &size, nullptr, 0U) != 0) return std::nullopt;
  std::uint64_t value = 0U;
  std::memcpy(&value, bytes.data(), size);
  return value;
}

inline std::optional<std::uint32_t> readSysctlUInt32(const char* const name) noexcept {
  const auto value = readSysctlUnsigned(name);
  if (!value.has_value() || *value == 0U
      || *value > std::numeric_limits<std::uint32_t>::max()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(*value);
}

inline std::optional<std::uint64_t> readPositiveSysctlUnsigned(const char* const name) noexcept {
  const auto value = readSysctlUnsigned(name);
  return value.has_value() && *value != 0U ? value : std::nullopt;
}

inline std::optional<std::vector<std::string>> readInstructionSets() {
  const auto text = readSysctlString("machdep.cpu.features");
  if (!text.has_value()) return std::nullopt;
  std::vector<std::string> result;
  std::string_view remaining(*text);
  while (!remaining.empty()) {
    while (!remaining.empty() && (remaining.front() == ' ' || remaining.front() == '\t')) {
      remaining.remove_prefix(1U);
    }
    if (remaining.empty()) break;
    const auto separator = remaining.find_first_of(" \t");
    const auto word = separator == std::string_view::npos
        ? remaining : remaining.substr(0U, separator);
    if (!word.empty() && std::find(result.begin(), result.end(), word) == result.end()) {
      result.emplace_back(word);
    }
    if (separator == std::string_view::npos) break;
    remaining.remove_prefix(separator + 1U);
  }
  return result.empty() ? std::nullopt
                        : std::optional<std::vector<std::string>>(std::move(result));
}

inline std::optional<std::vector<CPUCacheObservation>> readCaches() {
  const auto lineBytes = readPositiveSysctlUnsigned("hw.cachelinesize");
  std::vector<CPUCacheObservation> caches;
  constexpr std::array<const char*, 3> names = {
      "hw.l1dcachesize", "hw.l2cachesize", "hw.l3cachesize"};
  for (std::size_t index = 0U; index < names.size(); ++index) {
    const auto sizeBytes = readPositiveSysctlUnsigned(names[index]);
    if (!sizeBytes.has_value()) continue;
    CPUCacheObservation cache;
    cache.level = static_cast<std::uint32_t>(index + 1U);
    cache.sizeBytes = sizeBytes;
    if (lineBytes.has_value() && *lineBytes <= std::numeric_limits<std::uint32_t>::max()) {
      cache.lineBytes = static_cast<std::uint32_t>(*lineBytes);
    }
    caches.push_back(std::move(cache));
  }
  return caches.empty() ? std::nullopt
                        : std::optional<std::vector<CPUCacheObservation>>(std::move(caches));
}

}  // namespace detail

// WHY：sysctl 不提供稳定的逐封装枚举，本 helper 只提交单项聚合事实并显式降级拓扑。
inline ofsn_status_t collectCPUList(CPUListObservation* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    CPUInfoObservation cpu;
    cpu.manufacturer = detail::readSysctlString("machdep.cpu.vendor");
    cpu.model = detail::readSysctlString("machdep.cpu.brand_string");
    if (!cpu.model.has_value()) cpu.model = detail::readSysctlString("hw.model");
    const auto machine = detail::readSysctlString("hw.machine");
    cpu.architecture = machine.has_value()
        ? std::optional<std::string>(normalizeCPUArchitecture(*machine))
        : std::nullopt;
    cpu.physicalCores = detail::readSysctlUInt32("hw.physicalcpu");
    cpu.logicalProcessors = detail::readSysctlUInt32("hw.logicalcpu");
    cpu.baseFrequencyHz = detail::readPositiveSysctlUnsigned("hw.cpufrequency");
    cpu.maxFrequencyHz = detail::readPositiveSysctlUnsigned("hw.cpufrequency_max");
    cpu.caches = detail::readCaches();
    cpu.instructionSets = detail::readInstructionSets();

    CPUListObservation result;
    result.items.push_back(std::move(cpu));
    result.topologyAggregated = true;
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::hardware::pal::apple

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_APPLE_CPU_LIST_APPLE_HPP_

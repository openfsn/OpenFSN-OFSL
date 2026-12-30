#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_FAMILY_CPU_LIST_LINUX_FAMILY_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_FAMILY_CPU_LIST_LINUX_FAMILY_HPP_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "../cpu_list_provider.hpp"
#include "../cpu_architecture.hpp"

#include <sys/utsname.h>

#include <algorithm>
#include <array>
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iterator>
#include <limits>
#include <new>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::hardware::pal::linux_family {
namespace detail {

inline constexpr std::size_t kMaxCpuInfoBytes = 1024U * 1024U;
inline constexpr std::size_t kMaxCpuInfoLineBytes = 4096U;
inline constexpr std::size_t kMaxCpuRecords = 4096U;
inline constexpr std::size_t kMaxSysfsValueBytes = 64U;

struct CPURecord final {
  std::optional<std::string> processor;
  std::optional<std::string> physicalId;
  std::optional<std::string> coreId;
  std::optional<std::string> manufacturer;
  std::optional<std::string> model;
  std::optional<std::vector<std::string>> instructionSets;
};

struct CPUPackage final {
  std::string physicalId;
  std::vector<const CPURecord*> records;
};

inline std::string_view trim(std::string_view value) noexcept {
  while (!value.empty() && (value.front() == ' ' || value.front() == '\t')) {
    value.remove_prefix(1U);
  }
  while (!value.empty() && (value.back() == ' ' || value.back() == '\t' || value.back() == '\r')) {
    value.remove_suffix(1U);
  }
  return value;
}

inline std::optional<std::string> nonEmpty(std::string_view value) {
  value = trim(value);
  if (value.empty()) return std::nullopt;
  return std::string(value);
}

inline std::vector<std::string> splitWords(std::string_view value) {
  std::vector<std::string> result;
  value = trim(value);
  while (!value.empty()) {
    const auto separator = value.find_first_of(" \t");
    const auto word = separator == std::string_view::npos ? value : value.substr(0U, separator);
    if (!word.empty() && std::find(result.begin(), result.end(), word) == result.end()) {
      result.emplace_back(word);
    }
    if (separator == std::string_view::npos) break;
    value.remove_prefix(separator + 1U);
    value = trim(value);
  }
  return result;
}

inline void assignField(CPURecord& record, std::string_view key, std::string_view value) {
  if (key == "processor") {
    record.processor = nonEmpty(value);
  } else if (key == "physical id") {
    record.physicalId = nonEmpty(value);
  } else if (key == "core id") {
    record.coreId = nonEmpty(value);
  } else if (key == "vendor_id" || key == "CPU implementer") {
    if (!record.manufacturer.has_value()) record.manufacturer = nonEmpty(value);
  } else if (key == "model name" || key == "Hardware") {
    if (!record.model.has_value()) record.model = nonEmpty(value);
  } else if (key == "flags" || key == "Features") {
    auto values = splitWords(value);
    if (!values.empty()) record.instructionSets = std::move(values);
  }
}

inline void appendRecord(std::vector<CPURecord>& records, CPURecord& record, bool& seen) {
  if (!seen || records.size() >= kMaxCpuRecords) {
    record = CPURecord{};
    seen = false;
    return;
  }
  records.push_back(std::move(record));
  record = CPURecord{};
  seen = false;
}

inline std::vector<CPURecord> readCpuInfo() {
  std::ifstream input("/proc/cpuinfo", std::ios::in | std::ios::binary);
  if (!input) return {};

  std::vector<CPURecord> records;
  std::array<char, kMaxCpuInfoLineBytes> line{};
  std::size_t consumed = 0U;
  CPURecord record;
  bool seen = false;
  while (consumed < kMaxCpuInfoBytes && input.good() && records.size() < kMaxCpuRecords) {
    input.getline(line.data(), static_cast<std::streamsize>(line.size()));
    const auto lineBytes = static_cast<std::size_t>(input.gcount());
    consumed = std::min(kMaxCpuInfoBytes, consumed + lineBytes);
    if (input.fail() && !input.eof()) {
      input.clear();
      input.ignore(static_cast<std::streamsize>(kMaxCpuInfoLineBytes), '\n');
      continue;
    }
    const auto length = std::find(line.begin(), line.end(), '\0') - line.begin();
    const auto text = trim(std::string_view(line.data(), static_cast<std::size_t>(length)));
    if (text.empty()) {
      appendRecord(records, record, seen);
      continue;
    }
    const auto colon = text.find(':');
    if (colon == std::string_view::npos) continue;
    assignField(record, trim(text.substr(0U, colon)), trim(text.substr(colon + 1U)));
    seen = true;
  }
  appendRecord(records, record, seen);
  return records;
}

inline std::optional<std::string> machineArchitecture() {
  struct utsname snapshot {};
  if (uname(&snapshot) != 0) return std::nullopt;
  const auto end = std::find(std::begin(snapshot.machine), std::end(snapshot.machine), '\0');
  if (end == std::begin(snapshot.machine)) return std::nullopt;
  return normalizeCPUArchitecture(std::string_view(std::begin(snapshot.machine), end));
}

inline std::optional<std::uint64_t> readFrequencyHz(
    const std::string& processor, const std::string_view fileName) {
  if (processor.empty()
      || !std::all_of(processor.begin(), processor.end(), [](const char value) {
        return value >= '0' && value <= '9';
      })) {
    return std::nullopt;
  }
  const auto path = std::string("/sys/devices/system/cpu/cpu") + processor
      + "/cpufreq/" + std::string(fileName);
  std::ifstream input(path, std::ios::in | std::ios::binary);
  if (!input) return std::nullopt;
  std::array<char, kMaxSysfsValueBytes> value{};
  input.getline(value.data(), static_cast<std::streamsize>(value.size()));
  if (input.fail() && !input.eof()) return std::nullopt;
  const auto length = std::find(value.begin(), value.end(), '\0') - value.begin();
  const auto text = trim(std::string_view(value.data(), static_cast<std::size_t>(length)));
  std::uint64_t kilohertz = 0U;
  const auto parsed = std::from_chars(text.data(), text.data() + text.size(), kilohertz);
  if (text.empty() || parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size()
      || kilohertz > std::numeric_limits<std::uint64_t>::max() / 1000U) {
    return std::nullopt;
  }
  return kilohertz * 1000U;
}

inline std::optional<std::uint32_t> distinctCoreCount(
    const std::vector<const CPURecord*>& records) {
  std::vector<std::string> coreIds;
  for (const auto* record : records) {
    if (!record->coreId.has_value()) return std::nullopt;
    if (std::find(coreIds.begin(), coreIds.end(), *record->coreId) == coreIds.end()) {
      coreIds.push_back(*record->coreId);
    }
  }
  if (coreIds.empty() || coreIds.size() > std::numeric_limits<std::uint32_t>::max()) {
    return std::nullopt;
  }
  return static_cast<std::uint32_t>(coreIds.size());
}

inline CPUInfoObservation summarizePackage(
    const std::vector<const CPURecord*>& records,
    const std::optional<std::string>& architecture,
    const bool packageIdentityKnown) {
  CPUInfoObservation result;
  result.architecture = architecture;
  if (records.empty()) return result;
  result.manufacturer = records.front()->manufacturer;
  result.model = records.front()->model;
  result.instructionSets = records.front()->instructionSets;
  if (records.size() <= std::numeric_limits<std::uint32_t>::max()) {
    result.logicalProcessors = static_cast<std::uint32_t>(records.size());
  }
  if (packageIdentityKnown) result.physicalCores = distinctCoreCount(records);

  for (const auto* record : records) {
    if (!record->processor.has_value()) continue;
    const auto base = readFrequencyHz(*record->processor, "base_frequency");
    const auto maximum = readFrequencyHz(*record->processor, "cpuinfo_max_freq");
    if (base.has_value() && (!result.baseFrequencyHz.has_value() || *base > *result.baseFrequencyHz)) {
      result.baseFrequencyHz = base;
    }
    if (maximum.has_value()
        && (!result.maxFrequencyHz.has_value() || *maximum > *result.maxFrequencyHz)) {
      result.maxFrequencyHz = maximum;
    }
  }
  return result;
}

inline std::vector<CPUPackage> packageRecords(
    const std::vector<CPURecord>& records, bool& aggregated) {
  aggregated = records.empty() || std::any_of(records.begin(), records.end(), [](const CPURecord& record) {
    return !record.physicalId.has_value();
  });
  std::vector<CPUPackage> packages;
  if (aggregated) {
    CPUPackage package;
    for (const auto& record : records) package.records.push_back(&record);
    packages.push_back(std::move(package));
    return packages;
  }
  for (const auto& record : records) {
    auto package = std::find_if(packages.begin(), packages.end(), [&](const CPUPackage& candidate) {
      return candidate.physicalId == *record.physicalId;
    });
    if (package == packages.end()) {
      packages.push_back(CPUPackage{*record.physicalId, {}});
      package = std::prev(packages.end());
    }
    package->records.push_back(&record);
  }
  return packages;
}

}  // namespace detail

// WHY：Linux 与 Android 共享同一内核事实格式；宿主类仍各自拥有 source 和默认 provider。
inline ofsn_status_t collectCPUList(CPUListObservation* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    const auto records = detail::readCpuInfo();
    if (records.empty()) return OFSN_ERR_INTERNAL;
    bool aggregated = false;
    const auto packages = detail::packageRecords(records, aggregated);
    CPUListObservation result;
    result.topologyAggregated = aggregated;
    const auto architecture = detail::machineArchitecture();
    for (const auto& package : packages) {
      result.items.push_back(detail::summarizePackage(package.records, architecture, !aggregated));
    }
    if (result.items.empty()) return OFSN_ERR_INTERNAL;
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::hardware::pal::linux_family

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_LINUX_FAMILY_CPU_LIST_LINUX_FAMILY_HPP_

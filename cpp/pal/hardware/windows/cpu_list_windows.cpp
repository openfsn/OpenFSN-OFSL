// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "cpu_list_windows.hpp"
#include "../cpu_architecture.hpp"

#include <windows.h>

#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <new>
#include <optional>
#include <string>
#include <utility>
#include <vector>

// WHY：Windows 的 package/core 关系可证实时按物理封装返回，缺失字段交给共享 Core 标记。
namespace ofsl::hardware::pal::windows {
namespace detail {

namespace {

std::optional<std::vector<ProcessorRelationship>> readProcessorRelationships(
    const LOGICAL_PROCESSOR_RELATIONSHIP relationship) {
  DWORD byteCount = 0;
  const auto sizeQuery = relationship == RelationProcessorCore
      ? GetLogicalProcessorInformationEx(RelationProcessorCore, nullptr, &byteCount)
      : relationship == RelationProcessorPackage
          ? GetLogicalProcessorInformationEx(RelationProcessorPackage, nullptr, &byteCount)
          : GetLogicalProcessorInformationEx(relationship, nullptr, &byteCount);
  if (sizeQuery
      || GetLastError() != ERROR_INSUFFICIENT_BUFFER || byteCount == 0) {
    return std::nullopt;
  }
  std::vector<std::byte> buffer(byteCount);
  auto* const data = reinterpret_cast<PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX>(buffer.data());
  if (!GetLogicalProcessorInformationEx(relationship, data, &byteCount)) {
    return std::nullopt;
  }
  std::vector<ProcessorRelationship> result;
  DWORD offset = 0;
  while (offset < byteCount) {
    const auto* const entry = reinterpret_cast<const SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX*>(
        buffer.data() + offset);
    constexpr auto groupMasksOffset = offsetof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX, Processor)
        + offsetof(PROCESSOR_RELATIONSHIP, GroupMask);
    if (entry->Size < groupMasksOffset
        || entry->Size > byteCount - offset
        || entry->Relationship != relationship
        || entry->Processor.GroupCount == 0
        || entry->Processor.GroupCount > (entry->Size - groupMasksOffset) / sizeof(GROUP_AFFINITY)) {
      return std::nullopt;
    }
    ProcessorRelationship converted;
    converted.groupMasks.reserve(entry->Processor.GroupCount);
    for (WORD index = 0; index < entry->Processor.GroupCount; ++index) {
      converted.groupMasks.push_back(GroupMask{
          entry->Processor.GroupMask[index].Group,
          entry->Processor.GroupMask[index].Mask,
      });
    }
    result.push_back(std::move(converted));
    offset += entry->Size;
  }
  return result.empty() ? std::nullopt : std::optional<std::vector<ProcessorRelationship>>(
      std::move(result));
}

bool contains(const GroupMask& packageMask, const GroupMask& coreMask) noexcept {
  return packageMask.group == coreMask.group
      && (coreMask.mask & ~packageMask.mask) == 0;
}

}  // namespace

std::optional<std::vector<PackageSummary>> summarizePackages(
    const std::vector<ProcessorRelationship>& packages,
    const std::vector<ProcessorRelationship>& cores,
    const std::uint32_t activeLogicalProcessors) noexcept {
  if (packages.empty() || cores.empty() || activeLogicalProcessors == 0) return std::nullopt;

  try {
    std::vector<std::uint64_t> packageLogicalCounts(packages.size(), 0U);
    std::vector<std::uint32_t> packageCoreCounts(packages.size(), 0U);
    std::vector<std::pair<std::uint16_t, std::uint64_t>> claimedMasks;
    for (const auto& package : packages) {
      if (package.groupMasks.empty()) return std::nullopt;
      for (const auto& packageMask : package.groupMasks) {
        if (packageMask.mask == 0U) return std::nullopt;
        for (const auto& claimed : claimedMasks) {
          if (claimed.first == packageMask.group && (claimed.second & packageMask.mask) != 0U) {
            return std::nullopt;
          }
        }
        claimedMasks.emplace_back(packageMask.group, packageMask.mask);
      }
    }

    std::uint64_t observedLogicalProcessors = 0U;
    for (const auto& core : cores) {
      if (core.groupMasks.empty()) return std::nullopt;
      std::size_t owner = packages.size();
      std::uint64_t logicalCount = 0U;
      std::vector<std::pair<std::uint16_t, std::uint64_t>> coreMasks;
      for (const auto& coreMask : core.groupMasks) {
        if (coreMask.mask == 0U) return std::nullopt;
        for (const auto& claimed : coreMasks) {
          if (claimed.first == coreMask.group && (claimed.second & coreMask.mask) != 0U) {
            return std::nullopt;
          }
        }
        coreMasks.emplace_back(coreMask.group, coreMask.mask);
        const auto bits = static_cast<std::uint64_t>(std::popcount(coreMask.mask));
        if (bits == 0U) return std::nullopt;
        logicalCount += bits;
      }
      for (std::size_t packageIndex = 0; packageIndex < packages.size(); ++packageIndex) {
        const auto ownsCore = std::all_of(
            core.groupMasks.begin(), core.groupMasks.end(), [&](const GroupMask& coreMask) {
              return std::any_of(
                  packages[packageIndex].groupMasks.begin(),
                  packages[packageIndex].groupMasks.end(),
                  [&](const GroupMask& packageMask) { return contains(packageMask, coreMask); });
            });
        if (!ownsCore) continue;
        if (owner != packages.size()) return std::nullopt;
        owner = packageIndex;
      }
      if (owner == packages.size()) return std::nullopt;
      ++packageCoreCounts[owner];
      packageLogicalCounts[owner] += logicalCount;
      observedLogicalProcessors += logicalCount;
    }
    if (observedLogicalProcessors != activeLogicalProcessors) return std::nullopt;

    std::vector<PackageSummary> result;
    result.reserve(packages.size());
    for (std::size_t index = 0; index < packages.size(); ++index) {
      if (packageCoreCounts[index] == 0U
          || packageLogicalCounts[index] == 0U
          || packageLogicalCounts[index] > (std::numeric_limits<std::uint32_t>::max)()) {
        return std::nullopt;
      }
      result.push_back(PackageSummary{
          packageCoreCounts[index],
          static_cast<std::uint32_t>(packageLogicalCounts[index]),
      });
    }
    return result;
  } catch (const std::bad_alloc&) {
    return std::nullopt;
  } catch (...) {
    return std::nullopt;
  }
}

}  // namespace detail

namespace {

std::optional<std::string> wideToUtf8(const std::wstring& value) {
  if (value.empty()) return std::nullopt;
  const auto size = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()),
      nullptr, 0, nullptr, nullptr);
  if (size <= 0) return std::nullopt;
  std::string converted(static_cast<std::size_t>(size), '\0');
  if (WideCharToMultiByte(
          CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()),
          converted.data(), size, nullptr, nullptr) != size) {
    return std::nullopt;
  }
  return converted;
}

std::optional<std::string> readProcessorRegistryString(const wchar_t* const valueName) {
  constexpr auto key = L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0";
  DWORD byteCount = 0;
  const auto sizeStatus = RegGetValueW(
      HKEY_LOCAL_MACHINE, key, valueName, RRF_RT_REG_SZ, nullptr, nullptr, &byteCount);
  if (sizeStatus != ERROR_SUCCESS || byteCount < sizeof(wchar_t)) return std::nullopt;
  std::vector<wchar_t> buffer(byteCount / sizeof(wchar_t));
  const auto readStatus = RegGetValueW(
      HKEY_LOCAL_MACHINE, key, valueName, RRF_RT_REG_SZ, nullptr, buffer.data(), &byteCount);
  if (readStatus != ERROR_SUCCESS || buffer.empty()) return std::nullopt;
  while (!buffer.empty() && buffer.back() == L'\0') buffer.pop_back();
  return wideToUtf8(std::wstring(buffer.begin(), buffer.end()));
}

std::optional<std::uint32_t> readLogicalProcessorCount() noexcept {
  const auto count = GetActiveProcessorCount(ALL_PROCESSOR_GROUPS);
  if (count == 0) return std::nullopt;
  return static_cast<std::uint32_t>(count);
}

std::string readArchitecture() noexcept {
  SYSTEM_INFO systemInfo{};
  GetNativeSystemInfo(&systemInfo);
  const char* architecture = "";
  switch (systemInfo.wProcessorArchitecture) {
    case PROCESSOR_ARCHITECTURE_AMD64: architecture = "amd64"; break;
    case PROCESSOR_ARCHITECTURE_ARM: architecture = "arm"; break;
    case PROCESSOR_ARCHITECTURE_ARM64: architecture = "arm64"; break;
    case PROCESSOR_ARCHITECTURE_INTEL: architecture = "x86"; break;
    default: break;
  }
  return normalizeCPUArchitecture(architecture);
}

}  // namespace

ofsn_status_t WindowsCPUListProvider::collect(CPUListObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    const auto logicalProcessors = readLogicalProcessorCount();
    const auto packages = detail::readProcessorRelationships(RelationProcessorPackage);
    const auto cores = detail::readProcessorRelationships(RelationProcessorCore);
    if (!logicalProcessors.has_value() || !packages.has_value() || !cores.has_value()) {
      return OFSN_ERR_INTERNAL;
    }
    const auto summaries = detail::summarizePackages(*packages, *cores, *logicalProcessors);
    if (!summaries.has_value()) return OFSN_ERR_INTERNAL;

    CPUListObservation result;
    result.items.reserve(summaries->size());
    const auto manufacturer = readProcessorRegistryString(L"VendorIdentifier");
    const auto model = readProcessorRegistryString(L"ProcessorNameString");
    const auto architecture = readArchitecture();
    for (const auto& summary : *summaries) {
      CPUInfoObservation cpu;
      cpu.manufacturer = manufacturer;
      cpu.model = model;
      cpu.architecture = architecture;
      cpu.physicalCores = summary.physicalCores;
      cpu.logicalProcessors = summary.logicalProcessors;
      result.items.push_back(std::move(cpu));
    }
    result.topologyAggregated = false;
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

CPUListSource WindowsCPUListProvider::source() const noexcept {
  return CPUListSource::WINDOWS;
}

}  // namespace ofsl::hardware::pal::windows

namespace ofsl::hardware::pal {

CPUListProvider& defaultCPUListProvider() noexcept {
  static windows::WindowsCPUListProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

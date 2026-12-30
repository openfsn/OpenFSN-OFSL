#include "cpu_list_windows.hpp"

#include <iostream>

int main() {
  using ofsl::hardware::pal::windows::detail::GroupMask;
  using ofsl::hardware::pal::windows::detail::ProcessorRelationship;
  const std::vector<ProcessorRelationship> packages = {
      ProcessorRelationship{{GroupMask{0U, 0x03U}}},
      ProcessorRelationship{{GroupMask{0U, 0x0cU}}},
  };
  const std::vector<ProcessorRelationship> cores = {
      ProcessorRelationship{{GroupMask{0U, 0x01U}}},
      ProcessorRelationship{{GroupMask{0U, 0x02U}}},
      ProcessorRelationship{{GroupMask{0U, 0x04U}}},
      ProcessorRelationship{{GroupMask{0U, 0x08U}}},
  };
  const auto summaries = ofsl::hardware::pal::windows::detail::summarizePackages(packages, cores, 4U);
  if (!summaries.has_value() || summaries->size() != 2U
      || summaries->front().physicalCores != 2U || summaries->front().logicalProcessors != 2U
      || summaries->back().physicalCores != 2U || summaries->back().logicalProcessors != 2U) {
    return 10;
  }
  const auto singlePackage = ofsl::hardware::pal::windows::detail::summarizePackages(
      {ProcessorRelationship{{GroupMask{0U, 0x0fU}}}}, cores, 4U);
  if (!singlePackage.has_value() || singlePackage->size() != 1U
      || singlePackage->front().physicalCores != 4U
      || singlePackage->front().logicalProcessors != 4U) {
    return 12;
  }
  const auto overlapping = ofsl::hardware::pal::windows::detail::summarizePackages(
      {ProcessorRelationship{{GroupMask{0U, 0x03U}}}, ProcessorRelationship{{GroupMask{0U, 0x02U}}}},
      cores,
      4U);
  if (overlapping.has_value()) return 11;

  ofsl::hardware::pal::windows::WindowsCPUListProvider provider;
  ofsl::hardware::pal::CPUListObservation observation;
  if (provider.collect(nullptr) != OFSN_ERR_NULL_PTR) return 9;
  if (provider.collect(&observation) != OFSN_OK) return 1;
  if (provider.source() != ofsl::hardware::pal::CPUListSource::WINDOWS) return 2;
  if (observation.items.empty()) return 3;
  if (observation.items.size() > 1U && observation.topologyAggregated) return 4;
  for (const auto& cpu : observation.items) {
    if (!cpu.architecture
        || (*cpu.architecture != "X86" && *cpu.architecture != "X64"
            && *cpu.architecture != "ARM" && *cpu.architecture != "ARM64"
            && *cpu.architecture != "RISCV64" && *cpu.architecture != "LOONGARCH64"
            && *cpu.architecture != "UNKNOWN")) return 5;
    if (!cpu.physicalCores || *cpu.physicalCores == 0) return 6;
    if (!cpu.logicalProcessors || *cpu.logicalProcessors == 0) return 7;
    if (*cpu.logicalProcessors < *cpu.physicalCores) return 8;
    if (cpu.baseFrequencyHz || cpu.maxFrequencyHz || cpu.caches || cpu.instructionSets) return 9;
  }
  std::cout << "P005_CPU_LIST_WINDOWS_OK\n";
  return 0;
}

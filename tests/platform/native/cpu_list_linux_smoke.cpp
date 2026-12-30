#include "cpp/pal/hardware/linux/cpu_list_linux.hpp"
#include "cpp/pal/hardware/linux_family/cpu_list_linux_family.hpp"

#include <iostream>

int main() {
  ofsl::hardware::pal::linux_family::detail::CPURecord first;
  first.coreId = "0";
  ofsl::hardware::pal::linux_family::detail::CPURecord second;
  second.coreId = "0";
  const std::vector<const ofsl::hardware::pal::linux_family::detail::CPURecord*> aggregate = {
      &first, &second};
  const auto aggregateSummary = ofsl::hardware::pal::linux_family::detail::summarizePackage(
      aggregate, ofsl::hardware::pal::normalizeCPUArchitecture("x86_64"), false);
  if (aggregateSummary.physicalCores.has_value()
      || aggregateSummary.logicalProcessors != 2U
      || aggregateSummary.architecture != "X64") {
    return 1;
  }

  ofsl::hardware::pal::linux_native::LinuxCPUListProvider provider;
  if (provider.source() != ofsl::hardware::pal::CPUListSource::LINUX) return 2;
  ofsl::hardware::pal::CPUListObservation observation;
  if (provider.collect(&observation) != OFSN_OK) return 3;
  if (observation.items.empty()) return 4;
  for (const auto& item : observation.items) {
    if (!item.architecture.has_value()
        || (*item.architecture != "X86" && *item.architecture != "X64"
            && *item.architecture != "ARM" && *item.architecture != "ARM64"
            && *item.architecture != "RISCV64" && *item.architecture != "LOONGARCH64"
            && *item.architecture != "UNKNOWN")) return 5;
    if (!item.logicalProcessors.has_value() || *item.logicalProcessors == 0U) return 6;
    if (item.physicalCores.has_value()
        && (*item.physicalCores == 0U || *item.physicalCores > *item.logicalProcessors)) {
      return 7;
    }
  }
  std::cout << "P005_CPU_LIST_LINUX_OK\n";
  return 0;
}

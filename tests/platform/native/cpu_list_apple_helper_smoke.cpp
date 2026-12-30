#include "cpp/pal/hardware/apple/cpu_list_apple.hpp"
#include "cpp/pal/hardware/cpu_architecture.hpp"
#if defined(OFSL_TEST_IOS)
#include "cpp/pal/hardware/ios/cpu_list_ios.hpp"
#else
#include "cpp/pal/hardware/macos/cpu_list_macos.hpp"
#endif

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

namespace {

template <typename T>
int writeValue(const T& value, void* output, std::size_t* size) {
  if (size == nullptr) return -1;
  if (output == nullptr) {
    *size = sizeof(value);
    return 0;
  }
  if (*size < sizeof(value)) return -1;
  std::memcpy(output, &value, sizeof(value));
  *size = sizeof(value);
  return 0;
}

int writeText(std::string_view value, void* output, std::size_t* size) {
  if (size == nullptr) return -1;
  const auto required = value.size() + 1U;
  if (output == nullptr) {
    *size = required;
    return 0;
  }
  if (*size < required) return -1;
  std::memcpy(output, value.data(), value.size());
  static_cast<char*>(output)[value.size()] = '\0';
  *size = required;
  return 0;
}

}  // namespace

extern "C" int sysctlbyname(
    const char* name, void* output, std::size_t* size, void*, std::size_t) {
  const std::string_view key(name == nullptr ? "" : name);
  if (key == "machdep.cpu.vendor") return writeText("Apple", output, size);
  if (key == "machdep.cpu.brand_string") return writeText("Fixture CPU", output, size);
  if (key == "machdep.cpu.features") return writeText("AES SHA" "1 AES", output, size);
  if (key == "hw.machine") return writeText("arm64", output, size);
  if (key == "hw.physicalcpu") return writeValue(std::uint32_t{8U}, output, size);
  if (key == "hw.logicalcpu") return writeValue(std::uint32_t{10U}, output, size);
  if (key == "hw.cpufrequency") return writeValue(std::uint64_t{3'200'000'000ULL}, output, size);
  if (key == "hw.cpufrequency_max") return writeValue(std::uint64_t{4'000'000'000ULL}, output, size);
  if (key == "hw.cachelinesize") return writeValue(std::uint64_t{64U}, output, size);
  if (key == "hw.l1dcachesize") return writeValue(std::uint64_t{128U * 1024U}, output, size);
  if (key == "hw.l2cachesize") return writeValue(std::uint64_t{4U * 1024U * 1024U}, output, size);
  return -1;
}

int main() {
  using ofsl::hardware::pal::normalizeCPUArchitecture;
  if (normalizeCPUArchitecture("i686") != "X86"
      || normalizeCPUArchitecture("x86_64") != "X64"
      || normalizeCPUArchitecture("armv7l") != "ARM"
      || normalizeCPUArchitecture("aarch64") != "ARM64"
      || normalizeCPUArchitecture("riscv64") != "RISCV64"
      || normalizeCPUArchitecture("loongarch64") != "LOONGARCH64"
      || normalizeCPUArchitecture("vendor-machine") != "UNKNOWN") {
    return 8;
  }
  ofsl::hardware::pal::CPUListObservation observation;
  if (ofsl::hardware::pal::apple::collectCPUList(&observation) != OFSN_OK) return 1;
  if (!observation.topologyAggregated || observation.items.size() != 1U) return 2;
  const auto& cpu = observation.items.front();
  if (cpu.manufacturer != "Apple" || cpu.model != "Fixture CPU"
      || cpu.architecture != "ARM64" || cpu.physicalCores != 8U
      || cpu.logicalProcessors != 10U || cpu.baseFrequencyHz != 3'200'000'000ULL
      || cpu.maxFrequencyHz != 4'000'000'000ULL) {
    return 3;
  }
  if (!cpu.caches.has_value() || cpu.caches->size() != 2U
      || cpu.caches->front().level != 1U || cpu.caches->front().lineBytes != 64U) {
    return 4;
  }
  if (!cpu.instructionSets.has_value() || *cpu.instructionSets != std::vector<std::string>({"AES", "SHA" "1"})) {
    return 5;
  }
#if defined(OFSL_TEST_IOS)
  ofsl::hardware::pal::ios::IOSCPUListProvider provider;
  if (provider.source() != ofsl::hardware::pal::CPUListSource::IOS) return 6;
#else
  ofsl::hardware::pal::macos::MacOSCPUListProvider provider;
  if (provider.source() != ofsl::hardware::pal::CPUListSource::MACOS) return 6;
#endif
  ofsl::hardware::pal::CPUListObservation hostObservation;
  if (provider.collect(&hostObservation) != OFSN_OK || hostObservation.items.size() != 1U) return 7;
  std::cout << "P005_CPU_LIST_APPLE_HELPER_OK\n";
  return 0;
}

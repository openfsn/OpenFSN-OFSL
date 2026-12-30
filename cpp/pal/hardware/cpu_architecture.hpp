#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_CPU_ARCHITECTURE_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_CPU_ARCHITECTURE_HPP_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include <string>
#include <string_view>

namespace ofsl::hardware::pal {

inline bool isCanonicalCPUArchitecture(const std::string_view value) noexcept {
  return value == "X86" || value == "X64" || value == "ARM" || value == "ARM64"
      || value == "RISCV64" || value == "LOONGARCH64" || value == "UNKNOWN";
}

// WHY：宿主标识字符串不稳定，PAL 只允许映射到冻结的公开闭集。
inline std::string normalizeCPUArchitecture(const std::string_view value) {
  std::string normalized;
  normalized.reserve(value.size());
  for (const char character : value) {
    if (character >= 'A' && character <= 'Z') {
      normalized.push_back(static_cast<char>(character - 'A' + 'a'));
    } else {
      normalized.push_back(character);
    }
  }

  if (normalized == "i386" || normalized == "i486" || normalized == "i586"
      || normalized == "i686" || normalized == "x86") {
    return "X86";
  }
  if (normalized == "x86_64" || normalized == "amd64" || normalized == "x64") {
    return "X64";
  }
  if (normalized == "arm" || normalized == "armv6" || normalized == "armv6l"
      || normalized == "armv7" || normalized == "armv7l" || normalized == "armhf") {
    return "ARM";
  }
  if (normalized == "aarch64" || normalized == "aarch64_be" || normalized == "arm64"
      || normalized == "arm64e") {
    return "ARM64";
  }
  if (normalized == "riscv64" || normalized == "riscv64gc") return "RISCV64";
  if (normalized == "loongarch64") return "LOONGARCH64";
  return "UNKNOWN";
}

}  // namespace ofsl::hardware::pal

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_CPU_ARCHITECTURE_HPP_

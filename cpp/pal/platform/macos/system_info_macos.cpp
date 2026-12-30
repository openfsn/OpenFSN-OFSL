// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "system_info_macos.hpp"

// WHY：macOS PAL 只采集 sysctl 可证明字段，字段语义与错误由共享 Core 处理。

#include <sys/sysctl.h>

#include <cstddef>
#include <new>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

namespace ofsl::platform::pal::macos {
namespace {

std::optional<std::string> readSysctl(const char* name) {
  std::size_t size = 0U;
  if (sysctlbyname(name, nullptr, &size, nullptr, 0U) != 0
      || size == 0U || size > 4096U) {
    return std::nullopt;
  }
  std::string value(size, '\0');
  if (sysctlbyname(name, value.data(), &size, nullptr, 0U) != 0) {
    return std::nullopt;
  }
  if (!value.empty() && value.back() == '\0') value.pop_back();
  if (value.empty()) return std::nullopt;
  return value;
}

}  // namespace

ofsn_status_t MacOSSystemInfoProvider::collect(SystemInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    SystemInfo result;
    result.family = "Apple";
    result.name = "macOS";
    result.version = readSysctl("kern.osproductversion");
    result.buildNumber = readSysctl("kern.osversion");
    result.kernelName = readSysctl("kern.ostype");
    result.kernelVersion = readSysctl("kern.osrelease");
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

SystemInfoSource MacOSSystemInfoProvider::source() const noexcept {
  return SystemInfoSource::MACOS;
}

}  // namespace ofsl::platform::pal::macos

namespace ofsl::platform::pal {

SystemInfoProvider& defaultSystemInfoProvider() noexcept {
  static macos::MacOSSystemInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

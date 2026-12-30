// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "system_info_windows.hpp"

// WHY：Windows PAL 使用 RtlGetVersion 获取实际版本，避免受 manifest 兼容视图影响。

#include <windows.h>
#include <winternl.h>

#include <new>
#include <optional>
#include <string>
#include <utility>

namespace ofsl::platform::pal::windows {
namespace {

std::optional<RTL_OSVERSIONINFOW> queryActualVersion() noexcept {
  const auto module = GetModuleHandleW(L"ntdll.dll");
  if (module == nullptr) return std::nullopt;
  const auto function = reinterpret_cast<LONG(WINAPI*)(PRTL_OSVERSIONINFOW)>(
      GetProcAddress(module, "RtlGetVersion"));
  if (function == nullptr) return std::nullopt;
  RTL_OSVERSIONINFOW version{};
  version.dwOSVersionInfoSize = sizeof(version);
  if (function(&version) != 0) return std::nullopt;
  return version;
}

}  // namespace

ofsn_status_t WindowsSystemInfoProvider::collect(SystemInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    SystemInfo result;
    result.family = "Windows";
    result.name = "Windows";
    result.kernelName = "NT";
    if (const auto version = queryActualVersion()) {
      result.version = std::to_string(version->dwMajorVersion) + "."
          + std::to_string(version->dwMinorVersion);
      result.buildNumber = std::to_string(version->dwBuildNumber);
      result.kernelVersion = std::to_string(version->dwMajorVersion) + "."
          + std::to_string(version->dwMinorVersion) + "."
          + std::to_string(version->dwBuildNumber);
    }
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

SystemInfoSource WindowsSystemInfoProvider::source() const noexcept {
  return SystemInfoSource::WINDOWS;
}

}  // namespace ofsl::platform::pal::windows

namespace ofsl::platform::pal {

SystemInfoProvider& defaultSystemInfoProvider() noexcept {
  static windows::WindowsSystemInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

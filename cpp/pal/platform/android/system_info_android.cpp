// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "system_info_android.hpp"

// WHY：Android PAL 只读取系统属性与内核事实，未知值交由共享 Core 输出 null 与 issue。

#include <sys/system_properties.h>
#include <sys/utsname.h>

#include <algorithm>
#include <cstddef>
#include <new>
#include <optional>
#include <string>
#include <utility>

namespace ofsl::platform::pal::android {
namespace {

std::optional<std::string> readProperty(const char* name) {
  char value[PROP_VALUE_MAX] = {};
  const auto length = __system_property_get(name, value);
  if (length <= 0) return std::nullopt;
  const auto boundedLength = std::min(
      static_cast<std::size_t>(length), sizeof(value) - 1U);
  return std::string(value, boundedLength);
}

std::optional<std::string> boundedUnameValue(const char* value, std::size_t capacity) {
  const auto end = std::find(value, value + capacity, '\0');
  if (end == value) return std::nullopt;
  return std::string(value, end);
}

}  // namespace

ofsn_status_t AndroidSystemInfoProvider::collect(SystemInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    SystemInfo result;
    result.family = "Android";
    result.name = readProperty("ro.product.name");
    result.version = readProperty("ro.build.version.release");
    result.buildNumber = readProperty("ro.build.id");

    struct utsname kernel{};
    if (uname(&kernel) == 0) {
      result.kernelName = boundedUnameValue(kernel.sysname, sizeof(kernel.sysname));
      result.kernelVersion = boundedUnameValue(kernel.release, sizeof(kernel.release));
    }
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

SystemInfoSource AndroidSystemInfoProvider::source() const noexcept {
  return SystemInfoSource::ANDROID;
}

}  // namespace ofsl::platform::pal::android

namespace ofsl::platform::pal {

SystemInfoProvider& defaultSystemInfoProvider() noexcept {
  static android::AndroidSystemInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

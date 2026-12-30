// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "system_info_linux.hpp"

// WHY：Linux PAL 组合有界 os-release 与 uname 事实，不在采集层推断缺失字段。

#include <sys/utsname.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstring>
#include <fstream>
#include <new>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

namespace ofsl::platform::pal::linux_native {
namespace {

constexpr std::size_t kMaxOsReleaseBytes = 64U * 1024U;
constexpr std::size_t kMaxOsReleaseLineBytes = 1024U;

std::optional<std::string> parseOsReleaseValue(
    std::string_view line, std::string_view key) {
  const std::string prefix = std::string(key) + "=";
  if (!line.starts_with(prefix)) return std::nullopt;
  auto value = line.substr(prefix.size());
  if (value.size() >= 2U
      && ((value.front() == '\"' && value.back() == '\"')
          || (value.front() == '\'' && value.back() == '\''))) {
    value = value.substr(1U, value.size() - 2U);
  }
  if (value.empty()) return std::nullopt;
  return std::string(value);
}

std::optional<std::string> readOsReleaseValue(std::string_view key) {
  std::ifstream input("/etc/os-release", std::ios::in | std::ios::binary);
  if (!input) return std::nullopt;

  std::array<char, kMaxOsReleaseLineBytes> line{};
  std::size_t consumed = 0U;
  while (consumed < kMaxOsReleaseBytes && input.good()) {
    input.getline(line.data(), line.size());
    const auto lineBytes = static_cast<std::size_t>(input.gcount());
    consumed = std::min(kMaxOsReleaseBytes, consumed + lineBytes);
    if (input.fail()) {
      if (input.eof()) break;
      input.clear();
      input.ignore(static_cast<std::streamsize>(kMaxOsReleaseLineBytes), '\n');
      continue;
    }
    const auto length = std::strlen(line.data());
    if (const auto value = parseOsReleaseValue(std::string_view(line.data(), length), key)) {
      return value;
    }
  }
  return std::nullopt;
}

std::optional<std::string> boundedUnameValue(const char* value, std::size_t capacity) {
  const auto end = std::find(value, value + capacity, '\0');
  if (end == value) return std::nullopt;
  return std::string(value, end);
}

}  // namespace

ofsn_status_t LinuxSystemInfoProvider::collect(SystemInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    SystemInfo result;
    result.family = readOsReleaseValue("ID_LIKE");
    if (!result.family) result.family = readOsReleaseValue("ID");
    result.name = readOsReleaseValue("NAME");
    result.version = readOsReleaseValue("VERSION_ID");
    result.buildNumber = readOsReleaseValue("BUILD_ID");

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

SystemInfoSource LinuxSystemInfoProvider::source() const noexcept {
  return SystemInfoSource::LINUX;
}

}  // namespace ofsl::platform::pal::linux_native

namespace ofsl::platform::pal {

SystemInfoProvider& defaultSystemInfoProvider() noexcept {
  static linux_native::LinuxSystemInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

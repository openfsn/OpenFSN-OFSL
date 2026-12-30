// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "ram_info_linux.hpp"

#include <sys/sysinfo.h>

#include <array>
#include <charconv>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <limits>
#include <new>
#include <optional>
#include <string_view>
#include <utility>

// WHY：Linux 同时保留 proc 的安装容量事实与 sysinfo 的 OS 可见快照，单位只在此处归一。

namespace ofsl::hardware::pal::linux_native {
namespace {

struct ConvertedValue final {
  std::optional<std::uint64_t> bytes;
  bool invalidSource = false;
};

ConvertedValue checkedMultiply(
    const std::uint64_t value, const std::uint64_t factor) noexcept {
  if (factor == 0 || value > std::numeric_limits<std::uint64_t>::max() / factor) {
    return {std::nullopt, true};
  }
  return {value * factor, false};
}

ConvertedValue readMeminfoKibibytes(const std::string_view wantedKey) {
  std::ifstream input("/proc/meminfo", std::ios::in | std::ios::binary);
  if (!input) return {std::nullopt, false};
  std::array<char, 256> line{};
  std::size_t consumed = 0;
  while (input.getline(line.data(), line.size()) && consumed < 64U * 1024U) {
    const auto length = std::strlen(line.data());
    consumed += length;
    const std::string_view text(line.data(), length);
    const auto colon = text.find(':');
    if (colon == std::string_view::npos || text.substr(0, colon) != wantedKey) continue;
    auto valueText = text.substr(colon + 1U);
    while (!valueText.empty() && valueText.front() == ' ') valueText.remove_prefix(1U);
    const auto separator = valueText.find_first_of(" \t");
    const auto numberText = separator == std::string_view::npos
        ? valueText : valueText.substr(0, separator);
    std::uint64_t value = 0;
    const auto parsed = std::from_chars(
        numberText.data(), numberText.data() + numberText.size(), value);
    if (parsed.ec != std::errc{} || parsed.ptr != numberText.data() + numberText.size()) {
      return {std::nullopt, true};
    }
    return checkedMultiply(value, 1024U);
  }
  return {std::nullopt, false};
}

ConvertedValue sysinfoBytes(
    const unsigned long value, const unsigned long unit) noexcept {
  return checkedMultiply(static_cast<std::uint64_t>(value), static_cast<std::uint64_t>(unit));
}

}  // namespace

ofsn_status_t LinuxRAMInfoProvider::collect(RAMInfoObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    struct sysinfo snapshot{};
    if (sysinfo(&snapshot) != 0) return OFSN_ERR_INTERNAL;
    RAMInfoObservation result;
    const auto installed = readMeminfoKibibytes("MemTotal");
    const auto usable = sysinfoBytes(snapshot.totalram, snapshot.mem_unit);
    const auto available = sysinfoBytes(snapshot.freeram, snapshot.mem_unit);
    const auto swapTotal = sysinfoBytes(snapshot.totalswap, snapshot.mem_unit);
    const auto swapFree = sysinfoBytes(snapshot.freeswap, snapshot.mem_unit);
    result.data.installedBytes = installed.bytes;
    result.data.usableBytes = usable.bytes;
    result.data.availableBytes = available.bytes;
    result.data.swapTotalBytes = swapTotal.bytes;
    result.data.swapFreeBytes = swapFree.bytes;
    result.invalidSource[0] = installed.invalidSource;
    result.invalidSource[1] = usable.invalidSource;
    result.invalidSource[2] = available.invalidSource;
    result.invalidSource[3] = swapTotal.invalidSource;
    result.invalidSource[4] = swapFree.invalidSource;
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RAMInfoSource LinuxRAMInfoProvider::source() const noexcept {
  return RAMInfoSource::LINUX;
}

}  // namespace ofsl::hardware::pal::linux_native

namespace ofsl::hardware::pal {

RAMInfoProvider& defaultRAMInfoProvider() noexcept {
  static linux_native::LinuxRAMInfoProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "ram_info_android.hpp"

#include <sys/sysinfo.h>

#include <cstdint>
#include <limits>
#include <new>
#include <optional>
#include <utility>

namespace ofsl::hardware::pal::android {
namespace {

struct ConvertedValue final {
  std::optional<std::uint64_t> bytes;
  bool invalidSource = false;
};

ConvertedValue checkedMultiply(
    const unsigned long value, const unsigned long unit) noexcept {
  const auto left = static_cast<std::uint64_t>(value);
  const auto right = static_cast<std::uint64_t>(unit);
  if (right == 0 || left > std::numeric_limits<std::uint64_t>::max() / right) {
    return {std::nullopt, true};
  }
  return {left * right, false};
}

}  // namespace

ofsn_status_t AndroidRAMInfoProvider::collect(RAMInfoObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    struct sysinfo snapshot{};
    if (sysinfo(&snapshot) != 0) return OFSN_ERR_INTERNAL;
    // WHY：当前没有受管 ActivityManager bridge，totalMem 仅表示 usable，availableBytes 保持未知。
    const auto totalMem = checkedMultiply(snapshot.totalram, snapshot.mem_unit);
    RAMInfoObservation result;
    result.data.usableBytes = totalMem.bytes;
    result.data.availableBytes = std::nullopt;
    result.invalidSource[1] = totalMem.invalidSource;
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RAMInfoSource AndroidRAMInfoProvider::source() const noexcept {
  return RAMInfoSource::ANDROID;
}

}  // namespace ofsl::hardware::pal::android

namespace ofsl::hardware::pal {

RAMInfoProvider& defaultRAMInfoProvider() noexcept {
  static android::AndroidRAMInfoProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

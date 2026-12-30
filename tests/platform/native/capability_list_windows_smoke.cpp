#include "capability_list_windows.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <iostream>

int main() {
  ofsl::platform::pal::windows::WindowsCapabilityProvider provider;
  if (provider.source() != ofsl::platform::pal::CapabilitySource::WINDOWS) return 1;

  constexpr std::array<std::uint8_t, 5> supported = {1, 2, 5, 6, 25};
  for (std::uint8_t value = 1; value <= 25; ++value) {
    const auto id = static_cast<ofsl::platform::pal::CapabilityId>(value);
    const auto& status = provider.support(id);
    const bool shouldBeAvailable = std::find(supported.begin(), supported.end(), value) != supported.end();
    if (status.available != shouldBeAvailable) return 2;
    if (shouldBeAvailable) {
      if (!status.requiresPermission.has_value() || *status.requiresPermission) return 3;
      if (status.version.has_value() || status.notes.has_value()) return 4;
    } else if (status.requiresPermission.has_value()
               || status.version.has_value()
               || status.notes.has_value()) {
      return 5;
    }
  }

  const auto& invalid = provider.support(static_cast<ofsl::platform::pal::CapabilityId>(0));
  if (invalid.available || invalid.requiresPermission.has_value()
      || invalid.version.has_value() || invalid.notes.has_value()) {
    return 6;
  }
  std::cout << "P025_CAPABILITY_WINDOWS_OK\n";
  return 0;
}

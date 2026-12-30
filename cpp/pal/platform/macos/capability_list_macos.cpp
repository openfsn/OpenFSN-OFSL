#include "capability_list_macos.hpp"

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

// WHY：Capability.list 只声明静态链路支持，不探测 macOS 设备或权限状态。

namespace ofsl::platform::pal::macos {
namespace {

const CapabilitySupport& availableSupport() noexcept {
  static const CapabilitySupport support{true, false, std::nullopt, std::nullopt};
  return support;
}

const CapabilitySupport& unavailableSupport() noexcept {
  static const CapabilitySupport support{};
  return support;
}

}  // namespace

CapabilitySource MacOSCapabilityProvider::source() const noexcept {
  return CapabilitySource::MACOS;
}

const CapabilitySupport& MacOSCapabilityProvider::support(const CapabilityId id) const noexcept {
  switch (id) {
    case CapabilityId::P001: return availableSupport();
    case CapabilityId::P002: return availableSupport();
    case CapabilityId::P005: return availableSupport();
    case CapabilityId::P006: return availableSupport();
    case CapabilityId::P020: return availableSupport();
    case CapabilityId::P025: return availableSupport();
    default: return unavailableSupport();
  }
}

}  // namespace ofsl::platform::pal::macos

namespace ofsl::platform::pal {

CapabilityProvider& defaultCapabilityProvider() noexcept {
  static macos::MacOSCapabilityProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

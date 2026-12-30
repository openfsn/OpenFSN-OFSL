#include "capability_list_ios.hpp"

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

// WHY：Capability.list 只声明静态链路支持，不探测 iOS 设备或权限状态。

namespace ofsl::platform::pal::ios {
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

CapabilitySource IOSCapabilityProvider::source() const noexcept {
  return CapabilitySource::IOS;
}

const CapabilitySupport& IOSCapabilityProvider::support(const CapabilityId id) const noexcept {
  switch (id) {
    case CapabilityId::P001: return availableSupport();
    case CapabilityId::P002: return availableSupport();
    case CapabilityId::P005: return availableSupport();
    case CapabilityId::P006: return availableSupport();
    case CapabilityId::P025: return availableSupport();
    default: return unavailableSupport();
  }
}

}  // namespace ofsl::platform::pal::ios

namespace ofsl::platform::pal {

CapabilityProvider& defaultCapabilityProvider() noexcept {
  static ios::IOSCapabilityProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

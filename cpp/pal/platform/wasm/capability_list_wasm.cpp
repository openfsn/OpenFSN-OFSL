#include "capability_list_wasm.hpp"

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

// WHY：WASM Capability.list 仅报告静态公开链路，不查询浏览器硬件或权限接口。

namespace ofsl::platform::pal::wasm {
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

CapabilitySource WasmCapabilityProvider::source() const noexcept {
  return CapabilitySource::WEB;
}

const CapabilitySupport& WasmCapabilityProvider::support(const CapabilityId id) const noexcept {
  switch (id) {
    case CapabilityId::P001: return availableSupport();
    case CapabilityId::P002: return availableSupport();
    case CapabilityId::P006: return availableSupport();
    case CapabilityId::P025: return availableSupport();
    default: return unavailableSupport();
  }
}

}  // namespace ofsl::platform::pal::wasm

namespace ofsl::platform::pal {

CapabilityProvider& defaultCapabilityProvider() noexcept {
  static wasm::WasmCapabilityProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

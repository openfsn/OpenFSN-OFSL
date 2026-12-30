#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_CAPABILITY_LIST_WASM_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_CAPABILITY_LIST_WASM_HPP_

#include "../capability_provider.hpp"

namespace ofsl::platform::pal::wasm {

// WHY：宿主类独立成文件，避免条件编译把平台专有实现混入同一翻译单元。
class WasmCapabilityProvider final : public CapabilityProvider {
public:
  [[nodiscard]] CapabilitySource source() const noexcept override;
  [[nodiscard]] const CapabilitySupport& support(CapabilityId id) const noexcept override;
};

}  // namespace ofsl::platform::pal::wasm

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_CAPABILITY_LIST_WASM_HPP_

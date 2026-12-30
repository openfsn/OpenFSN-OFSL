#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_SYSTEM_INFO_WASM_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_SYSTEM_INFO_WASM_HPP_

// WHY：WASM 使用独立空观测 PAL，禁止复用桌面系统查询或链接系统库。

#include "../system_info_provider.hpp"

namespace ofsl::platform::pal::wasm {

class WasmSystemInfoProvider final : public SystemInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(SystemInfoObservation* out) const noexcept override;
  [[nodiscard]] SystemInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::wasm

namespace openfsn::platform::pal::wasm {
using WasmSystemInfoProvider = ::ofsl::platform::pal::wasm::WasmSystemInfoProvider;
}  // namespace openfsn::platform::pal::wasm

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_SYSTEM_INFO_WASM_HPP_

#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_WASM_RAM_INFO_WASM_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_WASM_RAM_INFO_WASM_HPP_

// WHY：WASM 线性内存不等价于物理 RAM，当前 PAL 保持五字段未知。

#include "../ram_info_provider.hpp"

namespace ofsl::hardware::pal::wasm {

class WasmRAMInfoProvider final : public RAMInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RAMInfoObservation* out) const noexcept override;
  [[nodiscard]] RAMInfoSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::wasm

namespace openfsn::hardware::pal::wasm {
using WasmRAMInfoProvider = ::ofsl::hardware::pal::wasm::WasmRAMInfoProvider;
}  // namespace openfsn::hardware::pal::wasm

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_WASM_RAM_INFO_WASM_HPP_

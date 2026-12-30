#ifndef OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_RUNTIME_INFO_WASM_HPP_
#define OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_RUNTIME_INFO_WASM_HPP_

// WHY：WASM 只能报告线性内存可见的执行类型与编译运行时信息，不能探测物理硬件。
#include "../runtime_info_provider.hpp"

namespace ofsl::platform::pal::wasm {

class WasmRuntimeInfoProvider final : public RuntimeInfoProvider {
public:
  [[nodiscard]] ofsn_status_t collect(RuntimeInfoObservation* out) const noexcept override;
  [[nodiscard]] RuntimeInfoSource source() const noexcept override;
};

}  // namespace ofsl::platform::pal::wasm

namespace openfsn::platform::pal::wasm {
using WasmRuntimeInfoProvider = ::ofsl::platform::pal::wasm::WasmRuntimeInfoProvider;
}  // namespace openfsn::platform::pal::wasm

#endif  // OPENFSN_OFSL_CPP_PAL_PLATFORM_WASM_RUNTIME_INFO_WASM_HPP_

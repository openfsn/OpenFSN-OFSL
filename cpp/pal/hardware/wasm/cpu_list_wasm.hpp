#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_WASM_CPU_LIST_WASM_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_WASM_CPU_LIST_WASM_HPP_

#include "../cpu_list_provider.hpp"

namespace ofsl::hardware::pal::wasm {

// WHY：WASM CPU 类型独立保留，浏览器宿主桥不会混入 Native 源集。
class WasmCPUListProvider final : public CPUListProvider {
public:
  [[nodiscard]] ofsn_status_t collect(CPUListObservation* out) const noexcept override;
  [[nodiscard]] CPUListSource source() const noexcept override;
};

}  // namespace ofsl::hardware::pal::wasm

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_WASM_CPU_LIST_WASM_HPP_

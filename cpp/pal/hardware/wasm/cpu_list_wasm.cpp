// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "cpu_list_wasm.hpp"

// WHY：没有已冻结宿主桥时明确不支持，禁止从线程或线性内存推断物理 CPU。
namespace ofsl::hardware::pal::wasm {

ofsn_status_t WasmCPUListProvider::collect(CPUListObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  return OFSN_ERR_NOT_SUPPORTED;
}

CPUListSource WasmCPUListProvider::source() const noexcept {
  return CPUListSource::WEB;
}

}  // namespace ofsl::hardware::pal::wasm

namespace ofsl::hardware::pal {

CPUListProvider& defaultCPUListProvider() noexcept {
  static wasm::WasmCPUListProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "ram_info_wasm.hpp"

#include <new>
#include <utility>

// WHY：WASM 线性内存不等价于宿主物理 RAM，无桥接时五个字段必须保持 null。

namespace ofsl::hardware::pal::wasm {

ofsn_status_t WasmRAMInfoProvider::collect(RAMInfoObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    *out = RAMInfoObservation{};
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RAMInfoSource WasmRAMInfoProvider::source() const noexcept {
  return RAMInfoSource::WEB;
}

}  // namespace ofsl::hardware::pal::wasm

namespace ofsl::hardware::pal {

RAMInfoProvider& defaultRAMInfoProvider() noexcept {
  static wasm::WasmRAMInfoProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

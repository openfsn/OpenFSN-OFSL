// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "system_info_wasm.hpp"

// WHY：Web 无权读取本机 OS 事实，WASM PAL 明确返回空观测并由 Core 生成局部 issue。

#include <new>
#include <utility>

namespace ofsl::platform::pal::wasm {

ofsn_status_t WasmSystemInfoProvider::collect(SystemInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    *out = SystemInfo{};
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

SystemInfoSource WasmSystemInfoProvider::source() const noexcept {
  return SystemInfoSource::WEB;
}

}  // namespace ofsl::platform::pal::wasm

namespace ofsl::platform::pal {

SystemInfoProvider& defaultSystemInfoProvider() noexcept {
  static wasm::WasmSystemInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

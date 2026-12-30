// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "runtime_info_wasm.hpp"

// WHY：WASM PAL 与 Native PAL 分离，避免链接桌面系统 API 或动态库。
#include <climits>
#include <new>
#include <string>
#include <utility>

namespace ofsl::platform::pal::wasm {
namespace {

const char* processArchitecture() noexcept {
#if defined(__wasm64__)
  return "WASM64";
#elif defined(__wasm32__) || defined(__EMSCRIPTEN__)
  return "WASM32";
#else
  return "UNKNOWN";
#endif
}

void fillWasmRuntime(RuntimeInfo& result) {
#if defined(__EMSCRIPTEN__)
  result.runtimeName = "emscripten";
#if defined(__EMSCRIPTEN_major__) && defined(__EMSCRIPTEN_minor__) \
    && defined(__EMSCRIPTEN_tiny__)
  result.runtimeVersion = std::to_string(__EMSCRIPTEN_major__) + "."
      + std::to_string(__EMSCRIPTEN_minor__) + "." + std::to_string(__EMSCRIPTEN_tiny__);
#endif
#else
  (void)result;
#endif
}

}  // namespace

ofsn_status_t WasmRuntimeInfoProvider::collect(RuntimeInfoObservation* out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    RuntimeInfo result;
    result.executionKind = "WASM";
    result.processArchitecture = processArchitecture();
    result.pointerBits = static_cast<std::uint32_t>(sizeof(void*) * CHAR_BIT);
    result.byteOrder = "LITTLE";
    fillWasmRuntime(result);
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RuntimeInfoSource WasmRuntimeInfoProvider::source() const noexcept {
  return RuntimeInfoSource::WEB;
}

}  // namespace ofsl::platform::pal::wasm

namespace ofsl::platform::pal {

RuntimeInfoProvider& defaultRuntimeInfoProvider() noexcept {
  static wasm::WasmRuntimeInfoProvider provider;
  return provider;
}

}  // namespace ofsl::platform::pal

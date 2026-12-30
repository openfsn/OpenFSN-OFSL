// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// WASM 环境变量 PAL：浏览器/WASM 沙箱无宿主环境变量，显式返回 OFSN_ERR_NOT_SUPPORTED。

#include "../environment_provider.hpp"

namespace ofsl::platform::pal {

ofsn_status_t readPlatformEnvironmentVariable(
    const char*, std::size_t, std::int32_t* outSource, bool* outExists,
    char*, std::size_t, std::size_t* outValueLen) noexcept {
  if (outSource != nullptr) *outSource = static_cast<std::int32_t>(CapabilitySource::WEB);
  if (outExists != nullptr) *outExists = false;
  if (outValueLen != nullptr) *outValueLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::platform::pal

#include "signals_runtime_pal.hpp"

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// WASM OS 加密凭据保管库 PAL 兜底实现：浏览器沙箱无原生 OS 凭据库，统一返回 OFSN_ERR_NOT_SUPPORTED（-5）。

#include "../secret_store_provider.hpp"

namespace ofsl::secret_store::pal {

ofsn_status_t setPlatformSecret(
    const char*,
    std::size_t,
    const char*,
    std::size_t,
    const std::uint8_t*,
    std::size_t) noexcept {
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t getPlatformSecret(
    const char*,
    std::size_t,
    const char*,
    std::size_t,
    bool* outFound,
    std::uint8_t*,
    std::size_t,
    std::size_t* outLen) noexcept {
  if (outFound != nullptr) *outFound = false;
  if (outLen != nullptr) *outLen = 0;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t deletePlatformSecret(
    const char*,
    std::size_t,
    const char*,
    std::size_t,
    bool* outDeleted) noexcept {
  if (outDeleted != nullptr) *outDeleted = false;
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::secret_store::pal

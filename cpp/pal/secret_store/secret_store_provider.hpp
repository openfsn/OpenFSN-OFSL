#ifndef OPENFSN_OFSL_CPP_PAL_SECRET_STORE_SECRET_STORE_PROVIDER_HPP_
#define OPENFSN_OFSL_CPP_PAL_SECRET_STORE_SECRET_STORE_PROVIDER_HPP_

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// OS 加密凭据保管库 PAL 统一抽象接口（scopedTarget 由 Core 按 Principal 命名空间派生隔离，零 STL 依赖）。

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::secret_store::pal {

ofsn_status_t setPlatformSecret(
    const char* scopedTarget,
    std::size_t targetLen,
    const char* account,
    std::size_t accountLen,
    const std::uint8_t* secret,
    std::size_t secretLen) noexcept;

ofsn_status_t getPlatformSecret(
    const char* scopedTarget,
    std::size_t targetLen,
    const char* account,
    std::size_t accountLen,
    bool* outFound,
    std::uint8_t* outBuf,
    std::size_t outCap,
    std::size_t* outLen) noexcept;

ofsn_status_t deletePlatformSecret(
    const char* scopedTarget,
    std::size_t targetLen,
    const char* account,
    std::size_t accountLen,
    bool* outDeleted) noexcept;

}  // namespace ofsl::secret_store::pal

#endif  // OPENFSN_OFSL_CPP_PAL_SECRET_STORE_SECRET_STORE_PROVIDER_HPP_

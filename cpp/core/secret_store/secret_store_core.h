// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
#ifndef OPENFSN_OFSL_CPP_CORE_SECRET_STORE_SECRET_STORE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_SECRET_STORE_SECRET_STORE_CORE_H_

// WHY：生成器固定从该稳定路径接入 secret_store Core（零 STL、零异常）。
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::secret_store {

ofsn_status_t secretStoreSet(
    const ofsn_context_t* auth,
    const char* service,
    std::uint64_t service_len,
    const char* account,
    std::uint64_t account_len,
    const std::uint8_t* secret,
    std::uint64_t secret_len) noexcept;

ofsn_status_t secretStoreGet(
    const ofsn_context_t* auth,
    const char* service,
    std::uint64_t service_len,
    const char* account,
    std::uint64_t account_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len,
    std::int32_t* out_present) noexcept;

ofsn_status_t secretStoreDelete(
    const ofsn_context_t* auth,
    const char* service,
    std::uint64_t service_len,
    const char* account,
    std::uint64_t account_len,
    std::int32_t* out_value) noexcept;

}  // namespace ofsl::secret_store

#endif  // OPENFSN_OFSL_CPP_CORE_SECRET_STORE_SECRET_STORE_CORE_H_

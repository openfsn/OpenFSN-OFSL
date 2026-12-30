// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#include "platform_core.h"

namespace ofsl::platform::pal {
SystemInfoProvider& defaultSystemInfoProvider() noexcept;
CapabilityProvider& defaultCapabilityProvider() noexcept;
}  // namespace ofsl::platform::pal

// WHY：generated C API 只负责权限与 carrier 边界，实际采集统一委托共享 Core。

namespace ofsl::platform {

ofsn_status_t runtimeInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  static RuntimeCore core;
  return core.queryJson(
      query,
      query_len,
      pal::defaultRuntimeInfoProvider(),
      out_buf,
      out_cap,
      out_len);
}

ofsn_status_t systemInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  static SystemCore core;
  return core.queryJson(
      query,
      query_len,
      pal::defaultSystemInfoProvider(),
      out_buf,
      out_cap,
      out_len);
}

ofsn_status_t capabilityList(
    const ofsn_context_t* auth,
    const std::uint8_t* category,
    std::uint64_t category_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  static_cast<void>(auth);
  static CapabilityListCore core;
  return core.listJson(
      category,
      category_len,
      options,
      options_len,
      pal::defaultCapabilityProvider(),
      out_buf,
      out_cap,
      out_len);
}

}  // namespace ofsl::platform

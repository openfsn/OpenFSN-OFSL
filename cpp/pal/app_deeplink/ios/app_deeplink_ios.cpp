// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// iOS 平台深链受控外部打开（待宿主 UIApplication 桥接时诚实返回 -5）与脱敏启动深链 PAL 实现（零未授权 STL、零异常）。
#include "../app_deeplink_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::pal::app_deeplink {

ofsn_status_t open_external_uri(
    const char* sanitized_uri,
    std::uint64_t sanitized_uri_len) noexcept {
  static_cast<void>(sanitized_uri);
  static_cast<void>(sanitized_uri_len);
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t query_initial_link_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  const char emptyJson[] =
      "{\"host\":null,\"path\":null,\"present\":false,\"redactedUri\":null,\"scheme\":null}";
  const std::size_t len = sizeof(emptyJson) - 1U;
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(out_buf, emptyJson, len);
  return OFSN_OK;
}

}  // namespace ofsl::pal::app_deeplink

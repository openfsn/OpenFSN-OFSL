// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// 应用深链白名单校验与受控外部打开平台抽象层内部头文件（由 6 宿主平台独立实现，零未授权 STL 与零异常）。
#ifndef OFSL_PAL_APP_DEEPLINK_PAL_HPP
#define OFSL_PAL_APP_DEEPLINK_PAL_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

namespace ofsl::pal::app_deeplink {

ofsn_status_t open_external_uri(const char* sanitized_uri, std::uint64_t sanitized_uri_len) noexcept;
ofsn_status_t query_initial_link_json(std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

}  // namespace ofsl::pal::app_deeplink

#endif  // OFSL_PAL_APP_DEEPLINK_PAL_HPP

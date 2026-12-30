// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// 应用操作系统权限只读查询平台抽象层内部头文件（由 6 宿主平台独立实现，零未授权 STL 与零异常）。
#ifndef OFSL_PAL_APP_PERMISSIONS_PAL_HPP
#define OFSL_PAL_APP_PERMISSIONS_PAL_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

namespace ofsl::pal::app_permissions {

ofsn_status_t query_permission_status_json(const char* permission_name, std::uint64_t permission_name_len, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t list_supported_permissions_json(std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

}  // namespace ofsl::pal::app_permissions

#endif  // OFSL_PAL_APP_PERMISSIONS_PAL_HPP

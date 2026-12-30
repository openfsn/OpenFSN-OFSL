// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// 应用生命周期与内存压力平台抽象层内部头文件（由 6 宿主平台独立实现，零未授权 STL 与零异常）。
#ifndef OFSL_PAL_APP_LIFECYCLE_PAL_HPP
#define OFSL_PAL_APP_LIFECYCLE_PAL_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

namespace ofsl::pal::app_lifecycle {

ofsn_status_t query_state_json(std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t query_memory_pressure_json(std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t query_launch_info_json(std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

}  // namespace ofsl::pal::app_lifecycle

#endif  // OFSL_PAL_APP_LIFECYCLE_PAL_HPP

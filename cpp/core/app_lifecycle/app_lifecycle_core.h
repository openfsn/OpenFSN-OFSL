// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// app_lifecycle Core 公开契约类型与 C ABI 锚点声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_APP_LIFECYCLE_APP_LIFECYCLE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_APP_LIFECYCLE_APP_LIFECYCLE_CORE_H_

#include "../../c_api/ofsn_app_lifecycle.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::app_lifecycle {

// 应用生命周期阶段枚举。
enum class AppLifecyclePhase : std::int32_t {
  ACTIVE = 1,
  INACTIVE = 2,
  BACKGROUND = 3,
  SUSPENDED = 4,
  TERMINATING = 5,
};

// 系统与进程内存压力分级枚举。
enum class MemoryPressureLevel : std::int32_t {
  NORMAL = 1,
  MODERATE = 2,
  CRITICAL = 3,
};

// 应用受控启动来源类别枚举。
enum class AppLaunchKind : std::int32_t {
  NORMAL = 1,
  DEEPLINK = 2,
  NOTIFICATION = 3,
  BACKGROUND_TASK = 4,
  RESTORE = 5,
  UNKNOWN = 6,
};

// 应用生命周期状态快照。
struct AppLifecycleState final {
  AppLifecyclePhase phase = AppLifecyclePhase::ACTIVE;
  bool foreground = false;
  std::uint64_t transitionEpoch = 0ULL;
  std::uint64_t uptimeMs = 0ULL;
};

// 进程与系统内存压力只读观测结果。
struct MemoryPressureInfo final {
  MemoryPressureLevel level = MemoryPressureLevel::NORMAL;
  ofsl::ofstd::Optional<double> availableRatio;
  ofsl::ofstd::Optional<std::uint64_t> processResidentBytes;
  ofsl::ofstd::Optional<std::uint64_t> systemAvailableBytes;
};

// 应用安全启动元数据（脱敏入口名，不含全量 argv）。
struct AppLaunchInfo final {
  bool coldStart = true;
  AppLaunchKind launchKind = AppLaunchKind::NORMAL;
  ofsl::ofstd::TextStorage sanitizedEntryName;
  std::uint64_t startedAtUnixMs = 0ULL;
};

ofsn_status_t getState(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t getMemoryPressure(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t getLaunchInfo(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::app_lifecycle

#endif  // OPENFSN_OFSL_CPP_CORE_APP_LIFECYCLE_APP_LIFECYCLE_CORE_H_

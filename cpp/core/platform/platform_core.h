// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal
#ifndef OPENFSN_OFSL_CPP_CORE_PLATFORM_PLATFORM_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_PLATFORM_PLATFORM_CORE_H_

// WHY：生成器固定从该稳定路径接入 platform Core，手写语义仍集中在 RuntimeCore。
#include "runtime_core.h"
#include "system_core.h"
#include "capability_list_core.h"
#include "../../pal/platform/app_directory_provider.hpp"

extern "C" {
struct ofsn_platform_signal_watch;
typedef struct ofsn_platform_signal_watch ofsn_platform_signal_watch_t;
}

namespace ofsl::platform {

using AppDirectoryKind = pal::AppDirectoryKind;
using OptionalQueryOptions = decltype(ListOptions::query);

struct EnvironmentVariable final {
  decltype(FieldIssue::field) name;
  bool exists = false;
  decltype(SystemInfo::name) value;
};

struct EnvironmentVariableResult final {
  PlatformQueryMeta meta;
  EnvironmentVariable data;
};

// 宿主机规范化语言、地区、时区、时间制式与换行符摘要（P019）。
struct EnvironmentInfo final {
  ofsl::ofstd::ValueStorage<decltype(FieldIssue::field)> preferredLanguages;
  ofsl::ofstd::CanonicalJsonValue region;
  ofsl::ofstd::CanonicalJsonValue timeZoneId;
  ofsl::ofstd::CanonicalJsonValue is24HourPreferred;
  decltype(FieldIssue::field) lineEnding;
};

struct EnvironmentInfoResult final {
  PlatformQueryMeta meta;
  EnvironmentInfo data;
};

struct AppDirectoryInfo final {
  AppDirectoryKind kind = AppDirectoryKind::CONFIG;
  decltype(FieldIssue::field) appId;
  decltype(SystemInfo::name) path;
};

struct AppDirectoryResult final {
  PlatformQueryMeta meta;
  AppDirectoryInfo data;
};

struct ProcessInfoData final {
  decltype(CapabilityListResult::totalCount) processId;
  decltype(SystemInfo::name) executableName;
  decltype(SystemInfo::name) workingDirectoryName;
  ofsl::ofstd::ValueStorage<decltype(FieldIssue::field)> whitelistedArguments;
  decltype(CapabilityListResult::totalCount) uptimeMs;
};

struct ProcessInfoResult final {
  PlatformQueryMeta meta;
  ProcessInfoData data;
};

struct OsRuntimeStats final {
  double uptimeSeconds = 0.0;
  double loadAvg1 = 0.0;
  double loadAvg5 = 0.0;
  double loadAvg15 = 0.0;
  decltype(FieldIssue::field) hostname;
  std::uint64_t totalMemoryBytes = 0;
  std::uint64_t freeMemoryBytes = 0;
  std::uint32_t cpuCount = 0;
  std::uint32_t processId = 0;
  std::uint32_t parentProcessId = 0;
};

ofsn_status_t runtimeInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t systemInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t capabilityList(
    const ofsn_context_t* auth,
    const std::uint8_t* category,
    std::uint64_t category_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t environmentReadVariable(
    const ofsn_context_t* auth,
    const char* name,
    std::uint64_t name_len,
    const OptionalQueryOptions& query,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t environmentInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t appDirectoryResolve(
    const ofsn_context_t* auth,
    std::int32_t kind,
    const char* app_id,
    std::uint64_t app_id_len,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t processInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t ownerCleanup() noexcept;

ofsn_status_t signalWatchOpen(
    const ofsn_context_t* auth,
    std::uint32_t signal_mask,
    ofsn_platform_signal_watch_t** out_handle) noexcept;

ofsn_status_t signalWatchNext(
    const ofsn_context_t* auth,
    ofsn_platform_signal_watch_t* handle,
    std::uint32_t timeout_ms,
    std::int32_t* out_value) noexcept;

ofsn_status_t signalWatchClose(
    ofsn_platform_signal_watch_t* handle) noexcept;

ofsn_status_t osRuntimeStats(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::platform

#endif  // OPENFSN_OFSL_CPP_CORE_PLATFORM_PLATFORM_CORE_H_

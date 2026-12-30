// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// Android 平台应用生命周期、受控内存压力与脱敏启动信息 PAL 实现（零未授权 STL、零异常）。
#include "../app_lifecycle_pal.hpp"
#include "../../../c_api/ofsn_app_lifecycle.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>

namespace ofsl::pal::app_lifecycle {
namespace {

ofsn_status_t copyJsonOut(
    const char* data,
    std::size_t len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

std::uint64_t monotonicNowMs() noexcept {
#if defined(CLOCK_MONOTONIC)
  struct timespec ts{};
  if (::clock_gettime(CLOCK_MONOTONIC, &ts) == 0) {
    return static_cast<std::uint64_t>(ts.tv_sec) * 1000ULL +
           static_cast<std::uint64_t>(ts.tv_nsec) / 1000000ULL;
  }
#endif
  static std::atomic<std::uint64_t> fallback{0ULL};
  return fallback.fetch_add(1ULL, std::memory_order_relaxed);
}

std::uint64_t realtimeNowMs() noexcept {
#if defined(CLOCK_REALTIME)
  struct timespec ts{};
  if (::clock_gettime(CLOCK_REALTIME, &ts) == 0) {
    return static_cast<std::uint64_t>(ts.tv_sec) * 1000ULL +
           static_cast<std::uint64_t>(ts.tv_nsec) / 1000000ULL;
  }
#endif
  return 0ULL;
}

}  // namespace

ofsn_status_t query_state_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static const std::uint64_t kStartMs = monotonicNowMs();
  const std::uint64_t nowMs = monotonicNowMs();
  const std::uint64_t uptimeMs = nowMs >= kStartMs ? (nowMs - kStartMs) : 0ULL;

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"foreground\":false,\"phase\":%d,\"transitionEpoch\":\"1\",\"uptimeMs\":\"%llu\"}",
      static_cast<int>(OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE),
      static_cast<unsigned long long>(uptimeMs));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  return copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
}

ofsn_status_t query_memory_pressure_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"availableRatio\":null,\"level\":%d,\"processResidentBytes\":null,\"systemAvailableBytes\":null}",
      static_cast<int>(OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_NORMAL));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  return copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
}

ofsn_status_t query_launch_info_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static const std::uint64_t kStartUnix = realtimeNowMs();
  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"coldStart\":true,\"launchKind\":%d,\"sanitizedEntryName\":\"android-app\",\"startedAtUnixMs\":\"%llu\"}",
      static_cast<int>(OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_NORMAL),
      static_cast<unsigned long long>(kStartUnix));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  return copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
}

}  // namespace ofsl::pal::app_lifecycle

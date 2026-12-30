// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// macOS 平台应用生命周期、内存压力与脱敏启动信息 PAL 实现（零未授权 STL、零异常）。
#include "../app_lifecycle_pal.hpp"
#include "../../../c_api/ofsn_app_lifecycle.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>

#if defined(__APPLE__) && defined(__MACH__)
#include <mach/mach.h>
#include <sys/sysctl.h>
#include <unistd.h>
#endif

namespace ofsl::pal::app_lifecycle {
namespace {

void formatCanonicalRatio(double value, char* out, std::size_t cap) noexcept {
  if (out == nullptr || cap < 2U) return;
  if (!(value >= 0.0)) value = 0.0;
  if (value > 1.0) value = 1.0;
  const int n = std::snprintf(out, cap, "%.6f", value);
  if (n <= 0 || static_cast<std::size_t>(n) >= cap) {
    out[0] = '0';
    out[1] = '\0';
    return;
  }
  std::size_t len = static_cast<std::size_t>(n);
  while (len > 1U && out[len - 1U] == '0') --len;
  if (len > 1U && out[len - 1U] == '.') --len;
  out[len] = '\0';
}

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

#if defined(__APPLE__) && defined(__MACH__)

std::uint64_t monotonicNowMs() noexcept {
  struct timespec ts{};
  if (::clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return 0ULL;
  return static_cast<std::uint64_t>(ts.tv_sec) * 1000ULL +
         static_cast<std::uint64_t>(ts.tv_nsec) / 1000000ULL;
}

std::uint64_t realtimeNowMs() noexcept {
  struct timespec ts{};
  if (::clock_gettime(CLOCK_REALTIME, &ts) != 0) return 0ULL;
  return static_cast<std::uint64_t>(ts.tv_sec) * 1000ULL +
         static_cast<std::uint64_t>(ts.tv_nsec) / 1000000ULL;
}

void sanitizeProgName(const char* raw, char* out, std::size_t cap) noexcept {
  if (raw == nullptr || raw[0] == '\0') {
    std::snprintf(out, cap, "app");
    return;
  }
  const char* base = raw;
  for (const char* p = raw; *p != '\0'; ++p) {
    if (*p == '/' || *p == '\\') base = p + 1;
  }
  std::size_t outLen = 0U;
  for (const char* p = base; *p != '\0' && outLen + 1U < cap && outLen < 64U; ++p) {
    const char c = *p;
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
        (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_') {
      out[outLen++] = c;
    }
  }
  if (outLen == 0U) {
    std::snprintf(out, cap, "app");
    return;
  }
  out[outLen] = '\0';
}

#endif

}  // namespace

ofsn_status_t query_state_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__APPLE__) && defined(__MACH__)
  static const std::uint64_t kStartMs = monotonicNowMs();
  static std::atomic<std::uint64_t> epoch{1ULL};
  bool foreground = false;
  if (::isatty(STDIN_FILENO) != 0) {
    const pid_t fgPgrp = ::tcgetpgrp(STDIN_FILENO);
    foreground = (fgPgrp > 0 && fgPgrp == ::getpgrp());
  }
  const std::uint64_t nowMs = monotonicNowMs();
  const std::uint64_t uptimeMs = nowMs >= kStartMs ? (nowMs - kStartMs) : 0ULL;

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"foreground\":%s,\"phase\":%d,\"transitionEpoch\":\"%llu\",\"uptimeMs\":\"%llu\"}",
      foreground ? "true" : "false",
      static_cast<int>(OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE),
      static_cast<unsigned long long>(epoch.load(std::memory_order_acquire)),
      static_cast<unsigned long long>(uptimeMs));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  return copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
#else
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_memory_pressure_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__APPLE__) && defined(__MACH__)
  std::uint64_t totalMem = 0ULL;
  std::size_t totalLen = sizeof(totalMem);
  if (::sysctlbyname("hw.memsize", &totalMem, &totalLen, nullptr, 0) != 0) {
    totalMem = 0ULL;
  }

  mach_task_basic_info_data_t taskInfo{};
  mach_msg_type_number_t taskCount = MACH_TASK_BASIC_INFO_COUNT;
  const bool hasTask =
      ::task_info(mach_task_self(), MACH_TASK_BASIC_INFO,
                  reinterpret_cast<task_info_t>(&taskInfo), &taskCount) == KERN_SUCCESS;

  vm_statistics64_data_t vmStats{};
  mach_msg_type_number_t vmCount = HOST_VM_INFO64_COUNT;
  vm_size_t pageSize = 4096U;
  ::host_page_size(mach_host_self(), &pageSize);
  const bool hasVm =
      ::host_statistics64(mach_host_self(), HOST_VM_INFO64,
                          reinterpret_cast<host_info64_t>(&vmStats), &vmCount) == KERN_SUCCESS;

  std::int32_t level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_NORMAL;
  char availRatioField[32] = "null";
  char sysAvailField[48] = "null";
  if (hasVm && totalMem > 0ULL) {
    const std::uint64_t availBytes =
        (static_cast<std::uint64_t>(vmStats.free_count) +
         static_cast<std::uint64_t>(vmStats.inactive_count)) *
        static_cast<std::uint64_t>(pageSize);
    const double ratio = availBytes >= totalMem
                             ? 1.0
                             : static_cast<double>(availBytes) / static_cast<double>(totalMem);
    const double usedPercent = (1.0 - ratio) * 100.0;
    if (usedPercent >= 90.0) level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_CRITICAL;
    else if (usedPercent >= 75.0) level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_MODERATE;
    formatCanonicalRatio(ratio, availRatioField, sizeof(availRatioField));
    std::snprintf(sysAvailField, sizeof(sysAvailField), "\"%llu\"",
                  static_cast<unsigned long long>(availBytes));
  }

  char rssField[48] = "null";
  if (hasTask) {
    std::snprintf(rssField, sizeof(rssField), "\"%llu\"",
                  static_cast<unsigned long long>(taskInfo.resident_size));
  }

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"availableRatio\":%s,\"level\":%d,\"processResidentBytes\":%s,\"systemAvailableBytes\":%s}",
      availRatioField,
      static_cast<int>(level),
      rssField,
      sysAvailField);
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  return copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
#else
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_launch_info_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__APPLE__) && defined(__MACH__)
  static const std::uint64_t kStartUnix = realtimeNowMs();
  char entryName[80]{};
  sanitizeProgName(::getprogname(), entryName, sizeof(entryName));

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"coldStart\":true,\"launchKind\":%d,\"sanitizedEntryName\":\"%s\",\"startedAtUnixMs\":\"%llu\"}",
      static_cast<int>(OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_NORMAL),
      entryName,
      static_cast<unsigned long long>(kStartUnix));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  return copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
#else
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::app_lifecycle

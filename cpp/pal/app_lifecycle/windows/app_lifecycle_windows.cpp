// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// Windows 平台应用生命周期、真实内存压力与脱敏启动信息 PAL 实现（零未授权 STL、零异常）。
#include "../app_lifecycle_pal.hpp"
#include "../../../c_api/ofsn_app_lifecycle.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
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

#if defined(_WIN32)

struct WindowProbeCtx final {
  DWORD pid = 0;
  bool hasVisibleWindow = false;
};

BOOL CALLBACK enumWindowsForPid(HWND hwnd, LPARAM lparam) noexcept {
  auto* ctx = reinterpret_cast<WindowProbeCtx*>(lparam);
  if (ctx == nullptr) return FALSE;
  DWORD wpid = 0;
  GetWindowThreadProcessId(hwnd, &wpid);
  if (wpid == ctx->pid && IsWindowVisible(hwnd) != FALSE) {
    ctx->hasVisibleWindow = true;
    return FALSE;
  }
  return TRUE;
}

struct ProcessMemoryCountersLite final {
  DWORD cb;
  DWORD PageFaultCount;
  SIZE_T PeakWorkingSetSize;
  SIZE_T WorkingSetSize;
  SIZE_T QuotaPeakPagedPoolUsage;
  SIZE_T QuotaPagedPoolUsage;
  SIZE_T QuotaPeakNonPagedPoolUsage;
  SIZE_T QuotaNonPagedPoolUsage;
  SIZE_T PagefileUsage;
  SIZE_T PeakPagefileUsage;
};

using GetProcessMemoryInfoFn = BOOL(WINAPI*)(HANDLE, ProcessMemoryCountersLite*, DWORD);

bool queryProcessResidentBytes(std::uint64_t* outBytes) noexcept {
  if (outBytes == nullptr) return false;
  static GetProcessMemoryInfoFn fn = []() noexcept -> GetProcessMemoryInfoFn {
    HMODULE k32 = GetModuleHandleW(L"kernel32.dll");
    if (k32 != nullptr) {
      auto p = reinterpret_cast<GetProcessMemoryInfoFn>(
          GetProcAddress(k32, "K32GetProcessMemoryInfo"));
      if (p != nullptr) return p;
    }
    HMODULE psapi = LoadLibraryExW(L"psapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (psapi != nullptr) {
      return reinterpret_cast<GetProcessMemoryInfoFn>(
          GetProcAddress(psapi, "GetProcessMemoryInfo"));
    }
    return nullptr;
  }();
  if (fn == nullptr) return false;
  ProcessMemoryCountersLite pmc{};
  pmc.cb = sizeof(pmc);
  if (fn(GetCurrentProcess(), &pmc, sizeof(pmc)) == FALSE) return false;
  *outBytes = static_cast<std::uint64_t>(pmc.WorkingSetSize);
  return true;
}

std::uint64_t currentUnixMs() noexcept {
  FILETIME ft{};
  GetSystemTimeAsFileTime(&ft);
  const std::uint64_t raw =
      (static_cast<std::uint64_t>(ft.dwHighDateTime) << 32U) |
      static_cast<std::uint64_t>(ft.dwLowDateTime);
  // FILETIME 纪元 1601-01-01 到 Unix 纪元 1970-01-01 的 100ns 偏移量。
  constexpr std::uint64_t kEpochDiff100Ns = 116444736000000000ULL;
  if (raw <= kEpochDiff100Ns) return 0ULL;
  return (raw - kEpochDiff100Ns) / 10000ULL;
}

std::uint64_t cachedStartTickMs() noexcept {
  static const std::uint64_t kStartTick = static_cast<std::uint64_t>(GetTickCount64());
  return kStartTick;
}

std::uint64_t cachedStartUnixMs() noexcept {
  static const std::uint64_t kStartUnix = currentUnixMs();
  return kStartUnix;
}

void extractSanitizedEntryName(char* out, std::size_t cap) noexcept {
  wchar_t pathBuf[512]{};
  const DWORD len = GetModuleFileNameW(nullptr, pathBuf, static_cast<DWORD>(511));
  if (len == 0 || len >= 511) {
    std::snprintf(out, cap, "app");
    return;
  }
  pathBuf[len] = L'\0';
  const wchar_t* base = pathBuf;
  for (DWORD i = 0; i < len; ++i) {
    if (pathBuf[i] == L'\\' || pathBuf[i] == L'/') {
      base = pathBuf + i + 1U;
    }
  }
  std::size_t outLen = 0U;
  for (const wchar_t* p = base; *p != L'\0' && outLen + 1U < cap && outLen < 64U; ++p) {
    const wchar_t wc = *p;
    if ((wc >= L'a' && wc <= L'z') || (wc >= L'A' && wc <= L'Z') ||
        (wc >= L'0' && wc <= L'9') || wc == L'.' || wc == L'-' || wc == L'_') {
      out[outLen++] = static_cast<char>(wc);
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
#if defined(_WIN32)
  const DWORD curPid = GetCurrentProcessId();
  HWND fgHwnd = GetForegroundWindow();
  DWORD fgPid = 0;
  if (fgHwnd != nullptr) {
    GetWindowThreadProcessId(fgHwnd, &fgPid);
  }
  bool foreground = (fgHwnd != nullptr && fgPid == curPid);
  std::int32_t phase = OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE;
  if (!foreground) {
    WindowProbeCtx probe{curPid, false};
    EnumWindows(enumWindowsForPid, reinterpret_cast<LPARAM>(&probe));
    // 无窗口命令行进程诚实标记 ACTIVE + foreground=false；有可见顶层窗口但不在前台记 BACKGROUND。
    if (probe.hasVisibleWindow) {
      phase = OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_BACKGROUND;
    }
  }

  static std::atomic<std::uint64_t> epoch{1ULL};
  static std::atomic<int> lastObserved{-1};
  const int encodedState = (phase << 1) | (foreground ? 1 : 0);
  int prev = lastObserved.load(std::memory_order_relaxed);
  if (prev == -1) {
    lastObserved.compare_exchange_strong(prev, encodedState, std::memory_order_acq_rel);
  } else if (prev != encodedState) {
    if (lastObserved.compare_exchange_strong(prev, encodedState, std::memory_order_acq_rel)) {
      epoch.fetch_add(1ULL, std::memory_order_acq_rel);
    }
  }

  const std::uint64_t nowTick = static_cast<std::uint64_t>(GetTickCount64());
  const std::uint64_t startTick = cachedStartTickMs();
  const std::uint64_t uptimeMs = nowTick >= startTick ? (nowTick - startTick) : 0ULL;
  const std::uint64_t curEpoch = epoch.load(std::memory_order_acquire);

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"foreground\":%s,\"phase\":%d,\"transitionEpoch\":\"%llu\",\"uptimeMs\":\"%llu\"}",
      foreground ? "true" : "false",
      static_cast<int>(phase),
      static_cast<unsigned long long>(curEpoch),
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
#if defined(_WIN32)
  MEMORYSTATUSEX mem{};
  mem.dwLength = sizeof(mem);
  if (GlobalMemoryStatusEx(&mem) == FALSE || mem.ullTotalPhys == 0ULL) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  const double availRatio =
      static_cast<double>(mem.ullAvailPhys) / static_cast<double>(mem.ullTotalPhys);
  const double usedPercent = (1.0 - availRatio) * 100.0;
  std::int32_t level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_NORMAL;
  if (usedPercent >= 90.0) {
    level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_CRITICAL;
  } else if (usedPercent >= 75.0) {
    level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_MODERATE;
  }

  std::uint64_t residentBytes = 0ULL;
  const bool hasResident = queryProcessResidentBytes(&residentBytes);
  char residentField[48]{};
  if (hasResident) {
    std::snprintf(residentField, sizeof(residentField), "\"%llu\"",
                  static_cast<unsigned long long>(residentBytes));
  } else {
    std::snprintf(residentField, sizeof(residentField), "null");
  }
  char ratioField[32]{};
  formatCanonicalRatio(availRatio, ratioField, sizeof(ratioField));

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"availableRatio\":%s,\"level\":%d,\"processResidentBytes\":%s,\"systemAvailableBytes\":\"%llu\"}",
      ratioField,
      static_cast<int>(level),
      residentField,
      static_cast<unsigned long long>(mem.ullAvailPhys));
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
#if defined(_WIN32)
  char entryName[80]{};
  extractSanitizedEntryName(entryName, sizeof(entryName));
  const std::uint64_t startedAt = cachedStartUnixMs();

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"coldStart\":true,\"launchKind\":%d,\"sanitizedEntryName\":\"%s\",\"startedAtUnixMs\":\"%llu\"}",
      static_cast<int>(OFSN_APP_LIFECYCLE_APP_LAUNCH_KIND_NORMAL),
      entryName,
      static_cast<unsigned long long>(startedAt));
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

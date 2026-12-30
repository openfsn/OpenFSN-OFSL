// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// WASM 平台应用生命周期真实探测（document.visibilityState/hasFocus 与 performance.memory 堆压力，零未授权 STL、零异常）。
#include "../app_lifecycle_pal.hpp"
#include "../../../c_api/ofsn_app_lifecycle.h"

#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>

// 读取浏览器页面可见性与焦点状态：bit 0..3 = AppLifecyclePhase，bit 4 = foreground。
EM_JS(int, ofsl_wasm_probe_lifecycle_state_bits, (), {
  const PHASE_ACTIVE = 1;
  const PHASE_INACTIVE = 2;
  const PHASE_BACKGROUND = 3;
  try {
    if (typeof globalThis === "undefined" || !globalThis.document) {
      return PHASE_ACTIVE | 16;
    }
    const doc = globalThis.document;
    const vis = typeof doc.visibilityState === "string" ? doc.visibilityState : "";
    const hasFocusFn = typeof doc.hasFocus === "function";
    const focused = hasFocusFn ? Boolean(doc.hasFocus()) : true;
    if (vis === "hidden") {
      return PHASE_BACKGROUND;
    }
    if (vis === "visible") {
      return (focused ? PHASE_ACTIVE : PHASE_INACTIVE) | 16;
    }
    if (hasFocusFn) {
      return focused ? (PHASE_ACTIVE | 16) : PHASE_INACTIVE;
    }
    return PHASE_ACTIVE | 16;
  } catch (_) {
    return PHASE_ACTIVE | 16;
  }
});

// 读取浏览器可选的 performance.memory 堆使用量与上限（单位字节）；不可用返回 0。
EM_JS(int, ofsl_wasm_probe_js_heap_memory, (double* outUsedBytes, double* outLimitBytes), {
  try {
    if (typeof globalThis === "undefined" || !globalThis.performance) return 0;
    const mem = globalThis.performance.memory;
    if (!mem || typeof mem.jsHeapSizeLimit !== "number" || typeof mem.usedJSHeapSize !== "number") {
      return 0;
    }
    const limit = mem.jsHeapSizeLimit;
    const used = mem.usedJSHeapSize;
    if (!(limit > 0) || !(used >= 0)) return 0;
    HEAPF64[outUsedBytes >> 3] = used <= limit ? used : limit;
    HEAPF64[outLimitBytes >> 3] = limit;
    return 1;
  } catch (_) {
    return 0;
  }
});

// 读取脱敏后的浏览器入口名（仅取 location.pathname 末段安全 ASCII 字符，严禁泄露 query/hash/路径）。
EM_JS(int, ofsl_wasm_read_sanitized_entry_name, (char* outBuf, int outCap), {
  try {
    if (typeof globalThis === "undefined" || !globalThis.location) return 0;
    const rawPath = globalThis.location.pathname;
    if (typeof rawPath !== "string" || rawPath.length === 0) return 0;
    const parts = rawPath.split("/").filter((seg) => seg.length > 0);
    const tail = parts.length > 0 ? parts[parts.length - 1] : "";
    if (!tail) return 0;
    let written = 0;
    const maxLen = Math.min(outCap - 1, 64);
    for (let i = 0; i < tail.length && written < maxLen; ++i) {
      const code = tail.charCodeAt(i);
      const ok = (code >= 0x61 && code <= 0x7A) ||
                 (code >= 0x41 && code <= 0x5A) ||
                 (code >= 0x30 && code <= 0x39) ||
                 code === 0x2E || code === 0x2D || code === 0x5F;
      if (ok) {
        HEAPU8[outBuf + written] = code;
        written += 1;
      }
    }
    if (written > 0) HEAPU8[outBuf + written] = 0;
    return written;
  } catch (_) {
    return 0;
  }
});
#endif

namespace ofsl::pal::app_lifecycle {
namespace {

#if defined(__EMSCRIPTEN__)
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
#endif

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

std::uint64_t steadyNowMs() noexcept {
  const auto now = std::chrono::steady_clock::now().time_since_epoch();
  return static_cast<std::uint64_t>(
      std::chrono::duration_cast<std::chrono::milliseconds>(now).count());
}

std::uint64_t wallNowMs() noexcept {
  const auto now = std::chrono::system_clock::now().time_since_epoch();
  const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now).count();
  return ms > 0 ? static_cast<std::uint64_t>(ms) : 0ULL;
}

}  // namespace

ofsn_status_t query_state_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  static const std::uint64_t kStartMs = steadyNowMs();
  static std::atomic<std::uint64_t> epoch{1ULL};
  static std::atomic<int> lastObserved{-1};

  bool foreground = true;
  std::int32_t phase = OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE;
#if defined(__EMSCRIPTEN__)
  const int packed = ofsl_wasm_probe_lifecycle_state_bits();
  const int rawPhase = packed & 0xF;
  if (rawPhase >= OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE &&
      rawPhase <= OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_TERMINATING) {
    phase = static_cast<std::int32_t>(rawPhase);
  }
  foreground = (packed & 16) != 0;
#endif

  const int encodedState = (static_cast<int>(phase) << 1) | (foreground ? 1 : 0);
  int prev = lastObserved.load(std::memory_order_relaxed);
  if (prev == -1) {
    lastObserved.compare_exchange_strong(prev, encodedState, std::memory_order_acq_rel);
  } else if (prev != encodedState) {
    if (lastObserved.compare_exchange_strong(prev, encodedState, std::memory_order_acq_rel)) {
      epoch.fetch_add(1ULL, std::memory_order_acq_rel);
    }
  }

  const std::uint64_t nowMs = steadyNowMs();
  const std::uint64_t uptimeMs = nowMs >= kStartMs ? (nowMs - kStartMs) : 0ULL;

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"foreground\":%s,\"phase\":%d,\"transitionEpoch\":\"%llu\",\"uptimeMs\":\"%llu\"}",
      foreground ? "true" : "false",
      static_cast<int>(phase),
      static_cast<unsigned long long>(epoch.load(std::memory_order_acquire)),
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
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }

  std::int32_t level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_NORMAL;
  char ratioField[32] = "null";
  char residentField[48] = "null";
  char availField[48] = "null";

#if defined(__EMSCRIPTEN__)
  double usedBytes = 0.0;
  double limitBytes = 0.0;
  if (ofsl_wasm_probe_js_heap_memory(&usedBytes, &limitBytes) != 0 && limitBytes > 0.0) {
    const double clampedUsed = usedBytes < 0.0 ? 0.0 : (usedBytes > limitBytes ? limitBytes : usedBytes);
    const double availBytes = limitBytes - clampedUsed;
    const double availRatio = availBytes / limitBytes;
    const double usedPercent = (1.0 - availRatio) * 100.0;
    if (usedPercent >= 90.0) {
      level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_CRITICAL;
    } else if (usedPercent >= 75.0) {
      level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_MODERATE;
    }
    formatCanonicalRatio(availRatio, ratioField, sizeof(ratioField));
    std::snprintf(residentField, sizeof(residentField), "\"%llu\"",
                  static_cast<unsigned long long>(clampedUsed));
    std::snprintf(availField, sizeof(availField), "\"%llu\"",
                  static_cast<unsigned long long>(availBytes));
  }
#endif

  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"availableRatio\":%s,\"level\":%d,\"processResidentBytes\":%s,\"systemAvailableBytes\":%s}",
      ratioField,
      static_cast<int>(level),
      residentField,
      availField);
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  }
  return copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
}

ofsn_status_t query_launch_info_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  static const std::uint64_t kStartUnix = wallNowMs();
  char entryName[80] = "wasm-app";
#if defined(__EMSCRIPTEN__)
  char probedEntry[80]{};
  if (ofsl_wasm_read_sanitized_entry_name(probedEntry, static_cast<int>(sizeof(probedEntry))) > 0 &&
      probedEntry[0] != '\0') {
    std::snprintf(entryName, sizeof(entryName), "%s", probedEntry);
  }
#endif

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
}

}  // namespace ofsl::pal::app_lifecycle

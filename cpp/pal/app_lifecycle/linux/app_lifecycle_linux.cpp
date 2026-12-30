// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// Linux 平台应用生命周期、/proc/meminfo 内存压力与 /proc/self/comm 脱敏启动信息 PAL 实现（零未授权 STL、零异常）。
#include "../app_lifecycle_pal.hpp"
#include "../../../c_api/ofsn_app_lifecycle.h"

#include <atomic>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>

#if defined(__linux__)
#include <fcntl.h>
#include <sys/stat.h>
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

#if defined(__linux__)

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

std::uint64_t cachedStartMonoMs() noexcept {
  static const std::uint64_t kStart = monotonicNowMs();
  return kStart;
}

std::uint64_t cachedStartUnixMs() noexcept {
  static const std::uint64_t kStart = realtimeNowMs();
  return kStart;
}

bool readProcRegularFile(const char* path, char* out, std::size_t cap, std::size_t* outLen) noexcept {
  if (path == nullptr || out == nullptr || cap < 2U || outLen == nullptr) return false;
  out[0] = '\0';
  *outLen = 0U;
  const int fd = ::open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return false;
  struct stat st{};
  if (::fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
    ::close(fd);
    return false;
  }
  std::size_t total = 0U;
  while (total + 1U < cap) {
    const ssize_t r = ::read(fd, out + total, (cap - 1U) - total);
    if (r > 0) {
      total += static_cast<std::size_t>(r);
    } else if (r == 0) {
      break;
    } else if (errno == EINTR) {
      continue;
    } else {
      ::close(fd);
      out[0] = '\0';
      *outLen = 0U;
      return false;
    }
  }
  ::close(fd);
  out[total] = '\0';
  *outLen = total;
  return true;
}

std::int32_t readProcSelfStatePhase() noexcept {
  char buf[512]{};
  std::size_t n = 0U;
  if (!readProcRegularFile("/proc/self/stat", buf, sizeof(buf), &n) || n == 0U) {
    return OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE;
  }
  const char* rparen = std::strrchr(buf, ')');
  if (rparen == nullptr || rparen[1] != ' ' || rparen[2] == '\0') {
    return OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE;
  }
  const char stateChar = rparen[2];
  if (stateChar == 'T' || stateChar == 't') {
    return OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_SUSPENDED;
  }
  if (stateChar == 'Z' || stateChar == 'X' || stateChar == 'x') {
    return OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_TERMINATING;
  }
  return OFSN_APP_LIFECYCLE_APP_LIFECYCLE_PHASE_ACTIVE;
}

bool parseKbLine(const char* line, const char* prefix, std::uint64_t* outKb) noexcept {
  const std::size_t plen = std::strlen(prefix);
  if (std::strncmp(line, prefix, plen) != 0) return false;
  const char* p = line + plen;
  while (*p == ' ' || *p == '\t') ++p;
  char* endPtr = nullptr;
  const unsigned long long val = std::strtoull(p, &endPtr, 10);
  if (endPtr == p) return false;
  *outKb = static_cast<std::uint64_t>(val);
  return true;
}

bool readProcMeminfo(
    std::uint64_t* outTotalKb,
    std::uint64_t* outAvailKb,
    bool* outHasTotal,
    bool* outHasAvail) noexcept {
  *outTotalKb = 0ULL;
  *outAvailKb = 0ULL;
  *outHasTotal = false;
  *outHasAvail = false;
  const int fd = ::open("/proc/meminfo", O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return false;
  struct stat st{};
  if (::fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
    ::close(fd);
    return false;
  }
  char chunk[1024]{};
  char line[256]{};
  std::size_t lineLen = 0U;
  bool lineOverflow = false;
  const auto processLine = [&]() noexcept {
    if (!lineOverflow && lineLen > 0U) {
      line[lineLen] = '\0';
      if (!*outHasTotal && parseKbLine(line, "MemTotal:", outTotalKb)) *outHasTotal = true;
      else if (!*outHasAvail && parseKbLine(line, "MemAvailable:", outAvailKb)) *outHasAvail = true;
    }
    lineLen = 0U;
    lineOverflow = false;
  };
  for (;;) {
    const ssize_t r = ::read(fd, chunk, sizeof(chunk));
    if (r > 0) {
      for (ssize_t i = 0; i < r; ++i) {
        if (chunk[i] == '\n') {
          processLine();
          if (*outHasTotal && *outHasAvail) {
            ::close(fd);
            return true;
          }
        } else if (!lineOverflow) {
          if (lineLen + 1U < sizeof(line)) {
            line[lineLen++] = chunk[i];
          } else {
            lineOverflow = true;
          }
        }
      }
    } else if (r == 0) {
      processLine();
      break;
    } else if (errno == EINTR) {
      continue;
    } else {
      ::close(fd);
      return false;
    }
  }
  ::close(fd);
  return true;
}

bool readProcessRssBytes(std::uint64_t* outBytes) noexcept {
  char buf[128]{};
  std::size_t n = 0U;
  if (!readProcRegularFile("/proc/self/statm", buf, sizeof(buf), &n) || n == 0U) {
    return false;
  }
  unsigned long long totalPages = 0ULL;
  unsigned long long rssPages = 0ULL;
  const int scanned = std::sscanf(buf, "%llu %llu", &totalPages, &rssPages);
  if (scanned != 2) return false;
  const long pageSize = ::sysconf(_SC_PAGESIZE);
  if (pageSize <= 0) return false;
  *outBytes = static_cast<std::uint64_t>(rssPages) * static_cast<std::uint64_t>(pageSize);
  return true;
}

void readSanitizedComm(char* out, std::size_t cap) noexcept {
  char raw[128]{};
  std::size_t n = 0U;
  if (!readProcRegularFile("/proc/self/comm", raw, sizeof(raw), &n)) {
    std::snprintf(out, cap, "app");
    return;
  }
  std::size_t outLen = 0U;
  for (std::size_t i = 0U; i < n && outLen + 1U < cap && outLen < 64U; ++i) {
    const char c = raw[i];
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
#if defined(__linux__)
  const std::int32_t phase = readProcSelfStatePhase();
  bool foreground = false;
  if (::isatty(STDIN_FILENO) != 0) {
    const pid_t fgPgrp = ::tcgetpgrp(STDIN_FILENO);
    foreground = (fgPgrp > 0 && fgPgrp == ::getpgrp());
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

  const std::uint64_t nowMs = monotonicNowMs();
  const std::uint64_t startMs = cachedStartMonoMs();
  const std::uint64_t uptimeMs = nowMs >= startMs ? (nowMs - startMs) : 0ULL;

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
#if defined(__linux__)
  std::uint64_t totalKb = 0ULL;
  std::uint64_t availKb = 0ULL;
  bool hasTotal = false;
  bool hasAvail = false;
  if (!readProcMeminfo(&totalKb, &availKb, &hasTotal, &hasAvail)) {
    return OFSN_APP_LIFECYCLE_ERR_LIFECYCLE_UNAVAILABLE;
  }
  if (!hasTotal || totalKb == 0ULL) return OFSN_APP_LIFECYCLE_ERR_QUERY_FAILED;
  if (!hasAvail) availKb = totalKb / 2ULL;

  const double availRatio = static_cast<double>(availKb) / static_cast<double>(totalKb);
  const double usedPercent = (1.0 - availRatio) * 100.0;
  std::int32_t level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_NORMAL;
  if (usedPercent >= 90.0) {
    level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_CRITICAL;
  } else if (usedPercent >= 75.0) {
    level = OFSN_APP_LIFECYCLE_MEMORY_PRESSURE_LEVEL_MODERATE;
  }

  std::uint64_t rssBytes = 0ULL;
  char rssField[48]{};
  if (readProcessRssBytes(&rssBytes)) {
    std::snprintf(rssField, sizeof(rssField), "\"%llu\"", static_cast<unsigned long long>(rssBytes));
  } else {
    std::snprintf(rssField, sizeof(rssField), "null");
  }
  char ratioField[32]{};
  formatCanonicalRatio(availRatio, ratioField, sizeof(ratioField));

  const std::uint64_t sysAvailBytes = availKb * 1024ULL;
  char json[256]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"availableRatio\":%s,\"level\":%d,\"processResidentBytes\":%s,\"systemAvailableBytes\":\"%llu\"}",
      ratioField,
      static_cast<int>(level),
      rssField,
      static_cast<unsigned long long>(sysAvailBytes));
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
#if defined(__linux__)
  char entryName[80]{};
  readSanitizedComm(entryName, sizeof(entryName));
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

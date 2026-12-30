// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Linux 进程信息 PAL 实现：procfs 采集 PID、可执行名、工作目录末段、cmdline 与运行时长。

#include "../process_info_provider.hpp"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <new>
#include <string>

#if defined(__linux__)
#include <fcntl.h>
#include <sys/types.h>
#include <unistd.h>
#endif

namespace ofsl::platform::pal {
namespace {

using std::int32_t;
using std::size_t;
using std::uint64_t;

#if defined(__linux__)

void copySafeSegment(const char* src, size_t srcLen, char* dst, size_t dstCap, size_t* outLen) noexcept {
  if (dst == nullptr || dstCap == 0 || outLen == nullptr) return;
  size_t w = 0;
  for (size_t i = 0; i < srcLen && w + 1 < dstCap; ++i) {
    const auto c = static_cast<unsigned char>(src[i]);
    if (c >= 0x20u && c != 0x7fu) dst[w++] = static_cast<char>(c);
  }
  dst[w] = '\0';
  *outLen = w;
}

bool readFileBounded(const char* path, char* buf, size_t cap, size_t* outLen) noexcept {
  *outLen = 0;
  const int fd = ::open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  size_t total = 0;
  while (total < cap) {
    const ssize_t n = ::read(fd, buf + total, cap - total);
    if (n > 0) total += static_cast<size_t>(n);
    else if (n == 0) break;
    else if (errno != EINTR) { ::close(fd); return false; }
  }
  ::close(fd);
  *outLen = total;
  return true;
}

bool parseU64(const char* s, size_t len, uint64_t* outVal) noexcept {
  if (s == nullptr || len == 0 || outVal == nullptr) return false;
  uint64_t v = 0;
  for (size_t i = 0; i < len; ++i) {
    const auto c = static_cast<unsigned char>(s[i]);
    if (c < '0' || c > '9') return false;
    const uint64_t d = static_cast<uint64_t>(c - '0');
    if (v > (UINT64_MAX - d) / 10u) return false;
    v = v * 10u + d;
  }
  *outVal = v;
  return true;
}

bool computeProcessUptimeMs(uint64_t* outUptimeMs) noexcept {
  *outUptimeMs = 0;
  char statBuf[4096]{};
  size_t statLen = 0;
  if (!readFileBounded("/proc/self/stat", statBuf, sizeof(statBuf) - 1, &statLen) || statLen == 0) return false;
  statBuf[statLen] = '\0';
  const char* rparen = std::strrchr(statBuf, ')');
  if (rparen == nullptr) return false;
  const char* p = rparen + 1;
  // /proc/self/stat 在 ')' 后第 20 个空白分隔字段（索引 19）为进程启动滴答数 starttime。
  uint64_t startTicks = 0;
  bool found = false;
  for (int idx = 0; *p != '\0'; ++idx) {
    while (*p == ' ' || *p == '\t' || *p == '\n') ++p;
    if (*p == '\0') break;
    const char* tok = p;
    while (*p != '\0' && *p != ' ' && *p != '\t' && *p != '\n') ++p;
    if (idx == 19) { found = parseU64(tok, static_cast<size_t>(p - tok), &startTicks); break; }
  }
  if (!found) return false;
  const long clkTck = ::sysconf(_SC_CLK_TCK);
  if (clkTck <= 0) return false;
  uint64_t bootMs = 0;
  struct timespec ts{};
  if (::clock_gettime(CLOCK_BOOTTIME, &ts) == 0 && ts.tv_sec >= 0) {
    bootMs = static_cast<uint64_t>(ts.tv_sec) * 1000u + static_cast<uint64_t>(ts.tv_nsec) / 1000000u;
  } else {
    char up[128]{};
    size_t upLen = 0;
    if (!readFileBounded("/proc/uptime", up, sizeof(up) - 1, &upLen) || upLen == 0) return false;
    char* dot = nullptr;
    const uint64_t sec = std::strtoull(up, &dot, 10);
    if (dot == up) return false;
    uint64_t fracMs = 0;
    if (*dot == '.') {
      ++dot;
      for (uint64_t sc = 100u; *dot >= '0' && *dot <= '9'; ++dot) {
        if (sc > 0) { fracMs += static_cast<uint64_t>(*dot - '0') * sc; sc /= 10u; }
      }
    }
    bootMs = sec * 1000u + fracMs;
  }
  const auto hz = static_cast<uint64_t>(clkTck);
  const uint64_t startMs = (startTicks / hz) * 1000u + ((startTicks % hz) * 1000u) / hz;
  *outUptimeMs = (bootMs >= startMs) ? (bootMs - startMs) : 0u;
  return true;
}

#endif  // defined(__linux__)

}  // namespace

ofsn_status_t queryPlatformProcessInfo(RawProcessInfo* outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfo = RawProcessInfo{};
  outInfo->source = static_cast<int32_t>(CapabilitySource::LINUX);
#if defined(__linux__)
  try {
    const pid_t pid = ::getpid();
    if (pid > 0) { outInfo->hasProcessId = true; outInfo->processId = static_cast<uint64_t>(pid); }
    char exeBuf[4096]{};
    const ssize_t exeLen = ::readlink("/proc/self/exe", exeBuf, sizeof(exeBuf) - 1);
    if (exeLen > 0) {
      exeBuf[exeLen] = '\0';
      const char* base = std::strrchr(exeBuf, '/');
      const char* nameStart = (base != nullptr) ? (base + 1) : exeBuf;
      copySafeSegment(nameStart, std::strlen(nameStart), outInfo->executableName,
          sizeof(outInfo->executableName), &outInfo->executableNameLen);
    }
    char cwdBuf[4096]{};
    if (::getcwd(cwdBuf, sizeof(cwdBuf)) != nullptr) {
      size_t cwdLen = std::strlen(cwdBuf);
      while (cwdLen > 1 && cwdBuf[cwdLen - 1] == '/') cwdBuf[--cwdLen] = '\0';
      const char* dirName = cwdBuf;
      if (cwdLen > 1) {
        const char* lastSlash = std::strrchr(cwdBuf, '/');
        if (lastSlash != nullptr && lastSlash[1] != '\0') dirName = lastSlash + 1;
      }
      copySafeSegment(dirName, std::strlen(dirName), outInfo->workingDirName,
          sizeof(outInfo->workingDirName), &outInfo->workingDirNameLen);
    }
    std::string cmdline(16384u, '\0');
    size_t cmdLen = 0;
    if (readFileBounded("/proc/self/cmdline", cmdline.data(), cmdline.size(), &cmdLen) && cmdLen > 0) {
      size_t idx = 0;
      while (idx < cmdLen && cmdline[idx] != '\0') ++idx;  // 忽略 argv[0]
      if (idx < cmdLen && cmdline[idx] == '\0') ++idx;
      while (idx < cmdLen) {
        const size_t start = idx;
        while (idx < cmdLen && cmdline[idx] != '\0') ++idx;
        const size_t argLen = idx - start;
        if (idx < cmdLen && cmdline[idx] == '\0') ++idx;
        if (argLen == 0) continue;
        if (outInfo->rawArgsTotalBytes + argLen + 1u > sizeof(outInfo->rawArgsBuf)) break;
        std::memcpy(outInfo->rawArgsBuf + outInfo->rawArgsTotalBytes, cmdline.data() + start, argLen);
        outInfo->rawArgsBuf[outInfo->rawArgsTotalBytes + argLen] = '\0';
        outInfo->rawArgsTotalBytes += argLen + 1u;
        outInfo->rawArgCount += 1u;
      }
    }
    uint64_t uptimeMs = 0;
    if (computeProcessUptimeMs(&uptimeMs)) { outInfo->hasUptimeMs = true; outInfo->uptimeMs = uptimeMs; }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

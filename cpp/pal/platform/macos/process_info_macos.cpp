// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// macOS 进程信息 PAL 实现：dyld 可执行路径、getcwd、_NSGetArgv 与 sysctl 启动时间。

#include "../process_info_provider.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>
#include <string>

#if defined(__APPLE__) && defined(__MACH__)
#include <crt_externs.h>
#include <mach-o/dyld.h>
#include <sys/sysctl.h>
#include <sys/time.h>
#include <sys/types.h>
#include <unistd.h>
#endif

namespace ofsl::platform::pal {
namespace {

#if defined(__APPLE__) && defined(__MACH__)

void copySafeSegment(
    const char* src, std::size_t srcLen, char* dst, std::size_t dstCap, std::size_t* outLen) noexcept {
  if (dst == nullptr || dstCap == 0 || outLen == nullptr) return;
  std::size_t written = 0;
  for (std::size_t i = 0; i < srcLen && written + 1 < dstCap; ++i) {
    const unsigned char c = static_cast<unsigned char>(src[i]);
    if (c < 0x20u || c == 0x7fu) continue;
    dst[written++] = static_cast<char>(c);
  }
  dst[written] = '\0';
  *outLen = written;
}

#endif

}  // namespace

ofsn_status_t queryPlatformProcessInfo(RawProcessInfo* outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfo = RawProcessInfo{};
  outInfo->source = static_cast<std::int32_t>(CapabilitySource::MACOS);
#if defined(__APPLE__) && defined(__MACH__)
  try {
    const pid_t pid = ::getpid();
    if (pid > 0) {
      outInfo->hasProcessId = true;
      outInfo->processId = static_cast<std::uint64_t>(pid);
    }
    std::uint32_t exeSize = 4096u;
    std::string exePath(exeSize, '\0');
    int exeRc = ::_NSGetExecutablePath(exePath.data(), &exeSize);
    if (exeRc != 0 && exeSize > 0u && exeSize <= 65536u) {
      exePath.assign(exeSize, '\0');
      exeRc = ::_NSGetExecutablePath(exePath.data(), &exeSize);
    }
    if (exeRc == 0) {
      const char* base = std::strrchr(exePath.c_str(), '/');
      const char* nameStart = (base != nullptr) ? (base + 1) : exePath.c_str();
      copySafeSegment(nameStart, std::strlen(nameStart), outInfo->executableName,
          sizeof(outInfo->executableName), &outInfo->executableNameLen);
    }
    char cwdBuf[4096]{};
    if (::getcwd(cwdBuf, sizeof(cwdBuf)) != nullptr) {
      std::size_t cwdLen = std::strlen(cwdBuf);
      while (cwdLen > 1 && cwdBuf[cwdLen - 1] == '/') cwdBuf[--cwdLen] = '\0';
      const char* dirName = cwdBuf;
      if (cwdLen > 1) {
        const char* lastSlash = std::strrchr(cwdBuf, '/');
        if (lastSlash != nullptr && lastSlash[1] != '\0') dirName = lastSlash + 1;
      }
      copySafeSegment(dirName, std::strlen(dirName), outInfo->workingDirName,
          sizeof(outInfo->workingDirName), &outInfo->workingDirNameLen);
    }
    int* argcPtr = ::_NSGetArgc();
    char*** argvPtr = ::_NSGetArgv();
    if (argcPtr != nullptr && argvPtr != nullptr && *argvPtr != nullptr) {
      const int argc = *argcPtr;
      char** argv = *argvPtr;
      for (int i = 1; i < argc; ++i) {
        if (argv[i] == nullptr) continue;
        const std::size_t argLen = std::strlen(argv[i]);
        if (argLen == 0) continue;
        if (outInfo->rawArgsTotalBytes + argLen + 1u > sizeof(outInfo->rawArgsBuf)) break;
        std::memcpy(outInfo->rawArgsBuf + outInfo->rawArgsTotalBytes, argv[i], argLen);
        outInfo->rawArgsBuf[outInfo->rawArgsTotalBytes + argLen] = '\0';
        outInfo->rawArgsTotalBytes += argLen + 1u;
        outInfo->rawArgCount += 1u;
      }
    }
    int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, pid};
    struct kinfo_proc kp{};
    std::size_t kpSize = sizeof(kp);
    struct timeval now{};
    if (::sysctl(mib, 4, &kp, &kpSize, nullptr, 0) == 0 && kpSize == sizeof(kp)
        && ::gettimeofday(&now, nullptr) == 0) {
      const struct timeval& st = kp.kp_proc.p_starttime;
      if (now.tv_sec > st.tv_sec || (now.tv_sec == st.tv_sec && now.tv_usec >= st.tv_usec)) {
        const std::int64_t diffUs =
            (static_cast<std::int64_t>(now.tv_sec) - static_cast<std::int64_t>(st.tv_sec)) * 1000000
            + (static_cast<std::int64_t>(now.tv_usec) - static_cast<std::int64_t>(st.tv_usec));
        outInfo->hasUptimeMs = true;
        outInfo->uptimeMs = static_cast<std::uint64_t>(diffUs / 1000);
      }
    }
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

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Windows 进程信息 PAL 实现：采集 PID、启动时长、可执行名、工作目录末段与命令行参数（供 Core 白名单过滤）。

#include "../process_info_provider.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <string>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#endif

namespace ofsl::platform::pal {
namespace {

#if defined(_WIN32)

bool wideToUtf8(const wchar_t* src, std::size_t len, std::string* out) {
  if (out == nullptr) return false;
  out->clear();
  if (len == 0) return true;
  if (src == nullptr || len > static_cast<std::size_t>((std::numeric_limits<int>::max)())) {
    return false;
  }
  const int needed = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, src, static_cast<int>(len), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return false;
  std::string utf8(static_cast<std::size_t>(needed), '\0');
  const int written = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, src, static_cast<int>(len),
      utf8.data(), needed, nullptr, nullptr);
  if (written != needed) return false;
  out->swap(utf8);
  return true;
}

void copyTruncatedUtf8(const std::string& src, char* dst, std::size_t dstCap, std::size_t* outLen) noexcept {
  if (dst == nullptr || dstCap == 0 || outLen == nullptr) return;
  const std::size_t maxCopy = dstCap - 1;
  const std::size_t n = src.size() <= maxCopy ? src.size() : maxCopy;
  if (n > 0) std::memcpy(dst, src.data(), n);
  dst[n] = '\0';
  *outLen = n;
}

std::string extractBasenameUtf8(const std::string& path) {
  const std::size_t pos = path.find_last_of("\\/");
  if (pos == std::string::npos) return path;
  return path.substr(pos + 1);
}

std::uint64_t fileTimeToUInt64(const FILETIME& ft) noexcept {
  ULARGE_INTEGER ui{};
  ui.LowPart = ft.dwLowDateTime;
  ui.HighPart = ft.dwHighDateTime;
  return ui.QuadPart;
}

#endif

}  // namespace

ofsn_status_t queryPlatformProcessInfo(RawProcessInfo* outInfo) noexcept {
  if (outInfo == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfo = RawProcessInfo{};
  outInfo->source = static_cast<std::int32_t>(CapabilitySource::WINDOWS);
#if defined(_WIN32)
  try {
    outInfo->processId = static_cast<std::uint64_t>(GetCurrentProcessId());
    outInfo->hasProcessId = true;

    FILETIME creationFt{};
    FILETIME exitFt{};
    FILETIME kernelFt{};
    FILETIME userFt{};
    FILETIME nowFt{};
    if (GetProcessTimes(GetCurrentProcess(), &creationFt, &exitFt, &kernelFt, &userFt) != FALSE) {
      GetSystemTimeAsFileTime(&nowFt);
      const std::uint64_t created = fileTimeToUInt64(creationFt);
      const std::uint64_t now = fileTimeToUInt64(nowFt);
      outInfo->uptimeMs = now >= created ? (now - created) / 10000ULL : 0ULL;
      outInfo->hasUptimeMs = true;
    }

    // 获取当前可执行文件路径并截取安全文件名。
    std::wstring exePath(1024, L'\0');
    for (;;) {
      const DWORD copied = GetModuleFileNameW(nullptr, exePath.data(), static_cast<DWORD>(exePath.size()));
      if (copied == 0) {
        exePath.clear();
        break;
      }
      if (copied < exePath.size()) {
        exePath.resize(copied);
        break;
      }
      if (exePath.size() >= 32768u) {
        exePath.clear();
        break;
      }
      exePath.resize(exePath.size() * 2u);
    }
    if (!exePath.empty()) {
      std::string exeUtf8;
      if (wideToUtf8(exePath.data(), exePath.size(), &exeUtf8)) {
        const std::string base = extractBasenameUtf8(exeUtf8);
        copyTruncatedUtf8(base, outInfo->executableName, sizeof(outInfo->executableName), &outInfo->executableNameLen);
      }
    }

    // 获取当前工作目录并截取末段目录名。
    const DWORD cwdNeed = GetCurrentDirectoryW(0, nullptr);
    if (cwdNeed > 0 && cwdNeed <= 32768u) {
      std::wstring cwdWide(cwdNeed, L'\0');
      const DWORD cwdLen = GetCurrentDirectoryW(cwdNeed, cwdWide.data());
      if (cwdLen > 0 && cwdLen < cwdNeed) {
        cwdWide.resize(cwdLen);
        while (cwdWide.size() > 3 && (cwdWide.back() == L'\\' || cwdWide.back() == L'/')) {
          cwdWide.pop_back();
        }
        std::string cwdUtf8;
        if (wideToUtf8(cwdWide.data(), cwdWide.size(), &cwdUtf8)) {
          const std::string dirBase = extractBasenameUtf8(cwdUtf8);
          copyTruncatedUtf8(
              dirBase.empty() ? cwdUtf8 : dirBase,
              outInfo->workingDirName,
              sizeof(outInfo->workingDirName),
              &outInfo->workingDirNameLen);
        }
      }
    }

    // 采集原始命令行参数（跳过 argv[0]），按 NUL 分隔写入缓冲区供 Core 白名单过滤。
    const LPWSTR cmdLine = GetCommandLineW();
    if (cmdLine != nullptr) {
      int argc = 0;
      LPWSTR* argv = CommandLineToArgvW(cmdLine, &argc);
      if (argv != nullptr) {
        struct LocalFreeGuard final {
          LPWSTR* ptr = nullptr;
          ~LocalFreeGuard() noexcept {
            if (ptr != nullptr) LocalFree(ptr);
          }
        } argvGuard{argv};

        for (int i = 1; i < argc; ++i) {
          if (argv[i] == nullptr) continue;
          std::string argUtf8;
          const std::size_t wlen = std::wcslen(argv[i]);
          if (!wideToUtf8(argv[i], wlen, &argUtf8)) continue;
          const std::size_t needed = argUtf8.size() + 1;
          if (outInfo->rawArgsTotalBytes + needed > sizeof(outInfo->rawArgsBuf)) {
            break;
          }
          if (!argUtf8.empty()) {
            std::memcpy(outInfo->rawArgsBuf + outInfo->rawArgsTotalBytes, argUtf8.data(), argUtf8.size());
          }
          outInfo->rawArgsBuf[outInfo->rawArgsTotalBytes + argUtf8.size()] = '\0';
          outInfo->rawArgsTotalBytes += needed;
          outInfo->rawArgCount += 1;
        }
      }
    }
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

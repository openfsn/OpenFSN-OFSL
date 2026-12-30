// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "ram_info_windows.hpp"

#include <windows.h>
#include <psapi.h>

#include <cstdint>
#include <limits>
#include <new>
#include <optional>
#include <utility>

// WHY：物理容量与 pagefile 分别来自系统安装容量和逐项页文件枚举，避免混用提交上限。

namespace ofsl::hardware::pal::windows {
namespace {

std::optional<std::uint64_t> kibibytesToBytes(const ULONGLONG kibibytes) noexcept {
  if (kibibytes > (std::numeric_limits<std::uint64_t>::max)() / 1024ULL) {
    return std::nullopt;
  }
  return static_cast<std::uint64_t>(kibibytes) * 1024ULL;
}

struct PageFileTotals final {
  std::uint64_t totalPages = 0;
  std::uint64_t inUsePages = 0;
  bool invalid = false;
};

bool checkedAdd(std::uint64_t& total, const std::uint64_t value) noexcept {
  if (value > (std::numeric_limits<std::uint64_t>::max)() - total) return false;
  total += value;
  return true;
}

BOOL CALLBACK collectPageFileTotals(
    LPVOID context,
    PENUM_PAGE_FILE_INFORMATION information,
    LPCWSTR) noexcept {
  if (context == nullptr || information == nullptr) return FALSE;
  auto& totals = *static_cast<PageFileTotals*>(context);
  const auto totalPages = static_cast<std::uint64_t>(information->TotalSize);
  const auto inUsePages = static_cast<std::uint64_t>(information->TotalInUse);
  if (inUsePages > totalPages
      || !checkedAdd(totals.totalPages, totalPages)
      || !checkedAdd(totals.inUsePages, inUsePages)) {
    totals.invalid = true;
    return FALSE;
  }
  return TRUE;
}

std::optional<std::uint64_t> pagesToBytes(
    const std::uint64_t pages, const std::uint32_t pageSize) noexcept {
  if (pageSize == 0 || pages > (std::numeric_limits<std::uint64_t>::max)() / pageSize) {
    return std::nullopt;
  }
  return pages * pageSize;
}

}  // namespace

ofsn_status_t WindowsRAMInfoProvider::collect(RAMInfoObservation* const out) const noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    MEMORYSTATUSEX status{};
    status.dwLength = sizeof(status);
    if (!GlobalMemoryStatusEx(&status)) return OFSN_ERR_INTERNAL;

    RAMInfoObservation result;
    ULONGLONG installedKilobytes = 0;
    if (GetPhysicallyInstalledSystemMemory(&installedKilobytes)) {
      result.data.installedBytes = kibibytesToBytes(installedKilobytes);
      if (!result.data.installedBytes.has_value()) result.invalidSource[0] = true;
    }
    result.data.usableBytes = static_cast<std::uint64_t>(status.ullTotalPhys);
    result.data.availableBytes = static_cast<std::uint64_t>(status.ullAvailPhys);

    PageFileTotals pageFiles;
    const auto enumerated = EnumPageFilesW(
        collectPageFileTotals, &pageFiles);
    if (!enumerated && !pageFiles.invalid) return OFSN_ERR_INTERNAL;

    SYSTEM_INFO systemInfo{};
    GetSystemInfo(&systemInfo);
    const auto pageSize = static_cast<std::uint32_t>(systemInfo.dwPageSize);
    if (pageFiles.invalid) {
      result.invalidSource[3] = true;
      result.invalidSource[4] = true;
    } else {
      const auto totalBytes = pagesToBytes(pageFiles.totalPages, pageSize);
      const auto freePages = pageFiles.inUsePages <= pageFiles.totalPages
          ? pageFiles.totalPages - pageFiles.inUsePages : 0;
      const auto freeBytes = pagesToBytes(freePages, pageSize);
      if (totalBytes.has_value()) result.data.swapTotalBytes = *totalBytes;
      else result.invalidSource[3] = true;
      if (freeBytes.has_value()) result.data.swapFreeBytes = *freeBytes;
      else result.invalidSource[4] = true;
    }
    *out = std::move(result);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

RAMInfoSource WindowsRAMInfoProvider::source() const noexcept {
  return RAMInfoSource::WINDOWS;
}

}  // namespace ofsl::hardware::pal::windows

namespace ofsl::hardware::pal {

RAMInfoProvider& defaultRAMInfoProvider() noexcept {
  static windows::WindowsRAMInfoProvider provider;
  return provider;
}

}  // namespace ofsl::hardware::pal

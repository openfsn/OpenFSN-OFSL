// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// Windows 受管应用基础目录只读 PAL：通过 SHGetKnownFolderPath 与 GetTempPathW 解析。

#include "../app_directory_provider.hpp"

#include <cstring>
#include <string>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <shlobj.h>
#endif

namespace ofsl::platform::pal {

ofsn_status_t resolvePlatformAppBaseDirectory(
    AppDirectoryKind kind,
    std::int32_t* outSource,
    char* outPath,
    std::size_t outCapacity,
    std::size_t* outPathLen,
    char* outSeparator) noexcept {
  if (outSource == nullptr || outPathLen == nullptr || outSeparator == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outSource = static_cast<std::int32_t>(CapabilitySource::WINDOWS);
  *outPathLen = 0;
  *outSeparator = '\\';
#if defined(_WIN32)
  try {
    std::wstring wideBase;
    if (kind == AppDirectoryKind::TEMP) {
      wchar_t buf[MAX_PATH + 2]{};
      const DWORD len = GetTempPathW(static_cast<DWORD>(MAX_PATH + 1), buf);
      if (len == 0 || len > MAX_PATH + 1) return OFSN_ERR_INTERNAL;
      wideBase.assign(buf, static_cast<std::size_t>(len));
    } else {
      KNOWNFOLDERID folderId{};
      switch (kind) {
        case AppDirectoryKind::CONFIG:
          folderId = FOLDERID_RoamingAppData;
          break;
        case AppDirectoryKind::DATA:
        case AppDirectoryKind::CACHE:
        case AppDirectoryKind::LOGS:
          folderId = FOLDERID_LocalAppData;
          break;
        case AppDirectoryKind::HOME:
          folderId = FOLDERID_Profile;
          break;
        case AppDirectoryKind::DESKTOP:
          folderId = FOLDERID_Desktop;
          break;
        case AppDirectoryKind::DOCUMENTS:
          folderId = FOLDERID_Documents;
          break;
        case AppDirectoryKind::DOWNLOADS:
          folderId = FOLDERID_Downloads;
          break;
        case AppDirectoryKind::PICTURES:
          folderId = FOLDERID_Pictures;
          break;
        case AppDirectoryKind::MUSIC:
          folderId = FOLDERID_Music;
          break;
        case AppDirectoryKind::VIDEOS:
          folderId = FOLDERID_Videos;
          break;
        default:
          return OFSN_ERR_INVALID_ARG;
      }
      struct CoTaskMemGuard final {
        PWSTR ptr = nullptr;
        ~CoTaskMemGuard() noexcept {
          if (ptr != nullptr) CoTaskMemFree(ptr);
        }
      } rawGuard{};
      const HRESULT hr = SHGetKnownFolderPath(folderId, KF_FLAG_DEFAULT, nullptr, &rawGuard.ptr);
      if (FAILED(hr) || rawGuard.ptr == nullptr) {
        return OFSN_ERR_INTERNAL;
      }
      wideBase.assign(rawGuard.ptr);
    }
    while (wideBase.size() > 3 && (wideBase.back() == L'\\' || wideBase.back() == L'/')) {
      wideBase.pop_back();
    }
    if (wideBase.empty()) return OFSN_ERR_INTERNAL;
    const int utf8Len = WideCharToMultiByte(
        CP_UTF8, WC_ERR_INVALID_CHARS, wideBase.data(), static_cast<int>(wideBase.size()),
        nullptr, 0, nullptr, nullptr);
    if (utf8Len <= 0) return OFSN_ERR_INTERNAL;
    const auto needed = static_cast<std::size_t>(utf8Len);
    *outPathLen = needed;
    if (outPath == nullptr || outCapacity < needed) return OFSN_ERR_BUFFER_TOO_SMALL;
    const int written = WideCharToMultiByte(
        CP_UTF8, WC_ERR_INVALID_CHARS, wideBase.data(), static_cast<int>(wideBase.size()),
        outPath, utf8Len, nullptr, nullptr);
    if (written != utf8Len) return OFSN_ERR_INTERNAL;
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  (void)kind;
  (void)outPath;
  (void)outCapacity;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::platform::pal

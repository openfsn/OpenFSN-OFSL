// @aiep ofsl-filesystem-plan-0006-v2-13-libuv-expansion#feature/plan0006-libuv-core-impl
// Windows PAL Phase 3 句柄锚定实现：消除 TOCTOU、拒绝根相对与 UNC 逃逸、安全枚举删树与目录监听。
#pragma once

#include "filesystem_windows_internal.hpp"
#include "filesystem_libuv_watcher.hpp"
#include "../../runtime/ofsn_random.h"

#if defined(_WIN32)

#include <aclapi.h>
#include <algorithm>
#include <cstring>

#if defined(_MSC_VER)
#pragma comment(lib, "advapi32.lib")
#endif

#include "filesystem_private_acl_windows.inc"

namespace ofsl::pal::filesystem::win_detail {
namespace {

struct SymlinkReparseData final {
  ULONG ReparseTag;
  USHORT ReparseDataLength;
  USHORT Reserved;
  USHORT SubstituteNameOffset;
  USHORT SubstituteNameLength;
  USHORT PrintNameOffset;
  USHORT PrintNameLength;
  ULONG Flags;
  WCHAR PathBuffer[1];
};

constexpr DWORD kMaxReparseBytes = 16384U;
constexpr ULONG kSymlinkFlagRelative = 1U;
constexpr unsigned kMaxSymlinkHops = 16U;
constexpr unsigned kMaxRecursiveDepth = 64U;

bool isAsciiAlpha(wchar_t c) noexcept {
  return (c >= L'A' && c <= L'Z') || (c >= L'a' && c <= L'z');
}

ofsn_status_t deleteByHandle(HANDLE handle) noexcept {
  FILE_DISPOSITION_INFO disp{};
  disp.DeleteFile = TRUE;
  if (!SetFileInformationByHandle(handle, FileDispositionInfo, &disp, sizeof(disp))) {
    return failure(GetLastError(), ErrorOperation::Open);
  }
  return OFSN_OK;
}

ofsn_status_t finalPathOfHandle(HANDLE handle, std::wstring* outPath) noexcept {
  try {
    std::wstring buffer(32768U, L'\0');
    const DWORD length = GetFinalPathNameByHandleW(handle, buffer.data(),
        static_cast<DWORD>(buffer.size()), FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (!length) return failure(GetLastError(), ErrorOperation::Fstat);
    if (length >= buffer.size()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    buffer.resize(length);
    *outPath = std::move(buffer);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t relativeFromAbsolute(const WindowsRoot& root, std::wstring_view absoluteWide,
    std::string* relative) noexcept {
  if (!relative) return OFSN_ERR_NULL_PTR;
  if (!relative->empty()) return OFSN_ERR_BUSY;
  try {
    std::wstring rootWide;
    const auto status = root.rootPath(&rootWide);
    if (status != OFSN_OK) return status;
    while (rootWide.size() > 7U && (rootWide.back() == L'\\' || rootWide.back() == L'/')) {
      rootWide.pop_back();
    }
    if (absoluteWide.find(L'/') != std::wstring_view::npos) return OFSN_ERR_PERMISSION_DENIED;
    std::wstring normalized;
    if (absoluteWide.rfind(L"\\\\?\\", 0U) == 0U) {
      if (absoluteWide.rfind(L"\\\\?\\UNC\\", 0U) == 0U) return OFSN_ERR_PERMISSION_DENIED;
      if (absoluteWide.size() < 7U || !isAsciiAlpha(absoluteWide[4])
          || absoluteWide[5] != L':' || absoluteWide[6] != L'\\') {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      normalized.assign(absoluteWide);
    } else if (absoluteWide.size() >= 3U && isAsciiAlpha(absoluteWide[0])
        && absoluteWide[1] == L':' && absoluteWide[2] == L'\\') {
      normalized = L"\\\\?\\" + std::wstring(absoluteWide);
    } else {
      return OFSN_ERR_PERMISSION_DENIED;
    }

    if (normalized.size() == rootWide.size()
        && CompareStringOrdinal(normalized.data(), static_cast<int>(normalized.size()),
            rootWide.data(), static_cast<int>(rootWide.size()), TRUE) == CSTR_EQUAL) {
      return OFSN_OK;
    }
    if (normalized.size() <= rootWide.size()
        || CompareStringOrdinal(normalized.data(), static_cast<int>(rootWide.size()),
            rootWide.data(), static_cast<int>(rootWide.size()), TRUE) != CSTR_EQUAL
        || normalized[rootWide.size()] != L'\\') {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    auto suffix = normalized.substr(rootWide.size() + 1U);
    for (auto& ch : suffix) {
      if (ch == L'\\') ch = L'/';
    }
    std::string candidate = utf8(suffix);
    if (candidate.empty() || !validUri(std::string("osfile://target/") + candidate)) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    *relative = std::move(candidate);
    return OFSN_OK;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t normalizeRelativeLink(std::string_view linkRelative, std::string_view target,
    std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (target.empty() || target.front() == '/' || target.front() == '\\') {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  try {
    const auto slash = linkRelative.find_last_of('/');
    std::vector<std::string> segments;
    const auto parent = slash == std::string_view::npos
        ? std::string_view{} : linkRelative.substr(0, slash);
    if (!parent.empty()) {
      size_t start = 0;
      while (start <= parent.size()) {
        const auto end = parent.find('/', start);
        const auto part = parent.substr(start, end == std::string_view::npos ? end : end - start);
        if (part.empty() || part == "." || part == "..") return OFSN_ERR_PERMISSION_DENIED;
        segments.emplace_back(part);
        if (end == std::string_view::npos) break;
        start = end + 1U;
      }
    }
    size_t start = 0;
    while (start <= target.size()) {
      size_t end = start;
      while (end < target.size() && target[end] != '/' && target[end] != '\\') ++end;
      const auto part = target.substr(start, end - start);
      if (part.empty()) return OFSN_ERR_PERMISSION_DENIED;
      if (part == ".") {
      } else if (part == "..") {
        if (segments.empty()) return OFSN_ERR_PERMISSION_DENIED;
        segments.pop_back();
      } else {
        segments.emplace_back(part);
      }
      if (end == target.size()) break;
      start = end + 1U;
    }
    std::string built;
    for (const auto& segment : segments) {
      if (segment.empty() || segment == "." || segment == "..") return OFSN_ERR_PERMISSION_DENIED;
      if (!built.empty()) built.push_back('/');
      built.append(segment);
    }
    if (!built.empty() && !validUri(std::string("osfile://target/") + built)) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    *result = std::move(built);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t readSymlinkTargetFromHandle(const WindowsRoot& root, HANDLE handle,
    std::string_view linkRelative, std::string* outRelative) noexcept {
  if (!outRelative) return OFSN_ERR_NULL_PTR;
  if (!outRelative->empty()) return OFSN_ERR_BUSY;
  std::vector<uint8_t> rawBuffer(kMaxReparseBytes, 0U);
  DWORD bytesReturned = 0;
  if (!DeviceIoControl(handle, FSCTL_GET_REPARSE_POINT, nullptr, 0,
          rawBuffer.data(), static_cast<DWORD>(rawBuffer.size()), &bytesReturned, nullptr)) {
    return failure(GetLastError(), ErrorOperation::Read);
  }
  constexpr DWORD kMinSymlinkBytes = offsetof(SymlinkReparseData, PathBuffer);
  if (bytesReturned < kMinSymlinkBytes) return OFSN_ERR_PERMISSION_DENIED;
  const auto* reparse = reinterpret_cast<const SymlinkReparseData*>(rawBuffer.data());
  if (reparse->ReparseTag != IO_REPARSE_TAG_SYMLINK) return OFSN_ERR_PERMISSION_DENIED;
  if ((reparse->SubstituteNameOffset % sizeof(WCHAR)) != 0
      || (reparse->SubstituteNameLength % sizeof(WCHAR)) != 0) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  const DWORD nameEnd = kMinSymlinkBytes + static_cast<DWORD>(reparse->SubstituteNameOffset)
      + static_cast<DWORD>(reparse->SubstituteNameLength);
  if (nameEnd > bytesReturned) return OFSN_ERR_PERMISSION_DENIED;
  const auto* targetPtr = reinterpret_cast<const WCHAR*>(
      rawBuffer.data() + kMinSymlinkBytes + reparse->SubstituteNameOffset);
  const size_t targetChars = reparse->SubstituteNameLength / sizeof(WCHAR);
  const std::wstring_view targetWide(targetPtr, targetChars);
  if (targetWide.empty() || targetWide.find(L'\0') != std::wstring_view::npos) {
    return OFSN_ERR_PERMISSION_DENIED;
  }

  try {
    if ((reparse->Flags & kSymlinkFlagRelative) != 0U) {
      // 严禁前导 \（根相对）或 // / \\（UNC）或盘符冒号逃出沙箱。
      if (targetWide.front() == L'\\' || targetWide.front() == L'/'
          || targetWide.find(L':') != std::wstring_view::npos) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      return normalizeRelativeLink(linkRelative, utf8(targetWide), outRelative);
    }
    if (targetWide.rfind(L"\\??\\UNC\\", 0U) == 0U || targetWide.rfind(L"\\\\?\\UNC\\", 0U) == 0U
        || targetWide.rfind(L"\\\\.\\", 0U) == 0U) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (targetWide.rfind(L"\\??\\", 0U) == 0U) {
      const auto stripped = targetWide.substr(4U);
      if (stripped.size() < 3U || !isAsciiAlpha(stripped[0])
          || stripped[1] != L':' || stripped[2] != L'\\') {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      return relativeFromAbsolute(root, L"\\\\?\\" + std::wstring(stripped), outRelative);
    }
    if (targetWide.rfind(L"\\\\?\\", 0U) == 0U) {
      return relativeFromAbsolute(root, targetWide, outRelative);
    }
    // 严格拒绝前导单反斜杠根相对路径（如 \Windows\...）及 UNC（\\server\share\...）。
    if (targetWide.front() == L'\\' || targetWide.front() == L'/') {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (targetWide.size() >= 3U && isAsciiAlpha(targetWide[0])
        && targetWide[1] == L':' && targetWide[2] == L'\\') {
      return relativeFromAbsolute(root, L"\\\\?\\" + std::wstring(targetWide), outRelative);
    }
    return OFSN_ERR_PERMISSION_DENIED;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t removeAnchored(HANDLE parent, std::wstring_view leaf,
    std::string_view relativePrefix, unsigned depth) noexcept {
  if (leaf.empty() || leaf.size() > 32767U) return OFSN_ERR_INVALID_ARG;
  Handle entry;
  const auto openStatus = openAnchoredLeaf(parent, leaf,
      DELETE | FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      1u, 0u, &entry, nullptr, ErrorOperation::Open);
  if (openStatus != OFSN_OK) return openStatus;

  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(entry.value, &info)) {
    return failure(GetLastError(), ErrorOperation::Fstat);
  }
  const auto nameStatus = exactComponent(entry.value, leaf);
  if (nameStatus != OFSN_OK) return nameStatus;
  if ((info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
    // 遇重解析点（symlink / junction 等）仅删除条目本身，绝不枚举或跟随目标目录。
    return deleteByHandle(entry.value);
  }
  const bool actualDir = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
  const auto idStatus = identity(entry.value, actualDir, &info, true);
  if (idStatus != OFSN_OK) return idStatus;
  if (!actualDir) {
    return deleteByHandle(entry.value);
  }

  if (depth >= kMaxRecursiveDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;

  try {
    std::vector<std::wstring> children;
    std::vector<uint8_t> infoBuf(65536U, 0U);
    FILE_INFO_BY_HANDLE_CLASS queryClass = FileFullDirectoryRestartInfo;
    while (true) {
      if (!GetFileInformationByHandleEx(entry.value, queryClass,
              infoBuf.data(), static_cast<DWORD>(infoBuf.size()))) {
        const DWORD err = GetLastError();
        if (err == ERROR_NO_MORE_FILES) break;
        return failure(err, ErrorOperation::Read);
      }
      queryClass = FileFullDirectoryInfo;
      size_t offset = 0;
      while (offset < infoBuf.size()) {
        const auto* entryInfo = reinterpret_cast<const FILE_FULL_DIR_INFO*>(infoBuf.data() + offset);
        const auto nameLen = static_cast<size_t>(entryInfo->FileNameLength / sizeof(WCHAR));
        const std::wstring_view childName(entryInfo->FileName, nameLen);
        if (childName != L"." && childName != L"..") {
          const std::string childUtf8 = utf8(childName);
          std::string childRel(relativePrefix);
          childRel.push_back('/');
          childRel.append(childUtf8);
          if (!validUri(std::string("osfile://recursive/") + childRel)) {
            return OFSN_ERR_PERMISSION_DENIED;
          }
          children.emplace_back(childName);
        }
        if (entryInfo->NextEntryOffset == 0U) break;
        offset += entryInfo->NextEntryOffset;
      }
    }
    for (const auto& child : children) {
      std::string childRel(relativePrefix);
      childRel.push_back('/');
      childRel.append(utf8(child));
      const auto childStatus = removeAnchored(entry.value, child, childRel, depth + 1U);
      if (childStatus != OFSN_OK) return childStatus;
    }
    return deleteByHandle(entry.value);
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t computeRelativeSymlinkTarget(std::string_view linkRelative,
    std::string_view targetRelative, std::wstring* outWideTarget) noexcept {
  try {
    auto split = [](std::string_view path) {
      std::vector<std::string_view> parts;
      size_t start = 0;
      while (start <= path.size()) {
        const auto end = path.find('/', start);
        const auto part = path.substr(start, end == std::string_view::npos ? end : end - start);
        if (!part.empty()) parts.push_back(part);
        if (end == std::string_view::npos) break;
        start = end + 1U;
      }
      return parts;
    };
    auto linkParts = split(linkRelative);
    if (linkParts.empty()) return OFSN_ERR_INVALID_ARG;
    linkParts.pop_back();  // 链接所在父目录段列表
    const auto targetParts = split(targetRelative);
    if (targetParts.empty()) return OFSN_ERR_INVALID_ARG;

    size_t common = 0;
    while (common < linkParts.size() && common < targetParts.size()
        && linkParts[common] == targetParts[common]) {
      ++common;
    }
    std::string rel;
    for (size_t i = common; i < linkParts.size(); ++i) {
      if (!rel.empty()) rel.push_back('\\');
      rel.append("..");
    }
    for (size_t i = common; i < targetParts.size(); ++i) {
      if (!rel.empty()) rel.push_back('\\');
      rel.append(targetParts[i]);
    }
    // 指向链接自身直接父目录时，相对路径应为当前目录 "."。
    if (rel.empty()) rel = ".";
    *outWideTarget = wide(rel);
    return OFSN_OK;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t randomSuffix6(wchar_t* out6) noexcept {
  static constexpr wchar_t kAlphabet[] =
      L"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  uint8_t raw[6]{};
  const auto status = ofsn_random_fill(raw, sizeof(raw));
  if (status != OFSN_OK) return status;
  for (size_t i = 0; i < 6U; ++i) {
    out6[i] = kAlphabet[raw[i] % 62U];
  }
  return OFSN_OK;
}

ofsn_status_t unixMsToFileTime(int64_t ms, FILETIME* outFt) noexcept {
  constexpr int64_t kEpochDiffMs = 11644473600000LL;
  constexpr int64_t kMaxMs = ((std::numeric_limits<int64_t>::max)() / 10000LL) - kEpochDiffMs;
  if (ms < -kEpochDiffMs || ms > kMaxMs) return OFSN_ERR_INVALID_ARG;
  const uint64_t ticks = static_cast<uint64_t>(ms + kEpochDiffMs) * 10000ULL;
  outFt->dwLowDateTime = static_cast<DWORD>(ticks & 0xffffffffULL);
  outFt->dwHighDateTime = static_cast<DWORD>(ticks >> 32U);
  return OFSN_OK;
}

}  // namespace

ofsn_status_t WindowsRoot::lstat(std::string_view relative, Metadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    Handle leafHandle;
    status = openAnchoredLeaf(parent, leaf, FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
        &leafHandle, nullptr, ErrorOperation::Stat);
    if (status != OFSN_OK) return status;

    Metadata meta;
    status = inspectLeafHandle(leafHandle.value, leaf, &meta);
    if (status != OFSN_OK) return status;
    if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
    *result = meta;
    return OFSN_OK;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::mkdtemp(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (relative.size() < 6U || relative.substr(relative.size() - 6U) != "XXXXXX") {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leafView;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leafView);
    if (status != OFSN_OK) return status;

    std::wstring candidate(leafView);
    if (candidate.size() < 6U || candidate.substr(candidate.size() - 6U) != L"XXXXXX") {
      return OFSN_ERR_INVALID_ARG;
    }

    constexpr ACCESS_MASK kDirAccess =
        FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES | READ_CONTROL | WRITE_DAC | DELETE | SYNCHRONIZE;
    constexpr ULONG kDirFile = 0x00000001u;
    constexpr ULONG kFileCreate = 2u;

    PrivateSecurityDescriptor dirSd;
    status = buildProtectedUserOnlySd(&dirSd);
    if (status != OFSN_OK) return status;
    SECURITY_ATTRIBUTES dirSecurityAttributes{};
    dirSecurityAttributes.nLength = sizeof(SECURITY_ATTRIBUTES);
    dirSecurityAttributes.lpSecurityDescriptor = &dirSd.sd;
    dirSecurityAttributes.bInheritHandle = FALSE;

    Handle created;
    for (unsigned attempt = 0; attempt < 64U; ++attempt) {
      status = randomSuffix6(candidate.data() + (candidate.size() - 6U));
      if (status != OFSN_OK) return status;
      status = openAnchoredLeafWithSd(parent, candidate, kDirAccess,
          FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
          kFileCreate, kDirFile, dirSecurityAttributes.lpSecurityDescriptor,
          &created, nullptr, ErrorOperation::Open);
      if (status == OFSN_OK) break;
      if (status != OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS) return status;
    }
    if (created.value == INVALID_HANDLE_VALUE) {
      return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
    }

    BY_HANDLE_FILE_INFORMATION info{};
    status = identity(created.value, true, &info);
    if (status == OFSN_OK) status = exactComponent(created.value, candidate);
    if (status != OFSN_OK || !alive()) {
      (void)deleteByHandle(created.value);
      return status != OFSN_OK ? status : OFSN_ERR_PERMISSION_DENIED;
    }
    std::wstring finalWide;
    status = finalPathOfHandle(created.value, &finalWide);
    if (status != OFSN_OK) {
      (void)deleteByHandle(created.value);
      return status;
    }
    status = relativeFromAbsolute(*this, finalWide, result);
    if (status != OFSN_OK) {
      (void)deleteByHandle(created.value);
      result->clear();
    }
    return status;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::rmRecursive(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    const auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;
    return removeAnchored(parent, leaf, relative, 0U);
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::symlink(std::string_view linkRelative,
    std::string_view targetRelative, std::optional<bool> isDirectory) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (linkRelative == targetRelative) return OFSN_ERR_INVALID_ARG;
  try {
    const auto linkWide = wide(linkRelative);
    Handle linkOwnedParent;
    HANDLE linkParent = INVALID_HANDLE_VALUE;
    std::wstring_view linkLeaf;
    auto status = walkAncestors(chain.back().value, linkWide, &linkOwnedParent, &linkParent, &linkLeaf);
    if (status != OFSN_OK) return status;

    Metadata targetMeta;
    const auto targetStatus = lstat(targetRelative, &targetMeta);
    bool directory = false;
    if (targetStatus == OFSN_OK) {
      if (targetMeta.symlink) return OFSN_ERR_PERMISSION_DENIED;
      directory = targetMeta.directory;
      if (isDirectory && *isDirectory != directory) return OFSN_ERR_INVALID_ARG;
    } else if (targetStatus == OFSN_FILESYSTEM_IO_ERR_STAT_NOT_FOUND
        || targetStatus == OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND) {
      if (!isDirectory) return OFSN_ERR_INVALID_ARG;
      directory = *isDirectory;
    } else {
      return targetStatus;
    }

    std::wstring wideRelTarget;
    status = computeRelativeSymlinkTarget(linkRelative, targetRelative, &wideRelTarget);
    if (status != OFSN_OK) return status;

    constexpr ULONG kDirectoryFile = 0x00000001u;
    constexpr ULONG kNonDirectory = 0x00000040u;
    constexpr ULONG kFileCreate = 2u;
    Handle linkHandle;
    status = openAnchoredLeaf(linkParent, linkLeaf,
        FILE_WRITE_ATTRIBUTES | FILE_WRITE_DATA | DELETE | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        kFileCreate, directory ? kDirectoryFile : kNonDirectory,
        &linkHandle, nullptr, ErrorOperation::Open);
    if (status != OFSN_OK) return status;

    const size_t nameBytes = wideRelTarget.size() * sizeof(WCHAR);
    if (nameBytes > 16000U) {
      (void)deleteByHandle(linkHandle.value);
      return OFSN_ERR_INVALID_ARG;
    }
    const size_t dataLen = 12U + nameBytes * 2U;
    std::vector<uint8_t> reparseBuf(8U + dataLen, 0U);
    auto* data = reinterpret_cast<SymlinkReparseData*>(reparseBuf.data());
    data->ReparseTag = IO_REPARSE_TAG_SYMLINK;
    data->ReparseDataLength = static_cast<USHORT>(dataLen);
    data->Reserved = 0;
    data->SubstituteNameOffset = 0;
    data->SubstituteNameLength = static_cast<USHORT>(nameBytes);
    data->PrintNameOffset = static_cast<USHORT>(nameBytes);
    data->PrintNameLength = static_cast<USHORT>(nameBytes);
    data->Flags = kSymlinkFlagRelative;
    std::memcpy(data->PathBuffer, wideRelTarget.data(), nameBytes);
    std::memcpy(reinterpret_cast<uint8_t*>(data->PathBuffer) + nameBytes,
        wideRelTarget.data(), nameBytes);

    DWORD bytesReturned = 0;
    if (!DeviceIoControl(linkHandle.value, FSCTL_SET_REPARSE_POINT,
            reparseBuf.data(), static_cast<DWORD>(reparseBuf.size()),
            nullptr, 0, &bytesReturned, nullptr)) {
      const DWORD err = GetLastError();
      (void)deleteByHandle(linkHandle.value);
      return failure(err, ErrorOperation::Open);
    }
    return OFSN_OK;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::readlink(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    Handle leafHandle;
    status = openAnchoredLeaf(parent, leaf, FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
        &leafHandle, nullptr, ErrorOperation::Read);
    if (status != OFSN_OK) return status;

    Metadata meta;
    status = inspectLeafHandle(leafHandle.value, leaf, &meta);
    if (status != OFSN_OK) return status;
    if (!meta.symlink) return OFSN_ERR_INVALID_ARG;

    return readSymlinkTargetFromHandle(*this, leafHandle.value, relative, result);
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::realpath(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    std::string currentRel(relative);
    for (unsigned hop = 0; hop <= kMaxSymlinkHops; ++hop) {
      const auto currentWide = wide(currentRel);
      HANDLE curParent = chain.back().value;
      Handle ownedCur;
      size_t start = 0;
      bool redirected = false;
      while (start <= currentWide.size()) {
        const auto end = currentWide.find(L'/', start);
        const bool isLeaf = (end == std::wstring::npos);
        const auto part = currentWide.substr(start,
            isLeaf ? (currentWide.size() - start) : (end - start));
        if (part.empty()) return OFSN_ERR_INVALID_ARG;
        Handle node;
        auto status = openAnchoredLeaf(curParent, part, FILE_READ_ATTRIBUTES | SYNCHRONIZE,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
            &node, nullptr, ErrorOperation::Stat);
        if (status != OFSN_OK) return status;

        BY_HANDLE_FILE_INFORMATION info{};
        if (!GetFileInformationByHandle(node.value, &info)) {
          return failure(GetLastError(), ErrorOperation::Fstat);
        }
        if ((info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
          FILE_ATTRIBUTE_TAG_INFO tag{};
          if (!GetFileInformationByHandleEx(node.value, FileAttributeTagInfo, &tag, sizeof(tag))) {
            return failure(GetLastError(), ErrorOperation::Fstat);
          }
          if (tag.ReparseTag != IO_REPARSE_TAG_SYMLINK) return OFSN_ERR_PERMISSION_DENIED;
          status = exactComponent(node.value, part);
          if (status != OFSN_OK) return status;
          const std::string prefixRel = utf8(currentWide.substr(0, isLeaf ? currentWide.size() : end));
          std::string targetRel;
          status = readSymlinkTargetFromHandle(*this, node.value, prefixRel, &targetRel);
          if (status != OFSN_OK) return status;
          if (!isLeaf) {
            const std::string restRel = utf8(currentWide.substr(end + 1U));
            if (!targetRel.empty()) targetRel.push_back('/');
            targetRel.append(restRel);
          }
          if (targetRel.empty()) {
            // 指向根自身
            return OFSN_OK;
          }
          currentRel = std::move(targetRel);
          redirected = true;
          break;
        }
        const bool isDir = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
        if (!isLeaf && !isDir) {
          return filesystemError(ErrorOperation::Stat, ErrorCondition::ParentNotDirectory);
        }
        status = identity(node.value, isDir, &info, true);
        if (status != OFSN_OK) return status;
        status = exactComponent(node.value, part);
        if (status != OFSN_OK) return status;
        if (isLeaf) {
          std::wstring finalWide;
          status = finalPathOfHandle(node.value, &finalWide);
          if (status != OFSN_OK) return status;
          return relativeFromAbsolute(*this, finalWide, result);
        }
        ownedCur = std::move(node);
        curParent = ownedCur.value;
        start = end + 1U;
      }
      if (!redirected) break;
      if (hop == kMaxSymlinkHops) return OFSN_ERR_PERMISSION_DENIED;
    }
    return OFSN_ERR_PERMISSION_DENIED;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::chmod(std::string_view relative, uint32_t mode) noexcept {
  if ((mode & ~0777U) != 0U) return OFSN_ERR_INVALID_ARG;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    Handle leafHandle;
    status = openAnchoredLeaf(parent, leaf,
        FILE_READ_ATTRIBUTES | FILE_WRITE_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
        &leafHandle, nullptr, ErrorOperation::Open);
    if (status != OFSN_OK) return status;

    BY_HANDLE_FILE_INFORMATION info{};
    if (!GetFileInformationByHandle(leafHandle.value, &info)) {
      return failure(GetLastError(), ErrorOperation::Fstat);
    }
    const bool actualDir = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
    status = identity(leafHandle.value, actualDir, &info, true);
    if (status != OFSN_OK) return status;
    status = exactComponent(leafHandle.value, leaf);
    if (status != OFSN_OK) return status;

    FILE_BASIC_INFO basic{};
    if (!GetFileInformationByHandleEx(leafHandle.value, FileBasicInfo, &basic, sizeof(basic))) {
      return failure(GetLastError(), ErrorOperation::Open);
    }
    basic.CreationTime.QuadPart = 0;
    basic.LastAccessTime.QuadPart = 0;
    basic.LastWriteTime.QuadPart = 0;
    basic.ChangeTime.QuadPart = 0;
    if ((mode & 0200U) == 0U) {
      basic.FileAttributes |= FILE_ATTRIBUTE_READONLY;
    } else {
      basic.FileAttributes &= ~FILE_ATTRIBUTE_READONLY;
      if (basic.FileAttributes == 0U) basic.FileAttributes = FILE_ATTRIBUTE_NORMAL;
    }
    if (!SetFileInformationByHandle(leafHandle.value, FileBasicInfo, &basic, sizeof(basic))) {
      return failure(GetLastError(), ErrorOperation::Open);
    }
    return OFSN_OK;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::utimes(std::string_view relative, int64_t atimeMs,
    int64_t mtimeMs) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  FILETIME ftAtime{}, ftMtime{};
  if (unixMsToFileTime(atimeMs, &ftAtime) != OFSN_OK
      || unixMsToFileTime(mtimeMs, &ftMtime) != OFSN_OK) {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    Handle leafHandle;
    status = openAnchoredLeaf(parent, leaf,
        FILE_READ_ATTRIBUTES | FILE_WRITE_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
        &leafHandle, nullptr, ErrorOperation::Open);
    if (status != OFSN_OK) return status;

    BY_HANDLE_FILE_INFORMATION info{};
    if (!GetFileInformationByHandle(leafHandle.value, &info)) {
      return failure(GetLastError(), ErrorOperation::Fstat);
    }
    const bool actualDir = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
    status = identity(leafHandle.value, actualDir, &info, true);
    if (status != OFSN_OK) return status;
    status = exactComponent(leafHandle.value, leaf);
    if (status != OFSN_OK) return status;

    if (!SetFileTime(leafHandle.value, nullptr, &ftAtime, &ftMtime)) {
      return failure(GetLastError(), ErrorOperation::Open);
    }
    return OFSN_OK;
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::watchOpen(std::string_view relative, bool recursive,
    std::shared_ptr<Watcher>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    Handle dirHandle;
    status = relativeOpen(parent, leaf, true, false, false, &dirHandle);
    if (status != OFSN_OK) return status;

    std::wstring dirFinalWide;
    status = finalPathOfHandle(dirHandle.value, &dirFinalWide);
    if (status != OFSN_OK) return status;
    std::string watchPath = utf8(dirFinalWide);

    struct AnchorPin final {
      std::shared_ptr<WindowsRoot> root;
      Handle dirHandle;
    };
    auto pin = std::make_shared<AnchorPin>();
    pin->root = shared_from_this();
    pin->dirHandle = std::move(dirHandle);

    auto verify = [](void* ctx, uv_fs_event_t* handle) noexcept -> ofsn_status_t {
      const auto* anchor = static_cast<const AnchorPin*>(ctx);
      if (!anchor || !anchor->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
      BY_HANDLE_FILE_INFORMATION expected{}, actual{};
      if (!GetFileInformationByHandle(anchor->dirHandle.value, &expected)) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      if (handle->dir_handle == INVALID_HANDLE_VALUE || handle->dir_handle == nullptr
          || !GetFileInformationByHandle(handle->dir_handle, &actual)) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      if ((actual.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
          || actual.dwVolumeSerialNumber != expected.dwVolumeSerialNumber
          || actual.nFileIndexHigh != expected.nFileIndexHigh
          || actual.nFileIndexLow != expected.nFileIndexLow) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      return OFSN_OK;
    };

    return detail::LibuvWatcher::create(pin, std::string(relative), std::move(watchPath),
        recursive ? UV_FS_EVENT_RECURSIVE : 0U, verify, pin.get(), result);
  } catch (ofsn_status_t err) {
    return err;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
#else
  (void)relative;
  (void)recursive;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::filesystem::win_detail

#endif

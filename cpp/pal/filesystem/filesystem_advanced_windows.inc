// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-filesystem-private-acl
// Windows PAL 高级句柄与私有 ACL 扩展：创建态原子 Protected DACL、句柄态二次校验、文件锁、扩展元信息与原子写。
#pragma once

#include "filesystem_windows_internal.hpp"
#include "../../runtime/ofsn_random.h"

#if defined(_WIN32)

#include <aclapi.h>
#include <sddl.h>
#include <algorithm>
#include <cstring>
#include <limits>
#include <new>
#include <utility>
#include <vector>

#if defined(_MSC_VER)
#pragma comment(lib, "advapi32.lib")
#endif

#include "filesystem_private_acl_windows.inc"

namespace ofsl::pal::filesystem::win_detail {
namespace {

#ifndef FILE_RENAME_FLAG_REPLACE_IF_EXISTS
#define FILE_RENAME_FLAG_REPLACE_IF_EXISTS 0x00000001u
#endif
#ifndef FILE_RENAME_FLAG_POSIX_SEMANTICS
#define FILE_RENAME_FLAG_POSIX_SEMANTICS 0x00000002u
#endif

constexpr ULONG kNtFileRenameInformation = 10u;
constexpr ULONG kNtFileLinkInformation = 11u;
constexpr ULONG kNtFileRenameInformationEx = 65u;
constexpr auto kWinFileRenameInfoExClass = static_cast<FILE_INFO_BY_HANDLE_CLASS>(22);

// 显式定义二进制布局，避免 libuv 头文件将 _WIN32_WINNT 压低后丢失 Win10 RS1 的 Flags 联合体与枚举。
struct WinFileRenameOrLinkInfo final {
  union {
    BOOLEAN ReplaceIfExists;
    DWORD Flags;
  };
  HANDLE RootDirectory;
  DWORD FileNameLength;
  WCHAR FileName[1];
};

using NtSetInformationFileFn = NTSTATUS (NTAPI*)(
    HANDLE FileHandle, PIO_STATUS_BLOCK IoStatusBlock,
    PVOID FileInformation, ULONG Length, ULONG FileInformationClass);

inline NtSetInformationFileFn nativeSetInformationFile() noexcept {
  static const auto function = reinterpret_cast<NtSetInformationFileFn>(
      GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtSetInformationFile"));
  return function;
}

ofsn_status_t renameByAnchoredHandle(HANDLE fileHandle, HANDLE targetParent,
    std::wstring_view targetLeaf) noexcept {
  if (targetLeaf.empty() || targetLeaf.size() > 32767U) return OFSN_ERR_INVALID_ARG;
  const size_t nameBytes = targetLeaf.size() * sizeof(WCHAR);
  if (nameBytes > (std::numeric_limits<DWORD>::max)() - sizeof(WinFileRenameOrLinkInfo) - sizeof(WCHAR)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const size_t bufSize = (std::max)(sizeof(WinFileRenameOrLinkInfo),
      offsetof(WinFileRenameOrLinkInfo, FileName) + nameBytes + sizeof(WCHAR));
  std::vector<uint8_t> buf(bufSize, 0U);
  auto* info = reinterpret_cast<WinFileRenameOrLinkInfo*>(buf.data());
  info->Flags = FILE_RENAME_FLAG_REPLACE_IF_EXISTS | FILE_RENAME_FLAG_POSIX_SEMANTICS;
  info->RootDirectory = targetParent;
  info->FileNameLength = static_cast<DWORD>(nameBytes);
  std::memcpy(info->FileName, targetLeaf.data(), nameBytes);

  if (SetFileInformationByHandle(fileHandle, kWinFileRenameInfoExClass, info, static_cast<DWORD>(bufSize))) {
    return OFSN_OK;
  }
  DWORD err = GetLastError();
  if (err == ERROR_INVALID_PARAMETER || err == ERROR_NOT_SUPPORTED) {
    info->Flags = 0;
    info->ReplaceIfExists = TRUE;
    if (SetFileInformationByHandle(fileHandle, FileRenameInfo, info, static_cast<DWORD>(bufSize))) {
      return OFSN_OK;
    }
    err = GetLastError();
  }
  // 部分 Windows 版本上 Win32 SetFileInformationByHandle 可能拒绝非空 RootDirectory；
  // 回退到 ntdll!NtSetInformationFile 仍保持纯句柄态锚定，彻底消除路径态 TOCTOU。
  if ((err == ERROR_INVALID_PARAMETER || err == ERROR_NOT_SUPPORTED) && nativeSetInformationFile()) {
    IO_STATUS_BLOCK io{};
    info->Flags = FILE_RENAME_FLAG_REPLACE_IF_EXISTS | FILE_RENAME_FLAG_POSIX_SEMANTICS;
    NTSTATUS ntStatus = nativeSetInformationFile()(
        fileHandle, &io, info, static_cast<ULONG>(bufSize), kNtFileRenameInformationEx);
    if (ntStatus == static_cast<NTSTATUS>(0xC000000Du)
        || ntStatus == static_cast<NTSTATUS>(0xC00000BBu)
        || ntStatus == static_cast<NTSTATUS>(0xC0000003u)) {
      info->Flags = 0;
      info->ReplaceIfExists = TRUE;
      ntStatus = nativeSetInformationFile()(
          fileHandle, &io, info, static_cast<ULONG>(bufSize), kNtFileRenameInformation);
    }
    return ntStatus >= 0 ? OFSN_OK : nativeFailure(ntStatus, ErrorOperation::Write);
  }
  return failure(err, ErrorOperation::Write);
}

ofsn_status_t hardLinkByAnchoredHandle(HANDLE existingHandle, HANDLE newParent,
    std::wstring_view newLeaf) noexcept {
  if (newLeaf.empty() || newLeaf.size() > 32767U) return OFSN_ERR_INVALID_ARG;
  if (!nativeSetInformationFile()) return OFSN_ERR_NOT_SUPPORTED;
  const size_t nameBytes = newLeaf.size() * sizeof(WCHAR);
  if (nameBytes > (std::numeric_limits<ULONG>::max)() - sizeof(WinFileRenameOrLinkInfo) - sizeof(WCHAR)) {
    return OFSN_ERR_INVALID_ARG;
  }
  const size_t bufSize = (std::max)(sizeof(WinFileRenameOrLinkInfo),
      offsetof(WinFileRenameOrLinkInfo, FileName) + nameBytes + sizeof(WCHAR));
  std::vector<uint8_t> buf(bufSize, 0U);
  auto* info = reinterpret_cast<WinFileRenameOrLinkInfo*>(buf.data());
  info->Flags = 0;
  info->ReplaceIfExists = FALSE;
  info->RootDirectory = newParent;
  info->FileNameLength = static_cast<DWORD>(nameBytes);
  std::memcpy(info->FileName, newLeaf.data(), nameBytes);

  IO_STATUS_BLOCK io{};
  const NTSTATUS ntStatus = nativeSetInformationFile()(
      existingHandle, &io, info, static_cast<ULONG>(bufSize), kNtFileLinkInformation);
  return ntStatus >= 0 ? OFSN_OK : nativeFailure(ntStatus, ErrorOperation::Open);
}

ofsn_status_t writeAllHandle(HANDLE handle, const uint8_t* data, uint64_t length) noexcept {
  uint64_t offset = 0;
  while (offset < length) {
    const uint64_t remaining = length - offset;
    const DWORD chunk = remaining > static_cast<uint64_t>(MAXDWORD)
        ? MAXDWORD : static_cast<DWORD>(remaining);
    DWORD written = 0;
    if (!WriteFile(handle, data + static_cast<size_t>(offset), chunk, &written, nullptr)) {
      return failure(GetLastError(), ErrorOperation::Write);
    }
    if (written == 0) return filesystemError(ErrorOperation::Write, ErrorCondition::Io);
    offset += written;
  }
  return OFSN_OK;
}

class WindowsPreparedExclusive final : public PreparedOpen {
public:
  std::unique_ptr<WindowsFile> file;
  Handle parent;
  HANDLE parentValue = INVALID_HANDLE_VALUE;
  std::wstring leaf;
  bool privateAcl = false;
  bool consumed = false;

  ofsn_status_t commit(std::unique_ptr<File>* result) noexcept override {
    if (!result) return OFSN_ERR_NULL_PTR;
    if (*result || consumed || !file) return OFSN_ERR_BUSY;
    consumed = true;
    if (!file->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
    BY_HANDLE_FILE_INFORMATION parentInfo{};
    auto status = identity(parentValue, true, &parentInfo);
    if (status != OFSN_OK) return status;

    PrivateSecurityDescriptor privateSd;
    PSECURITY_DESCRIPTOR rawSd = nullptr;
    if (privateAcl) {
      status = buildProtectedPrivateSd(&privateSd);
      if (status != OFSN_OK) return status;
      rawSd = &privateSd.sd;
    }

    constexpr ULONG kFileCreate = 2u;
    constexpr ULONG kNonDirectory = 0x00000040u;
    ACCESS_MASK access = FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE;
    if (privateAcl) access |= READ_CONTROL;
    status = openAnchoredLeafWithSd(parentValue, leaf, access,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        kFileCreate, kNonDirectory, rawSd, &file->handle, nullptr, ErrorOperation::Open);
    if (status != OFSN_OK) return status;

    status = exactComponent(file->handle.value, leaf);
    if (status == OFSN_OK) {
      status = identity(file->handle.value, false, &parentInfo, false);
    }
    if (status == OFSN_OK && privateAcl) {
      status = verifyHandlePrivateAcl(file->handle.value, false, true);
    }
    if (status != OFSN_OK) {
      (void)deleteByHandle(file->handle.value);
      return status;
    }
    *result = std::move(file);
    return OFSN_OK;
  }
};

ofsn_status_t copyFileAnchored(HANDLE srcHandle, HANDLE dstParent, std::wstring_view dstLeaf,
    bool overwrite) noexcept {
  constexpr ULONG kNonDirectory = 0x00000040u;
  constexpr ULONG kFileCreate = 2u;
  constexpr ULONG kFileOpenIf = 3u;
  Handle dstHandle;
  auto status = openAnchoredLeaf(dstParent, dstLeaf,
      FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      overwrite ? kFileOpenIf : kFileCreate, kNonDirectory,
      &dstHandle, nullptr, ErrorOperation::Open);
  if (status != OFSN_OK) return status;

  BY_HANDLE_FILE_INFORMATION dstInfo{};
  status = advancedIdentity(dstHandle.value, false, &dstInfo, false, overwrite);
  if (status != OFSN_OK) return status;
  status = exactComponent(dstHandle.value, dstLeaf);
  if (status != OFSN_OK) return status;

  if (overwrite) {
    LARGE_INTEGER zero{};
    if (!SetFilePointerEx(dstHandle.value, zero, nullptr, FILE_BEGIN)
        || !SetEndOfFile(dstHandle.value)) {
      return failure(GetLastError(), ErrorOperation::Write);
    }
  }
  LARGE_INTEGER zero{};
  if (!SetFilePointerEx(srcHandle, zero, nullptr, FILE_BEGIN)) {
    return failure(GetLastError(), ErrorOperation::Read);
  }
  try {
    std::vector<uint8_t> buf(65536U, 0U);
    while (true) {
      DWORD readBytes = 0;
      if (!ReadFile(srcHandle, buf.data(), static_cast<DWORD>(buf.size()), &readBytes, nullptr)) {
        return failure(GetLastError(), ErrorOperation::Read);
      }
      if (readBytes == 0) break;
      status = writeAllHandle(dstHandle.value, buf.data(), readBytes);
      if (status != OFSN_OK) return status;
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t copyRecursiveAnchored(HANDLE srcParent, std::wstring_view srcLeaf,
    HANDLE dstParent, std::wstring_view dstLeaf, bool overwrite, unsigned depth) noexcept {
  Handle srcHandle;
  auto status = openAnchoredLeaf(srcParent, srcLeaf,
      FILE_GENERIC_READ | FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      1u, 0u, &srcHandle, nullptr, ErrorOperation::Open);
  if (status != OFSN_OK) return status;

  BY_HANDLE_FILE_INFORMATION srcInfo{};
  if (!GetFileInformationByHandle(srcHandle.value, &srcInfo)) {
    return failure(GetLastError(), ErrorOperation::Fstat);
  }
  if ((srcInfo.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  status = exactComponent(srcHandle.value, srcLeaf);
  if (status != OFSN_OK) return status;

  const bool isDir = (srcInfo.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
  if (!isDir) {
    return copyFileAnchored(srcHandle.value, dstParent, dstLeaf, overwrite);
  }
  if (depth >= kMaxRecursiveDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;

  constexpr ULONG kDirFile = 0x00000001u;
  constexpr ULONG kFileCreate = 2u;
  constexpr ACCESS_MASK kDirAccess =
      FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES | FILE_WRITE_DATA | SYNCHRONIZE;
  Handle dstHandle;
  status = openAnchoredLeaf(dstParent, dstLeaf, kDirAccess,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      kFileCreate, kDirFile, &dstHandle, nullptr, ErrorOperation::Open);
  if (status == OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS && overwrite) {
    status = relativeOpen(dstParent, dstLeaf, true, false, false, &dstHandle);
    if (status == OFSN_OK) {
      // 目标已存在同名普通文件时不允许 overwrite 覆盖为目录，与 POSIX 语义对齐。
      BY_HANDLE_FILE_INFORMATION checkDir{};
      status = identity(dstHandle.value, true, &checkDir);
    }
  }
  if (status != OFSN_OK) return status;
  BY_HANDLE_FILE_INFORMATION dstInfo{};
  status = identity(dstHandle.value, true, &dstInfo);
  if (status != OFSN_OK) return status;
  status = exactComponent(dstHandle.value, dstLeaf);
  if (status != OFSN_OK) return status;

  try {
    std::vector<std::wstring> children;
    std::vector<uint8_t> infoBuf(65536U, 0U);
    FILE_INFO_BY_HANDLE_CLASS queryClass = FileFullDirectoryRestartInfo;
    while (true) {
      if (!GetFileInformationByHandleEx(srcHandle.value, queryClass,
              infoBuf.data(), static_cast<DWORD>(infoBuf.size()))) {
        const DWORD err = GetLastError();
        if (err == ERROR_NO_MORE_FILES) break;
        return failure(err, ErrorOperation::Read);
      }
      queryClass = FileFullDirectoryInfo;
      size_t offset = 0;
      while (offset < infoBuf.size()) {
        const auto* entry = reinterpret_cast<const FILE_FULL_DIR_INFO*>(infoBuf.data() + offset);
        const auto nameLen = static_cast<size_t>(entry->FileNameLength / sizeof(WCHAR));
        const std::wstring_view childName(entry->FileName, nameLen);
        if (childName != L"." && childName != L"..") {
          children.emplace_back(childName);
        }
        if (entry->NextEntryOffset == 0U) break;
        offset += entry->NextEntryOffset;
      }
    }
    for (const auto& child : children) {
      status = copyRecursiveAnchored(srcHandle.value, child, dstHandle.value, child, overwrite, depth + 1U);
      if (status != OFSN_OK) return status;
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

bool isPathPrefixRelative(std::string_view prefix, std::string_view candidate) noexcept {
  if (candidate.size() <= prefix.size()) return false;
  return candidate.compare(0U, prefix.size(), prefix) == 0 && candidate[prefix.size()] == '/';
}

}  // namespace

ofsn_status_t WindowsFile::sync() noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (handle.value == INVALID_HANDLE_VALUE || handle.value == nullptr) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  }
  BY_HANDLE_FILE_INFORMATION info{};
  const auto idStatus = advancedIdentity(handle.value, false, &info, !writable, true);
  if (idStatus != OFSN_OK) return idStatus;
  return FlushFileBuffers(handle.value) ? OFSN_OK : failure(GetLastError(), ErrorOperation::Write);
}

ofsn_status_t WindowsFile::truncateTo(uint64_t length) noexcept {
  if (length > static_cast<uint64_t>((std::numeric_limits<LONGLONG>::max)())) {
    return OFSN_ERR_INVALID_ARG;
  }
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (!writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  if (handle.value == INVALID_HANDLE_VALUE || handle.value == nullptr) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  }
  BY_HANDLE_FILE_INFORMATION info{};
  const auto idStatus = advancedIdentity(handle.value, false, &info, false, true);
  if (idStatus != OFSN_OK) return idStatus;
  FILE_END_OF_FILE_INFO eof{};
  eof.EndOfFile.QuadPart = static_cast<LONGLONG>(length);
  if (!SetFileInformationByHandle(handle.value, FileEndOfFileInfo, &eof, sizeof(eof))) {
    return failure(GetLastError(), ErrorOperation::Write);
  }
  if (positionKnown && cursor > length) cursor = length;
  return OFSN_OK;
}

ofsn_status_t WindowsFile::statEx(ExtendedMetadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (handle.value == INVALID_HANDLE_VALUE || handle.value == nullptr) {
    return filesystemError(ErrorOperation::Fstat, ErrorCondition::BadDescriptor);
  }
  BY_HANDLE_FILE_INFORMATION info{};
  const auto idStatus = advancedIdentity(handle.value, false, &info, true, true);
  if (idStatus != OFSN_OK) return idStatus;
  return fillExtendedMetadata(handle.value, false, result);
}

ofsn_status_t WindowsFile::lock(bool exclusive, bool nonBlocking) noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (handle.value == INVALID_HANDLE_VALUE || handle.value == nullptr) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  }
  BY_HANDLE_FILE_INFORMATION info{};
  const auto idStatus = advancedIdentity(handle.value, false, &info, false, true);
  if (idStatus != OFSN_OK) return idStatus;
  if (locked) {
    OVERLAPPED oldOv{};
    (void)UnlockFileEx(handle.value, 0, MAXDWORD, MAXDWORD, &oldOv);
    locked = false;
  }
  OVERLAPPED ov{};
  const DWORD flags = (exclusive ? LOCKFILE_EXCLUSIVE_LOCK : 0U)
      | (nonBlocking ? LOCKFILE_FAIL_IMMEDIATELY : 0U);
  if (!LockFileEx(handle.value, flags, 0, MAXDWORD, MAXDWORD, &ov)) {
    return failure(GetLastError(), ErrorOperation::Write);
  }
  locked = true;
  return OFSN_OK;
}

ofsn_status_t WindowsFile::unlock() noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (handle.value == INVALID_HANDLE_VALUE || handle.value == nullptr) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  }
  if (!locked) return OFSN_OK;
  OVERLAPPED ov{};
  if (!UnlockFileEx(handle.value, 0, MAXDWORD, MAXDWORD, &ov)) {
    return failure(GetLastError(), ErrorOperation::Write);
  }
  locked = false;
  return OFSN_OK;
}

ofsn_status_t WindowsRoot::prepareExclusive(std::string_view relative, bool privateAcl,
    std::unique_ptr<PreparedOpen>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  try {
    if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
    auto pending = std::make_unique<WindowsPreparedExclusive>();
    pending->file = std::make_unique<WindowsFile>();
    pending->file->root = shared_from_this();
    pending->file->writable = true;
    pending->privateAcl = privateAcl;
    const auto relWide = wide(relative);
    std::wstring_view leafView;
    const auto status = walkAncestors(chain.back().value, relWide, &pending->parent,
        &pending->parentValue, &leafView);
    if (status != OFSN_OK) return status;
    pending->leaf.assign(leafView);
    *result = std::move(pending);
    return OFSN_OK;
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::statEx(std::string_view relative, bool followSymlinks,
    ExtendedMetadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    if (relative.empty()) {
      return fillExtendedMetadata(chain.back().value, false, result);
    }
    std::string current(relative);
    for (unsigned hop = 0; hop <= kMaxSymlinkHops; ++hop) {
      const auto relWide = wide(current);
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

      status = exactComponent(leafHandle.value, leaf);
      if (status != OFSN_OK) return status;

      BY_HANDLE_FILE_INFORMATION info{};
      if (!GetFileInformationByHandle(leafHandle.value, &info)) {
        return failure(GetLastError(), ErrorOperation::Fstat);
      }
      const bool isReparse = (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
      if (isReparse) {
        FILE_ATTRIBUTE_TAG_INFO tag{};
        if (!GetFileInformationByHandleEx(leafHandle.value, FileAttributeTagInfo, &tag, sizeof(tag))) {
          return failure(GetLastError(), ErrorOperation::Fstat);
        }
        if (tag.ReparseTag != IO_REPARSE_TAG_SYMLINK) return OFSN_ERR_PERMISSION_DENIED;
        if (!followSymlinks) {
          return fillExtendedMetadata(leafHandle.value, true, result);
        }
        if (hop == kMaxSymlinkHops) return filesystemError(ErrorOperation::Stat, ErrorCondition::TooManyLinks);
        std::string nextRelative;
        status = readSymlinkTargetFromHandle(*this, leafHandle.value, current, &nextRelative);
        if (status != OFSN_OK) return status;
        if (nextRelative.empty()) {
          return fillExtendedMetadata(chain.back().value, false, result);
        }
        current = std::move(nextRelative);
        continue;
      }
      return fillExtendedMetadata(leafHandle.value, false, result);
    }
    return filesystemError(ErrorOperation::Stat, ErrorCondition::TooManyLinks);
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::hardLink(std::string_view existingRelative,
    std::string_view newRelative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (existingRelative == newRelative) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
  try {
    const auto existingWide = wide(existingRelative);
    const auto newWide = wide(newRelative);
    Handle existingOwnedParent, newOwnedParent;
    HANDLE existingParent = INVALID_HANDLE_VALUE, newParent = INVALID_HANDLE_VALUE;
    std::wstring_view existingLeaf, newLeaf;
    auto status = walkAncestors(chain.back().value, existingWide, &existingOwnedParent, &existingParent, &existingLeaf);
    if (status != OFSN_OK) return status;
    status = walkAncestors(chain.back().value, newWide, &newOwnedParent, &newParent, &newLeaf);
    if (status != OFSN_OK) return status;

    Handle existingHandle;
    status = openAnchoredLeaf(existingParent, existingLeaf, FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0x00000040u,
        &existingHandle, nullptr, ErrorOperation::Open);
    if (status != OFSN_OK) return status;
    BY_HANDLE_FILE_INFORMATION info{};
    status = advancedIdentity(existingHandle.value, false, &info, false, true);
    if (status != OFSN_OK) return status;
    status = exactComponent(existingHandle.value, existingLeaf);
    if (status != OFSN_OK) return status;

    return hardLinkByAnchoredHandle(existingHandle.value, newParent, newLeaf);
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::fsyncDir(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Handle dirHandle;
    if (relative.empty()) {
      const HANDLE reopened = ReOpenFile(chain.back().value,
          FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
          FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
          FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT);
      if (reopened == INVALID_HANDLE_VALUE) {
        const DWORD err = GetLastError();
        // Windows 非提权进程对目录句柄可能无 FILE_WRITE_DATA/FlushFileBuffers 权限。
        return err == ERROR_ACCESS_DENIED ? OFSN_OK : failure(err, ErrorOperation::Write);
      }
      dirHandle = Handle(reopened);
    } else {
      const auto relWide = wide(relative);
      Handle ownedParent;
      HANDLE parent = INVALID_HANDLE_VALUE;
      std::wstring_view leaf;
      auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
      if (status != OFSN_OK) return status;
      status = openAnchoredLeaf(parent, leaf,
          FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
          FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
          1u, 0x00000001u, &dirHandle, nullptr, ErrorOperation::Open);
      if (status != OFSN_OK) {
        if (status == OFSN_FILESYSTEM_IO_ERR_OPEN_ACCESS_DENIED) {
          Handle roDir;
          const auto roStatus = relativeOpen(parent, leaf, true, false, false, &roDir);
          return roStatus == OFSN_OK ? OFSN_OK : roStatus;
        }
        return status;
      }
      BY_HANDLE_FILE_INFORMATION info{};
      status = identity(dirHandle.value, true, &info);
      if (status != OFSN_OK) return status;
      status = exactComponent(dirHandle.value, leaf);
      if (status != OFSN_OK) return status;
    }
    if (!FlushFileBuffers(dirHandle.value)) {
      const DWORD err = GetLastError();
      return err == ERROR_ACCESS_DENIED ? OFSN_OK : failure(err, ErrorOperation::Write);
    }
    return OFSN_OK;
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::statfs(std::string_view relative, FilesystemStats* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    HANDLE targetHandle = chain.back().value;
    Handle ownedParent, leafHandle;
    if (!relative.empty()) {
      const auto relWide = wide(relative);
      HANDLE parent = INVALID_HANDLE_VALUE;
      std::wstring_view leaf;
      auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
      if (status != OFSN_OK) return status;
      status = openAnchoredLeaf(parent, leaf, FILE_READ_ATTRIBUTES | SYNCHRONIZE,
          FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
          &leafHandle, nullptr, ErrorOperation::Stat);
      if (status != OFSN_OK) return status;
      BY_HANDLE_FILE_INFORMATION info{};
      status = advancedIdentity(leafHandle.value, false, &info, true, true);
      if (status != OFSN_OK) return status;
      // GetDiskFreeSpaceExW 仅接受目录路径；若目标为普通文件（已排除重解析点），安全取同卷父目录句柄。
      targetHandle = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0 ? leafHandle.value : parent;
    }
    std::wstring path;
    const auto pathStatus = finalPathOfHandle(targetHandle, &path);
    if (pathStatus != OFSN_OK) return pathStatus;
    ULARGE_INTEGER avail{}, total{}, freeBytes{};
    if (!GetDiskFreeSpaceExW(path.c_str(), &avail, &total, &freeBytes)) {
      return failure(GetLastError(), ErrorOperation::Stat);
    }
    // 卷根形如 "\\?\C:\"（7字符）；若为普通盘符路径亦可提取前3字符加反斜杠。
    std::wstring volumeRoot;
    if (path.rfind(L"\\\\?\\", 0U) == 0U && path.size() >= 7U && path[5] == L':') {
      volumeRoot = path.substr(0, 7U);
    } else if (path.size() >= 3U && path[1] == L':') {
      volumeRoot = path.substr(0, 3U);
    }
    DWORD sectorsPerCluster = 0, bytesPerSector = 0, freeClusters = 0, totalClusters = 0;
    uint64_t blockSize = 4096ULL;
    if (!volumeRoot.empty()
        && GetDiskFreeSpaceW(volumeRoot.c_str(), &sectorsPerCluster, &bytesPerSector, &freeClusters, &totalClusters)) {
      blockSize = static_cast<uint64_t>(sectorsPerCluster) * static_cast<uint64_t>(bytesPerSector);
    }
    *result = {total.QuadPart, freeBytes.QuadPart, avail.QuadPart, blockSize};
    return OFSN_OK;
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::writeAtomic(std::string_view relative, const uint8_t* data,
    uint64_t length, bool privateAcl) noexcept {
  if (!data && length != 0U) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    // 若目标已存在，先拒绝目录或重解析点替换。
    Handle existing;
    bool missing = false;
    status = openAnchoredLeaf(parent, leaf, FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
        &existing, &missing, ErrorOperation::Open);
    if (status == OFSN_OK) {
      BY_HANDLE_FILE_INFORMATION existingInfo{};
      if (!GetFileInformationByHandle(existing.value, &existingInfo)) {
        return failure(GetLastError(), ErrorOperation::Fstat);
      }
      if ((existingInfo.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      if ((existingInfo.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) {
        return filesystemError(ErrorOperation::Open, ErrorCondition::IsDirectory);
      }
      existing = Handle{};
    } else if (!missing) {
      return status;
    }

    PrivateSecurityDescriptor privateSd;
    PSECURITY_DESCRIPTOR rawSd = nullptr;
    if (privateAcl) {
      status = buildProtectedPrivateSd(&privateSd);
      if (status != OFSN_OK) return status;
      rawSd = &privateSd.sd;
    }

    std::wstring tempLeaf;
    Handle tempHandle;
    constexpr ULONG kFileCreate = 2u;
    constexpr ULONG kNonDirectory = 0x00000040u;
    ACCESS_MASK access = FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE;
    if (privateAcl) access |= READ_CONTROL;
    for (unsigned attempt = 0; attempt < 32U; ++attempt) {
      wchar_t suffix[7]{};
      status = randomSuffix6(suffix);
      if (status != OFSN_OK) return status;
      tempLeaf = leaf.size() <= 180U ? (std::wstring(leaf) + L".tmp." + suffix) : (L"ofsl.tmp." + std::wstring(suffix));
      status = openAnchoredLeafWithSd(parent, tempLeaf, access,
          FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
          kFileCreate, kNonDirectory, rawSd, &tempHandle, nullptr, ErrorOperation::Open);
      if (status == OFSN_OK) break;
      if (status != OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS) return status;
    }
    if (tempHandle.value == INVALID_HANDLE_VALUE) {
      return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
    }

    status = writeAllHandle(tempHandle.value, data, length);
    if (status == OFSN_OK && !FlushFileBuffers(tempHandle.value)) {
      status = failure(GetLastError(), ErrorOperation::Write);
    }
    if (status == OFSN_OK && privateAcl) {
      status = verifyHandlePrivateAcl(tempHandle.value, false, true);
    }
    if (status != OFSN_OK) {
      (void)deleteByHandle(tempHandle.value);
      return status;
    }

    status = renameByAnchoredHandle(tempHandle.value, parent, leaf);
    if (status != OFSN_OK) {
      (void)deleteByHandle(tempHandle.value);
      return status;
    }
    tempHandle = Handle{};
    return OFSN_OK;
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::cpRecursive(std::string_view sourceRelative,
    std::string_view targetRelative, bool overwrite) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (sourceRelative.empty() || targetRelative.empty() || sourceRelative == targetRelative) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (isPathPrefixRelative(sourceRelative, targetRelative)) return OFSN_ERR_INVALID_ARG;
  try {
    const auto srcWide = wide(sourceRelative);
    const auto dstWide = wide(targetRelative);
    Handle srcOwnedParent, dstOwnedParent;
    HANDLE srcParent = INVALID_HANDLE_VALUE, dstParent = INVALID_HANDLE_VALUE;
    std::wstring_view srcLeaf, dstLeaf;
    auto status = walkAncestors(chain.back().value, srcWide, &srcOwnedParent, &srcParent, &srcLeaf);
    if (status != OFSN_OK) return status;
    status = walkAncestors(chain.back().value, dstWide, &dstOwnedParent, &dstParent, &dstLeaf);
    if (status != OFSN_OK) return status;
    return copyRecursiveAnchored(srcParent, srcLeaf, dstParent, dstLeaf, overwrite, 0U);
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::mkstemp(std::string_view prefixRelative, std::string* outRelative,
    std::unique_ptr<File>* outFile) noexcept {
  if (!outRelative || !outFile) return OFSN_ERR_NULL_PTR;
  if (!outRelative->empty() || *outFile) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (prefixRelative.size() < 6U || prefixRelative.substr(prefixRelative.size() - 6U) != "XXXXXX") {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    const auto relWide = wide(prefixRelative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leafView;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leafView);
    if (status != OFSN_OK) return status;
    std::wstring candidate(leafView);
    if (candidate.size() < 6U || candidate.substr(candidate.size() - 6U) != L"XXXXXX") {
      return OFSN_ERR_INVALID_ARG;
    }

    PrivateSecurityDescriptor privateSd;
    status = buildProtectedPrivateSd(&privateSd);
    if (status != OFSN_OK) return status;

    constexpr ULONG kFileCreate = 2u;
    constexpr ULONG kNonDirectory = 0x00000040u;
    auto file = std::make_unique<WindowsFile>();
    file->root = shared_from_this();
    file->writable = true;

    for (unsigned attempt = 0; attempt < 64U; ++attempt) {
      status = randomSuffix6(candidate.data() + (candidate.size() - 6U));
      if (status != OFSN_OK) return status;
      status = openAnchoredLeafWithSd(parent, candidate,
          FILE_GENERIC_READ | FILE_GENERIC_WRITE | DELETE | READ_CONTROL,
          FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
          kFileCreate, kNonDirectory, &privateSd.sd, &file->handle, nullptr, ErrorOperation::Open);
      if (status == OFSN_OK) break;
      if (status != OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS) return status;
    }
    if (file->handle.value == INVALID_HANDLE_VALUE) {
      return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
    }

    status = exactComponent(file->handle.value, candidate);
    if (status == OFSN_OK) status = verifyHandlePrivateAcl(file->handle.value, false, true);
    std::wstring finalWide;
    if (status == OFSN_OK) status = finalPathOfHandle(file->handle.value, &finalWide);
    if (status == OFSN_OK) status = relativeFromAbsolute(*this, finalWide, outRelative);
    if (status != OFSN_OK || !alive()) {
      (void)deleteByHandle(file->handle.value);
      outRelative->clear();
      return status != OFSN_OK ? status : OFSN_ERR_PERMISSION_DENIED;
    }
    *outFile = std::move(file);
    return OFSN_OK;
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t WindowsRoot::verifyPrivateAccess(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    if (relative.empty()) {
      return verifyHandlePrivateAcl(chain.back().value, true, false);
    }
    const auto relWide = wide(relative);
    Handle ownedParent;
    HANDLE parent = INVALID_HANDLE_VALUE;
    std::wstring_view leaf;
    auto status = walkAncestors(chain.back().value, relWide, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    Handle leafHandle;
    status = openAnchoredLeaf(parent, leaf, READ_CONTROL | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
        &leafHandle, nullptr, ErrorOperation::Stat);
    if (status != OFSN_OK) return status;

    status = exactComponent(leafHandle.value, leaf);
    if (status != OFSN_OK) return status;
    return verifyHandlePrivateAcl(leafHandle.value, true, false);
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::pal::filesystem::win_detail

#endif

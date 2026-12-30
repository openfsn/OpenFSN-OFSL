// @aiep ofsl-filesystem-plan-0006-v2-13-libuv-expansion#feature/plan0006-libuv-core-impl
// Windows PAL 内部句柄锚定、重解析点校验与类声明；严格控制单文件大小。
#pragma once

#include "filesystem_provider.hpp"
#include "filesystem_errors.hpp"
#include "filesystem_libuv.hpp"

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <winternl.h>
#include <winioctl.h>
#include <fcntl.h>
#include <io.h>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::pal::filesystem::win_detail {

class Handle final {
public:
  HANDLE value = INVALID_HANDLE_VALUE;
  Handle() = default;
  explicit Handle(HANDLE raw) : value(raw) {}
  ~Handle() {
    if (value != INVALID_HANDLE_VALUE && value != nullptr) CloseHandle(value);
  }
  Handle(Handle&& other) noexcept : value(std::exchange(other.value, INVALID_HANDLE_VALUE)) {}
  Handle& operator=(Handle&& other) noexcept {
    if (this != &other) {
      Handle previous(std::exchange(value, std::exchange(other.value, INVALID_HANDLE_VALUE)));
    }
    return *this;
  }
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
};

using NtCreate = NTSTATUS (NTAPI*)(PHANDLE, ACCESS_MASK, POBJECT_ATTRIBUTES, PIO_STATUS_BLOCK,
    PLARGE_INTEGER, ULONG, ULONG, ULONG, ULONG, PVOID, ULONG);

inline NtCreate nativeCreate() noexcept {
  static const auto function = reinterpret_cast<NtCreate>(
      GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtCreateFile"));
  return function;
}

inline ofsn_status_t failure(DWORD error, ErrorOperation operation = ErrorOperation::Open) noexcept {
  ErrorCondition condition = ErrorCondition::Unclassified;
  switch (error) {
    case ERROR_FILE_NOT_FOUND: case ERROR_PATH_NOT_FOUND: condition = ErrorCondition::NotFound; break;
    case ERROR_DIRECTORY: condition = ErrorCondition::ParentNotDirectory; break;
    case ERROR_ACCESS_DENIED: condition = ErrorCondition::AccessDenied; break;
    case ERROR_PRIVILEGE_NOT_HELD: condition = ErrorCondition::OperationNotPermitted; break;
    case ERROR_INVALID_HANDLE: condition = ErrorCondition::BadDescriptor; break;
    case ERROR_INVALID_PARAMETER: case ERROR_INVALID_NAME: condition = ErrorCondition::InvalidArgument; break;
    case ERROR_DISK_FULL: case ERROR_HANDLE_DISK_FULL: condition = ErrorCondition::NoSpace; break;
    case ERROR_WRITE_PROTECT: condition = ErrorCondition::ReadOnlyFilesystem; break;
    case ERROR_TOO_MANY_OPEN_FILES: condition = ErrorCondition::TooManyOpenFiles; break;
    case ERROR_NOT_ENOUGH_MEMORY: case ERROR_OUTOFMEMORY: condition = ErrorCondition::OutOfMemory; break;
    case ERROR_SHARING_VIOLATION: case ERROR_LOCK_VIOLATION: case ERROR_BUSY: condition = ErrorCondition::Busy; break;
    case ERROR_CRC: case ERROR_IO_DEVICE: case ERROR_READ_FAULT: case ERROR_WRITE_FAULT: condition = ErrorCondition::Io; break;
    case ERROR_FILENAME_EXCED_RANGE: condition = ErrorCondition::NameTooLong; break;
    case ERROR_NOT_SUPPORTED: case ERROR_INVALID_FUNCTION: condition = ErrorCondition::Unsupported; break;
    case ERROR_FILE_TOO_LARGE: condition = ErrorCondition::FileTooLarge; break;
    case ERROR_FILE_EXISTS: case ERROR_ALREADY_EXISTS: condition = ErrorCondition::AlreadyExists; break;
    case ERROR_OPERATION_ABORTED: condition = ErrorCondition::Interrupted; break;
    case ERROR_NOT_A_REPARSE_POINT: condition = ErrorCondition::InvalidArgument; break;
  }
  return filesystemError(operation, condition);
}

inline ofsn_status_t nativeFailure(NTSTATUS status,
    ErrorOperation operation = ErrorOperation::Open) noexcept {
  const auto code = static_cast<ULONG>(status);
  if (code == 0xc00000bau) return filesystemError(operation, ErrorCondition::IsDirectory);
  if (code == 0xc0000103u) return filesystemError(operation, ErrorCondition::ParentNotDirectory);
  // 重解析点和无法信任的对象仍属于安全拒绝，不伪装成普通 OS 访问错误。
  if (code == 0xc000050bu || code == 0xc0000279u || code == 0xc0000280u) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  using Translate = ULONG (WINAPI*)(NTSTATUS);
  static const auto translate = reinterpret_cast<Translate>(
      GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlNtStatusToDosError"));
  return translate ? failure(translate(status), operation)
      : filesystemError(operation, ErrorCondition::Unclassified);
}

inline std::wstring wide(std::string_view text) {
  if (text.empty() || text.size() > 16384 || text.find('\0') != std::string_view::npos) {
    throw OFSN_ERR_INVALID_ARG;
  }
  const auto size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(),
      static_cast<int>(text.size()), nullptr, 0);
  if (size == 0) throw OFSN_ERR_INVALID_ARG;
  std::wstring result(static_cast<size_t>(size), L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(),
      static_cast<int>(text.size()), result.data(), size);
  return result;
}

inline std::string utf8(std::wstring_view text) {
  if (text.empty() || text.size() > 32767U) throw OFSN_ERR_INVALID_ARG;
  const int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(),
      static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
  if (size <= 0) throw OFSN_ERR_INVALID_ARG;
  std::string result(static_cast<size_t>(size), '\0');
  if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(),
      static_cast<int>(text.size()), result.data(), size, nullptr, nullptr) != size) {
    throw OFSN_ERR_INVALID_ARG;
  }
  return result;
}

inline ofsn_status_t identity(HANDLE handle, bool directory, BY_HANDLE_FILE_INFORMATION* info,
    bool allowDirectory = false) noexcept {
  if (!GetFileInformationByHandle(handle, info)) return failure(GetLastError(), ErrorOperation::Fstat);
  const bool actualDirectory = (info->dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
  if ((info->dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
      || (!actualDirectory && info->nNumberOfLinks != 1)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (actualDirectory != directory && !(actualDirectory && allowDirectory)) {
    return filesystemError(ErrorOperation::Fstat,
        actualDirectory ? ErrorCondition::IsDirectory : ErrorCondition::ParentNotDirectory);
  }
  return OFSN_OK;
}

inline ofsn_status_t exactComponent(HANDLE handle, std::wstring_view component) noexcept {
  std::vector<wchar_t> normalized(32768U);
  const auto length = GetFinalPathNameByHandleW(handle, normalized.data(), 32768U,
      FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
  if (!length) return failure(GetLastError());
  if (length >= 32768U) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const std::wstring_view path(normalized.data(), length);
  const auto separator = path.find_last_of(L'\\');
  // 比较已打开对象的实际长名，大小写和 8.3 别名均不得改变受管 URI 所指对象。
  return separator != std::wstring_view::npos && path.substr(separator + 1) == component
      ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

inline ofsn_status_t openAnchoredLeaf(HANDLE parent, std::wstring_view leaf,
    ACCESS_MASK access, ULONG shareAccess, ULONG createDisposition, ULONG createOptions,
    Handle* out, bool* missing = nullptr,
    ErrorOperation operation = ErrorOperation::Open) noexcept {
  if (!nativeCreate()) return OFSN_ERR_NOT_SUPPORTED;
  if (leaf.empty() || leaf.size() > 32767U) return OFSN_ERR_INVALID_ARG;
  UNICODE_STRING name{};
  name.Buffer = const_cast<wchar_t*>(leaf.data());
  name.Length = static_cast<USHORT>(leaf.size() * sizeof(wchar_t));
  name.MaximumLength = name.Length;
  OBJECT_ATTRIBUTES attributes{};
  attributes.Length = sizeof(attributes);
  attributes.RootDirectory = parent;
  attributes.ObjectName = &name;
  attributes.Attributes = OBJ_CASE_INSENSITIVE;
  IO_STATUS_BLOCK io{};
  HANDLE value = INVALID_HANDLE_VALUE;
  constexpr ULONG kOpenReparse = 0x00200000u;
  constexpr ULONG kSynchronous = 0x00000020u;
  const auto status = nativeCreate()(&value, access, &attributes, &io, nullptr,
      FILE_ATTRIBUTE_NORMAL, shareAccess, createDisposition,
      kOpenReparse | kSynchronous | createOptions, nullptr, 0);
  if (status < 0) {
    const auto code = static_cast<ULONG>(status);
    if (missing) *missing = (code == 0xc0000034u || code == 0xc000003au);
    return nativeFailure(status, operation);
  }
  *out = Handle(value);
  return OFSN_OK;
}

inline ofsn_status_t relativeOpen(HANDLE parent, std::wstring_view leaf, bool directory,
    bool writable, bool create, Handle* out, bool* missing = nullptr,
    bool requireExactName = true, bool allowDirectory = false) noexcept {
  const ACCESS_MASK access = directory
      ? (FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES | SYNCHRONIZE)
      : (FILE_GENERIC_READ | (writable ? FILE_GENERIC_WRITE : 0));
  constexpr ULONG kDirectoryFile = 0x00000001u;
  constexpr ULONG kNonDirectory = 0x00000040u;
  const ULONG options = directory ? kDirectoryFile : (allowDirectory ? 0u : kNonDirectory);
  Handle opened;
  const auto status = openAnchoredLeaf(parent, leaf, access,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, create ? 3u : 1u,
      options, &opened, missing, ErrorOperation::Open);
  if (status != OFSN_OK) return status;
  BY_HANDLE_FILE_INFORMATION info{};
  const auto checked = identity(opened.value, directory, &info, allowDirectory);
  if (checked != OFSN_OK) return checked;
  if (requireExactName) {
    const auto named = exactComponent(opened.value, leaf);
    if (named != OFSN_OK) return named;
  }
  *out = std::move(opened);
  return OFSN_OK;
}

inline ofsn_status_t walkAncestors(HANDLE rootHandle, std::wstring_view relative,
    Handle* ownedParent, HANDLE* outParent, std::wstring_view* outLeaf) noexcept {
  HANDLE parent = rootHandle;
  size_t start = 0;
  while (true) {
    const auto end = relative.find(L'/', start);
    if (end == std::wstring_view::npos) {
      const auto leaf = relative.substr(start);
      if (leaf.empty()) return OFSN_ERR_INVALID_ARG;
      *outParent = parent;
      *outLeaf = leaf;
      return OFSN_OK;
    }
    const auto part = relative.substr(start, end - start);
    Handle next;
    const auto status = relativeOpen(parent, part, true, false, false, &next);
    if (status != OFSN_OK) return status;
    *ownedParent = std::move(next);
    parent = ownedParent->value;
    start = end + 1U;
  }
}

inline ofsn_status_t inspectLeafHandle(HANDLE handle, std::wstring_view leaf,
    Metadata* result) noexcept {
  if (!result || leaf.empty()) return OFSN_ERR_INVALID_ARG;
  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(handle, &info)) {
    return failure(GetLastError(), ErrorOperation::Fstat);
  }
  const bool reparse = (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
  if (reparse) {
    FILE_ATTRIBUTE_TAG_INFO tag{};
    if (!GetFileInformationByHandleEx(handle, FileAttributeTagInfo, &tag, sizeof(tag))) {
      return failure(GetLastError(), ErrorOperation::Fstat);
    }
    if (tag.ReparseTag != IO_REPARSE_TAG_SYMLINK) return OFSN_ERR_PERMISSION_DENIED;
    *result = {true, 0U, false, true};
  } else {
    const bool directory = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
    const auto checked = identity(handle, directory, &info, true);
    if (checked != OFSN_OK) return checked;
    const auto bytes = (static_cast<uint64_t>(info.nFileSizeHigh) << 32) | info.nFileSizeLow;
    *result = {true, directory ? 0U : bytes, directory, false};
  }
  return exactComponent(handle, leaf);
}

class WindowsRoot;

class WindowsMetadata final : public PreparedMetadata {
public:
  std::shared_ptr<WindowsRoot> root;
  std::wstring relative;
  bool consumed = false;
  ofsn_status_t commit(Metadata* result) noexcept override;
};

class WindowsCreateDirectory final : public PreparedCreateDirectory {
public:
  std::shared_ptr<WindowsRoot> root;
  std::wstring relative;
  bool recursive = false;
  bool consumed = false;
  ofsn_status_t commit() noexcept override;
};

class WindowsFile final : public File {
public:
  std::shared_ptr<WindowsRoot> root;
  Handle handle;
  bool writable = false, positionKnown = true, locked = false;
  uint64_t cursor = 0;
  std::mutex mutex;
  ofsn_status_t close() noexcept override {
    std::lock_guard lock(mutex);
    const auto closing = std::exchange(handle.value, INVALID_HANDLE_VALUE);
    positionKnown = false;
    const bool wasLocked = std::exchange(locked, false);
    if (closing == INVALID_HANDLE_VALUE || closing == nullptr) {
      return filesystemError(ErrorOperation::Close, ErrorCondition::BadDescriptor);
    }
    if (wasLocked) {
      OVERLAPPED ov{};
      (void)UnlockFileEx(closing, 0, MAXDWORD, MAXDWORD, &ov);
    }
    return CloseHandle(closing) ? OFSN_OK : failure(GetLastError(), ErrorOperation::Close);
  }
  ofsn_status_t size(uint64_t* byteLength) noexcept override;
  ofsn_status_t transfer(bool writing, void* bytes, uint64_t length,
      std::optional<uint64_t> position, uint64_t* count) noexcept;
  ofsn_status_t read(uint8_t* bytes, uint64_t length, std::optional<uint64_t> position,
      uint64_t* count) noexcept override {
    return transfer(false, bytes, length, position, count);
  }
  ofsn_status_t write(const uint8_t* bytes, uint64_t length, std::optional<uint64_t> position,
      uint64_t* count) noexcept override {
    return transfer(true, const_cast<uint8_t*>(bytes), length, position, count);
  }
  ofsn_status_t readRange(uint64_t offset, bool hasLength, uint64_t requestedLength,
      uint8_t* output, uint64_t capacity, uint64_t* outputLength) noexcept override;
  ofsn_status_t writeRange(uint64_t offset, const uint8_t* data,
      uint64_t dataLength, uint64_t* outputWritten) noexcept override;
  ofsn_status_t sync() noexcept override;
  ofsn_status_t truncateTo(uint64_t length) noexcept override;
  ofsn_status_t statEx(ExtendedMetadata* result) noexcept override;
  ofsn_status_t lock(bool exclusive, bool nonBlocking) noexcept override;
  ofsn_status_t unlock() noexcept override;
};

class WindowsPrepared final : public PreparedOpen {
public:
  std::unique_ptr<WindowsFile> file;
  Handle parent;
  HANDLE parentValue = INVALID_HANDLE_VALUE;
  std::wstring leaf;
  bool truncate = true;
  bool consumed = false;
  ofsn_status_t commit(std::unique_ptr<File>* result) noexcept override;
};

static_assert(sizeof(WindowsFile) <= maximumFilePayloadBytes);

class WindowsRoot final : public Root, public std::enable_shared_from_this<WindowsRoot> {
public:
  std::vector<Handle> chain;
  BY_HANDLE_FILE_INFORMATION original{};

  bool alive() const noexcept {
    BY_HANDLE_FILE_INFORMATION now{};
    return !chain.empty() && identity(chain.back().value, true, &now) == OFSN_OK
        && now.dwVolumeSerialNumber == original.dwVolumeSerialNumber
        && now.nFileIndexHigh == original.nFileIndexHigh
        && now.nFileIndexLow == original.nFileIndexLow;
  }

  ofsn_status_t rootPath(std::wstring* result) const noexcept;
  ofsn_status_t prepareMetadata(std::string_view relative,
      std::unique_ptr<PreparedMetadata>* result) noexcept override;
  ofsn_status_t prepare(std::string_view relative, bool writable,
      std::unique_ptr<PreparedOpen>* result) noexcept override;
  ofsn_status_t prepare(std::string_view relative, bool writable, bool truncate,
      std::unique_ptr<PreparedOpen>* result) noexcept override;
  ofsn_status_t prepareCreateDirectory(std::string_view relative, bool recursive,
      std::unique_ptr<PreparedCreateDirectory>* result) noexcept override;
  ofsn_status_t rmRecursive(std::string_view relative) noexcept override;
  ofsn_status_t mkdtemp(std::string_view relative, std::string* result) noexcept override;
  ofsn_status_t lstat(std::string_view relative, Metadata* result) noexcept override;
  ofsn_status_t symlink(std::string_view linkRelative, std::string_view targetRelative,
      std::optional<bool> isDirectory) noexcept override;
  ofsn_status_t readlink(std::string_view relative, std::string* result) noexcept override;
  ofsn_status_t realpath(std::string_view relative, std::string* result) noexcept override;
  ofsn_status_t chmod(std::string_view relative, uint32_t mode) noexcept override;
  ofsn_status_t utimes(std::string_view relative, int64_t atimeMs, int64_t mtimeMs) noexcept override;
  ofsn_status_t watchOpen(std::string_view relative, bool recursive,
      std::shared_ptr<Watcher>* result) noexcept override;
  ofsn_status_t prepareExclusive(std::string_view relative, bool privateAcl,
      std::unique_ptr<PreparedOpen>* result) noexcept override;
  ofsn_status_t statEx(std::string_view relative, bool followSymlinks,
      ExtendedMetadata* result) noexcept override;
  ofsn_status_t hardLink(std::string_view existingRelative,
      std::string_view newRelative) noexcept override;
  ofsn_status_t fsyncDir(std::string_view relative) noexcept override;
  ofsn_status_t statfs(std::string_view relative, FilesystemStats* result) noexcept override;
  ofsn_status_t writeAtomic(std::string_view relative, const uint8_t* data,
      uint64_t length, bool privateAcl) noexcept override;
  ofsn_status_t cpRecursive(std::string_view sourceRelative,
      std::string_view targetRelative, bool overwrite) noexcept override;
  ofsn_status_t mkstemp(std::string_view prefixRelative, std::string* outRelative,
      std::unique_ptr<File>* outFile) noexcept override;
  ofsn_status_t verifyPrivateAccess(std::string_view relative) noexcept override;
};

}  // namespace ofsl::pal::filesystem::win_detail

#endif

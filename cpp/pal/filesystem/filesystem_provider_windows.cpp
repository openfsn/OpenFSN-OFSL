// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
// Windows 可信应用 Provider：以句柄链锚定全部文件与目录访问，并拆分 Phase 3 至独立 .inc 保持单文件 <= 38 KB。
#include "filesystem_windows_internal.hpp"
#include "filesystem_windows_phase3.inc"
#include "filesystem_advanced_windows.inc"
#include "../../runtime/ofsn_security_limits.h"

#if defined(_WIN32)

namespace ofsl::pal::filesystem {
namespace win_detail {

ofsn_status_t WindowsRoot::rootPath(std::wstring* result) const noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  return finalPathOfHandle(chain.back().value, result);
}

ofsn_status_t WindowsRoot::prepareMetadata(std::string_view relative,
    std::unique_ptr<PreparedMetadata>* result) noexcept {
  try {
    if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
    auto pending = std::make_unique<WindowsMetadata>();
    pending->root = shared_from_this();
    pending->relative = wide(relative);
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

ofsn_status_t WindowsRoot::prepare(std::string_view relative, bool writable,
    std::unique_ptr<PreparedOpen>* result) noexcept {
  return prepare(relative, writable, true, result);
}

ofsn_status_t WindowsRoot::prepare(std::string_view relative, bool writable, bool truncate,
    std::unique_ptr<PreparedOpen>* result) noexcept {
  try {
    if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
    auto pending = std::make_unique<WindowsPrepared>();
    pending->file = std::make_unique<WindowsFile>();
    pending->file->root = shared_from_this();
    pending->file->writable = writable;
    pending->truncate = truncate;
    auto path = wide(relative);
    HANDLE parent = chain.back().value;
    size_t start = 0;
    while (true) {
      const auto end = path.find(L'/', start);
      if (end == std::wstring::npos) {
        pending->leaf = path.substr(start);
        break;
      }
      Handle directory;
      const auto status = relativeOpen(parent,
          std::wstring_view(path).substr(start, end - start), true, false, false, &directory);
      if (status != OFSN_OK) return status;
      pending->parent = std::move(directory);
      parent = pending->parent.value;
      start = end + 1;
    }
    pending->parentValue = parent;
    bool missing = false;
    const auto status = relativeOpen(parent, pending->leaf, false, writable, false,
        &pending->file->handle, &missing, true, !writable);
    if (status != OFSN_OK && !(writable && missing)) return status;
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

ofsn_status_t WindowsRoot::prepareCreateDirectory(std::string_view relative, bool recursive,
    std::unique_ptr<PreparedCreateDirectory>* result) noexcept {
  try {
    if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
    auto pending = std::make_unique<WindowsCreateDirectory>();
    pending->root = shared_from_this();
    pending->relative = wide(relative);
    pending->recursive = recursive;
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

ofsn_status_t WindowsCreateDirectory::commit() noexcept {
  if (consumed) return OFSN_ERR_BUSY;
  consumed = true;
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (!nativeCreate()) return OFSN_ERR_NOT_SUPPORTED;
  Handle ownedParent;
  HANDLE parent = root->chain.back().value;
  size_t start = 0;
  constexpr ULONG openReparse = 0x00200000u, synchronous = 0x00000020u, directoryFile = 0x00000001u;
  constexpr ULONG fileCreate = 2u;
  const ACCESS_MASK dirAccess = FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES | SYNCHRONIZE;
  while (start < relative.size()) {
    const auto end = relative.find(L'/', start);
    const bool isLeaf = (end == std::wstring::npos);
    const auto part = std::wstring_view(relative).substr(
        start, isLeaf ? (relative.size() - start) : (end - start));
    if (part.empty() || part.size() > 32767) return OFSN_ERR_INVALID_ARG;
    if (!isLeaf) {
      Handle next;
      bool missing = false;
      auto status = relativeOpen(parent, part, true, false, false, &next, &missing);
      if (status != OFSN_OK) {
        if (!missing || !recursive) return status;
        UNICODE_STRING name{};
        name.Buffer = const_cast<wchar_t*>(part.data());
        name.Length = static_cast<USHORT>(part.size() * sizeof(wchar_t));
        name.MaximumLength = name.Length;
        OBJECT_ATTRIBUTES attributes{};
        attributes.Length = sizeof(attributes);
        attributes.RootDirectory = parent;
        attributes.ObjectName = &name;
        attributes.Attributes = OBJ_CASE_INSENSITIVE;
        IO_STATUS_BLOCK io{};
        HANDLE createdRaw = INVALID_HANDLE_VALUE;
        const auto ntStatus = nativeCreate()(&createdRaw, dirAccess, &attributes, &io, nullptr,
            FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            fileCreate, openReparse | synchronous | directoryFile, nullptr, 0);
        if (ntStatus < 0) {
          if (static_cast<ULONG>(ntStatus) == 0xc0000035u) {
            status = relativeOpen(parent, part, true, false, false, &next);
            if (status != OFSN_OK) return status;
          } else {
            return nativeFailure(ntStatus, ErrorOperation::Open);
          }
        } else {
          Handle created(createdRaw);
          BY_HANDLE_FILE_INFORMATION info{};
          status = identity(created.value, true, &info);
          if (status != OFSN_OK) return status;
          status = exactComponent(created.value, part);
          if (status != OFSN_OK) return status;
          next = std::move(created);
        }
      }
      ownedParent = std::move(next);
      parent = ownedParent.value;
      start = end + 1;
      continue;
    }
    UNICODE_STRING name{};
    name.Buffer = const_cast<wchar_t*>(part.data());
    name.Length = static_cast<USHORT>(part.size() * sizeof(wchar_t));
    name.MaximumLength = name.Length;
    OBJECT_ATTRIBUTES attributes{};
    attributes.Length = sizeof(attributes);
    attributes.RootDirectory = parent;
    attributes.ObjectName = &name;
    attributes.Attributes = OBJ_CASE_INSENSITIVE;
    IO_STATUS_BLOCK io{};
    HANDLE createdRaw = INVALID_HANDLE_VALUE;
    const auto ntStatus = nativeCreate()(&createdRaw, dirAccess, &attributes, &io, nullptr,
        FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        fileCreate, openReparse | synchronous | directoryFile, nullptr, 0);
    if (ntStatus >= 0) {
      Handle created(createdRaw);
      BY_HANDLE_FILE_INFORMATION info{};
      const auto checked = identity(created.value, true, &info);
      if (checked != OFSN_OK) return checked;
      return exactComponent(created.value, part);
    }
    if (static_cast<ULONG>(ntStatus) == 0xc0000035u) {
      if (!recursive) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
      Handle existing;
      const auto opened = relativeOpen(parent, part, true, false, false, &existing);
      if (opened != OFSN_OK) {
        if (opened == OFSN_FILESYSTEM_IO_ERR_FSTAT_OPERATION_NOT_PERMITTED
            || opened == OFSN_FILESYSTEM_IO_ERR_OPEN_PARENT_NOT_DIRECTORY) {
          return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
        }
        return opened;
      }
      return OFSN_OK;
    }
    return nativeFailure(ntStatus, ErrorOperation::Open);
  }
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t WindowsMetadata::commit(Metadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (consumed) return OFSN_ERR_BUSY;
  consumed = true;
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  Handle ownedParent;
  HANDLE parent = root->chain.back().value;
  size_t start = 0;
  while (true) {
    const auto end = relative.find(L'/', start);
    if (end == std::wstring::npos) break;
    Handle next;
    bool missing = false;
    const auto status = relativeOpen(parent,
        std::wstring_view(relative).substr(start, end - start), true, false, false, &next, &missing);
    if (status != OFSN_OK) {
      if (missing) { *result = {}; return OFSN_OK; }
      return status;
    }
    ownedParent = std::move(next);
    parent = ownedParent.value;
    start = end + 1;
  }
  const auto leaf = std::wstring_view(relative).substr(start);
  Handle handle;
  bool missing = false;
  const auto status = openAnchoredLeaf(parent, leaf, FILE_READ_ATTRIBUTES | SYNCHRONIZE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 1u, 0u,
      &handle, &missing, ErrorOperation::Stat);
  if (status != OFSN_OK) {
    if (missing) { *result = {}; return OFSN_OK; }
    return status;
  }
  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(handle.value, &info)) {
    return failure(GetLastError(), ErrorOperation::Fstat);
  }
  const bool directory = (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
  const auto checked = identity(handle.value, directory, &info);
  if (checked != OFSN_OK) return checked;
  const auto named = exactComponent(handle.value, leaf);
  if (named != OFSN_OK) return named;
  *result = {true,
      directory ? 0 : (static_cast<uint64_t>(info.nFileSizeHigh) << 32) | info.nFileSizeLow,
      directory, false};
  return OFSN_OK;
}

ofsn_status_t WindowsFile::size(uint64_t* byteLength) noexcept {
  if (!byteLength) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  BY_HANDLE_FILE_INFORMATION info{};
  const auto status = identity(handle.value, false, &info, !writable);
  if (status != OFSN_OK) return status;
  *byteLength = (static_cast<uint64_t>(info.nFileSizeHigh) << 32) | info.nFileSizeLow;
  return OFSN_OK;
}

ofsn_status_t WindowsPrepared::commit(std::unique_ptr<File>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result || consumed || !file) return OFSN_ERR_BUSY;
  consumed = true;
  if (!file->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  BY_HANDLE_FILE_INFORMATION info{};
  auto status = identity(parentValue, true, &info);
  if (status != OFSN_OK) return status;
  if (file->handle.value == INVALID_HANDLE_VALUE) {
    status = relativeOpen(parentValue, leaf, false, file->writable, file->writable,
        &file->handle, nullptr, true, !file->writable);
    if (status != OFSN_OK) return status;
  }
  status = identity(file->handle.value, false, &info, !file->writable);
  if (status != OFSN_OK) return status;
  if (file->writable && truncate) {
    LARGE_INTEGER zero{};
    if (!SetFilePointerEx(file->handle.value, zero, nullptr, FILE_BEGIN)
        || !SetEndOfFile(file->handle.value)) {
      return failure(GetLastError());
    }
  }
  *result = std::move(file);
  return OFSN_OK;
}

ofsn_status_t WindowsFile::transfer(bool writing, void* bytes, uint64_t length,
    std::optional<uint64_t> position, uint64_t* count) noexcept {
  if (!count || (!bytes && length)) return OFSN_ERR_NULL_PTR;
  const auto shape = validateTransfer(length, position);
  if (shape != OFSN_OK) return shape;
  std::lock_guard lock(mutex);
  if (!positionKnown || !root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (writing && !writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  const auto offset = position.value_or(cursor);
  if (offset > static_cast<uint64_t>((std::numeric_limits<int64_t>::max)()) - length) {
    return OFSN_ERR_INVALID_ARG;
  }
  BY_HANDLE_FILE_INFORMATION info{};
  const auto checked = identity(handle.value, false, &info, !writable);
  if (checked != OFSN_OK) return checked;
  if ((info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) {
    return filesystemError(ErrorOperation::Read, ErrorCondition::IsDirectory);
  }
  if (!length) { *count = 0; return OFSN_OK; }
  LARGE_INTEGER location{};
  location.QuadPart = static_cast<LONGLONG>(offset);
  if (!SetFilePointerEx(handle.value, location, nullptr, FILE_BEGIN)) {
    const auto error = GetLastError();
    positionKnown = false;
    return failure(error, writing ? ErrorOperation::Write : ErrorOperation::Read);
  }
  DWORD actual = 0;
  const auto ok = writing
      ? WriteFile(handle.value, bytes, static_cast<DWORD>(length), &actual, nullptr)
      : ReadFile(handle.value, bytes, static_cast<DWORD>(length), &actual, nullptr);
  if (!ok) {
    const auto error = GetLastError();
    positionKnown = false;
    return failure(error, writing ? ErrorOperation::Write : ErrorOperation::Read);
  }
  if (!position) cursor += actual;
  *count = actual;
  return OFSN_OK;
}

ofsn_status_t WindowsFile::readRange(uint64_t offset, bool hasLength,
    uint64_t requestedLength, uint8_t* output, uint64_t capacity,
    uint64_t* outputLength) noexcept {
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (handle.value == INVALID_HANDLE_VALUE || handle.value == nullptr) {
    return filesystemError(ErrorOperation::Read, ErrorCondition::BadDescriptor);
  }
  BY_HANDLE_FILE_INFORMATION info{};
  const auto checked = identity(handle.value, false, &info, !writable);
  if (checked != OFSN_OK) return checked;
  if ((info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) {
    return filesystemError(ErrorOperation::Read, ErrorCondition::IsDirectory);
  }
  const int fd = _open_osfhandle(
      reinterpret_cast<intptr_t>(handle.value), (writable ? _O_RDWR : _O_RDONLY) | _O_BINARY);
  if (fd < 0) return OFSN_ERR_RESOURCE_EXHAUSTED;
  handle.value = INVALID_HANDLE_VALUE;
  positionKnown = false;
  return detail::readLibuvFd(fd, offset, hasLength, requestedLength, output, capacity, outputLength);
#else
  (void)offset; (void)hasLength; (void)requestedLength; (void)output; (void)capacity; (void)outputLength;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t WindowsFile::writeRange(uint64_t offset, const uint8_t* data,
    uint64_t dataLength, uint64_t* outputWritten) noexcept {
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)
  std::lock_guard lock(mutex);
  if (!writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (handle.value == INVALID_HANDLE_VALUE || handle.value == nullptr) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  }
  BY_HANDLE_FILE_INFORMATION info{};
  const auto checked = identity(handle.value, false, &info);
  if (checked != OFSN_OK) return checked;
  if ((info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::IsDirectory);
  }
  const int fd = _open_osfhandle(reinterpret_cast<intptr_t>(handle.value), _O_RDWR | _O_BINARY);
  if (fd < 0) return OFSN_ERR_RESOURCE_EXHAUSTED;
  handle.value = INVALID_HANDLE_VALUE;
  positionKnown = false;
  return detail::writeLibuvFd(fd, offset, data, dataLength, outputWritten);
#else
  (void)offset; (void)data; (void)dataLength; (void)outputWritten;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace win_detail

ofsn_status_t validateTransfer(uint64_t length, std::optional<uint64_t> position) noexcept {
  constexpr auto maximum = static_cast<uint64_t>((std::numeric_limits<int64_t>::max)());
  return length > OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX
      || length > MAXDWORD
      || (position && (*position > maximum || length > maximum - *position))
      ? OFSN_ERR_INVALID_ARG : OFSN_OK;
}

ofsn_status_t validatePlatformRoot(const RootConfig& config) noexcept {
  try {
    auto path = win_detail::wide(config.nativePath);
    for (auto& c : path) if (c == L'/') c = L'\\';
    if (path.rfind(L"\\\\", 0) == 0) return OFSN_ERR_NOT_SUPPORTED;
    if (path.size() < 3 || path[1] != L':' || path[2] != L'\\'
        || !((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z'))) {
      return OFSN_ERR_INVALID_ARG;
    }
    size_t start = 3;
    while (start < path.size()) {
      const auto end = path.find(L'\\', start);
      const auto part = std::wstring_view(path).substr(
          start, end == std::wstring::npos ? end : end - start);
      if (part.empty() || part == L"." || part == L".." || part.back() == L'.' || part.back() == L' '
          || part.find(L':') != std::wstring_view::npos) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (end == std::wstring::npos) break;
      start = end + 1;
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

ofsn_status_t preparePlatformRoot(const RootConfig& config, std::shared_ptr<Root>* result) noexcept {
  try {
    auto path = win_detail::wide(config.nativePath);
    for (auto& c : path) if (c == L'/') c = L'\\';
    // 首批只准入盘符路径；UNC/设备路径的等价对象约束未验收，明确拒绝。
    if (path.size() < 3 || path[1] != L':' || path[2] != L'\\'
        || !((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z'))) {
      return OFSN_ERR_NOT_SUPPORTED;
    }
    auto root = std::make_shared<win_detail::WindowsRoot>();
    const auto drive = L"\\\\?\\" + path.substr(0, 3);
    win_detail::Handle base(CreateFileW(drive.c_str(),
        FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr));
    if (base.value == INVALID_HANDLE_VALUE) return win_detail::failure(GetLastError());
    BY_HANDLE_FILE_INFORMATION info{};
    auto status = win_detail::identity(base.value, true, &info);
    if (status != OFSN_OK) return status;
    root->chain.push_back(std::move(base));
    size_t start = 3;
    while (start < path.size()) {
      const auto end = path.find(L'\\', start);
      const auto part = std::wstring_view(path).substr(
          start, end == std::wstring::npos ? end : end - start);
      if (part.empty() || part == L"." || part == L".." || part.back() == L'.' || part.back() == L' '
          || part.find(L':') != std::wstring_view::npos) {
        return OFSN_ERR_INVALID_ARG;
      }
      win_detail::Handle child;
      status = win_detail::relativeOpen(root->chain.back().value, part, true, false, false,
          &child, nullptr, false);
      if (status != OFSN_OK) return status;
      root->chain.push_back(std::move(child));
      if (end == std::wstring::npos) break;
      start = end + 1;
    }
    status = win_detail::identity(root->chain.back().value, true, &root->original);
    if (status != OFSN_OK) return status;
    *result = std::move(root);
    return OFSN_OK;
  } catch (ofsn_status_t status) {
    return status;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

}  // namespace ofsl::pal::filesystem

#endif

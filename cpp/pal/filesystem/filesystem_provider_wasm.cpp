// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
#include "filesystem_provider.hpp"
#include "filesystem_errors.hpp"
#include "../../runtime/ofsn_random.h"
#include "../../runtime/ofsn_security_limits.h"
#if defined(__EMSCRIPTEN__)
#include <atomic>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <dirent.h>
#include <fcntl.h>
#include <limits>
#include <mutex>
#include <new>
#include <sys/stat.h>
#include <unistd.h>
#include <utility>
#include <vector>
#include <emscripten/emscripten.h>
#if defined(OFSL_WASMFS_OPFS_ENABLED)
#include <emscripten/wasmfs.h>
#else
EM_JS(int, ofsl_mount_private_memfs, (const char* raw), {
  const path = UTF8ToString(raw);
  let created = false;
  try { FS.mkdir(path, 448); created = true; FS.mount(MEMFS, {}, path); return 0; }
  catch (error) { if (created) { try { FS.rmdir(path); } catch (_) {} } return -1; }
});
EM_JS(void, ofsl_unmount_private_memfs, (const char* raw), {
  const path = UTF8ToString(raw);
  try { FS.unmount(path); FS.rmdir(path); } catch (_) {}
});
#endif

namespace ofsl::pal::filesystem {
namespace {
class Descriptor final {
public:
  int value = -1;
  Descriptor() = default;
  explicit Descriptor(int raw) : value(raw) {}
  ~Descriptor() { if (value >= 0) ::close(value); }
  Descriptor(Descriptor&& other) noexcept : value(std::exchange(other.value, -1)) {}
  Descriptor& operator=(Descriptor&& other) noexcept {
    if (this != &other) { Descriptor previous(std::exchange(value, std::exchange(other.value, -1))); }
    return *this;
  }
  Descriptor(const Descriptor&) = delete;
};
ofsn_status_t failure(ErrorOperation operation = ErrorOperation::Open) noexcept {
  const auto error = errno;
  ErrorCondition condition = ErrorCondition::Unclassified;
  switch (error) {
    case ENOENT: condition = ErrorCondition::NotFound; break;
    case ENOTDIR: condition = ErrorCondition::ParentNotDirectory; break;
    case EISDIR: condition = ErrorCondition::IsDirectory; break;
    case EACCES: condition = ErrorCondition::AccessDenied; break;
    case EPERM: condition = ErrorCondition::OperationNotPermitted; break;
    case EBADF: condition = ErrorCondition::BadDescriptor; break;
    case EINVAL: condition = ErrorCondition::InvalidArgument; break;
    case ENOSPC: condition = ErrorCondition::NoSpace; break;
    case EROFS: condition = ErrorCondition::ReadOnlyFilesystem; break;
    case EMFILE: condition = ErrorCondition::TooManyOpenFiles; break;
    case ENFILE: condition = ErrorCondition::FileTableFull; break;
    case ENOMEM: condition = ErrorCondition::OutOfMemory; break;
    case EBUSY: condition = ErrorCondition::Busy; break;
    case EIO: condition = ErrorCondition::Io; break;
    case ENAMETOOLONG: condition = ErrorCondition::NameTooLong; break;
    case ENOSYS: case ENOTSUP: condition = ErrorCondition::Unsupported; break;
    case ELOOP: return OFSN_ERR_PERMISSION_DENIED;
    case EFBIG: case EOVERFLOW: condition = ErrorCondition::FileTooLarge; break;
    case EEXIST: condition = ErrorCondition::AlreadyExists; break;
    case EINTR: condition = ErrorCondition::Interrupted; break;
  }
  return filesystemError(operation, condition);
}
ofsn_status_t identity(int fd, bool directory, struct stat* info, bool allowDirectory = false) noexcept {
  if (::fstat(fd, info) != 0) return failure(ErrorOperation::Fstat);
  if (directory ? !S_ISDIR(info->st_mode) : (!S_ISREG(info->st_mode) && !(allowDirectory && S_ISDIR(info->st_mode)))) return OFSN_ERR_PERMISSION_DENIED;
  if (!S_ISDIR(info->st_mode) && info->st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
  return OFSN_OK;
}
class WasmRoot;
class WasmMetadata final : public PreparedMetadata {
public:
  std::shared_ptr<WasmRoot> root;
  std::string relative;
  bool consumed = false;
  ofsn_status_t commit(Metadata* result) noexcept override;
};
class WasmCreateDirectory final : public PreparedCreateDirectory {
public:
  std::shared_ptr<WasmRoot> root;
  std::string relative;
  bool recursive = false;
  bool consumed = false;
  ofsn_status_t commit() noexcept override;
};
class WasmFile final : public File {
public:
  std::shared_ptr<WasmRoot> root;
  Descriptor descriptor;
  bool writable = false, positionKnown = true;
  uint64_t cursor = 0;
  std::mutex mutex;
  ofsn_status_t close() noexcept override {
    std::lock_guard lock(mutex);
    const auto closing = std::exchange(descriptor.value, -1);
    positionKnown = false;
    if (closing < 0) return filesystemError(ErrorOperation::Close, ErrorCondition::BadDescriptor);
    return ::close(closing) == 0 ? OFSN_OK : failure(ErrorOperation::Close);
  }
  ofsn_status_t size(uint64_t* byteLength) noexcept override;
  ofsn_status_t transfer(bool writing, void* bytes, uint64_t length, std::optional<uint64_t> position, uint64_t* count) noexcept;
  ofsn_status_t read(uint8_t* bytes, uint64_t length, std::optional<uint64_t> position, uint64_t* count) noexcept override {
    return transfer(false, bytes, length, position, count);
  }
  ofsn_status_t write(const uint8_t* bytes, uint64_t length, std::optional<uint64_t> position, uint64_t* count) noexcept override {
    return transfer(true, const_cast<uint8_t*>(bytes), length, position, count);
  }
  ofsn_status_t sync() noexcept override;
  ofsn_status_t truncateTo(uint64_t length) noexcept override;
};
class WasmPrepared final : public PreparedOpen {
public:
  Descriptor parent;
  int parentValue = -1;
  std::string leaf;
  std::unique_ptr<WasmFile> file;
  bool truncate = true;
  bool consumed = false;
  ofsn_status_t commit(std::unique_ptr<File>* result) noexcept override;
};
static_assert(sizeof(WasmFile) <= maximumFilePayloadBytes);
class WasmRoot final : public Root, public std::enable_shared_from_this<WasmRoot> {
public:
  Descriptor descriptor;
  std::string path;
  bool persistent = false;
  struct stat original{};
  bool alive() const noexcept {
    struct stat current{};
    return identity(descriptor.value, true, &current) == OFSN_OK && current.st_dev == original.st_dev
        && current.st_ino == original.st_ino && current.st_nlink != 0;
  }
  ~WasmRoot() override;
  ofsn_status_t prepareMetadata(std::string_view relative, std::unique_ptr<PreparedMetadata>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<WasmMetadata>();
      pending->root = shared_from_this(); pending->relative = relative;
      *result = std::move(pending); return OFSN_OK;
    } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { return OFSN_ERR_INTERNAL; }
  }
  ofsn_status_t prepare(std::string_view relative, bool writable, std::unique_ptr<PreparedOpen>* result) noexcept override {
    return prepare(relative, writable, true, result);
  }
  ofsn_status_t prepare(std::string_view relative, bool writable, bool truncate, std::unique_ptr<PreparedOpen>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<WasmPrepared>(); pending->file = std::make_unique<WasmFile>();
      pending->file->root = shared_from_this(); pending->file->writable = writable;
      pending->truncate = truncate;
      int parent = descriptor.value; size_t start = 0;
      while (true) {
        const auto end = relative.find('/', start);
        const auto part = std::string(relative.substr(start, end == std::string_view::npos ? end : end - start));
        if (end == std::string_view::npos) { pending->leaf = part; break; }
        Descriptor next(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (next.value < 0) return failure();
        struct stat info{}; const auto status = identity(next.value, true, &info); if (status != OFSN_OK) return status;
        pending->parent = std::move(next); parent = pending->parent.value; start = end + 1;
      }
      pending->parentValue = parent;
      pending->file->descriptor = Descriptor(::openat(parent, pending->leaf.c_str(),
          (writable ? O_RDWR : O_RDONLY) | O_NOFOLLOW | O_CLOEXEC));
      if (pending->file->descriptor.value < 0) {
        if (!writable || errno != ENOENT) return failure();
      } else {
        struct stat info{}; const auto status = identity(pending->file->descriptor.value, false, &info, !writable);
        if (status != OFSN_OK) return status;
      }
      *result = std::move(pending); return OFSN_OK;
    } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { return OFSN_ERR_INTERNAL; }
  }
  ofsn_status_t prepareCreateDirectory(std::string_view relative, bool recursive,
      std::unique_ptr<PreparedCreateDirectory>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<WasmCreateDirectory>();
      pending->root = shared_from_this();
      pending->relative = relative;
      pending->recursive = recursive;
      *result = std::move(pending);
      return OFSN_OK;
    } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { return OFSN_ERR_INTERNAL; }
  }
  ofsn_status_t rmRecursive(std::string_view relative) noexcept override;
  ofsn_status_t mkdtemp(std::string_view relative, std::string* result) noexcept override;
  ofsn_status_t lstat(std::string_view relative, Metadata* result) noexcept override;
};
ofsn_status_t WasmCreateDirectory::commit() noexcept {
  if (consumed) return OFSN_ERR_BUSY;
  consumed = true;
  try {
    if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
    Descriptor ownedParent;
    int parent = root->descriptor.value;
    size_t start = 0;
    while (start < relative.size()) {
      const auto end = relative.find('/', start);
      const bool isLeaf = (end == std::string::npos);
      const std::string part = relative.substr(start, isLeaf ? (relative.size() - start) : (end - start));
      if (!isLeaf) {
        Descriptor next(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (next.value < 0) {
          const int openErr = errno;
          if (openErr != ENOENT || !recursive) return failure();
          if (::mkdirat(parent, part.c_str(), 0700) != 0 && errno != EEXIST) return failure();
          next = Descriptor(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
          if (next.value < 0) return failure();
        }
        struct stat info{};
        const auto status = identity(next.value, true, &info);
        if (status != OFSN_OK) return status;
        ownedParent = std::move(next);
        parent = ownedParent.value;
        start = end + 1;
        continue;
      }
      if (::mkdirat(parent, part.c_str(), 0700) == 0) {
        Descriptor created(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (created.value < 0) return failure();
        struct stat info{};
        return identity(created.value, true, &info);
      }
      if (errno == EEXIST) {
        if (!recursive) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
        Descriptor existing(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (existing.value < 0) {
          if (errno == ENOTDIR) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
          return failure();
        }
        struct stat info{};
        return identity(existing.value, true, &info);
      }
      return failure();
    }
    return OFSN_ERR_INVALID_ARG;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}
ofsn_status_t WasmMetadata::commit(Metadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (consumed) return OFSN_ERR_BUSY;
  consumed = true;
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  Descriptor ownedParent; int parent = root->descriptor.value; size_t start = 0;
  while (true) {
    const auto end = relative.find('/', start);
    if (end == std::string::npos) break;
    const auto part = relative.substr(start, end - start);
    Descriptor next(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (next.value < 0) { if (errno == ENOENT) { *result = {}; return OFSN_OK; } return failure(); }
    struct stat info{}; const auto status = identity(next.value, true, &info); if (status != OFSN_OK) return status;
    ownedParent = std::move(next); parent = ownedParent.value; start = end + 1;
  }
  struct stat info{};
  if (::fstatat(parent, relative.c_str() + start, &info, AT_SYMLINK_NOFOLLOW) != 0) {
    if (errno == ENOENT) { *result = {}; return OFSN_OK; } return failure(ErrorOperation::Stat);
  }
  const bool directory = S_ISDIR(info.st_mode);
  if (!directory && (!S_ISREG(info.st_mode) || info.st_nlink != 1)) return OFSN_ERR_PERMISSION_DENIED;
  if (info.st_size < 0) return OFSN_ERR_INTERNAL;
  *result = {true, directory ? 0 : static_cast<uint64_t>(info.st_size), directory}; return OFSN_OK;
}
ofsn_status_t WasmFile::size(uint64_t* byteLength) noexcept {
  if (!byteLength) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct stat info{}; const auto status = identity(descriptor.value, false, &info, !writable); if (status != OFSN_OK) return status;
  if (info.st_size < 0) return OFSN_ERR_INTERNAL;
  *byteLength = static_cast<uint64_t>(info.st_size); return OFSN_OK;
}
WasmRoot::~WasmRoot() {
  descriptor = Descriptor();
  // 持久 OPFS 根析构仅关闭目录句柄，保留持久数据；易失挂载由最后一个引用卸载。
  if (!persistent && !path.empty()) {
#if defined(OFSL_WASMFS_OPFS_ENABLED)
    (void)wasmfs_unmount(path.c_str());
    (void)::rmdir(path.c_str());
#else
    ofsl_unmount_private_memfs(path.c_str());
#endif
  }
}
ofsn_status_t WasmPrepared::commit(std::unique_ptr<File>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result || consumed || !file) return OFSN_ERR_BUSY;
  consumed = true;
  if (!file->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct stat info{}; auto status = identity(parentValue, true, &info); if (status != OFSN_OK) return status;
  if (file->descriptor.value < 0) {
    file->descriptor = Descriptor(::openat(parentValue, leaf.c_str(), O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600));
    if (file->descriptor.value < 0) return failure();
  }
  status = identity(file->descriptor.value, false, &info, !file->writable); if (status != OFSN_OK) return status;
  if (file->writable && truncate && ::ftruncate(file->descriptor.value, 0) != 0) return failure(ErrorOperation::Open);
  *result = std::move(file); return OFSN_OK;
}
ofsn_status_t WasmFile::transfer(bool writing, void* bytes, uint64_t length,
    std::optional<uint64_t> position, uint64_t* count) noexcept {
  if (!count || (!bytes && length)) return OFSN_ERR_NULL_PTR;
  constexpr auto maximum = static_cast<uint64_t>(std::numeric_limits<off_t>::max());
  const auto shape = validateTransfer(length, position); if (shape != OFSN_OK) return shape;
  std::lock_guard lock(mutex);
  if (!positionKnown || !root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (writing && !writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  const auto offset = position.value_or(cursor);
  if (offset > maximum - length) return OFSN_ERR_INVALID_ARG;
  struct stat info{}; const auto checked = identity(descriptor.value, false, &info, !writable); if (checked != OFSN_OK) return checked;
  if (S_ISDIR(info.st_mode)) return filesystemError(ErrorOperation::Read, ErrorCondition::IsDirectory);
  if (!length) { *count = 0; return OFSN_OK; }
  const auto actual = writing ? ::pwrite(descriptor.value, bytes, static_cast<size_t>(length), static_cast<off_t>(offset))
      : ::pread(descriptor.value, bytes, static_cast<size_t>(length), static_cast<off_t>(offset));
  if (actual < 0) { const auto status = failure(writing ? ErrorOperation::Write : ErrorOperation::Read); positionKnown = false; return status; }
  if (!position) cursor += static_cast<uint64_t>(actual);
  *count = static_cast<uint64_t>(actual); return OFSN_OK;
}
ofsn_status_t WasmFile::sync() noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  return ::fsync(descriptor.value) == 0 ? OFSN_OK : failure(ErrorOperation::Write);
}
ofsn_status_t WasmFile::truncateTo(uint64_t length) noexcept {
  constexpr auto maximum = static_cast<uint64_t>((std::numeric_limits<off_t>::max)());
  if (length > maximum) return OFSN_ERR_INVALID_ARG;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (!writable || descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  return ::ftruncate(descriptor.value, static_cast<off_t>(length)) == 0 ? OFSN_OK : failure(ErrorOperation::Write);
}

struct WasmDirGuard final {
  DIR* dir = nullptr;
  ~WasmDirGuard() { if (dir) ::closedir(dir); }
  void reset() noexcept { if (dir) { ::closedir(dir); dir = nullptr; } }
};

constexpr unsigned kMaxWasmRecursiveDepth = 64U;

ofsn_status_t walkWasmAncestors(int rootFd, std::string_view relative, Descriptor* ownedParent,
    int* outParent, std::string* outLeaf) {
  int parent = rootFd;
  size_t start = 0;
  while (true) {
    const auto end = relative.find('/', start);
    const std::string part(relative.substr(start, end == std::string_view::npos ? end : end - start));
    if (end == std::string_view::npos) {
      *outParent = parent;
      *outLeaf = part;
      return OFSN_OK;
    }
    Descriptor next(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (next.value < 0) return failure();
    struct stat info{};
    const auto status = identity(next.value, true, &info);
    if (status != OFSN_OK) return status;
    *ownedParent = std::move(next);
    parent = ownedParent->value;
    start = end + 1U;
  }
}

ofsn_status_t removeWasmTree(int parentFd, const char* leaf, unsigned depth) noexcept {
  struct stat info{};
  if (::fstatat(parentFd, leaf, &info, AT_SYMLINK_NOFOLLOW) != 0) {
    return failure(ErrorOperation::Open);
  }
  if (S_ISLNK(info.st_mode)) {
    // 遇符号链接仅删除链接本体，不跟随递归目标。
    return ::unlinkat(parentFd, leaf, 0) == 0 ? OFSN_OK : failure(ErrorOperation::Open);
  }
  if (S_ISREG(info.st_mode)) {
    if (info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    return ::unlinkat(parentFd, leaf, 0) == 0 ? OFSN_OK : failure(ErrorOperation::Open);
  }
  if (!S_ISDIR(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
  if (depth >= kMaxWasmRecursiveDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;

  Descriptor dirFd(::openat(parentFd, leaf, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
  if (dirFd.value < 0) return failure(ErrorOperation::Open);
  struct stat dirStat{};
  const auto status = identity(dirFd.value, true, &dirStat);
  if (status != OFSN_OK) return status;

  Descriptor scanFd(::openat(dirFd.value, ".", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
  if (scanFd.value < 0) return failure(ErrorOperation::Open);
  WasmDirGuard stream;
  stream.dir = ::fdopendir(scanFd.value);
  if (!stream.dir) return failure(ErrorOperation::Open);
  scanFd.value = -1;

  std::vector<std::string> children;
  while (true) {
    errno = 0;
    const auto* entry = ::readdir(stream.dir);
    if (!entry) {
      if (errno != 0) return failure(ErrorOperation::Read);
      break;
    }
    if (std::strcmp(entry->d_name, ".") == 0 || std::strcmp(entry->d_name, "..") == 0) continue;
    if (!validUri(std::string("osfile://rm/") + entry->d_name)) return OFSN_ERR_PERMISSION_DENIED;
    children.emplace_back(entry->d_name);
  }
  stream.reset();

  for (const auto& child : children) {
    const auto childStatus = removeWasmTree(dirFd.value, child.c_str(), depth + 1U);
    if (childStatus != OFSN_OK) return childStatus;
  }
  return ::unlinkat(parentFd, leaf, AT_REMOVEDIR) == 0
      ? OFSN_OK : failure(ErrorOperation::Open);
}

ofsn_status_t WasmRoot::lstat(std::string_view relative, Metadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor ownedParent; int parent = -1; std::string leaf;
    const auto status = walkWasmAncestors(descriptor.value, relative, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat info{};
    if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(ErrorOperation::Stat);
    }
    if (S_ISLNK(info.st_mode)) {
      if (info.st_size < 0) return OFSN_ERR_INTERNAL;
      *result = {true, static_cast<uint64_t>(info.st_size), false, true};
      return OFSN_OK;
    }
    if (S_ISDIR(info.st_mode)) {
      *result = {true, 0U, true, false};
      return OFSN_OK;
    }
    if (S_ISREG(info.st_mode)) {
      if (info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
      if (info.st_size < 0) return OFSN_ERR_INTERNAL;
      *result = {true, static_cast<uint64_t>(info.st_size), false, false};
      return OFSN_OK;
    }
    return OFSN_ERR_PERMISSION_DENIED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t WasmRoot::rmRecursive(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor ownedParent; int parent = -1; std::string leaf;
    const auto status = walkWasmAncestors(descriptor.value, relative, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;
    return removeWasmTree(parent, leaf.c_str(), 0U);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t WasmRoot::mkdtemp(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (relative.size() < 6U || relative.substr(relative.size() - 6U) != "XXXXXX") {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    Descriptor ownedParent; int parent = -1; std::string leaf;
    auto status = walkWasmAncestors(descriptor.value, relative, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;
    if (leaf.size() < 6U || leaf.substr(leaf.size() - 6U) != "XXXXXX") return OFSN_ERR_INVALID_ARG;
    const auto slash = relative.rfind('/');
    const std::string_view prefix = slash == std::string_view::npos
        ? std::string_view{} : relative.substr(0U, slash + 1U);
    static constexpr char kAlphabet[] =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    for (unsigned attempt = 0; attempt < 64U; ++attempt) {
      uint8_t raw[6]{};
      status = ofsn_random_fill(raw, sizeof(raw));
      if (status != OFSN_OK) return status;
      for (size_t i = 0; i < 6U; ++i) leaf[leaf.size() - 6U + i] = kAlphabet[raw[i] % 62U];
      if (::mkdirat(parent, leaf.c_str(), 0700) == 0) {
        Descriptor created(::openat(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        struct stat createdInfo{};
        status = created.value >= 0 ? identity(created.value, true, &createdInfo)
            : failure(ErrorOperation::Open);
        std::string candidateRel(prefix);
        candidateRel.append(leaf);
        if (status == OFSN_OK && (!alive() || !validUri("osfile://mkdtemp/" + candidateRel))) {
          status = OFSN_ERR_PERMISSION_DENIED;
        }
        if (status != OFSN_OK) {
          (void)::unlinkat(parent, leaf.c_str(), AT_REMOVEDIR);
          return status;
        }
        *result = std::move(candidateRel);
        return OFSN_OK;
      }
      if (errno != EEXIST) return failure(ErrorOperation::Open);
    }
    return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}
}
}
#include "filesystem_provider_wasm_opfs.inc"
namespace ofsl::pal::filesystem {
ofsn_status_t validateTransfer(uint64_t length, std::optional<uint64_t> position) noexcept {
  constexpr auto maximum = static_cast<uint64_t>((std::numeric_limits<off_t>::max)());
  return length > OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX
      || length > static_cast<uint64_t>((std::numeric_limits<ssize_t>::max)())
      || (position && (*position > maximum || length > maximum - *position)) ? OFSN_ERR_INVALID_ARG : OFSN_OK;
}
ofsn_status_t validatePlatformRoot(std::string_view providerId, const RootConfig& config) noexcept {
  if (providerId == "browser-opfs-fs-v1") return validateOpfsRootConfig(config);
  if (providerId != "browser-volatile-fs-v1") return OFSN_ERR_NOT_SUPPORTED;
  return config.nativePath.empty() && config.persistentNamespace.empty() ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}
ofsn_status_t validatePlatformRoot(const RootConfig& config) noexcept {
  return validatePlatformRoot("browser-volatile-fs-v1", config);
}
ofsn_status_t preparePlatformRoot(std::string_view providerId, const RootConfig& config,
    std::shared_ptr<Root>* result) noexcept {
  if (providerId == "browser-opfs-fs-v1") return prepareOpfsPersistentRoot(config, result);
  if (providerId != "browser-volatile-fs-v1") return OFSN_ERR_NOT_SUPPORTED;
  if (!config.nativePath.empty() || !config.persistentNamespace.empty()) return OFSN_ERR_INVALID_ARG;
  try {
    static std::atomic<uint64_t> serial{0};
    const auto next = ++serial; if (!next) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto root = std::make_shared<WasmRoot>(); root->path = "/.ofsl-private-filesystem-" + std::to_string(next);
    const auto mountStatus = mountVolatileWasmDirectory(root->path);
    if (mountStatus != OFSN_OK) { root->path.clear(); return mountStatus; }
    root->descriptor = Descriptor(::open(root->path.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (root->descriptor.value < 0) return failure();
    const auto status = identity(root->descriptor.value, true, &root->original); if (status != OFSN_OK) return status;
    *result = std::move(root); return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}
ofsn_status_t preparePlatformRoot(const RootConfig& config, std::shared_ptr<Root>* result) noexcept {
  return preparePlatformRoot("browser-volatile-fs-v1", config, result);
}
}
#endif

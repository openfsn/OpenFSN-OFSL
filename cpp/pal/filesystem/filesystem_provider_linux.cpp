// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
// Linux 可信应用 Provider 以持有的描述符锚定对象，文件系统准入失败即拒绝。
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include "filesystem_provider.hpp"
#include "filesystem_errors.hpp"
#include "filesystem_libuv.hpp"
#include "filesystem_libuv_watcher.hpp"
#include "../../runtime/ofsn_utf8.h"
#include "../../runtime/ofsn_random.h"
#include "../../runtime/ofsn_security_limits.h"
#if defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
#include <algorithm>
#include <charconv>
#include <cerrno>
#include <cstring>
#include <dirent.h>
#include <fcntl.h>
#include <linux/fs.h>
#include <linux/magic.h>
#include <linux/openat2.h>
#include <limits>
#include <mutex>
#include <new>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/syscall.h>
#include <sys/vfs.h>
#include <sys/xattr.h>
#include <time.h>
#include <unistd.h>
#include <utility>
#include <vector>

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

ofsn_status_t failure(int error, ErrorOperation operation = ErrorOperation::Open) noexcept {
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
    case EBUSY: case EAGAIN: condition = ErrorCondition::Busy; break;
    case EIO: condition = ErrorCondition::Io; break;
    case ENAMETOOLONG: condition = ErrorCondition::NameTooLong; break;
    case ENOSYS: case EOPNOTSUPP: condition = ErrorCondition::Unsupported; break;
    case ELOOP: case EXDEV: return OFSN_ERR_PERMISSION_DENIED;
    case EFBIG: case EOVERFLOW: condition = ErrorCondition::FileTooLarge; break;
    case EEXIST: condition = ErrorCondition::AlreadyExists; break;
    case EINTR: condition = ErrorCondition::Interrupted; break;
  }
  return filesystemError(operation, condition);
}

int restrictedOpen(int parent, const char* path, int flags, mode_t mode, bool confined) noexcept {
#if defined(SYS_openat2)
  open_how how{};
  how.flags = static_cast<uint64_t>(flags);
  how.mode = static_cast<uint64_t>(mode);
  how.resolve = RESOLVE_NO_SYMLINKS | RESOLVE_NO_MAGICLINKS;
  if (confined) how.resolve |= RESOLVE_BENEATH | RESOLVE_NO_XDEV;
  return static_cast<int>(::syscall(SYS_openat2, parent, path, &how, sizeof(how)));
#else
  (void)parent; (void)path; (void)flags; (void)mode; (void)confined;
  errno = ENOSYS; return -1;
#endif
}

bool readProc(int proc, const std::string& path, size_t maximum, std::string* result) {
  Descriptor input(::openat(proc, path.c_str(), O_RDONLY | O_CLOEXEC));
  if (input.value < 0) return false;
  result->clear();
  char buffer[4096];
  while (true) {
    const auto count = ::read(input.value, buffer, sizeof(buffer));
    if (count < 0) return false;
    if (count == 0) return true;
    if (result->size() > maximum - static_cast<size_t>(count)) return false;
    result->append(buffer, static_cast<size_t>(count));
  }
}

bool trustedMount(int proc, int root) noexcept {
  try {
    struct statfs procFs{}, rootFs{};
    if (::fstatfs(proc, &procFs) != 0 || procFs.f_type != PROC_SUPER_MAGIC
        || ::fstatfs(root, &rootFs) != 0) return false;
    if (rootFs.f_type != EXT4_SUPER_MAGIC && rootFs.f_type != TMPFS_MAGIC) return false;
    std::string fdinfo;
    if (!readProc(proc, "self/fdinfo/" + std::to_string(root), 16384, &fdinfo)) return false;
    const auto marker = fdinfo.find("mnt_id:");
    if (marker == std::string::npos || (marker && fdinfo[marker - 1] != '\n')) return false;
    auto first = marker + 7;
    while (first < fdinfo.size() && (fdinfo[first] == ' ' || fdinfo[first] == '\t')) ++first;
    const auto last = fdinfo.find('\n', first);
    if (last == std::string::npos) return false;
    uint64_t mountId = 0;
    const auto converted = std::from_chars(fdinfo.data() + first, fdinfo.data() + last, mountId);
    if (converted.ec != std::errc{} || converted.ptr != fdinfo.data() + last || !mountId) return false;
    std::string mounts;
    if (!readProc(proc, "self/mountinfo", 2 * 1024 * 1024, &mounts)) return false;
    const auto prefix = std::to_string(mountId) + " ";
    size_t start = 0; unsigned matches = 0; bool accepted = false;
    while (start < mounts.size()) {
      const auto end = mounts.find('\n', start);
      if (end == std::string::npos) return false;
      if (mounts.compare(start, prefix.size(), prefix) == 0) {
        ++matches;
        const auto separator = mounts.find(" - ", start);
        if (separator == std::string::npos || separator >= end) return false;
        const auto typeStart = separator + 3, typeEnd = mounts.find(' ', typeStart);
        if (typeEnd == std::string::npos || typeEnd >= end) return false;
        const std::string_view type(mounts.data() + typeStart, typeEnd - typeStart);
        accepted = (type == "ext4" && rootFs.f_type == EXT4_SUPER_MAGIC)
            || (type == "tmpfs" && rootFs.f_type == TMPFS_MAGIC);
      }
      start = end + 1;
    }
    return matches == 1 && accepted;
  } catch (...) { return false; }
}

ofsn_status_t directoryStatus(int fd, dev_t device, struct stat* result) noexcept {
  if (::fstat(fd, result) != 0) return failure(errno, ErrorOperation::Fstat);
  if (!S_ISDIR(result->st_mode)) return filesystemError(ErrorOperation::Open, ErrorCondition::ParentNotDirectory);
  if (result->st_dev != device || result->st_nlink == 0) return OFSN_ERR_PERMISSION_DENIED;
  int flags = 0;
  if (::ioctl(fd, FS_IOC_GETFLAGS, &flags) != 0) return OFSN_ERR_NOT_SUPPORTED;
  return (static_cast<unsigned int>(flags) & FS_CASEFOLD_FL) ? OFSN_ERR_PERMISSION_DENIED : OFSN_OK;
}

class LinuxRoot;
class LinuxFile final : public File {
public:
  std::shared_ptr<LinuxRoot> root;
  Descriptor descriptor;
  bool writable = false, positionKnown = true, locked = false;
  uint64_t cursor = 0;
  std::mutex mutex;
  ofsn_status_t close() noexcept override {
    std::lock_guard lock(mutex);
    const auto closing = std::exchange(descriptor.value, -1);
    positionKnown = false;
    const bool wasLocked = std::exchange(locked, false);
    if (closing < 0) return filesystemError(ErrorOperation::Close, ErrorCondition::BadDescriptor);
    if (wasLocked) (void)::flock(closing, LOCK_UN);
    return ::close(closing) == 0 ? OFSN_OK : failure(errno, ErrorOperation::Close);
  }
  ofsn_status_t size(uint64_t* byteLength) noexcept override;
  ofsn_status_t transfer(bool writing, void* bytes, uint64_t length, std::optional<uint64_t> position, uint64_t* count) noexcept;
  ofsn_status_t read(uint8_t* bytes, uint64_t length, std::optional<uint64_t> position, uint64_t* count) noexcept override {
    return transfer(false, bytes, length, position, count);
  }
  ofsn_status_t write(const uint8_t* bytes, uint64_t length, std::optional<uint64_t> position, uint64_t* count) noexcept override {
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
class LinuxPrepared final : public PreparedOpen {
public:
  std::unique_ptr<LinuxFile> file;
  Descriptor parent;
  int parentValue = -1;
  std::string leaf;
  bool truncate = true;
  bool missing = false, consumed = false;
  ofsn_status_t commit(std::unique_ptr<File>* result) noexcept override;
};
class LinuxMetadata final : public PreparedMetadata {
public:
  std::shared_ptr<LinuxRoot> root;
  std::string relative;
  bool consumed = false;
  ofsn_status_t commit(Metadata* result) noexcept override;
};
class LinuxCreateDirectory final : public PreparedCreateDirectory {
public:
  std::shared_ptr<LinuxRoot> root;
  std::string relative;
  bool recursive = false;
  bool consumed = false;
  ofsn_status_t commit() noexcept override;
};
static_assert(sizeof(LinuxFile) <= maximumFilePayloadBytes);

class LinuxRoot final : public Root, public std::enable_shared_from_this<LinuxRoot> {
public:
  std::vector<Descriptor> chain;
  Descriptor proc;
  struct stat original{};
  bool alive() const noexcept {
    if (chain.empty() || !trustedMount(proc.value, chain.back().value)) return false;
    struct stat current{};
    return directoryStatus(chain.back().value, original.st_dev, &current) == OFSN_OK
        && current.st_dev == original.st_dev && current.st_ino == original.st_ino;
  }
  ofsn_status_t walk(std::string_view relative, Descriptor* owned, int* parent, std::string* leaf) const {
    *parent = chain.back().value;
    size_t start = 0;
    while (true) {
      const auto end = relative.find('/', start);
      const std::string part(relative.substr(start, end == std::string_view::npos ? end : end - start));
      if (end == std::string_view::npos) { *leaf = part; return OFSN_OK; }
      Descriptor next(restrictedOpen(*parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
      if (next.value < 0) return failure(errno);
      struct stat info{}; const auto status = directoryStatus(next.value, original.st_dev, &info);
      if (status != OFSN_OK) return status;
      *owned = std::move(next); *parent = owned->value; start = end + 1;
    }
  }
  ofsn_status_t identity(int fd, bool allowDirectory, struct stat* info) const noexcept {
    if (::fstat(fd, info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info->st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISDIR(info->st_mode)) {
      if (!allowDirectory) return filesystemError(ErrorOperation::Open, ErrorCondition::IsDirectory);
      return directoryStatus(fd, original.st_dev, info);
    }
    if (!S_ISREG(info->st_mode) || info->st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    return OFSN_OK;
  }
  ofsn_status_t reopen(int pathfd, bool writable, Descriptor* result) const {
    const auto name = "self/fd/" + std::to_string(pathfd);
    Descriptor opened(::openat(proc.value, name.c_str(), (writable ? O_RDWR : O_RDONLY) | O_CLOEXEC));
    if (opened.value < 0) return failure(errno);
    struct stat anchored{}, actual{};
    if (::fstat(pathfd, &anchored) != 0 || ::fstat(opened.value, &actual) != 0) return failure(errno, ErrorOperation::Fstat);
    if (anchored.st_dev != actual.st_dev || anchored.st_ino != actual.st_ino) return OFSN_ERR_PERMISSION_DENIED;
    *result = std::move(opened); return OFSN_OK;
  }
  ofsn_status_t prepare(std::string_view relative, bool writable, std::unique_ptr<PreparedOpen>* result) noexcept override {
    return prepare(relative, writable, true, result);
  }
  ofsn_status_t prepare(std::string_view relative, bool writable, bool truncate, std::unique_ptr<PreparedOpen>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<LinuxPrepared>();
      pending->file = std::make_unique<LinuxFile>(); pending->file->root = shared_from_this(); pending->file->writable = writable;
      pending->truncate = truncate;
      auto status = walk(relative, &pending->parent, &pending->parentValue, &pending->leaf);
      if (status != OFSN_OK) return status;
      Descriptor anchored(restrictedOpen(pending->parentValue, pending->leaf.c_str(), O_PATH | O_CLOEXEC, 0, true));
      if (anchored.value < 0) {
        const auto error = errno;
        if (!writable || error != ENOENT) return failure(error);
        pending->missing = true;
      } else {
        struct stat info{};
        if (::fstat(anchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
        if (info.st_dev != original.st_dev || (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode))
            || (S_ISREG(info.st_mode) && info.st_nlink != 1)) return OFSN_ERR_PERMISSION_DENIED;
        if (writable && S_ISDIR(info.st_mode)) return filesystemError(ErrorOperation::Open, ErrorCondition::IsDirectory);
        status = reopen(anchored.value, writable, &pending->file->descriptor);
        if (status != OFSN_OK) return status;
        status = identity(pending->file->descriptor.value, !writable, &info);
        if (status != OFSN_OK) return status;
      }
      *result = std::move(pending); return OFSN_OK;
    } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { return OFSN_ERR_INTERNAL; }
  }
  ofsn_status_t prepareMetadata(std::string_view relative, std::unique_ptr<PreparedMetadata>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<LinuxMetadata>();
      pending->root = shared_from_this(); pending->relative = relative;
      *result = std::move(pending); return OFSN_OK;
    } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { return OFSN_ERR_INTERNAL; }
  }
  ofsn_status_t prepareCreateDirectory(std::string_view relative, bool recursive,
      std::unique_ptr<PreparedCreateDirectory>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<LinuxCreateDirectory>();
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
ofsn_status_t LinuxCreateDirectory::commit() noexcept {
  if (consumed) return OFSN_ERR_BUSY;
  consumed = true;
  try {
    if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
    Descriptor owned;
    int parent = root->chain.back().value;
    size_t start = 0;
    while (start < relative.size()) {
      const auto end = relative.find('/', start);
      const bool isLeaf = (end == std::string::npos);
      const std::string part = relative.substr(start, isLeaf ? (relative.size() - start) : (end - start));
      if (!isLeaf) {
        Descriptor next(restrictedOpen(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
        if (next.value < 0) {
          const int openErr = errno;
          if (openErr != ENOENT || !recursive) return failure(openErr);
          if (::mkdirat(parent, part.c_str(), 0700) != 0 && errno != EEXIST) return failure(errno);
          next = Descriptor(restrictedOpen(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
          if (next.value < 0) return failure(errno);
        }
        struct stat info{};
        const auto status = directoryStatus(next.value, root->original.st_dev, &info);
        if (status != OFSN_OK) return status;
        owned = std::move(next);
        parent = owned.value;
        start = end + 1;
        continue;
      }
      if (::mkdirat(parent, part.c_str(), 0700) == 0) {
        Descriptor created(restrictedOpen(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
        if (created.value < 0) return failure(errno);
        struct stat info{};
        return directoryStatus(created.value, root->original.st_dev, &info);
      }
      const int mkErr = errno;
      if (mkErr == EEXIST) {
        if (!recursive) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
        Descriptor existing(restrictedOpen(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
        if (existing.value < 0) {
          if (errno == ENOTDIR) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
          return failure(errno);
        }
        struct stat info{};
        return directoryStatus(existing.value, root->original.st_dev, &info);
      }
      return failure(mkErr);
    }
    return OFSN_ERR_INVALID_ARG;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t LinuxPrepared::commit(std::unique_ptr<File>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result || consumed || !file) return OFSN_ERR_BUSY;
  consumed = true;
  if (!file->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct stat info{};
  auto status = directoryStatus(parentValue, file->root->original.st_dev, &info);
  if (status != OFSN_OK) return status;
  if (missing) {
    file->descriptor = Descriptor(restrictedOpen(parentValue, leaf.c_str(),
        O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC, 0600, true));
    if (file->descriptor.value < 0) return failure(errno);
  }
  status = file->root->identity(file->descriptor.value, !file->writable, &info);
  if (status != OFSN_OK) return status;
  if (file->writable && truncate && !missing && ::ftruncate(file->descriptor.value, 0) != 0) return failure(errno);
  *result = std::move(file); return OFSN_OK;
}

ofsn_status_t LinuxMetadata::commit(Metadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (consumed) return OFSN_ERR_BUSY;
  consumed = true;
  try {
    if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = root->walk(relative, &owned, &parent, &leaf);
    if (status == OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND) { *result = {}; return OFSN_OK; }
    if (status != OFSN_OK) return status;
    Descriptor anchored(restrictedOpen(parent, leaf.c_str(), O_PATH | O_CLOEXEC, 0, true));
    if (anchored.value < 0) {
      const auto error = errno;
      if (error == ENOENT) { *result = {}; return OFSN_OK; }
      return failure(error, ErrorOperation::Stat);
    }
    struct stat info{};
    if (::fstat(anchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info.st_dev != root->original.st_dev || (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode))
        || (S_ISREG(info.st_mode) && info.st_nlink != 1)) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISDIR(info.st_mode)) {
      Descriptor directory; status = root->reopen(anchored.value, false, &directory);
      if (status != OFSN_OK) return status;
      status = root->identity(directory.value, true, &info); if (status != OFSN_OK) return status;
    }
    if (info.st_size < 0) return OFSN_ERR_INTERNAL;
    *result = {true, S_ISDIR(info.st_mode) ? 0 : static_cast<uint64_t>(info.st_size), S_ISDIR(info.st_mode)};
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t LinuxFile::size(uint64_t* byteLength) noexcept {
  if (!byteLength) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct stat info{}; const auto status = root->identity(descriptor.value, !writable, &info);
  if (status != OFSN_OK) return status;
  if (info.st_size < 0) return OFSN_ERR_INTERNAL;
  *byteLength = static_cast<uint64_t>(info.st_size); return OFSN_OK;
}

ofsn_status_t LinuxFile::transfer(bool writing, void* bytes, uint64_t length,
    std::optional<uint64_t> position, uint64_t* count) noexcept {
  if (!count || (!bytes && length)) return OFSN_ERR_NULL_PTR;
  const auto shape = validateTransfer(length, position); if (shape != OFSN_OK) return shape;
  std::lock_guard lock(mutex);
  if (!positionKnown || !root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (writing && !writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  constexpr auto maximum = static_cast<uint64_t>((std::numeric_limits<off_t>::max)());
  const auto offset = position.value_or(cursor);
  if (offset > maximum - length) return OFSN_ERR_INVALID_ARG;
  struct stat info{}; const auto checked = root->identity(descriptor.value, !writable, &info);
  if (checked != OFSN_OK) return checked;
  if (S_ISDIR(info.st_mode)) return filesystemError(ErrorOperation::Read, ErrorCondition::IsDirectory);
  if (!length) { *count = 0; return OFSN_OK; }
  const auto actual = writing ? ::pwrite(descriptor.value, bytes, static_cast<size_t>(length), static_cast<off_t>(offset))
      : ::pread(descriptor.value, bytes, static_cast<size_t>(length), static_cast<off_t>(offset));
  if (actual < 0) {
    const auto error = errno; positionKnown = false;
    return failure(error, writing ? ErrorOperation::Write : ErrorOperation::Read);
  }
  if (!position) cursor += static_cast<uint64_t>(actual);
  *count = static_cast<uint64_t>(actual); return OFSN_OK;
}

ofsn_status_t LinuxFile::readRange(uint64_t offset, bool hasLength,
    uint64_t requestedLength, uint8_t* output, uint64_t capacity,
    uint64_t* outputLength) noexcept {
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) {
    return filesystemError(ErrorOperation::Read, ErrorCondition::BadDescriptor);
  }
  struct stat info{};
  const auto checked = root->identity(descriptor.value, !writable, &info);
  if (checked != OFSN_OK) return checked;
  if (S_ISDIR(info.st_mode)) {
    return filesystemError(ErrorOperation::Read, ErrorCondition::IsDirectory);
  }
  const int fd = std::exchange(descriptor.value, -1);
  positionKnown = false;
  return detail::readLibuvFd(fd, offset, hasLength, requestedLength, output, capacity, outputLength);
#else
  (void)offset; (void)hasLength; (void)requestedLength; (void)output; (void)capacity; (void)outputLength;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t LinuxFile::writeRange(uint64_t offset, const uint8_t* data,
    uint64_t dataLength, uint64_t* outputWritten) noexcept {
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)
  std::lock_guard lock(mutex);
  if (!writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  }
  struct stat info{};
  const auto checked = root->identity(descriptor.value, false, &info);
  if (checked != OFSN_OK) return checked;
  if (S_ISDIR(info.st_mode)) {
    return filesystemError(ErrorOperation::Write, ErrorCondition::IsDirectory);
  }
  const int fd = std::exchange(descriptor.value, -1);
  positionKnown = false;
  return detail::writeLibuvFd(fd, offset, data, dataLength, outputWritten);
#else
  (void)offset; (void)data; (void)dataLength; (void)outputWritten;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

#include "filesystem_linux_phase3.inc"
#include "filesystem_advanced_posix.inc"
}

ofsn_status_t validateTransfer(uint64_t length, std::optional<uint64_t> position) noexcept {
  constexpr auto maximum = static_cast<uint64_t>((std::numeric_limits<off_t>::max)());
  return length > OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX
      || length > static_cast<uint64_t>((std::numeric_limits<ssize_t>::max)())
      || (position && (*position > maximum || length > maximum - *position)) ? OFSN_ERR_INVALID_ARG : OFSN_OK;
}

ofsn_status_t validatePlatformRoot(const RootConfig& config) noexcept {
  const auto& path = config.nativePath;
  if (path.empty() || path.size() > 16384 || path.front() != '/'
      || path.find('\0') != std::string::npos || path.find('\\') != std::string::npos
      || !ofsl::runtime::is_valid_utf8(reinterpret_cast<const uint8_t*>(path.data()), path.size())) return OFSN_ERR_INVALID_ARG;
  if (path == "/") return OFSN_OK;
  size_t start = 1;
  while (start < path.size()) {
    const auto end = path.find('/', start);
    const auto part = std::string_view(path).substr(start, end == std::string::npos ? end : end - start);
    if (part.empty() || part == "." || part == "..") return OFSN_ERR_INVALID_ARG;
    if (end == std::string::npos) return OFSN_OK;
    start = end + 1;
  }
  return OFSN_ERR_INVALID_ARG;
}

ofsn_status_t preparePlatformRoot(const RootConfig& config, std::shared_ptr<Root>* result) noexcept {
  try {
    auto root = std::make_shared<LinuxRoot>();
    Descriptor base(restrictedOpen(AT_FDCWD, "/", O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, false));
    if (base.value < 0) return (errno == ENOSYS || errno == EINVAL || errno == EPERM) ? OFSN_ERR_NOT_SUPPORTED : failure(errno);
    root->chain.push_back(std::move(base));
    size_t start = 1;
    while (start < config.nativePath.size()) {
      const auto end = config.nativePath.find('/', start);
      const auto part = config.nativePath.substr(start, end == std::string::npos ? end : end - start);
      Descriptor next(restrictedOpen(root->chain.back().value, part.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, false));
      if (next.value < 0) return failure(errno);
      root->chain.push_back(std::move(next));
      if (end == std::string::npos) break;
      start = end + 1;
    }
    const auto fd = root->chain.back().value;
    Descriptor check(restrictedOpen(fd, ".", O_PATH | O_DIRECTORY | O_CLOEXEC, 0, true));
    if (check.value < 0) return OFSN_ERR_NOT_SUPPORTED;
    root->proc = Descriptor(::open("/proc", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (root->proc.value < 0 || !trustedMount(root->proc.value, fd)) return OFSN_ERR_NOT_SUPPORTED;
    if (::fstat(fd, &root->original) != 0) return failure(errno, ErrorOperation::Fstat);
    struct stat info{};
    const auto status = directoryStatus(fd, root->original.st_dev, &info);
    if (status != OFSN_OK) return status == OFSN_ERR_PERMISSION_DENIED ? OFSN_ERR_NOT_SUPPORTED : status;
    *result = std::move(root); return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}
}
#endif

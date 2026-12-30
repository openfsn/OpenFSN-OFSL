// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// macOS 可信应用 Provider：基于 O_NOFOLLOW / fstatat / F_GETPATH / flock / ACL_TYPE_EXTENDED 锚定受管沙箱根。
#include "filesystem_provider.hpp"
#include "filesystem_errors.hpp"
#include "filesystem_libuv.hpp"
#include "filesystem_libuv_watcher.hpp"
#include "../../runtime/ofsn_utf8.h"
#include "../../runtime/ofsn_random.h"
#include "../../runtime/ofsn_security_limits.h"
#if defined(__APPLE__) && !defined(__EMSCRIPTEN__)
#include <algorithm>
#include <cerrno>
#include <cstring>
#include <dirent.h>
#include <fcntl.h>
#include <limits>
#include <mutex>
#include <new>
#include <sys/acl.h>
#include <sys/file.h>
#include <sys/mount.h>
#include <sys/param.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <time.h>
#include <unistd.h>
#include <utility>
#include <vector>

namespace ofsl::pal::filesystem {
namespace {

constexpr unsigned kMaxMacosRecursiveDepth = 64U;
constexpr unsigned kMaxMacosSymlinkHops = 16U;

class Descriptor final {
public:
  int value = -1;
  Descriptor() = default;
  explicit Descriptor(int raw) : value(raw) {}
  ~Descriptor() { if (value >= 0) ::close(value); }
  Descriptor(Descriptor&& other) noexcept : value(std::exchange(other.value, -1)) {}
  Descriptor& operator=(Descriptor&& other) noexcept {
    if (this != &other) {
      Descriptor previous(std::exchange(value, std::exchange(other.value, -1)));
    }
    return *this;
  }
  Descriptor(const Descriptor&) = delete;
  Descriptor& operator=(const Descriptor&) = delete;
};

struct DirStreamGuard final {
  DIR* dir = nullptr;
  ~DirStreamGuard() { if (dir) ::closedir(dir); }
  void reset() noexcept { if (dir) { ::closedir(dir); dir = nullptr; } }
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

bool trustedMountMacos(int rootFd) noexcept {
  struct statfs fs{};
  if (::fstatfs(rootFd, &fs) != 0) return false;
  if ((fs.f_flags & MNT_LOCAL) == 0) return false;
  const std::string_view fsType(fs.f_fstypename);
  return fsType == "apfs" || fsType == "hfs" || fsType == "tmpfs";
}

ofsn_status_t readFdRealPath(int fd, std::string* outPath) {
  if (!outPath) return OFSN_ERR_NULL_PTR;
  char buf[PATH_MAX + 1]{};
  if (::fcntl(fd, F_GETPATH, buf) != 0) return failure(errno, ErrorOperation::Stat);
  buf[PATH_MAX] = '\0';
  const std::size_t len = std::strlen(buf);
  if (len == 0 || buf[0] != '/') return OFSN_ERR_PERMISSION_DENIED;
  outPath->assign(buf, len);
  return OFSN_OK;
}

ofsn_status_t directoryStatus(int fd, dev_t device, struct stat* result) noexcept {
  if (::fstat(fd, result) != 0) return failure(errno, ErrorOperation::Fstat);
  if (!S_ISDIR(result->st_mode)) {
    return filesystemError(ErrorOperation::Open, ErrorCondition::ParentNotDirectory);
  }
  if (result->st_dev != device || result->st_nlink == 0) return OFSN_ERR_PERMISSION_DENIED;
  return OFSN_OK;
}

ofsn_status_t randomSuffix6Posix(char* out6) noexcept {
  static constexpr char kAlphabet[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  uint8_t raw[6]{};
  const auto status = ofsn_random_fill(raw, sizeof(raw));
  if (status != OFSN_OK) return status;
  for (size_t i = 0; i < 6U; ++i) out6[i] = kAlphabet[raw[i] % 62U];
  return OFSN_OK;
}

int64_t timespecToMs(const struct timespec& ts) noexcept {
  return static_cast<int64_t>(ts.tv_sec) * 1000LL + static_cast<int64_t>(ts.tv_nsec) / 1000000LL;
}

ofsn_status_t msToTimespec(int64_t ms, struct timespec* out) noexcept {
  constexpr int64_t kMinMs = (std::numeric_limits<int64_t>::min)() + 1000LL;
  if (ms < kMinMs) return OFSN_ERR_INVALID_ARG;
  int64_t sec = ms / 1000LL;
  int64_t rem = ms % 1000LL;
  if (rem < 0) {
    --sec;
    rem += 1000LL;
  }
  if (sec < static_cast<int64_t>((std::numeric_limits<time_t>::min)())
      || sec > static_cast<int64_t>((std::numeric_limits<time_t>::max)())) {
    return OFSN_ERR_INVALID_ARG;
  }
  out->tv_sec = static_cast<time_t>(sec);
  out->tv_nsec = static_cast<long>(rem * 1000000LL);
  return OFSN_OK;
}

ofsn_status_t fillExtendedMetadata(const struct stat& st, bool symlinkOverride,
    ExtendedMetadata* out) noexcept {
  if (!out) return OFSN_ERR_NULL_PTR;
  const bool isSymlink = symlinkOverride || S_ISLNK(st.st_mode);
  const bool isDir = !isSymlink && S_ISDIR(st.st_mode);
  ExtendedMetadata meta{};
  meta.dev = static_cast<uint64_t>(st.st_dev);
  meta.ino = static_cast<uint64_t>(st.st_ino);
  meta.nlink = static_cast<uint64_t>(st.st_nlink);
  meta.uid = static_cast<uint32_t>(st.st_uid);
  meta.gid = static_cast<uint32_t>(st.st_gid);
  meta.mode = static_cast<uint32_t>(st.st_mode);
  meta.size = (isDir || isSymlink || st.st_size < 0) ? 0ULL : static_cast<uint64_t>(st.st_size);
  meta.isDirectory = isDir;
  meta.isSymlink = isSymlink;
  meta.atimeMs = timespecToMs(st.st_atimespec);
  meta.mtimeMs = timespecToMs(st.st_mtimespec);
  meta.ctimeMs = timespecToMs(st.st_ctimespec);
  meta.birthtimeMs = timespecToMs(st.st_birthtimespec);
  *out = meta;
  return OFSN_OK;
}

ofsn_status_t normalizeAbsoluteTargetInRoot(std::string_view rootPath, std::string_view absTarget,
    std::string* outRelative) {
  if (absTarget.empty() || absTarget.front() != '/' || absTarget.find('\0') != std::string_view::npos
      || absTarget.find('\\') != std::string_view::npos) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  std::vector<std::string> parts;
  size_t start = 1U;
  while (start <= absTarget.size()) {
    const auto end = absTarget.find('/', start);
    const auto part = absTarget.substr(start, end == std::string_view::npos ? end : end - start);
    if (part.empty()) {
      if (end == std::string_view::npos) break;
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (part == ".") {
    } else if (part == "..") {
      if (parts.empty()) return OFSN_ERR_PERMISSION_DENIED;
      parts.pop_back();
    } else {
      parts.emplace_back(part);
    }
    if (end == std::string_view::npos) break;
    start = end + 1U;
  }
  std::string normalized = "/";
  for (size_t i = 0; i < parts.size(); ++i) {
    if (i != 0U) normalized.push_back('/');
    normalized.append(parts[i]);
  }
  if (normalized == rootPath) {
    outRelative->clear();
    return OFSN_OK;
  }
  if (rootPath == "/") {
    std::string candidate = normalized.substr(1U);
    if (!validUri("osfile://target/" + candidate)) return OFSN_ERR_PERMISSION_DENIED;
    *outRelative = std::move(candidate);
    return OFSN_OK;
  }
  if (normalized.size() <= rootPath.size()
      || normalized.compare(0U, rootPath.size(), rootPath) != 0
      || normalized[rootPath.size()] != '/') {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  std::string candidate = normalized.substr(rootPath.size() + 1U);
  if (!validUri("osfile://target/" + candidate)) return OFSN_ERR_PERMISSION_DENIED;
  *outRelative = std::move(candidate);
  return OFSN_OK;
}

ofsn_status_t normalizeRelativePosixLink(std::string_view linkRelative, std::string_view target,
    std::string* result) {
  if (target.empty() || target.front() == '/' || target.find('\0') != std::string_view::npos
      || target.find('\\') != std::string_view::npos) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  std::vector<std::string> segments;
  const auto slash = linkRelative.rfind('/');
  if (slash != std::string_view::npos) {
    std::string_view parent = linkRelative.substr(0U, slash);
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
    const auto end = target.find('/', start);
    const auto part = target.substr(start, end == std::string_view::npos ? end : end - start);
    if (part.empty()) return OFSN_ERR_PERMISSION_DENIED;
    if (part == ".") {
    } else if (part == "..") {
      if (segments.empty()) return OFSN_ERR_PERMISSION_DENIED;
      segments.pop_back();
    } else {
      segments.emplace_back(part);
    }
    if (end == std::string_view::npos) break;
    start = end + 1U;
  }
  std::string built;
  for (const auto& segment : segments) {
    if (segment.empty() || segment == "." || segment == "..") return OFSN_ERR_PERMISSION_DENIED;
    if (!built.empty()) built.push_back('/');
    built.append(segment);
  }
  if (!built.empty() && !validUri("osfile://target/" + built)) return OFSN_ERR_PERMISSION_DENIED;
  *result = std::move(built);
  return OFSN_OK;
}

ofsn_status_t computeRelativePosixTarget(std::string_view linkRelative,
    std::string_view targetRelative, std::string* outTarget) {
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
  linkParts.pop_back();
  const auto targetParts = split(targetRelative);
  if (targetParts.empty()) return OFSN_ERR_INVALID_ARG;
  size_t common = 0;
  while (common < linkParts.size() && common < targetParts.size()
      && linkParts[common] == targetParts[common]) {
    ++common;
  }
  std::string rel;
  for (size_t i = common; i < linkParts.size(); ++i) {
    if (!rel.empty()) rel.push_back('/');
    rel.append("..");
  }
  for (size_t i = common; i < targetParts.size(); ++i) {
    if (!rel.empty()) rel.push_back('/');
    rel.append(targetParts[i]);
  }
  if (rel.empty()) rel = ".";
  *outTarget = std::move(rel);
  return OFSN_OK;
}

bool hasDarwinExtendedAclOnFd(int fd) noexcept {
  acl_t acl = ::acl_get_fd_np(fd, ACL_TYPE_EXTENDED);
  if (!acl) {
    const int err = errno;
    return !(err == ENOENT || err == ENOTSUP || err == EOPNOTSUPP || err == EINVAL);
  }
  acl_entry_t entry = nullptr;
  const bool hasEntries = (::acl_get_entry(acl, ACL_FIRST_ENTRY, &entry) == 0);
  ::acl_free(acl);
  return hasEntries;
}

bool hasDarwinExtendedAclOnPath(const char* fullPath) noexcept {
  if (!fullPath) return true;
  acl_t acl = ::acl_get_link_np(fullPath, ACL_TYPE_EXTENDED);
  if (!acl) {
    const int err = errno;
    return !(err == ENOENT || err == ENOTSUP || err == EOPNOTSUPP || err == EINVAL);
  }
  acl_entry_t entry = nullptr;
  const bool hasEntries = (::acl_get_entry(acl, ACL_FIRST_ENTRY, &entry) == 0);
  ::acl_free(acl);
  return hasEntries;
}

ofsn_status_t writeAllFd(int fd, const uint8_t* data, uint64_t length) noexcept {
  uint64_t offset = 0;
  while (offset < length) {
    const uint64_t remaining = length - offset;
    const size_t chunk = remaining > 1048576ULL ? 1048576U : static_cast<size_t>(remaining);
    const ssize_t written = ::write(fd, data + static_cast<size_t>(offset), chunk);
    if (written < 0) {
      if (errno == EINTR) continue;
      return failure(errno, ErrorOperation::Write);
    }
    if (written == 0) return filesystemError(ErrorOperation::Write, ErrorCondition::Io);
    offset += static_cast<uint64_t>(written);
  }
  return OFSN_OK;
}

bool isPathPrefix(std::string_view prefix, std::string_view candidate) noexcept {
  if (candidate.size() <= prefix.size()) return false;
  return candidate.compare(0U, prefix.size(), prefix) == 0 && candidate[prefix.size()] == '/';
}

class MacosRoot;

class MacosFile final : public File {
public:
  std::shared_ptr<MacosRoot> root;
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

class MacosPrepared final : public PreparedOpen {
public:
  std::unique_ptr<MacosFile> file;
  Descriptor parent;
  int parentValue = -1;
  std::string leaf;
  bool truncate = true;
  bool missing = false, consumed = false;
  ofsn_status_t commit(std::unique_ptr<File>* result) noexcept override;
};

class MacosPreparedExclusive final : public PreparedOpen {
public:
  std::unique_ptr<MacosFile> file;
  Descriptor parent;
  int parentValue = -1;
  std::string leaf;
  bool privateAcl = false;
  bool consumed = false;
  ofsn_status_t commit(std::unique_ptr<File>* result) noexcept override;
};

class MacosMetadata final : public PreparedMetadata {
public:
  std::shared_ptr<MacosRoot> root;
  std::string relative;
  bool consumed = false;
  ofsn_status_t commit(Metadata* result) noexcept override;
};

class MacosCreateDirectory final : public PreparedCreateDirectory {
public:
  std::shared_ptr<MacosRoot> root;
  std::string relative;
  bool recursive = false;
  bool consumed = false;
  ofsn_status_t commit() noexcept override;
};

static_assert(sizeof(MacosFile) <= maximumFilePayloadBytes);

class MacosRoot final : public Root, public std::enable_shared_from_this<MacosRoot> {
public:
  std::vector<Descriptor> chain;
  std::string rootPath;
  struct stat original{};

  bool alive() const noexcept {
    if (chain.empty() || !trustedMountMacos(chain.back().value)) return false;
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
      Descriptor next(::openat(*parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
      if (next.value < 0) return failure(errno);
      struct stat info{};
      const auto status = directoryStatus(next.value, original.st_dev, &info);
      if (status != OFSN_OK) return status;
      *owned = std::move(next);
      *parent = owned->value;
      start = end + 1;
    }
  }

  ofsn_status_t identity(int fd, bool allowDirectory, bool allowHardlinks, struct stat* info) const noexcept {
    if (::fstat(fd, info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info->st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISDIR(info->st_mode)) {
      if (!allowDirectory) return filesystemError(ErrorOperation::Open, ErrorCondition::IsDirectory);
      return directoryStatus(fd, original.st_dev, info);
    }
    if (!S_ISREG(info->st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (!allowHardlinks && info->st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    return OFSN_OK;
  }

  ofsn_status_t verifyFdPrivateAcl(int fd, bool isDir, int parentFd, const char* leafName) const noexcept {
    struct stat st{};
    if (::fstat(fd, &st) != 0) return failure(errno, ErrorOperation::Fstat);
    if (st.st_dev != original.st_dev || S_ISLNK(st.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (!isDir && (!S_ISREG(st.st_mode) || st.st_nlink != 1)) return OFSN_ERR_PERMISSION_DENIED;
    if (st.st_uid != ::geteuid() || (st.st_mode & 0077U) != 0U) return OFSN_ERR_PERMISSION_DENIED;
    if (hasDarwinExtendedAclOnFd(fd)) return OFSN_ERR_PERMISSION_DENIED;
    if (parentFd >= 0 && leafName) {
      struct stat lst{};
      if (::fstatat(parentFd, leafName, &lst, AT_SYMLINK_NOFOLLOW) != 0) return OFSN_ERR_PERMISSION_DENIED;
      if (S_ISLNK(lst.st_mode) || lst.st_ino != st.st_ino || lst.st_dev != st.st_dev) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      std::string parentPath;
      if (readFdRealPath(parentFd, &parentPath) == OFSN_OK) {
        const std::string fullLeaf = parentPath == "/"
            ? ("/" + std::string(leafName)) : (parentPath + "/" + std::string(leafName));
        if (hasDarwinExtendedAclOnPath(fullLeaf.c_str())) return OFSN_ERR_PERMISSION_DENIED;
      }
    }
    return OFSN_OK;
  }

  ofsn_status_t readSymlinkTarget(int parentFd, const char* leaf,
      std::string_view linkRelative, std::string* result) const {
    std::string raw(PATH_MAX + 1U, '\0');
    const auto len = ::readlinkat(parentFd, leaf, raw.data(), raw.size());
    if (len <= 0) return len < 0 ? failure(errno, ErrorOperation::Read) : OFSN_ERR_PERMISSION_DENIED;
    if (static_cast<size_t>(len) >= raw.size()) return OFSN_ERR_PERMISSION_DENIED;
    raw.resize(static_cast<size_t>(len));
    if (raw.find('\0') != std::string::npos) return OFSN_ERR_PERMISSION_DENIED;
    if (raw.front() == '/') return normalizeAbsoluteTargetInRoot(rootPath, raw, result);
    return normalizeRelativePosixLink(linkRelative, raw, result);
  }

  ofsn_status_t prepare(std::string_view relative, bool writable,
      std::unique_ptr<PreparedOpen>* result) noexcept override {
    return prepare(relative, writable, true, result);
  }

  ofsn_status_t prepare(std::string_view relative, bool writable, bool truncate,
      std::unique_ptr<PreparedOpen>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<MacosPrepared>();
      pending->file = std::make_unique<MacosFile>();
      pending->file->root = shared_from_this();
      pending->file->writable = writable;
      pending->truncate = truncate;
      auto status = walk(relative, &pending->parent, &pending->parentValue, &pending->leaf);
      if (status != OFSN_OK) return status;
      struct stat lst{};
      if (::fstatat(pending->parentValue, pending->leaf.c_str(), &lst, AT_SYMLINK_NOFOLLOW) != 0) {
        const auto err = errno;
        if (!writable || err != ENOENT) return failure(err);
        pending->missing = true;
      } else {
        if (lst.st_dev != original.st_dev || S_ISLNK(lst.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
        if (writable && S_ISDIR(lst.st_mode)) return filesystemError(ErrorOperation::Open, ErrorCondition::IsDirectory);
        const int flags = (writable ? O_RDWR : O_RDONLY) | O_NOFOLLOW | O_CLOEXEC;
        pending->file->descriptor = Descriptor(::openat(pending->parentValue, pending->leaf.c_str(), flags));
        if (pending->file->descriptor.value < 0) return failure(errno);
        struct stat info{};
        status = identity(pending->file->descriptor.value, !writable, false, &info);
        if (status != OFSN_OK) return status;
        if (info.st_ino != lst.st_ino) return OFSN_ERR_PERMISSION_DENIED;
      }
      *result = std::move(pending);
      return OFSN_OK;
    } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { return OFSN_ERR_INTERNAL; }
  }

  ofsn_status_t prepareMetadata(std::string_view relative,
      std::unique_ptr<PreparedMetadata>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<MacosMetadata>();
      pending->root = shared_from_this();
      pending->relative = relative;
      *result = std::move(pending);
      return OFSN_OK;
    } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
    catch (...) { return OFSN_ERR_INTERNAL; }
  }

  ofsn_status_t prepareCreateDirectory(std::string_view relative, bool recursive,
      std::unique_ptr<PreparedCreateDirectory>* result) noexcept override {
    try {
      if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
      auto pending = std::make_unique<MacosCreateDirectory>();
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

#include "filesystem_macos_phase3.inc"
#include "filesystem_macos_advanced.inc"

}  // namespace

#include "filesystem_macos_root.inc"

}  // namespace ofsl::pal::filesystem
#endif

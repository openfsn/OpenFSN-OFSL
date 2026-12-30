#pragma once

#if defined(__linux__)

#include "../../runtime/ofsn_linux_d05_activation_internal.hpp"
#include "d05_identity.hpp"

#include <array>
#include <cerrno>
#include <cstdint>
#include <cstring>
#include <fcntl.h>
#include <linux/openat2.h>
#include <linux/stat.h>
#include <climits>
#include <string>
#include <string_view>
#include <sys/stat.h>
#include <sys/statfs.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <unistd.h>

namespace ofsl::host::linux_d05 {

class ProtectedDatabaseFiles final {
public:
  ProtectedDatabaseFiles() noexcept = default;
  ProtectedDatabaseFiles(const ProtectedDatabaseFiles&) = delete;
  ProtectedDatabaseFiles& operator=(const ProtectedDatabaseFiles&) = delete;
  ~ProtectedDatabaseFiles() { close(); }

  bool open(const ofsl::runtime::linux_d05::PreparedDatabaseInfo& database) noexcept {
    close();
    try {
    if (database.rootNativePath.empty() || database.nativePath.empty()
        || database.rootNativePath.front() != '/' || database.nativePath.front() != '/'
        || database.rootNativePath.size() >= PATH_MAX || database.nativePath.size() >= PATH_MAX
        || database.rootNativePath.find('\0') != std::string_view::npos
        || database.nativePath.find('\0') != std::string_view::npos
        || database.rootNativePath.back() == '/') return false;
    rootPath_.assign(database.rootNativePath);
    databasePath_.assign(database.nativePath);
    if (databasePath_.size() <= rootPath_.size()
        || databasePath_.compare(0, rootPath_.size(), rootPath_) != 0
        || databasePath_[rootPath_.size()] != '/') return false;
    const std::string_view relative(databasePath_.data() + rootPath_.size() + 1,
                                    databasePath_.size() - rootPath_.size() - 1);
    if (!valid_relative_path(relative)) return false;
    const std::size_t slash = relative.find_last_of('/');
    databaseName_.assign(slash == std::string_view::npos ? relative : relative.substr(slash + 1));
    const std::string_view relativeDirectory = slash == std::string_view::npos
        ? std::string_view{} : relative.substr(0, slash);
    databaseRelativeDirectory_.assign(relativeDirectory);

    if (!open_root_path(rootPath_)) return false;
    if (!open_database_parent(relativeDirectory)) return false;
    if (!open_checked_file(databaseName_, &databaseFd_)) return false;
    struct stat status{};
    if (fstat(databaseFd_, &status) != 0) return false;
    databaseDevice_ = status.st_dev;
    databaseInode_ = status.st_ino;
    for (std::size_t index = 0; index < sidecarNames_.size(); ++index) {
      sidecarNames_[index] = databaseName_ + sidecarSuffixes_[index];
      if (!open_optional_sidecar(index)) return false;
    }
    return revalidate();
    } catch (...) {
      close();
      return false;
    }
  }

  bool revalidate() noexcept {
    if (rootFd_ < 0 || rootParentFd_ < 0 || databaseParentFd_ < 0 || databaseFd_ < 0) return false;
    struct stat rootStatus{};
    struct stat namedRootStatus{};
    if (fstat(rootFd_, &rootStatus) != 0
        || fstatat(rootParentFd_, rootName_.c_str(), &namedRootStatus, AT_SYMLINK_NOFOLLOW) != 0
        || !same_object(rootStatus, namedRootStatus) || !valid_root_status(rootFd_)
        || !database_parent_is_named_under_root()) return false;
    int currentDatabase = -1;
    if (!open_checked_file(databaseName_, &currentDatabase)) return false;
    struct stat currentStatus{};
    const bool sameDatabase = fstat(currentDatabase, &currentStatus) == 0
        && currentStatus.st_dev == databaseDevice_ && currentStatus.st_ino == databaseInode_;
    (void)::close(currentDatabase);
    if (!sameDatabase) return false;
    for (std::size_t index = 0; index < sidecarNames_.size(); ++index) {
      if (!reopen_optional_sidecar(index)) return false;
    }
    return true;
  }

  void close() noexcept {
    for (int& descriptor : sidecarFds_) close_fd(descriptor);
    close_fd(databaseFd_);
    close_fd(databaseParentFd_);
    close_fd(rootFd_);
    close_fd(rootParentFd_);
    rootPath_.clear();
    databasePath_.clear();
    databaseRelativeDirectory_.clear();
    rootName_.clear();
    databaseName_.clear();
    for (std::string& name : sidecarNames_) name.clear();
    databaseDevice_ = 0;
    databaseInode_ = 0;
    rootMountId_ = 0;
    rootDevice_ = 0;
    filesystemType_ = 0;
  }

private:
  static constexpr unsigned long kExt4Magic = 0xEF53UL;
  static constexpr unsigned long kTmpfsMagic = 0x01021994UL;
  static constexpr std::array<const char*, 3> sidecarSuffixes_{{"-journal", "-wal", "-shm"}};

  static void close_fd(int& descriptor) noexcept {
    if (descriptor >= 0) (void)::close(descriptor);
    descriptor = -1;
  }

  static bool valid_component(std::string_view component) noexcept {
    return !component.empty() && component != "." && component != ".."
        && component.find('/') == std::string_view::npos
        && component.find('\0') == std::string_view::npos;
  }

  static bool valid_relative_path(std::string_view path) noexcept {
    if (path.empty() || path.front() == '/' || path.back() == '/') return false;
    std::size_t start = 0;
    while (start < path.size()) {
      const std::size_t slash = path.find('/', start);
      const std::size_t end = slash == std::string_view::npos ? path.size() : slash;
      if (!valid_component(path.substr(start, end - start))) return false;
      if (slash == std::string_view::npos) break;
      start = slash + 1;
    }
    return true;
  }

  static bool statx_fd(int descriptor, struct statx& status) noexcept {
    std::memset(&status, 0, sizeof(status));
    return syscall(SYS_statx, descriptor, "", AT_EMPTY_PATH | AT_STATX_SYNC_AS_STAT,
                   STATX_BASIC_STATS | STATX_MNT_ID, &status) == 0
        && (status.stx_mask & STATX_MNT_ID) != 0;
  }

  static bool same_object(const struct stat& left, const struct stat& right) noexcept {
    return left.st_dev == right.st_dev && left.st_ino == right.st_ino
        && S_ISDIR(left.st_mode) && S_ISDIR(right.st_mode);
  }

  static bool protected_ancestor(int descriptor) noexcept {
    struct stat status{};
    if (fstat(descriptor, &status) != 0 || !S_ISDIR(status.st_mode)
        || status.st_uid != 0 || status.st_gid != 0
        || (status.st_mode & (S_IWGRP | S_IWOTH | S_ISUID | S_ISGID)) != 0) return false;
    return true;
  }

  static bool open_directory_component(int parent, const char* component, bool forbid_mount_change,
                                       int* out_descriptor) noexcept {
    if (component == nullptr || out_descriptor == nullptr) return false;
    open_how how{};
    how.flags = O_PATH | O_DIRECTORY | O_CLOEXEC;
    how.resolve = RESOLVE_BENEATH | RESOLVE_NO_MAGICLINKS | RESOLVE_NO_SYMLINKS;
    if (forbid_mount_change) how.resolve |= RESOLVE_NO_XDEV;
    const long result = syscall(SYS_openat2, parent, component, &how, sizeof(how));
    if (result < 0 || result > INT_MAX) return false;
    *out_descriptor = static_cast<int>(result);
    return true;
  }

  static bool allowed_filesystem(int descriptor, unsigned long* out_type) noexcept {
    struct statfs status{};
    if (fstatfs(descriptor, &status) != 0) return false;
    const auto type = static_cast<unsigned long>(status.f_type);
    if (type != kExt4Magic && type != kTmpfsMagic) return false;
    if (out_type != nullptr) *out_type = type;
    return true;
  }

  static bool protected_host_directory(int descriptor, bool exact_root_mode) noexcept {
    struct stat status{};
    if (fstat(descriptor, &status) != 0 || !S_ISDIR(status.st_mode)
        || status.st_uid != ofsl::host::linux_d05::kHostUid
        || status.st_gid != ofsl::host::linux_d05::kHostGid) return false;
    if (exact_root_mode) return (status.st_mode & 07777) == 0700;
    return (status.st_mode & (S_IWGRP | S_IWOTH | S_ISUID | S_ISGID)) == 0;
  }

  bool valid_root_status(int descriptor) const noexcept {
    if (!protected_host_directory(descriptor, true)) return false;
    struct stat status{};
    struct statx extended{};
    unsigned long filesystemType = 0;
    return fstat(descriptor, &status) == 0 && status.st_dev == rootDevice_
        && statx_fd(descriptor, extended) && extended.stx_mnt_id == rootMountId_
        && allowed_filesystem(descriptor, &filesystemType) && filesystemType == filesystemType_;
  }

  bool database_parent_is_named_under_root() const noexcept {
    if (rootFd_ < 0 || databaseParentFd_ < 0) return false;
    int namedParent = -1;
    if (databaseRelativeDirectory_.empty()) {
      namedParent = fcntl(rootFd_, F_DUPFD_CLOEXEC, 3);
    } else {
      open_how how{};
      how.flags = O_PATH | O_DIRECTORY | O_CLOEXEC;
      how.resolve = RESOLVE_BENEATH | RESOLVE_NO_MAGICLINKS | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV;
      const long result = syscall(SYS_openat2, rootFd_, databaseRelativeDirectory_.c_str(), &how, sizeof(how));
      if (result >= 0 && result <= INT_MAX) namedParent = static_cast<int>(result);
    }
    if (namedParent < 0) return false;
    struct stat namedStatus{};
    struct stat retainedStatus{};
    struct statx namedExtended{};
    struct statx retainedExtended{};
    const bool valid = fstat(namedParent, &namedStatus) == 0
        && fstat(databaseParentFd_, &retainedStatus) == 0
        && S_ISDIR(namedStatus.st_mode) && S_ISDIR(retainedStatus.st_mode)
        && namedStatus.st_dev == retainedStatus.st_dev && namedStatus.st_ino == retainedStatus.st_ino
        && protected_host_directory(namedParent, false) && protected_host_directory(databaseParentFd_, false)
        && statx_fd(namedParent, namedExtended) && statx_fd(databaseParentFd_, retainedExtended)
        && namedExtended.stx_mnt_id == rootMountId_ && retainedExtended.stx_mnt_id == rootMountId_;
    (void)::close(namedParent);
    return valid;
  }

  bool open_root_path(std::string_view path) noexcept {
    if (path.empty() || path.front() != '/' || path.size() < 2 || path.back() == '/') return false;
    int current = ::open("/", O_PATH | O_DIRECTORY | O_CLOEXEC);
    if (current < 0) return false;
    struct statx initial{};
    if (!statx_fd(current, initial)) {
      (void)::close(current);
      return false;
    }
    rootMountId_ = initial.stx_mnt_id;
    std::size_t start = 1;
    while (start < path.size()) {
      const std::size_t slash = path.find('/', start);
      const std::size_t end = slash == std::string_view::npos ? path.size() : slash;
      const std::string_view component = path.substr(start, end - start);
      if (!valid_component(component) || component.size() >= NAME_MAX) {
        (void)::close(current);
        return false;
      }
      char component_buffer[NAME_MAX + 1]{};
      std::memcpy(component_buffer, component.data(), component.size());
      const bool last = slash == std::string_view::npos;
      int next = -1;
      if (!open_directory_component(current, component_buffer, !last, &next)) {
        (void)::close(current);
        return false;
      }
      if (last) {
        if (!protected_host_directory(next, true) || !allowed_filesystem(next, &filesystemType_)) {
          (void)::close(next);
          (void)::close(current);
          return false;
        }
        struct stat status{};
        struct statx extended{};
        if (fstat(next, &status) != 0 || !statx_fd(next, extended)) {
          (void)::close(next);
          (void)::close(current);
          return false;
        }
        rootDevice_ = status.st_dev;
        rootMountId_ = extended.stx_mnt_id;
        try {
          rootName_.assign(component);
        } catch (...) {
          (void)::close(next);
          (void)::close(current);
          return false;
        }
        rootParentFd_ = current;
        rootFd_ = next;
        return true;
      }
      struct statx extended{};
      if (!protected_ancestor(next) || !statx_fd(next, extended)
          || extended.stx_mnt_id != initial.stx_mnt_id) {
        (void)::close(next);
        (void)::close(current);
        return false;
      }
      (void)::close(current);
      current = next;
      start = end + 1;
    }
    (void)::close(current);
    return false;
  }

  bool open_database_parent(std::string_view relativeDirectory) noexcept {
    if (relativeDirectory.empty()) {
      databaseParentFd_ = fcntl(rootFd_, F_DUPFD_CLOEXEC, 3);
      return databaseParentFd_ >= 0;
    }
    if (!valid_relative_path(relativeDirectory)) return false;
    int current = fcntl(rootFd_, F_DUPFD_CLOEXEC, 3);
    if (current < 0) return false;
    std::size_t start = 0;
    while (start < relativeDirectory.size()) {
      const std::size_t slash = relativeDirectory.find('/', start);
      const std::size_t end = slash == std::string_view::npos ? relativeDirectory.size() : slash;
      const std::string_view component = relativeDirectory.substr(start, end - start);
      if (!valid_component(component) || component.size() >= NAME_MAX) {
        (void)::close(current);
        return false;
      }
      char component_buffer[NAME_MAX + 1]{};
      std::memcpy(component_buffer, component.data(), component.size());
      int next = -1;
      if (!open_directory_component(current, component_buffer, true, &next)
          || !protected_host_directory(next, false)) {
        if (next >= 0) (void)::close(next);
        (void)::close(current);
        return false;
      }
      struct statx extended{};
      if (!statx_fd(next, extended) || extended.stx_mnt_id != rootMountId_) {
        (void)::close(next);
        (void)::close(current);
        return false;
      }
      (void)::close(current);
      current = next;
      if (slash == std::string_view::npos) break;
      start = end + 1;
    }
    databaseParentFd_ = current;
    return true;
  }

  bool validate_database_file(int descriptor) const noexcept {
    struct stat status{};
    struct statx extended{};
    if (fstat(descriptor, &status) != 0 || !S_ISREG(status.st_mode)
        || status.st_uid != ofsl::host::linux_d05::kHostUid
        || status.st_gid != ofsl::host::linux_d05::kHostGid
        || (status.st_mode & 07777) != 0600 || status.st_nlink != 1
        || status.st_dev != rootDevice_ || !statx_fd(descriptor, extended)
        || extended.stx_mnt_id != rootMountId_) return false;
    struct statfs filesystem{};
    return fstatfs(descriptor, &filesystem) == 0
        && static_cast<unsigned long>(filesystem.f_type) == filesystemType_;
  }

  bool open_checked_file(std::string_view name, int* out_descriptor,
                         bool* out_missing = nullptr) const noexcept {
    if (out_missing != nullptr) *out_missing = false;
    if (out_descriptor == nullptr || !valid_component(name)) return false;
    try {
      const std::string ownedName(name);
      open_how how{};
      how.flags = O_RDONLY | O_CLOEXEC;
      how.resolve = RESOLVE_BENEATH | RESOLVE_NO_MAGICLINKS | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV;
      const long result = syscall(SYS_openat2, databaseParentFd_, ownedName.c_str(), &how, sizeof(how));
      if (result < 0 || result > INT_MAX) {
        if (result < 0 && out_missing != nullptr && errno == ENOENT) *out_missing = true;
        return false;
      }
      const int descriptor = static_cast<int>(result);
      if (!validate_database_file(descriptor)) {
        (void)::close(descriptor);
        return false;
      }
      *out_descriptor = descriptor;
      return true;
    } catch (...) {
      return false;
    }
  }

  bool open_optional_sidecar(std::size_t index) noexcept {
    int descriptor = -1;
    bool missing = false;
    if (open_checked_file(sidecarNames_[index], &descriptor, &missing)) {
      sidecarFds_[index] = descriptor;
      return true;
    }
    return missing;
  }

  bool reopen_optional_sidecar(std::size_t index) noexcept {
    int descriptor = -1;
    bool missing = false;
    if (!open_checked_file(sidecarNames_[index], &descriptor, &missing)) {
      if (!missing) return false;
      close_fd(sidecarFds_[index]);
      return true;
    }
    close_fd(sidecarFds_[index]);
    sidecarFds_[index] = descriptor;
    return true;
  }

  std::string rootPath_;
  std::string databasePath_;
  std::string databaseRelativeDirectory_;
  std::string rootName_;
  std::string databaseName_;
  std::array<std::string, 3> sidecarNames_{};
  int rootParentFd_ = -1;
  int rootFd_ = -1;
  int databaseParentFd_ = -1;
  int databaseFd_ = -1;
  std::array<int, 3> sidecarFds_{{-1, -1, -1}};
  dev_t databaseDevice_ = 0;
  ino_t databaseInode_ = 0;
  dev_t rootDevice_ = 0;
  std::uint64_t rootMountId_ = 0;
  unsigned long filesystemType_ = 0;
};

}  // namespace ofsl::host::linux_d05

#endif  // defined(__linux__)

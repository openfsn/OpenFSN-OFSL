// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-filesystem-private-acl
// Linux/POSIX PAL 高级句柄与私有 ACL 扩展：O_CREAT|O_EXCL|O_NOFOLLOW + 0600 私有 ACL 校验、fsync/ftruncate/flock/linkat/fstatvfs/原子写。
#pragma once

namespace {

int64_t advancedTimespecToMs(const struct timespec& ts) noexcept {
  return static_cast<int64_t>(ts.tv_sec) * 1000LL + static_cast<int64_t>(ts.tv_nsec) / 1000000LL;
}

ofsn_status_t advancedIdentity(const LinuxRoot& root, int fd, bool allowDirectory,
    bool allowHardlinks, struct stat* info) noexcept {
  if (::fstat(fd, info) != 0) return failure(errno, ErrorOperation::Fstat);
  if (info->st_dev != root.original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
  if (S_ISDIR(info->st_mode)) {
    if (!allowDirectory) return filesystemError(ErrorOperation::Open, ErrorCondition::IsDirectory);
    return directoryStatus(fd, root.original.st_dev, info);
  }
  if (!S_ISREG(info->st_mode)) return OFSN_ERR_PERMISSION_DENIED;
  if (!allowHardlinks && info->st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
  return OFSN_OK;
}

bool posixXattrAbsentOrUnsupported(int rc) noexcept {
  if (rc >= 0) return false;
  return errno == ENODATA || errno == ENOTSUP || errno == EOPNOTSUPP;
}

ofsn_status_t verifyFdPrivateAcl(int fd, bool isDir, const LinuxRoot& root,
    int parentFd, const char* leafName) noexcept {
  struct stat st{};
  if (::fstat(fd, &st) != 0) return failure(errno, ErrorOperation::Fstat);
  if (st.st_dev != root.original.st_dev || S_ISLNK(st.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
  if (!isDir && (!S_ISREG(st.st_mode) || st.st_nlink != 1)) return OFSN_ERR_PERMISSION_DENIED;
  if (st.st_uid != ::geteuid() || (st.st_mode & 0077U) != 0U) return OFSN_ERR_PERMISSION_DENIED;

  if (!posixXattrAbsentOrUnsupported(::fgetxattr(fd, "system.posix_acl_access", nullptr, 0))) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (isDir && !posixXattrAbsentOrUnsupported(::fgetxattr(fd, "system.posix_acl_default", nullptr, 0))) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (parentFd >= 0 && leafName) {
    struct stat lst{};
    if (::fstatat(parentFd, leafName, &lst, AT_SYMLINK_NOFOLLOW) != 0) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISLNK(lst.st_mode) || lst.st_ino != st.st_ino || lst.st_dev != st.st_dev) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    std::string procPath;
    if (readProcFdPath(root.proc.value, parentFd, &procPath) == OFSN_OK) {
      const std::string fullLeaf = procPath == "/" ? ("/" + std::string(leafName)) : (procPath + "/" + std::string(leafName));
      if (!posixXattrAbsentOrUnsupported(::lgetxattr(fullLeaf.c_str(), "system.posix_acl_access", nullptr, 0))) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      if (isDir && !posixXattrAbsentOrUnsupported(::lgetxattr(fullLeaf.c_str(), "system.posix_acl_default", nullptr, 0))) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
    }
  }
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
  meta.atimeMs = advancedTimespecToMs(st.st_atim);
  meta.mtimeMs = advancedTimespecToMs(st.st_mtim);
  meta.ctimeMs = advancedTimespecToMs(st.st_ctim);
  meta.birthtimeMs = meta.ctimeMs;
  *out = meta;
  return OFSN_OK;
}

ofsn_status_t writeAllFd(int fd, const uint8_t* data, uint64_t length) noexcept {
  uint64_t offset = 0;
  while (offset < length) {
    const uint64_t remaining = length - offset;
    const size_t chunk = remaining > static_cast<uint64_t>(1048576U)
        ? 1048576U : static_cast<size_t>(remaining);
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

class LinuxPreparedExclusive final : public PreparedOpen {
public:
  std::unique_ptr<LinuxFile> file;
  Descriptor parent;
  int parentValue = -1;
  std::string leaf;
  bool privateAcl = false;
  bool consumed = false;

  ofsn_status_t commit(std::unique_ptr<File>* result) noexcept override {
    if (!result) return OFSN_ERR_NULL_PTR;
    if (*result || consumed || !file) return OFSN_ERR_BUSY;
    consumed = true;
    if (!file->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
    struct stat parentInfo{};
    auto status = directoryStatus(parentValue, file->root->original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;

    const mode_t mode = privateAcl ? 0600 : 0644;
    file->descriptor = Descriptor(restrictedOpen(parentValue, leaf.c_str(),
        O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode, true));
    if (file->descriptor.value < 0) return failure(errno, ErrorOperation::Open);

    if (privateAcl) {
      if (::fchmod(file->descriptor.value, 0600) != 0) {
        const int err = errno;
        (void)::unlinkat(parentValue, leaf.c_str(), 0);
        return failure(err, ErrorOperation::Open);
      }
      status = verifyFdPrivateAcl(file->descriptor.value, false, *file->root, parentValue, leaf.c_str());
    } else {
      struct stat info{};
      status = file->root->identity(file->descriptor.value, false, &info);
    }
    if (status != OFSN_OK) {
      (void)::unlinkat(parentValue, leaf.c_str(), 0);
      return status;
    }
    *result = std::move(file);
    return OFSN_OK;
  }
};

ofsn_status_t copyFileFd(const LinuxRoot& root, int srcFd, int dstParent,
    const char* dstLeaf, bool overwrite) noexcept {
  const int flags = O_RDWR | O_CREAT | (overwrite ? O_TRUNC : O_EXCL) | O_NOFOLLOW | O_CLOEXEC;
  Descriptor dst(restrictedOpen(dstParent, dstLeaf, flags, 0644, true));
  if (dst.value < 0) return failure(errno, ErrorOperation::Open);
  struct stat dstInfo{};
  auto status = advancedIdentity(root, dst.value, false, overwrite, &dstInfo);
  if (status != OFSN_OK) return status;
  if (::lseek(srcFd, 0, SEEK_SET) < 0) return failure(errno, ErrorOperation::Read);

  try {
    std::vector<uint8_t> buf(65536U, 0U);
    while (true) {
      const ssize_t count = ::read(srcFd, buf.data(), buf.size());
      if (count < 0) {
        if (errno == EINTR) continue;
        return failure(errno, ErrorOperation::Read);
      }
      if (count == 0) break;
      status = writeAllFd(dst.value, buf.data(), static_cast<uint64_t>(count));
      if (status != OFSN_OK) return status;
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t copyRecursive(const LinuxRoot& root, int srcParent, const char* srcLeaf,
    int dstParent, const char* dstLeaf, bool overwrite, unsigned depth) noexcept {
  Descriptor srcPath(restrictedOpen(srcParent, srcLeaf, O_PATH | O_NOFOLLOW | O_CLOEXEC, 0, true));
  if (srcPath.value < 0) return failure(errno, ErrorOperation::Open);
  struct stat srcInfo{};
  if (::fstat(srcPath.value, &srcInfo) != 0) return failure(errno, ErrorOperation::Fstat);
  if (srcInfo.st_dev != root.original.st_dev || S_ISLNK(srcInfo.st_mode)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (S_ISREG(srcInfo.st_mode)) {
    Descriptor srcFile;
    const auto openStatus = root.reopen(srcPath.value, false, &srcFile);
    if (openStatus != OFSN_OK) return openStatus;
    return copyFileFd(root, srcFile.value, dstParent, dstLeaf, overwrite);
  }
  if (!S_ISDIR(srcInfo.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
  if (depth >= kMaxLinuxRecursiveDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;

  Descriptor srcDir;
  auto status = root.reopen(srcPath.value, false, &srcDir);
  if (status != OFSN_OK) return status;
  status = directoryStatus(srcDir.value, root.original.st_dev, &srcInfo);
  if (status != OFSN_OK) return status;

  if (::mkdirat(dstParent, dstLeaf, 0700) != 0) {
    if (!(errno == EEXIST && overwrite)) return failure(errno, ErrorOperation::Open);
  }
  Descriptor dstDir(restrictedOpen(dstParent, dstLeaf, O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
  if (dstDir.value < 0) return failure(errno, ErrorOperation::Open);
  struct stat dstInfo{};
  status = directoryStatus(dstDir.value, root.original.st_dev, &dstInfo);
  if (status != OFSN_OK) return status;

  Descriptor listFd(::dup(srcDir.value));
  if (listFd.value < 0) return failure(errno, ErrorOperation::Read);
  DirStreamGuard dirStream;
  dirStream.dir = ::fdopendir(listFd.value);
  if (!dirStream.dir) return failure(errno, ErrorOperation::Read);
  listFd.value = -1;

  try {
    std::vector<std::string> children;
    while (true) {
      errno = 0;
      struct dirent* entry = ::readdir(dirStream.dir);
      if (!entry) {
        if (errno != 0) return failure(errno, ErrorOperation::Read);
        break;
      }
      const std::string_view name(entry->d_name);
      if (name != "." && name != "..") children.emplace_back(name);
    }
    dirStream.reset();
    for (const auto& child : children) {
      status = copyRecursive(root, srcDir.value, child.c_str(), dstDir.value, child.c_str(), overwrite, depth + 1U);
      if (status != OFSN_OK) return status;
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

bool isPathPrefix(std::string_view prefix, std::string_view candidate) noexcept {
  if (candidate.size() <= prefix.size()) return false;
  return candidate.compare(0U, prefix.size(), prefix) == 0 && candidate[prefix.size()] == '/';
}

}  // namespace

ofsn_status_t LinuxFile::sync() noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = advancedIdentity(*root, descriptor.value, !writable, true, &info);
  if (status != OFSN_OK) return status;
  while (::fsync(descriptor.value) != 0) {
    if (errno == EINTR) continue;
    return failure(errno, ErrorOperation::Write);
  }
  return OFSN_OK;
}

ofsn_status_t LinuxFile::truncateTo(uint64_t length) noexcept {
  if (length > static_cast<uint64_t>((std::numeric_limits<off_t>::max)())) {
    return OFSN_ERR_INVALID_ARG;
  }
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (!writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = advancedIdentity(*root, descriptor.value, false, true, &info);
  if (status != OFSN_OK) return status;
  while (::ftruncate(descriptor.value, static_cast<off_t>(length)) != 0) {
    if (errno == EINTR) continue;
    return failure(errno, ErrorOperation::Write);
  }
  if (positionKnown && cursor > length) cursor = length;
  return OFSN_OK;
}

ofsn_status_t LinuxFile::statEx(ExtendedMetadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Fstat, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = advancedIdentity(*root, descriptor.value, true, true, &info);
  if (status != OFSN_OK) return status;
  return fillExtendedMetadata(info, false, result);
}

ofsn_status_t LinuxFile::lock(bool exclusive, bool nonBlocking) noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = advancedIdentity(*root, descriptor.value, false, true, &info);
  if (status != OFSN_OK) return status;
  const int op = (exclusive ? LOCK_EX : LOCK_SH) | (nonBlocking ? LOCK_NB : 0);
  while (::flock(descriptor.value, op) != 0) {
    if (errno == EINTR) continue;
    if (errno == EWOULDBLOCK) return filesystemError(ErrorOperation::Write, ErrorCondition::Busy);
    return failure(errno, ErrorOperation::Write);
  }
  locked = true;
  return OFSN_OK;
}

ofsn_status_t LinuxFile::unlock() noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  if (!locked) return OFSN_OK;
  while (::flock(descriptor.value, LOCK_UN) != 0) {
    if (errno == EINTR) continue;
    return failure(errno, ErrorOperation::Write);
  }
  locked = false;
  return OFSN_OK;
}

ofsn_status_t LinuxRoot::prepareExclusive(std::string_view relative, bool privateAcl,
    std::unique_ptr<PreparedOpen>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  try {
    if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
    auto pending = std::make_unique<LinuxPreparedExclusive>();
    pending->file = std::make_unique<LinuxFile>();
    pending->file->root = shared_from_this();
    pending->file->writable = true;
    pending->privateAcl = privateAcl;
    const auto status = walk(relative, &pending->parent, &pending->parentValue, &pending->leaf);
    if (status != OFSN_OK) return status;
    *result = std::move(pending);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::statEx(std::string_view relative, bool followSymlinks,
    ExtendedMetadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    if (relative.empty()) {
      struct stat rootInfo{};
      const auto status = directoryStatus(chain.back().value, original.st_dev, &rootInfo);
      if (status != OFSN_OK) return status;
      return fillExtendedMetadata(rootInfo, false, result);
    }
    std::string current(relative);
    for (unsigned hop = 0; hop <= kMaxLinuxSymlinkHops; ++hop) {
      Descriptor owned;
      int parent = -1;
      std::string leaf;
      auto status = walk(current, &owned, &parent, &leaf);
      if (status != OFSN_OK) return status;
      Descriptor anchored(restrictedOpen(parent, leaf.c_str(), O_PATH | O_NOFOLLOW | O_CLOEXEC, 0, true));
      if (anchored.value < 0) return failure(errno, ErrorOperation::Stat);
      struct stat info{};
      if (::fstat(anchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
      if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
      if (S_ISLNK(info.st_mode)) {
        if (!followSymlinks) return fillExtendedMetadata(info, true, result);
        if (hop == kMaxLinuxSymlinkHops) return filesystemError(ErrorOperation::Stat, ErrorCondition::TooManyLinks);
        std::string nextRelative;
        status = readSymlinkTargetFromFd(*this, anchored.value, current, &nextRelative);
        if (status != OFSN_OK) return status;
        if (nextRelative.empty()) {
          struct stat rootInfo{};
          status = directoryStatus(chain.back().value, original.st_dev, &rootInfo);
          if (status != OFSN_OK) return status;
          return fillExtendedMetadata(rootInfo, false, result);
        }
        current = std::move(nextRelative);
        continue;
      }
      if (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
      return fillExtendedMetadata(info, false, result);
    }
    return filesystemError(ErrorOperation::Stat, ErrorCondition::TooManyLinks);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::hardLink(std::string_view existingRelative,
    std::string_view newRelative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (existingRelative == newRelative) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
  try {
    Descriptor existingOwned, newOwned;
    int existingParent = -1, newParent = -1;
    std::string existingLeaf, newLeaf;
    auto status = walk(existingRelative, &existingOwned, &existingParent, &existingLeaf);
    if (status != OFSN_OK) return status;
    status = walk(newRelative, &newOwned, &newParent, &newLeaf);
    if (status != OFSN_OK) return status;

    Descriptor existingAnchored(restrictedOpen(existingParent, existingLeaf.c_str(),
        O_PATH | O_NOFOLLOW | O_CLOEXEC, 0, true));
    if (existingAnchored.value < 0) return failure(errno, ErrorOperation::Open);
    struct stat info{};
    if (::fstat(existingAnchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info.st_dev != original.st_dev || !S_ISREG(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;

    if (::linkat(existingParent, existingLeaf.c_str(), newParent, newLeaf.c_str(), 0) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::fsyncDir(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    int targetFd = chain.back().value;
    Descriptor ownedParent, dirFd;
    if (!relative.empty()) {
      int parent = -1;
      std::string leaf;
      const auto status = walk(relative, &ownedParent, &parent, &leaf);
      if (status != OFSN_OK) return status;
      dirFd = Descriptor(restrictedOpen(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
      if (dirFd.value < 0) return failure(errno, ErrorOperation::Open);
      struct stat info{};
      const auto dirStatus = directoryStatus(dirFd.value, original.st_dev, &info);
      if (dirStatus != OFSN_OK) return dirStatus;
      targetFd = dirFd.value;
    }
    while (::fsync(targetFd) != 0) {
      if (errno == EINTR) continue;
      return failure(errno, ErrorOperation::Write);
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::statfs(std::string_view relative, FilesystemStats* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    int targetFd = chain.back().value;
    Descriptor ownedParent, anchored, normalFd;
    if (!relative.empty()) {
      int parent = -1;
      std::string leaf;
      const auto status = walk(relative, &ownedParent, &parent, &leaf);
      if (status != OFSN_OK) return status;
      anchored = Descriptor(restrictedOpen(parent, leaf.c_str(), O_PATH | O_NOFOLLOW | O_CLOEXEC, 0, true));
      if (anchored.value < 0) return failure(errno, ErrorOperation::Stat);
      struct stat st{};
      if (::fstat(anchored.value, &st) != 0) return failure(errno, ErrorOperation::Fstat);
      if (st.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
      if (!S_ISREG(st.st_mode) && !S_ISDIR(st.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
      // Linux 下 fstatvfs() 对 O_PATH 句柄必返 EBADF；先经 /proc/self/fd 复开普通只读句柄，
      // 若目标自身不可读（如 0000 权限）则安全复用已校验同卷的父目录 O_DIRECTORY 句柄。
      const auto reopenStatus = reopen(anchored.value, false, &normalFd);
      if (reopenStatus == OFSN_OK) {
        targetFd = normalFd.value;
      } else if (reopenStatus == filesystemError(ErrorOperation::Open, ErrorCondition::AccessDenied)) {
        targetFd = parent;
      } else {
        return reopenStatus;
      }
    }
    struct statvfs vfs{};
    if (::fstatvfs(targetFd, &vfs) != 0) return failure(errno, ErrorOperation::Stat);
    const uint64_t frsize = vfs.f_frsize ? static_cast<uint64_t>(vfs.f_frsize) : static_cast<uint64_t>(vfs.f_bsize);
    *result = {
      static_cast<uint64_t>(vfs.f_blocks) * frsize,
      static_cast<uint64_t>(vfs.f_bfree) * frsize,
      static_cast<uint64_t>(vfs.f_bavail) * frsize,
      static_cast<uint64_t>(vfs.f_bsize),
    };
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::writeAtomic(std::string_view relative, const uint8_t* data,
    uint64_t length, bool privateAcl) noexcept {
  if (!data && length != 0U) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor ownedParent;
    int parent = -1;
    std::string leaf;
    auto status = walk(relative, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    Descriptor existing(restrictedOpen(parent, leaf.c_str(), O_PATH | O_NOFOLLOW | O_CLOEXEC, 0, true));
    if (existing.value >= 0) {
      struct stat st{};
      if (::fstat(existing.value, &st) != 0) return failure(errno, ErrorOperation::Fstat);
      if (st.st_dev != original.st_dev || S_ISLNK(st.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
      if (S_ISDIR(st.st_mode)) return filesystemError(ErrorOperation::Open, ErrorCondition::IsDirectory);
    } else if (errno != ENOENT) {
      return failure(errno, ErrorOperation::Open);
    }

    std::string tempLeaf;
    Descriptor tempFd;
    for (unsigned attempt = 0; attempt < 32U; ++attempt) {
      char suffix[7]{};
      status = randomSuffix6Posix(suffix);
      if (status != OFSN_OK) return status;
      tempLeaf = leaf.size() <= 180U ? (leaf + ".tmp." + suffix) : ("ofsl.tmp." + std::string(suffix));
      tempFd = Descriptor(restrictedOpen(parent, tempLeaf.c_str(),
          O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, privateAcl ? 0600 : 0644, true));
      if (tempFd.value >= 0) break;
      if (errno != EEXIST) return failure(errno, ErrorOperation::Open);
    }
    if (tempFd.value < 0) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);

    if (privateAcl) {
      if (::fchmod(tempFd.value, 0600) != 0) {
        const int err = errno;
        (void)::unlinkat(parent, tempLeaf.c_str(), 0);
        return failure(err, ErrorOperation::Write);
      }
      status = verifyFdPrivateAcl(tempFd.value, false, *this, parent, tempLeaf.c_str());
      if (status != OFSN_OK) {
        (void)::unlinkat(parent, tempLeaf.c_str(), 0);
        return status;
      }
    }
    status = writeAllFd(tempFd.value, data, length);
    if (status == OFSN_OK) {
      while (::fsync(tempFd.value) != 0) {
        if (errno == EINTR) continue;
        status = failure(errno, ErrorOperation::Write);
        break;
      }
    }
    tempFd = Descriptor{};
    if (status != OFSN_OK) {
      (void)::unlinkat(parent, tempLeaf.c_str(), 0);
      return status;
    }
    if (::renameat(parent, tempLeaf.c_str(), parent, leaf.c_str()) != 0) {
      const int err = errno;
      (void)::unlinkat(parent, tempLeaf.c_str(), 0);
      return failure(err, ErrorOperation::Write);
    }
    while (::fsync(parent) != 0) {
      if (errno == EINTR) continue;
      return failure(errno, ErrorOperation::Write);
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::cpRecursive(std::string_view sourceRelative,
    std::string_view targetRelative, bool overwrite) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (sourceRelative.empty() || targetRelative.empty() || sourceRelative == targetRelative) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (isPathPrefix(sourceRelative, targetRelative)) return OFSN_ERR_INVALID_ARG;
  try {
    Descriptor srcOwned, dstOwned;
    int srcParent = -1, dstParent = -1;
    std::string srcLeaf, dstLeaf;
    auto status = walk(sourceRelative, &srcOwned, &srcParent, &srcLeaf);
    if (status != OFSN_OK) return status;
    status = walk(targetRelative, &dstOwned, &dstParent, &dstLeaf);
    if (status != OFSN_OK) return status;
    return copyRecursive(*this, srcParent, srcLeaf.c_str(), dstParent, dstLeaf.c_str(), overwrite, 0U);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::mkstemp(std::string_view prefixRelative, std::string* outRelative,
    std::unique_ptr<File>* outFile) noexcept {
  if (!outRelative || !outFile) return OFSN_ERR_NULL_PTR;
  if (!outRelative->empty() || *outFile) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (prefixRelative.size() < 6U || prefixRelative.substr(prefixRelative.size() - 6U) != "XXXXXX") {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    Descriptor ownedParent;
    int parent = -1;
    std::string candidate;
    auto status = walk(prefixRelative, &ownedParent, &parent, &candidate);
    if (status != OFSN_OK) return status;
    if (candidate.size() < 6U || candidate.substr(candidate.size() - 6U) != "XXXXXX") {
      return OFSN_ERR_INVALID_ARG;
    }

    auto file = std::make_unique<LinuxFile>();
    file->root = shared_from_this();
    file->writable = true;

    for (unsigned attempt = 0; attempt < 64U; ++attempt) {
      status = randomSuffix6Posix(candidate.data() + (candidate.size() - 6U));
      if (status != OFSN_OK) return status;
      file->descriptor = Descriptor(restrictedOpen(parent, candidate.c_str(),
          O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600, true));
      if (file->descriptor.value >= 0) break;
      if (errno != EEXIST) return failure(errno, ErrorOperation::Open);
    }
    if (file->descriptor.value < 0) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);

    if (::fchmod(file->descriptor.value, 0600) != 0) {
      const int err = errno;
      (void)::unlinkat(parent, candidate.c_str(), 0);
      return failure(err, ErrorOperation::Open);
    }
    status = verifyFdPrivateAcl(file->descriptor.value, false, *this, parent, candidate.c_str());
    std::string rootPath, filePath;
    if (status == OFSN_OK) status = readProcFdPath(proc.value, chain.back().value, &rootPath);
    if (status == OFSN_OK) status = readProcFdPath(proc.value, file->descriptor.value, &filePath);
    if (status == OFSN_OK) status = normalizeAbsoluteTargetInRoot(rootPath, filePath, outRelative);
    if (status != OFSN_OK || !alive()) {
      (void)::unlinkat(parent, candidate.c_str(), 0);
      outRelative->clear();
      return status != OFSN_OK ? status : OFSN_ERR_PERMISSION_DENIED;
    }
    *outFile = std::move(file);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t LinuxRoot::verifyPrivateAccess(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    if (relative.empty()) {
      return verifyFdPrivateAcl(chain.back().value, true, *this, -1, nullptr);
    }
    Descriptor ownedParent;
    int parent = -1;
    std::string leaf;
    auto status = walk(relative, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;
    Descriptor anchored(restrictedOpen(parent, leaf.c_str(), O_PATH | O_NOFOLLOW | O_CLOEXEC, 0, true));
    if (anchored.value < 0) return failure(errno, ErrorOperation::Stat);
    struct stat info{};
    if (::fstat(anchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info.st_dev != original.st_dev || S_ISLNK(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;

    Descriptor reopened;
    status = reopen(anchored.value, false, &reopened);
    if (status != OFSN_OK) return status;
    return verifyFdPrivateAcl(reopened.value, S_ISDIR(info.st_mode), *this, parent, leaf.c_str());
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

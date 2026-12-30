// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// macOS PAL 高级句柄与私有 ACL 扩展实现（拆自 filesystem_provider_macos.cpp，守单文件 40 KB 限制）。

ofsn_status_t MacosFile::sync() noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = root->identity(descriptor.value, !writable, true, &info);
  if (status != OFSN_OK) return status;
  while (::fsync(descriptor.value) != 0) {
    if (errno == EINTR) continue;
    return failure(errno, ErrorOperation::Write);
  }
  return OFSN_OK;
}

ofsn_status_t MacosFile::truncateTo(uint64_t length) noexcept {
  if (length > static_cast<uint64_t>((std::numeric_limits<off_t>::max)())) {
    return OFSN_ERR_INVALID_ARG;
  }
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (!writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = root->identity(descriptor.value, false, true, &info);
  if (status != OFSN_OK) return status;
  while (::ftruncate(descriptor.value, static_cast<off_t>(length)) != 0) {
    if (errno == EINTR) continue;
    return failure(errno, ErrorOperation::Write);
  }
  if (positionKnown && cursor > length) cursor = length;
  return OFSN_OK;
}

ofsn_status_t MacosFile::statEx(ExtendedMetadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Fstat, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = root->identity(descriptor.value, true, true, &info);
  if (status != OFSN_OK) return status;
  return fillExtendedMetadata(info, false, result);
}

ofsn_status_t MacosFile::lock(bool exclusive, bool nonBlocking) noexcept {
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto status = root->identity(descriptor.value, false, true, &info);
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

ofsn_status_t MacosFile::unlock() noexcept {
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

ofsn_status_t copyFileFd(const MacosRoot& root, int srcFd, int dstParent,
    const char* dstLeaf, bool overwrite) noexcept {
  const int flags = O_RDWR | O_CREAT | (overwrite ? O_TRUNC : O_EXCL) | O_NOFOLLOW | O_CLOEXEC;
  Descriptor dst(::openat(dstParent, dstLeaf, flags, 0644));
  if (dst.value < 0) return failure(errno, ErrorOperation::Open);
  struct stat dstInfo{};
  auto status = root.identity(dst.value, false, overwrite, &dstInfo);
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
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t copyMacosTree(const MacosRoot& root, int srcParent, const char* srcLeaf,
    int dstParent, const char* dstLeaf, bool overwrite, unsigned depth) noexcept {
  struct stat srcInfo{};
  if (::fstatat(srcParent, srcLeaf, &srcInfo, AT_SYMLINK_NOFOLLOW) != 0) {
    return failure(errno, ErrorOperation::Open);
  }
  if (srcInfo.st_dev != root.original.st_dev || S_ISLNK(srcInfo.st_mode)) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (S_ISREG(srcInfo.st_mode)) {
    Descriptor srcFile(::openat(srcParent, srcLeaf, O_RDONLY | O_NOFOLLOW | O_CLOEXEC));
    if (srcFile.value < 0) return failure(errno, ErrorOperation::Open);
    struct stat openedInfo{};
    const auto idStatus = root.identity(srcFile.value, false, true, &openedInfo);
    if (idStatus != OFSN_OK) return idStatus;
    if (openedInfo.st_ino != srcInfo.st_ino) return OFSN_ERR_PERMISSION_DENIED;
    return copyFileFd(root, srcFile.value, dstParent, dstLeaf, overwrite);
  }
  if (!S_ISDIR(srcInfo.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
  if (depth >= kMaxMacosRecursiveDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;

  Descriptor srcDir(::openat(srcParent, srcLeaf, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
  if (srcDir.value < 0) return failure(errno, ErrorOperation::Open);
  auto status = directoryStatus(srcDir.value, root.original.st_dev, &srcInfo);
  if (status != OFSN_OK) return status;

  if (::mkdirat(dstParent, dstLeaf, 0700) != 0) {
    if (!(errno == EEXIST && overwrite)) return failure(errno, ErrorOperation::Open);
  }
  Descriptor dstDir(::openat(dstParent, dstLeaf, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
  if (dstDir.value < 0) return failure(errno, ErrorOperation::Open);
  struct stat dstInfo{};
  status = directoryStatus(dstDir.value, root.original.st_dev, &dstInfo);
  if (status != OFSN_OK) return status;

  Descriptor listFd(::fcntl(srcDir.value, F_DUPFD_CLOEXEC, 0));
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
      status = copyMacosTree(root, srcDir.value, child.c_str(), dstDir.value, child.c_str(), overwrite, depth + 1U);
      if (status != OFSN_OK) return status;
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::prepareExclusive(std::string_view relative, bool privateAcl,
    std::unique_ptr<PreparedOpen>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  try {
    if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
    auto pending = std::make_unique<MacosPreparedExclusive>();
    pending->file = std::make_unique<MacosFile>();
    pending->file->root = shared_from_this();
    pending->file->writable = true;
    pending->privateAcl = privateAcl;
    const auto status = walk(relative, &pending->parent, &pending->parentValue, &pending->leaf);
    if (status != OFSN_OK) return status;
    *result = std::move(pending);
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::statEx(std::string_view relative, bool followSymlinks,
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
    for (unsigned hop = 0; hop <= kMaxMacosSymlinkHops; ++hop) {
      Descriptor owned;
      int parent = -1;
      std::string leaf;
      auto status = walk(current, &owned, &parent, &leaf);
      if (status != OFSN_OK) return status;
      struct stat info{};
      if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
        return failure(errno, ErrorOperation::Stat);
      }
      if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
      if (S_ISLNK(info.st_mode)) {
        if (!followSymlinks) return fillExtendedMetadata(info, true, result);
        if (hop == kMaxMacosSymlinkHops) {
          return filesystemError(ErrorOperation::Stat, ErrorCondition::TooManyLinks);
        }
        std::string nextRelative;
        status = readSymlinkTarget(parent, leaf.c_str(), current, &nextRelative);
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
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::hardLink(std::string_view existingRelative,
    std::string_view newRelative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (existingRelative == newRelative) {
    return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
  }
  try {
    Descriptor existingOwned, newOwned;
    int existingParent = -1, newParent = -1;
    std::string existingLeaf, newLeaf;
    auto status = walk(existingRelative, &existingOwned, &existingParent, &existingLeaf);
    if (status != OFSN_OK) return status;
    status = walk(newRelative, &newOwned, &newParent, &newLeaf);
    if (status != OFSN_OK) return status;

    struct stat info{};
    if (::fstatat(existingParent, existingLeaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    if (info.st_dev != original.st_dev || !S_ISREG(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (::linkat(existingParent, existingLeaf.c_str(), newParent, newLeaf.c_str(), 0) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::fsyncDir(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    int targetFd = chain.back().value;
    Descriptor ownedParent, dirFd;
    if (!relative.empty()) {
      int parent = -1;
      std::string leaf;
      const auto status = walk(relative, &ownedParent, &parent, &leaf);
      if (status != OFSN_OK) return status;
      dirFd = Descriptor(::openat(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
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
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::statfs(std::string_view relative, FilesystemStats* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    int targetFd = chain.back().value;
    Descriptor ownedParent, opened;
    if (!relative.empty()) {
      int parent = -1;
      std::string leaf;
      const auto status = walk(relative, &ownedParent, &parent, &leaf);
      if (status != OFSN_OK) return status;
      struct stat st{};
      if (::fstatat(parent, leaf.c_str(), &st, AT_SYMLINK_NOFOLLOW) != 0) {
        return failure(errno, ErrorOperation::Stat);
      }
      if (st.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
      if (!S_ISREG(st.st_mode) && !S_ISDIR(st.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
      opened = Descriptor(::openat(parent, leaf.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC));
      if (opened.value >= 0) {
        targetFd = opened.value;
      } else if (errno == EACCES) {
        targetFd = parent;
      } else {
        return failure(errno, ErrorOperation::Stat);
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
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::writeAtomic(std::string_view relative, const uint8_t* data,
    uint64_t length, bool privateAcl) noexcept {
  if (!data && length != 0U) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor ownedParent;
    int parent = -1;
    std::string leaf;
    auto status = walk(relative, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;

    struct stat st{};
    if (::fstatat(parent, leaf.c_str(), &st, AT_SYMLINK_NOFOLLOW) == 0) {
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
      tempFd = Descriptor(::openat(parent, tempLeaf.c_str(),
          O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, privateAcl ? 0600 : 0644));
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
      status = verifyFdPrivateAcl(tempFd.value, false, parent, tempLeaf.c_str());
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
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::cpRecursive(std::string_view sourceRelative,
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
    return copyMacosTree(*this, srcParent, srcLeaf.c_str(), dstParent, dstLeaf.c_str(), overwrite, 0U);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::mkstemp(std::string_view prefixRelative, std::string* outRelative,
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

    auto file = std::make_unique<MacosFile>();
    file->root = shared_from_this();
    file->writable = true;

    for (unsigned attempt = 0; attempt < 64U; ++attempt) {
      status = randomSuffix6Posix(candidate.data() + (candidate.size() - 6U));
      if (status != OFSN_OK) return status;
      file->descriptor = Descriptor(::openat(parent, candidate.c_str(),
          O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600));
      if (file->descriptor.value >= 0) break;
      if (errno != EEXIST) return failure(errno, ErrorOperation::Open);
    }
    if (file->descriptor.value < 0) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);

    if (::fchmod(file->descriptor.value, 0600) != 0) {
      const int err = errno;
      (void)::unlinkat(parent, candidate.c_str(), 0);
      return failure(err, ErrorOperation::Open);
    }
    status = verifyFdPrivateAcl(file->descriptor.value, false, parent, candidate.c_str());
    std::string filePath;
    if (status == OFSN_OK) status = readFdRealPath(file->descriptor.value, &filePath);
    if (status == OFSN_OK) status = normalizeAbsoluteTargetInRoot(rootPath, filePath, outRelative);
    if (status != OFSN_OK || !alive()) {
      (void)::unlinkat(parent, candidate.c_str(), 0);
      outRelative->clear();
      return status != OFSN_OK ? status : OFSN_ERR_PERMISSION_DENIED;
    }
    *outFile = std::move(file);
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::verifyPrivateAccess(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    if (relative.empty()) {
      return verifyFdPrivateAcl(chain.back().value, true, -1, nullptr);
    }
    Descriptor ownedParent;
    int parent = -1;
    std::string leaf;
    auto status = walk(relative, &ownedParent, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat info{};
    if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Stat);
    }
    if (info.st_dev != original.st_dev || S_ISLNK(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (!S_ISDIR(info.st_mode) && info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    if (info.st_uid != ::geteuid() || (info.st_mode & 0077U) != 0U) return OFSN_ERR_PERMISSION_DENIED;

    Descriptor opened(::openat(parent, leaf.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC));
    if (opened.value >= 0) {
      return verifyFdPrivateAcl(opened.value, S_ISDIR(info.st_mode), parent, leaf.c_str());
    }
    if (errno == EACCES) {
      std::string parentPath;
      status = readFdRealPath(parent, &parentPath);
      if (status != OFSN_OK) return status;
      const std::string fullLeaf = parentPath == "/"
          ? ("/" + leaf) : (parentPath + "/" + leaf);
      if (hasDarwinExtendedAclOnPath(fullLeaf.c_str())) return OFSN_ERR_PERMISSION_DENIED;
      return OFSN_OK;
    }
    return failure(errno, ErrorOperation::Stat);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

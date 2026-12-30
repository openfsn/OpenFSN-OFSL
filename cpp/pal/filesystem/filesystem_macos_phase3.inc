// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// macOS PAL Phase 3 句柄锚定与监听扩展实现（拆自 filesystem_provider_macos.cpp，守单文件 40 KB 限制）。

ofsn_status_t removeMacosTree(dev_t expectedDevice, int parentFd, const char* leaf,
    unsigned depth) noexcept {
  struct stat info{};
  if (::fstatat(parentFd, leaf, &info, AT_SYMLINK_NOFOLLOW) != 0) {
    return failure(errno, ErrorOperation::Open);
  }
  if (info.st_dev != expectedDevice) return OFSN_ERR_PERMISSION_DENIED;
  if (S_ISLNK(info.st_mode)) {
    return ::unlinkat(parentFd, leaf, 0) == 0 ? OFSN_OK : failure(errno, ErrorOperation::Open);
  }
  if (S_ISREG(info.st_mode)) {
    if (info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    return ::unlinkat(parentFd, leaf, 0) == 0 ? OFSN_OK : failure(errno, ErrorOperation::Open);
  }
  if (!S_ISDIR(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
  if (depth >= kMaxMacosRecursiveDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;

  Descriptor dirFd(::openat(parentFd, leaf, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
  if (dirFd.value < 0) return failure(errno, ErrorOperation::Open);
  struct stat dirStat{};
  const auto dirCheck = directoryStatus(dirFd.value, expectedDevice, &dirStat);
  if (dirCheck != OFSN_OK) return dirCheck;

  Descriptor dupFd(::fcntl(dirFd.value, F_DUPFD_CLOEXEC, 0));
  if (dupFd.value < 0) return failure(errno, ErrorOperation::Open);
  DirStreamGuard stream;
  stream.dir = ::fdopendir(dupFd.value);
  if (!stream.dir) return failure(errno, ErrorOperation::Open);
  dupFd.value = -1;

  std::vector<std::string> children;
  while (true) {
    errno = 0;
    const auto* entry = ::readdir(stream.dir);
    if (!entry) {
      if (errno != 0) return failure(errno, ErrorOperation::Read);
      break;
    }
    if (std::strcmp(entry->d_name, ".") == 0 || std::strcmp(entry->d_name, "..") == 0) continue;
    if (!validUri(std::string("osfile://rm/") + entry->d_name)) return OFSN_ERR_PERMISSION_DENIED;
    children.emplace_back(entry->d_name);
  }
  stream.reset();

  for (const auto& child : children) {
    const auto childStatus = removeMacosTree(expectedDevice, dirFd.value, child.c_str(), depth + 1U);
    if (childStatus != OFSN_OK) return childStatus;
  }
  return ::unlinkat(parentFd, leaf, AT_REMOVEDIR) == 0 ? OFSN_OK : failure(errno, ErrorOperation::Open);
}

ofsn_status_t MacosRoot::lstat(std::string_view relative, Metadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    struct stat info{};
    if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Stat);
    }
    if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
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

ofsn_status_t MacosRoot::mkdtemp(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (relative.size() < 6U || relative.substr(relative.size() - 6U) != "XXXXXX") {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    if (leaf.size() < 6U || leaf.substr(leaf.size() - 6U) != "XXXXXX") return OFSN_ERR_INVALID_ARG;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;

    const auto slash = relative.rfind('/');
    const std::string_view prefix = slash == std::string_view::npos
        ? std::string_view{} : relative.substr(0U, slash + 1U);
    for (unsigned attempt = 0; attempt < 64U; ++attempt) {
      status = randomSuffix6Posix(leaf.data() + (leaf.size() - 6U));
      if (status != OFSN_OK) return status;
      if (::mkdirat(parent, leaf.c_str(), 0700) == 0) {
        Descriptor created(::openat(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        struct stat createdInfo{};
        status = created.value >= 0 ? directoryStatus(created.value, original.st_dev, &createdInfo)
            : failure(errno, ErrorOperation::Open);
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
      if (errno != EEXIST) return failure(errno, ErrorOperation::Open);
    }
    return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::rmRecursive(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    return removeMacosTree(original.st_dev, parent, leaf.c_str(), 0U);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::symlink(std::string_view linkRelative, std::string_view targetRelative,
    std::optional<bool> isDirectory) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (linkRelative == targetRelative) return OFSN_ERR_INVALID_ARG;
  try {
    Descriptor owned; int linkParent = -1; std::string linkLeaf;
    auto status = walk(linkRelative, &owned, &linkParent, &linkLeaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(linkParent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;

    Metadata targetMeta;
    const auto targetStatus = lstat(targetRelative, &targetMeta);
    if (targetStatus == OFSN_OK) {
      if (targetMeta.symlink) return OFSN_ERR_PERMISSION_DENIED;
      if (isDirectory && *isDirectory != targetMeta.directory) return OFSN_ERR_INVALID_ARG;
    } else if (targetStatus == OFSN_FILESYSTEM_IO_ERR_STAT_NOT_FOUND
        || targetStatus == OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND) {
      if (!isDirectory) return OFSN_ERR_INVALID_ARG;
    } else {
      return targetStatus;
    }

    std::string relTarget;
    status = computeRelativePosixTarget(linkRelative, targetRelative, &relTarget);
    if (status != OFSN_OK) return status;
    if (::symlinkat(relTarget.c_str(), linkParent, linkLeaf.c_str()) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::readlink(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    struct stat info{};
    if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Read);
    }
    if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
    if (!S_ISLNK(info.st_mode)) return OFSN_ERR_INVALID_ARG;
    return readSymlinkTarget(parent, leaf.c_str(), relative, result);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::realpath(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    std::string currentRel(relative);
    for (unsigned hop = 0; hop <= kMaxMacosSymlinkHops; ++hop) {
      int curParent = chain.back().value;
      Descriptor ownedCur;
      size_t start = 0;
      bool redirected = false;
      while (start <= currentRel.size()) {
        const auto end = currentRel.find('/', start);
        const bool isLeaf = (end == std::string::npos);
        const std::string part = currentRel.substr(
            start, isLeaf ? (currentRel.size() - start) : (end - start));
        if (part.empty()) return OFSN_ERR_INVALID_ARG;
        struct stat info{};
        if (::fstatat(curParent, part.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
          return failure(errno, ErrorOperation::Stat);
        }
        if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
        if (S_ISLNK(info.st_mode)) {
          const std::string prefixRel = currentRel.substr(0U, isLeaf ? currentRel.size() : end);
          std::string targetRel;
          const auto linkStatus = readSymlinkTarget(curParent, part.c_str(), prefixRel, &targetRel);
          if (linkStatus != OFSN_OK) return linkStatus;
          if (!isLeaf) {
            const std::string restRel = currentRel.substr(end + 1U);
            if (!targetRel.empty()) targetRel.push_back('/');
            targetRel.append(restRel);
          }
          if (targetRel.empty()) return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
          currentRel = std::move(targetRel);
          redirected = true;
          break;
        }
        if (S_ISDIR(info.st_mode)) {
          Descriptor dirChecked(::openat(curParent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
          if (dirChecked.value < 0) return failure(errno, ErrorOperation::Stat);
          struct stat dirInfo{};
          const auto dirStatus = directoryStatus(dirChecked.value, original.st_dev, &dirInfo);
          if (dirStatus != OFSN_OK) return dirStatus;
          if (dirInfo.st_ino != info.st_ino) return OFSN_ERR_PERMISSION_DENIED;
          if (isLeaf) {
            if (!alive() || !validUri("osfile://real/" + currentRel)) return OFSN_ERR_PERMISSION_DENIED;
            *result = std::move(currentRel);
            return OFSN_OK;
          }
          ownedCur = std::move(dirChecked);
          curParent = ownedCur.value;
          start = end + 1U;
          continue;
        }
        if (S_ISREG(info.st_mode)) {
          if (!isLeaf) return filesystemError(ErrorOperation::Stat, ErrorCondition::ParentNotDirectory);
          if (info.st_nlink != 1 || !alive() || !validUri("osfile://real/" + currentRel)) {
            return OFSN_ERR_PERMISSION_DENIED;
          }
          *result = std::move(currentRel);
          return OFSN_OK;
        }
        return OFSN_ERR_PERMISSION_DENIED;
      }
      if (!redirected) break;
      if (hop == kMaxMacosSymlinkHops) return OFSN_ERR_PERMISSION_DENIED;
    }
    return OFSN_ERR_PERMISSION_DENIED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::chmod(std::string_view relative, uint32_t mode) noexcept {
  if ((mode & ~0777U) != 0U) return OFSN_ERR_INVALID_ARG;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    struct stat info{};
    if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    if (info.st_dev != original.st_dev || S_ISLNK(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISDIR(info.st_mode)) {
      Descriptor dirCheck(::openat(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
      if (dirCheck.value < 0) return failure(errno, ErrorOperation::Open);
      struct stat dirInfo{};
      status = directoryStatus(dirCheck.value, original.st_dev, &dirInfo);
      if (status != OFSN_OK) return status;
      if (dirInfo.st_ino != info.st_ino) return OFSN_ERR_PERMISSION_DENIED;
      if (::fchmod(dirCheck.value, static_cast<mode_t>(mode)) != 0) {
        return failure(errno, ErrorOperation::Open);
      }
      return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
    }
    if (!S_ISREG(info.st_mode) || info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    if (::fchmodat(parent, leaf.c_str(), static_cast<mode_t>(mode), AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::utimes(std::string_view relative, int64_t atimeMs, int64_t mtimeMs) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct timespec times[2]{};
  if (msToTimespec(atimeMs, &times[0]) != OFSN_OK || msToTimespec(mtimeMs, &times[1]) != OFSN_OK) {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    struct stat info{};
    if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    if (info.st_dev != original.st_dev || S_ISLNK(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISDIR(info.st_mode)) {
      Descriptor dirCheck(::openat(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
      if (dirCheck.value < 0) return failure(errno, ErrorOperation::Open);
      struct stat dirInfo{};
      status = directoryStatus(dirCheck.value, original.st_dev, &dirInfo);
      if (status != OFSN_OK) return status;
      if (dirInfo.st_ino != info.st_ino) return OFSN_ERR_PERMISSION_DENIED;
      if (::futimens(dirCheck.value, times) != 0) return failure(errno, ErrorOperation::Open);
      return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
    }
    if (!S_ISREG(info.st_mode) || info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    if (::utimensat(parent, leaf.c_str(), times, AT_SYMLINK_NOFOLLOW) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosRoot::watchOpen(std::string_view relative, bool recursive,
    std::shared_ptr<Watcher>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    Descriptor dirFd(::openat(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (dirFd.value < 0) return failure(errno, ErrorOperation::Open);
    struct stat dirInfo{};
    status = directoryStatus(dirFd.value, original.st_dev, &dirInfo);
    if (status != OFSN_OK) return status;

    std::string dirPath;
    status = readFdRealPath(dirFd.value, &dirPath);
    if (status != OFSN_OK) return status;
    std::string verifiedRel;
    status = normalizeAbsoluteTargetInRoot(rootPath, dirPath, &verifiedRel);
    if (status != OFSN_OK) return status;

    struct AnchorPin final {
      std::shared_ptr<MacosRoot> root;
      Descriptor dirFd;
      struct stat dirInfo{};
      std::string watchPath;
    };
    auto pin = std::make_shared<AnchorPin>();
    pin->root = shared_from_this();
    pin->dirFd = std::move(dirFd);
    pin->dirInfo = dirInfo;
    pin->watchPath = dirPath;

    auto verify = [](void* ctx, uv_fs_event_t* /*handle*/) noexcept -> ofsn_status_t {
      const auto* anchor = static_cast<const AnchorPin*>(ctx);
      if (!anchor || !anchor->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
      struct stat currentFd{};
      if (directoryStatus(anchor->dirFd.value, anchor->root->original.st_dev, &currentFd) != OFSN_OK) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      struct stat currentPath{};
      if (::lstat(anchor->watchPath.c_str(), &currentPath) != 0) return OFSN_ERR_PERMISSION_DENIED;
      if (!S_ISDIR(currentPath.st_mode)
          || currentPath.st_dev != anchor->dirInfo.st_dev
          || currentPath.st_ino != anchor->dirInfo.st_ino
          || currentFd.st_dev != anchor->dirInfo.st_dev
          || currentFd.st_ino != anchor->dirInfo.st_ino) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      return OFSN_OK;
    };

    return detail::LibuvWatcher::create(pin, std::string(relative), std::move(dirPath),
        recursive ? UV_FS_EVENT_RECURSIVE : 0U, verify, pin.get(), result);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
#else
  (void)relative;
  (void)recursive;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

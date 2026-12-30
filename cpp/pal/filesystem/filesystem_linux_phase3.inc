// @aiep ofsl-filesystem-plan-0006-v2-13-libuv-expansion#feature/plan0006-libuv-core-impl
// Linux PAL Phase 3 句柄锚定扩展实现（从 filesystem_provider_linux.cpp 拆分，守单文件 40 KB 限制）。

struct DirStreamGuard final {
  DIR* dir = nullptr;
  ~DirStreamGuard() { if (dir) ::closedir(dir); }
  void reset() noexcept { if (dir) { ::closedir(dir); dir = nullptr; } }
};

constexpr unsigned kMaxLinuxRecursiveDepth = 64U;
constexpr unsigned kMaxLinuxSymlinkHops = 16U;

ofsn_status_t randomSuffix6Posix(char* out6) noexcept {
  static constexpr char kAlphabet[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  uint8_t raw[6]{};
  const auto status = ofsn_random_fill(raw, sizeof(raw));
  if (status != OFSN_OK) return status;
  for (size_t i = 0; i < 6U; ++i) out6[i] = kAlphabet[raw[i] % 62U];
  return OFSN_OK;
}

ofsn_status_t readProcFdPath(int procFd, int targetFd, std::string* outPath) {
  outPath->assign(16384U, '\0');
  const auto name = "self/fd/" + std::to_string(targetFd);
  const auto len = ::readlinkat(procFd, name.c_str(), outPath->data(), outPath->size());
  if (len <= 0) return len < 0 ? failure(errno, ErrorOperation::Read) : OFSN_ERR_PERMISSION_DENIED;
  if (static_cast<size_t>(len) >= outPath->size()) return OFSN_ERR_PERMISSION_DENIED;
  outPath->resize(static_cast<size_t>(len));
  if (outPath->front() != '/' || outPath->find('\0') != std::string::npos) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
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

ofsn_status_t readSymlinkTargetFromFd(const LinuxRoot& root, int anchoredFd,
    std::string_view linkRelative, std::string* result) {
  std::string raw(16384U, '\0');
  const auto len = ::readlinkat(anchoredFd, "", raw.data(), raw.size());
  if (len <= 0) return len < 0 ? failure(errno, ErrorOperation::Read) : OFSN_ERR_PERMISSION_DENIED;
  if (static_cast<size_t>(len) >= raw.size()) return OFSN_ERR_PERMISSION_DENIED;
  raw.resize(static_cast<size_t>(len));
  if (raw.find('\0') != std::string::npos) return OFSN_ERR_PERMISSION_DENIED;
  if (raw.front() == '/') {
    std::string rootPath;
    const auto status = readProcFdPath(root.proc.value, root.chain.back().value, &rootPath);
    if (status != OFSN_OK) return status;
    return normalizeAbsoluteTargetInRoot(rootPath, raw, result);
  }
  return normalizeRelativePosixLink(linkRelative, raw, result);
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
  // 指向链接自身直接父目录时，相对路径应为当前目录 "."。
  if (rel.empty()) rel = ".";
  *outTarget = std::move(rel);
  return OFSN_OK;
}

ofsn_status_t removeLinuxTree(dev_t expectedDevice, int parentFd, const char* leaf,
    unsigned depth) noexcept {
  struct stat info{};
  if (::fstatat(parentFd, leaf, &info, AT_SYMLINK_NOFOLLOW) != 0) {
    return failure(errno, ErrorOperation::Open);
  }
  if (info.st_dev != expectedDevice) return OFSN_ERR_PERMISSION_DENIED;
  if (S_ISLNK(info.st_mode)) {
    // 遇符号链接仅删除链接本体，绝不跟随递归目标目录。
    return ::unlinkat(parentFd, leaf, 0) == 0 ? OFSN_OK : failure(errno, ErrorOperation::Open);
  }
  if (S_ISREG(info.st_mode)) {
    if (info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    return ::unlinkat(parentFd, leaf, 0) == 0 ? OFSN_OK : failure(errno, ErrorOperation::Open);
  }
  if (!S_ISDIR(info.st_mode)) return OFSN_ERR_PERMISSION_DENIED;
  if (depth >= kMaxLinuxRecursiveDepth) return OFSN_ERR_RESOURCE_EXHAUSTED;

  Descriptor dirFd(restrictedOpen(parentFd, leaf, O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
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
    const auto childStatus = removeLinuxTree(expectedDevice, dirFd.value, child.c_str(), depth + 1U);
    if (childStatus != OFSN_OK) return childStatus;
  }
  return ::unlinkat(parentFd, leaf, AT_REMOVEDIR) == 0
      ? OFSN_OK : failure(errno, ErrorOperation::Open);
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

ofsn_status_t LinuxRoot::lstat(std::string_view relative, Metadata* result) noexcept {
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

ofsn_status_t LinuxRoot::mkdtemp(std::string_view relative, std::string* result) noexcept {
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
        Descriptor created(restrictedOpen(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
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

ofsn_status_t LinuxRoot::rmRecursive(std::string_view relative) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    return removeLinuxTree(original.st_dev, parent, leaf.c_str(), 0U);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t LinuxRoot::symlink(std::string_view linkRelative, std::string_view targetRelative,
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

ofsn_status_t LinuxRoot::readlink(std::string_view relative, std::string* result) noexcept {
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
    Descriptor anchored(::openat(parent, leaf.c_str(), O_PATH | O_NOFOLLOW | O_CLOEXEC));
    if (anchored.value < 0) return failure(errno, ErrorOperation::Read);
    struct stat info{};
    if (::fstat(anchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
    if (!S_ISLNK(info.st_mode)) return OFSN_ERR_INVALID_ARG;
    return readSymlinkTargetFromFd(*this, anchored.value, relative, result);
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t LinuxRoot::realpath(std::string_view relative, std::string* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (!result->empty()) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    std::string currentRel(relative);
    for (unsigned hop = 0; hop <= kMaxLinuxSymlinkHops; ++hop) {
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
        Descriptor node(::openat(curParent, part.c_str(), O_PATH | O_NOFOLLOW | O_CLOEXEC));
        if (node.value < 0) return failure(errno, ErrorOperation::Stat);
        struct stat info{};
        if (::fstat(node.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
        if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
        if (S_ISLNK(info.st_mode)) {
          const std::string prefixRel = currentRel.substr(0U, isLeaf ? currentRel.size() : end);
          std::string targetRel;
          const auto linkStatus = readSymlinkTargetFromFd(*this, node.value, prefixRel, &targetRel);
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
          Descriptor dirChecked(restrictedOpen(curParent, part.c_str(),
              O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
          if (dirChecked.value < 0) return failure(errno, ErrorOperation::Stat);
          struct stat dirInfo{};
          const auto dirStatus = directoryStatus(dirChecked.value, original.st_dev, &dirInfo);
          if (dirStatus != OFSN_OK) return dirStatus;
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
      if (hop == kMaxLinuxSymlinkHops) return OFSN_ERR_PERMISSION_DENIED;
    }
    return OFSN_ERR_PERMISSION_DENIED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t LinuxRoot::chmod(std::string_view relative, uint32_t mode) noexcept {
  if ((mode & ~0777U) != 0U) return OFSN_ERR_INVALID_ARG;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    Descriptor anchored(restrictedOpen(parent, leaf.c_str(), O_PATH | O_CLOEXEC, 0, true));
    if (anchored.value < 0) return failure(errno, ErrorOperation::Open);
    struct stat info{};
    if (::fstat(anchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISDIR(info.st_mode)) {
      Descriptor dirCheck(restrictedOpen(parent, leaf.c_str(),
          O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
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
    const auto fdName = "self/fd/" + std::to_string(anchored.value);
    if (::fchmodat(proc.value, fdName.c_str(), static_cast<mode_t>(mode), 0) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t LinuxRoot::utimes(std::string_view relative, int64_t atimeMs, int64_t mtimeMs) noexcept {
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct timespec times[2]{};
  if (msToTimespec(atimeMs, &times[0]) != OFSN_OK
      || msToTimespec(mtimeMs, &times[1]) != OFSN_OK) {
    return OFSN_ERR_INVALID_ARG;
  }
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    Descriptor anchored(restrictedOpen(parent, leaf.c_str(), O_PATH | O_CLOEXEC, 0, true));
    if (anchored.value < 0) return failure(errno, ErrorOperation::Open);
    struct stat info{};
    if (::fstat(anchored.value, &info) != 0) return failure(errno, ErrorOperation::Fstat);
    if (info.st_dev != original.st_dev) return OFSN_ERR_PERMISSION_DENIED;
    if (S_ISDIR(info.st_mode)) {
      Descriptor dirCheck(restrictedOpen(parent, leaf.c_str(),
          O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
      if (dirCheck.value < 0) return failure(errno, ErrorOperation::Open);
      struct stat dirInfo{};
      status = directoryStatus(dirCheck.value, original.st_dev, &dirInfo);
      if (status != OFSN_OK) return status;
      if (dirInfo.st_ino != info.st_ino) return OFSN_ERR_PERMISSION_DENIED;
      if (::futimens(dirCheck.value, times) != 0) {
        return failure(errno, ErrorOperation::Open);
      }
      return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
    }
    if (!S_ISREG(info.st_mode) || info.st_nlink != 1) return OFSN_ERR_PERMISSION_DENIED;
    const auto fdName = "self/fd/" + std::to_string(anchored.value);
    if (::utimensat(proc.value, fdName.c_str(), times, 0) != 0) {
      return failure(errno, ErrorOperation::Open);
    }
    return alive() ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t LinuxRoot::watchOpen(std::string_view relative, bool recursive,
    std::shared_ptr<Watcher>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result) return OFSN_ERR_BUSY;
  if (!alive()) return OFSN_ERR_PERMISSION_DENIED;
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV && !defined(__EMSCRIPTEN__)
  try {
    Descriptor owned; int parent = -1; std::string leaf;
    auto status = walk(relative, &owned, &parent, &leaf);
    if (status != OFSN_OK) return status;
    struct stat parentInfo{};
    status = directoryStatus(parent, original.st_dev, &parentInfo);
    if (status != OFSN_OK) return status;
    Descriptor dirFd(restrictedOpen(parent, leaf.c_str(), O_RDONLY | O_DIRECTORY | O_CLOEXEC, 0, true));
    if (dirFd.value < 0) return failure(errno, ErrorOperation::Open);
    struct stat dirInfo{};
    status = directoryStatus(dirFd.value, original.st_dev, &dirInfo);
    if (status != OFSN_OK) return status;

    std::string rootPath, dirPath;
    status = readProcFdPath(proc.value, chain.back().value, &rootPath);
    if (status != OFSN_OK) return status;
    status = readProcFdPath(proc.value, dirFd.value, &dirPath);
    if (status != OFSN_OK) return status;
    std::string verifiedRel;
    status = normalizeAbsoluteTargetInRoot(rootPath, dirPath, &verifiedRel);
    if (status != OFSN_OK) return status;

    struct AnchorPin final {
      std::shared_ptr<LinuxRoot> root;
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

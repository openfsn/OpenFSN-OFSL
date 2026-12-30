// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// macOS PAL 根锚定、传输限额与提交收尾辅助（拆自 filesystem_provider_macos.cpp，守单文件 <= 30 KB）。

namespace {

ofsn_status_t MacosCreateDirectoryCommit(MacosCreateDirectory& self) noexcept {
  if (self.consumed) return OFSN_ERR_BUSY;
  self.consumed = true;
  try {
    if (!self.root->alive()) return OFSN_ERR_PERMISSION_DENIED;
    Descriptor owned;
    int parent = self.root->chain.back().value;
    size_t start = 0;
    while (start < self.relative.size()) {
      const auto end = self.relative.find('/', start);
      const bool isLeaf = (end == std::string::npos);
      const std::string part = self.relative.substr(
          start, isLeaf ? (self.relative.size() - start) : (end - start));
      if (!isLeaf) {
        Descriptor next(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (next.value < 0) {
          const int openErr = errno;
          if (openErr != ENOENT || !self.recursive) return failure(openErr);
          if (::mkdirat(parent, part.c_str(), 0700) != 0 && errno != EEXIST) return failure(errno);
          next = Descriptor(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
          if (next.value < 0) return failure(errno);
        }
        struct stat info{};
        const auto status = directoryStatus(next.value, self.root->original.st_dev, &info);
        if (status != OFSN_OK) return status;
        owned = std::move(next);
        parent = owned.value;
        start = end + 1;
        continue;
      }
      if (::mkdirat(parent, part.c_str(), 0700) == 0) {
        Descriptor created(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (created.value < 0) return failure(errno);
        struct stat info{};
        return directoryStatus(created.value, self.root->original.st_dev, &info);
      }
      const int mkErr = errno;
      if (mkErr == EEXIST) {
        if (!self.recursive) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
        Descriptor existing(::openat(parent, part.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (existing.value < 0) {
          if (errno == ENOTDIR) return filesystemError(ErrorOperation::Open, ErrorCondition::AlreadyExists);
          return failure(errno);
        }
        struct stat info{};
        return directoryStatus(existing.value, self.root->original.st_dev, &info);
      }
      return failure(mkErr);
    }
    return OFSN_ERR_INVALID_ARG;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosCreateDirectory::commit() noexcept {
  return MacosCreateDirectoryCommit(*this);
}

ofsn_status_t MacosPrepared::commit(std::unique_ptr<File>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result || consumed || !file) return OFSN_ERR_BUSY;
  consumed = true;
  if (!file->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct stat info{};
  auto status = directoryStatus(parentValue, file->root->original.st_dev, &info);
  if (status != OFSN_OK) return status;
  if (missing) {
    file->descriptor = Descriptor(::openat(parentValue, leaf.c_str(),
        O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600));
    if (file->descriptor.value < 0) return failure(errno);
  }
  status = file->root->identity(file->descriptor.value, !file->writable, false, &info);
  if (status != OFSN_OK) return status;
  if (file->writable && truncate && !missing && ::ftruncate(file->descriptor.value, 0) != 0) {
    return failure(errno);
  }
  *result = std::move(file);
  return OFSN_OK;
}

ofsn_status_t MacosPreparedExclusive::commit(std::unique_ptr<File>* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (*result || consumed || !file) return OFSN_ERR_BUSY;
  consumed = true;
  if (!file->root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct stat parentInfo{};
  auto status = directoryStatus(parentValue, file->root->original.st_dev, &parentInfo);
  if (status != OFSN_OK) return status;

  const mode_t mode = privateAcl ? 0600 : 0644;
  file->descriptor = Descriptor(::openat(parentValue, leaf.c_str(),
      O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode));
  if (file->descriptor.value < 0) return failure(errno, ErrorOperation::Open);

  if (privateAcl) {
    if (::fchmod(file->descriptor.value, 0600) != 0) {
      const int err = errno;
      (void)::unlinkat(parentValue, leaf.c_str(), 0);
      return failure(err, ErrorOperation::Open);
    }
    status = file->root->verifyFdPrivateAcl(file->descriptor.value, false, parentValue, leaf.c_str());
  } else {
    struct stat info{};
    status = file->root->identity(file->descriptor.value, false, false, &info);
  }
  if (status != OFSN_OK) {
    (void)::unlinkat(parentValue, leaf.c_str(), 0);
    return status;
  }
  *result = std::move(file);
  return OFSN_OK;
}

ofsn_status_t MacosMetadata::commit(Metadata* result) noexcept {
  if (!result) return OFSN_ERR_NULL_PTR;
  if (consumed) return OFSN_ERR_BUSY;
  consumed = true;
  try {
    if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
    Descriptor owned;
    int parent = -1;
    std::string leaf;
    auto status = root->walk(relative, &owned, &parent, &leaf);
    if (status == OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND) { *result = {}; return OFSN_OK; }
    if (status != OFSN_OK) return status;
    struct stat info{};
    if (::fstatat(parent, leaf.c_str(), &info, AT_SYMLINK_NOFOLLOW) != 0) {
      const auto err = errno;
      if (err == ENOENT) { *result = {}; return OFSN_OK; }
      return failure(err, ErrorOperation::Stat);
    }
    if (info.st_dev != root->original.st_dev || (!S_ISREG(info.st_mode) && !S_ISDIR(info.st_mode))
        || (S_ISREG(info.st_mode) && info.st_nlink != 1)) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (info.st_size < 0) return OFSN_ERR_INTERNAL;
    *result = {true, S_ISDIR(info.st_mode) ? 0 : static_cast<uint64_t>(info.st_size), S_ISDIR(info.st_mode), false};
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

ofsn_status_t MacosFile::size(uint64_t* byteLength) noexcept {
  if (!byteLength) return OFSN_ERR_NULL_PTR;
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  struct stat info{};
  const auto status = root->identity(descriptor.value, !writable, false, &info);
  if (status != OFSN_OK) return status;
  if (info.st_size < 0) return OFSN_ERR_INTERNAL;
  *byteLength = static_cast<uint64_t>(info.st_size);
  return OFSN_OK;
}

ofsn_status_t MacosFile::transfer(bool writing, void* bytes, uint64_t length,
    std::optional<uint64_t> position, uint64_t* count) noexcept {
  if (!count || (!bytes && length)) return OFSN_ERR_NULL_PTR;
  const auto shape = validateTransfer(length, position);
  if (shape != OFSN_OK) return shape;
  std::lock_guard lock(mutex);
  if (!positionKnown || !root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (writing && !writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  constexpr auto maximum = static_cast<uint64_t>((std::numeric_limits<off_t>::max)());
  const auto offset = position.value_or(cursor);
  if (offset > maximum - length) return OFSN_ERR_INVALID_ARG;
  struct stat info{};
  const auto checked = root->identity(descriptor.value, !writable, false, &info);
  if (checked != OFSN_OK) return checked;
  if (S_ISDIR(info.st_mode)) return filesystemError(ErrorOperation::Read, ErrorCondition::IsDirectory);
  if (!length) { *count = 0; return OFSN_OK; }
  const auto actual = writing
      ? ::pwrite(descriptor.value, bytes, static_cast<size_t>(length), static_cast<off_t>(offset))
      : ::pread(descriptor.value, bytes, static_cast<size_t>(length), static_cast<off_t>(offset));
  if (actual < 0) {
    const auto err = errno;
    positionKnown = false;
    return failure(err, writing ? ErrorOperation::Write : ErrorOperation::Read);
  }
  if (!position) cursor += static_cast<uint64_t>(actual);
  *count = static_cast<uint64_t>(actual);
  return OFSN_OK;
}

ofsn_status_t MacosFile::readRange(uint64_t offset, bool hasLength, uint64_t requestedLength,
    uint8_t* output, uint64_t capacity, uint64_t* outputLength) noexcept {
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV
  std::lock_guard lock(mutex);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Read, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto checked = root->identity(descriptor.value, !writable, false, &info);
  if (checked != OFSN_OK) return checked;
  if (S_ISDIR(info.st_mode)) return filesystemError(ErrorOperation::Read, ErrorCondition::IsDirectory);
  const int fd = std::exchange(descriptor.value, -1);
  positionKnown = false;
  return detail::readLibuvFd(fd, offset, hasLength, requestedLength, output, capacity, outputLength);
#else
  return File::readRange(offset, hasLength, requestedLength, output, capacity, outputLength);
#endif
}

ofsn_status_t MacosFile::writeRange(uint64_t offset, const uint8_t* data,
    uint64_t dataLength, uint64_t* outputWritten) noexcept {
#if defined(OFSL_FILESYSTEM_USE_LIBUV) && OFSL_FILESYSTEM_USE_LIBUV
  std::lock_guard lock(mutex);
  if (!writable) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  if (!root->alive()) return OFSN_ERR_PERMISSION_DENIED;
  if (descriptor.value < 0) return filesystemError(ErrorOperation::Write, ErrorCondition::BadDescriptor);
  struct stat info{};
  const auto checked = root->identity(descriptor.value, false, false, &info);
  if (checked != OFSN_OK) return checked;
  if (S_ISDIR(info.st_mode)) return filesystemError(ErrorOperation::Write, ErrorCondition::IsDirectory);
  const int fd = std::exchange(descriptor.value, -1);
  positionKnown = false;
  return detail::writeLibuvFd(fd, offset, data, dataLength, outputWritten);
#else
  return File::writeRange(offset, data, dataLength, outputWritten);
#endif
}

}  // namespace

ofsn_status_t validateTransfer(uint64_t length, std::optional<uint64_t> position) noexcept {
  constexpr auto maximum = static_cast<uint64_t>((std::numeric_limits<off_t>::max)());
  return length > OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX
      || length > static_cast<uint64_t>((std::numeric_limits<ssize_t>::max)())
      || (position && (*position > maximum || length > maximum - *position))
      ? OFSN_ERR_INVALID_ARG : OFSN_OK;
}

ofsn_status_t validatePlatformRoot(const RootConfig& config) noexcept {
  const auto& path = config.nativePath;
  if (path.empty() || path.size() > 16384 || path.front() != '/'
      || path.find('\0') != std::string::npos || path.find('\\') != std::string::npos
      || !ofsl::runtime::is_valid_utf8(reinterpret_cast<const uint8_t*>(path.data()), path.size())) {
    return OFSN_ERR_INVALID_ARG;
  }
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
    auto root = std::make_shared<MacosRoot>();
    Descriptor base(::openat(AT_FDCWD, "/", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
    if (base.value < 0) return failure(errno);
    root->chain.push_back(std::move(base));
    size_t start = 1;
    while (start < config.nativePath.size()) {
      const auto end = config.nativePath.find('/', start);
      const auto part = config.nativePath.substr(start, end == std::string::npos ? end : end - start);
      Descriptor next(::openat(root->chain.back().value, part.c_str(),
          O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
      if (next.value < 0) return failure(errno);
      root->chain.push_back(std::move(next));
      if (end == std::string::npos) break;
      start = end + 1;
    }
    const auto fd = root->chain.back().value;
    if (!trustedMountMacos(fd)) return OFSN_ERR_NOT_SUPPORTED;
    if (::fstat(fd, &root->original) != 0) return failure(errno, ErrorOperation::Fstat);
    struct stat info{};
    const auto status = directoryStatus(fd, root->original.st_dev, &info);
    if (status != OFSN_OK) return status == OFSN_ERR_PERMISSION_DENIED ? OFSN_ERR_NOT_SUPPORTED : status;
    const auto pathStatus = readFdRealPath(fd, &root->rootPath);
    if (pathStatus != OFSN_OK) return OFSN_ERR_NOT_SUPPORTED;
    *result = std::move(root);
    return OFSN_OK;
  } catch (const std::bad_alloc&) { return OFSN_ERR_RESOURCE_EXHAUSTED; }
  catch (...) { return OFSN_ERR_INTERNAL; }
}

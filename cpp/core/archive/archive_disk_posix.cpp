// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive POSIX Native 落盘安全读写实现（openat + O_NOFOLLOW 逐级防 symlink 逃逸与目录打包）。

#include "archive_internal.hpp"

#if !defined(_WIN32) && !defined(__EMSCRIPTEN__) && !defined(__wasm__)

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <new>

namespace ofsl::archive::detail {
namespace {

struct PosixFdGuard final {
  int fd = -1;
  ~PosixFdGuard() noexcept {
    if (fd >= 0) ::close(fd);
  }
  void closeNow() noexcept {
    if (fd >= 0) {
      ::close(fd);
      fd = -1;
    }
  }
};

// 安全只读打开普通文件：始终带 O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC，fstat 确认 S_ISREG 后再清 O_NONBLOCK，免疫 FIFO 阻塞 DoS。
ofsn_status_t openRegularFileReadOnlySafe(
    const int dirFd,
    const char* const path,
    int* const outFd,
    struct stat* const outStat) noexcept {
  *outFd = -1;
  const int fd = (dirFd == AT_FDCWD)
      ? ::open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
      : ::openat(dirFd, path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) {
    return errno == ELOOP ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : OFSN_ARCHIVE_ERR_IO_ERROR;
  }
  struct stat st{};
  if (::fstat(fd, &st) != 0) {
    ::close(fd);
    return OFSN_ARCHIVE_ERR_IO_ERROR;
  }
  if (!S_ISREG(st.st_mode)) {
    ::close(fd);
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }
  const int fl = ::fcntl(fd, F_GETFL, 0);
  if (fl < 0 || ::fcntl(fd, F_SETFL, fl & ~O_NONBLOCK) != 0) {
    ::close(fd);
    return OFSN_ARCHIVE_ERR_IO_ERROR;
  }
  *outFd = fd;
  if (outStat != nullptr) *outStat = st;
  return OFSN_OK;
}

ofsn_status_t openOrCreatePosixDirAt(
    const int rootDirFd,
    const char* const normPath,
    const std::size_t pathLen,
    const bool includeLeaf,
    const bool allowCreate,
    int* const outDirFd) noexcept {
  int curFd = ::dup(rootDirFd);
  if (curFd < 0) return OFSN_ARCHIVE_ERR_IO_ERROR;

  char segBuf[512]{};
  std::size_t segStart = 0U;
  for (std::size_t i = 0U; i <= pathLen; ++i) {
    const bool atEnd = (i == pathLen);
    if (!atEnd && normPath[i] != '/') continue;
    if (atEnd && !includeLeaf) break;
    const std::size_t segLen = i - segStart;
    if (segLen == 0U || segLen >= sizeof(segBuf)) {
      ::close(curFd);
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    std::memcpy(segBuf, normPath + segStart, segLen);
    segBuf[segLen] = '\0';

    if (allowCreate && ::mkdirat(curFd, segBuf, 0755) != 0 && errno != EEXIST) {
      ::close(curFd);
      return OFSN_ARCHIVE_ERR_IO_ERROR;
    }
    const int nextFd = ::openat(curFd, segBuf, O_RDONLY | O_DIRECTORY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
    ::close(curFd);
    if (nextFd < 0) {
      return (errno == ELOOP || errno == ENOTDIR)
          ? OFSN_ARCHIVE_ERR_UNSAFE_PATH
          : OFSN_ARCHIVE_ERR_IO_ERROR;
    }
    curFd = nextFd;
    segStart = i + 1U;
  }
  *outDirFd = curFd;
  return OFSN_OK;
}

void unlinkPosixExtractedFileSafe(
    const int rootDirFd,
    const char* const normPath,
    const std::size_t pathLen) noexcept {
  if (normPath == nullptr || pathLen == 0U) return;
  int parentFd = -1;
  if (openOrCreatePosixDirAt(rootDirFd, normPath, pathLen, false, false, &parentFd) != OFSN_OK) {
    return;
  }
  PosixFdGuard parentGuard{parentFd};
  std::size_t lastSlash = pathLen;
  for (std::size_t i = pathLen; i > 0U; --i) {
    if (normPath[i - 1U] == '/') {
      lastSlash = i - 1U;
      break;
    }
  }
  const char* const leaf = (lastSlash == pathLen) ? normPath : (normPath + lastSlash + 1U);
  const std::size_t leafLen = (lastSlash == pathLen) ? pathLen : (pathLen - lastSlash - 1U);
  char leafBuf[512]{};
  if (leafLen == 0U || leafLen >= sizeof(leafBuf)) return;
  std::memcpy(leafBuf, leaf, leafLen);
  leafBuf[leafLen] = '\0';
  (void)::unlinkat(parentGuard.fd, leafBuf, 0);
}

struct PosixDiskExtractContext final {
  int rootDirFd = -1;
  RawEntryList summary;
  RawEntryList createdFiles;
  std::uint64_t totalBytes = 0ULL;
  RawArchiveEntry* activeEntry = nullptr;
  PosixFdGuard activeFile;
};

ofsn_status_t onPosixDiskEntryBegin(
    void* const user,
    const char* const normPath,
    const std::size_t pathLen,
    const bool isDirectory,
    const std::uint64_t declaredSize,
    const std::uint64_t compressedSize,
    const std::int64_t modifiedUnixSec,
    const std::uint32_t expectedCrc32) noexcept {
  auto* const ctx = static_cast<PosixDiskExtractContext*>(user);
  ctx->activeFile.closeNow();

  int parentFd = -1;
  const ofsn_status_t dirSt = openOrCreatePosixDirAt(
      ctx->rootDirFd, normPath, pathLen, isDirectory, true, &parentFd);
  if (dirSt != OFSN_OK) return dirSt;
  PosixFdGuard parentGuard{parentFd};

  if (!isDirectory) {
    std::size_t lastSlash = pathLen;
    for (std::size_t i = pathLen; i > 0U; --i) {
      if (normPath[i - 1U] == '/') {
        lastSlash = i - 1U;
        break;
      }
    }
    const char* const leaf = (lastSlash == pathLen) ? normPath : (normPath + lastSlash + 1U);
    const std::size_t leafLen = (lastSlash == pathLen) ? pathLen : (pathLen - lastSlash - 1U);
    char leafBuf[512]{};
    if (leafLen == 0U || leafLen >= sizeof(leafBuf)) return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    std::memcpy(leafBuf, leaf, leafLen);
    leafBuf[leafLen] = '\0';

    // 使用 O_CREAT | O_EXCL | O_NOFOLLOW 独占新建，绝不截断或覆盖已有目标文件或符号链接。
    const int fd = ::openat(
        parentGuard.fd, leafBuf, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0644);
    if (fd < 0) {
      return (errno == ELOOP || errno == EISDIR || errno == EEXIST)
          ? OFSN_ARCHIVE_ERR_UNSAFE_PATH
          : OFSN_ARCHIVE_ERR_IO_ERROR;
    }
    struct stat st{};
    if (::fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
      ::close(fd);
      (void)::unlinkat(parentGuard.fd, leafBuf, 0);
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    ctx->activeFile.fd = fd;

    RawArchiveEntry* const createdSlot = ctx->createdFiles.emplaceBack();
    if (createdSlot == nullptr || !createdSlot->path.appendChars(normPath, pathLen)) {
      ctx->activeFile.closeNow();
      (void)::unlinkat(parentGuard.fd, leafBuf, 0);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }

  RawArchiveEntry* const slot = ctx->summary.emplaceBack();
  if (slot == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!slot->path.appendChars(normPath, pathLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  slot->size = declaredSize;
  slot->compressedSize = compressedSize;
  slot->modifiedUnixSec = modifiedUnixSec;
  slot->isDirectory = isDirectory;
  slot->crc32 = expectedCrc32;
  ctx->activeEntry = slot;
  return OFSN_OK;
}

ofsn_status_t onPosixDiskEntryData(
    void* const user,
    const std::uint8_t* const chunk,
    const std::size_t chunkLen) noexcept {
  auto* const ctx = static_cast<PosixDiskExtractContext*>(user);
  if (chunkLen == 0U) return OFSN_OK;
  if (ctx->activeFile.fd < 0) return OFSN_ARCHIVE_ERR_IO_ERROR;
  std::size_t off = 0U;
  while (off < chunkLen) {
    const ssize_t w = ::write(ctx->activeFile.fd, chunk + off, chunkLen - off);
    if (w < 0) {
      if (errno == EINTR) continue;
      return OFSN_ARCHIVE_ERR_IO_ERROR;
    }
    off += static_cast<std::size_t>(w);
  }
  return OFSN_OK;
}

ofsn_status_t onPosixDiskEntryEnd(
    void* const user,
    const std::uint64_t actualSize,
    const std::uint32_t actualCrc32) noexcept {
  auto* const ctx = static_cast<PosixDiskExtractContext*>(user);
  ctx->activeFile.closeNow();
  if (ctx->activeEntry != nullptr) {
    ctx->activeEntry->size = actualSize;
    ctx->activeEntry->crc32 = actualCrc32;
    ctx->activeEntry = nullptr;
  }
  ctx->totalBytes += actualSize;
  return OFSN_OK;
}

ofsn_status_t onPosixFileWriteSink(
    void* const user,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  const int fd = *static_cast<int*>(user);
  std::size_t off = 0U;
  while (off < len) {
    const ssize_t w = ::write(fd, data + off, len - off);
    if (w < 0) {
      if (errno == EINTR) continue;
      return OFSN_ARCHIVE_ERR_IO_ERROR;
    }
    off += static_cast<std::size_t>(w);
  }
  return OFSN_OK;
}

}  // namespace

ofsn_status_t extractToDirectoryNative(
    const char* const archivePath,
    const std::size_t archivePathLen,
    const char* const destDir,
    const std::size_t destDirLen,
    const ofsn_archive_archive_format_t format,
    const ResolvedLimits& limits,
    ArchiveByteBuf* const jsonOut) noexcept {
  ArchiveByteBuf srcPathBuf;
  ArchiveByteBuf destPathBuf;
  if (!srcPathBuf.appendChars(archivePath, archivePathLen) || !srcPathBuf.appendByte(0U)
      || !destPathBuf.appendChars(destDir, destDirLen) || !destPathBuf.appendByte(0U)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  PosixFdGuard destFd{::open(
      reinterpret_cast<const char*>(destPathBuf.data.get()),
      O_RDONLY | O_DIRECTORY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)};
  if (destFd.fd < 0) {
    return errno == ELOOP ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : OFSN_ARCHIVE_ERR_IO_ERROR;
  }

  PosixFdGuard srcFd;
  struct stat srcStat{};
  const ofsn_status_t srcOpenSt = openRegularFileReadOnlySafe(
      AT_FDCWD, reinterpret_cast<const char*>(srcPathBuf.data.get()), &srcFd.fd, &srcStat);
  if (srcOpenSt != OFSN_OK) return srcOpenSt;

  PosixDiskExtractContext ctx{};
  ctx.rootDirFd = destFd.fd;

  ArchiveExtractCallbacks callbacks{};
  callbacks.user = &ctx;
  callbacks.onEntryBegin = &onPosixDiskEntryBegin;
  callbacks.onEntryData = &onPosixDiskEntryData;
  callbacks.onEntryEnd = &onPosixDiskEntryEnd;
  callbacks.needPayload = true;

  ofsn_status_t decSt = OFSN_OK;
  if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP) {
    const auto fSize = static_cast<std::uint64_t>(srcStat.st_size);
    if (fSize == 0ULL) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    if (fSize > OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX || fSize > limits.maxTotalBytes) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    ArchiveByteBuf zipRaw;
    if (!zipRaw.reserve(static_cast<std::size_t>(fSize))) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::unique_ptr<std::uint8_t[]> buf(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
    if (!buf) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::uint64_t totalRead = 0ULL;
    for (;;) {
      const ssize_t r = ::read(srcFd.fd, buf.get(), kIoChunkBytes);
      if (r < 0) {
        if (errno == EINTR) continue;
        return OFSN_ARCHIVE_ERR_IO_ERROR;
      }
      if (r == 0) break;
      // 防止源文件并发增长突破 limits.maxTotalBytes 或单分配硬顶。
      if (!ofsl::runtime::l0::checked_add_u64(totalRead, static_cast<std::uint64_t>(r), &totalRead)
          || totalRead > OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX
          || totalRead > limits.maxTotalBytes) {
        return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
      }
      if (!zipRaw.append(buf.get(), static_cast<std::size_t>(r))) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    decSt = zipListOrExtractMemory(zipRaw.data.get(), zipRaw.size, limits, callbacks);
  } else {
    TarCompressedStreamDecoder* const dec = tarStreamDecoderCreate(format, limits, callbacks);
    if (dec == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::unique_ptr<std::uint8_t[]> buf(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
    if (!buf) {
      tarStreamDecoderDestroy(dec);
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    for (;;) {
      const ssize_t r = ::read(srcFd.fd, buf.get(), kIoChunkBytes);
      if (r < 0) {
        if (errno == EINTR) continue;
        decSt = OFSN_ARCHIVE_ERR_IO_ERROR;
        break;
      }
      if (r == 0) break;
      decSt = tarStreamDecoderFeed(dec, buf.get(), static_cast<std::size_t>(r));
      if (decSt != OFSN_OK) break;
    }
    if (decSt == OFSN_OK) decSt = tarStreamDecoderFinish(dec);
    tarStreamDecoderDestroy(dec);
  }

  ctx.activeFile.closeNow();
  if (decSt != OFSN_OK) {
    // 解压中途报错时清理本轮已创建的目标文件，杜绝半截文件残留。
    for (std::size_t i = ctx.createdFiles.count; i > 0U; --i) {
      const RawArchiveEntry& item = ctx.createdFiles.items[i - 1U];
      unlinkPosixExtractedFileSafe(
          destFd.fd, reinterpret_cast<const char*>(item.path.data.get()), item.path.size);
    }
    return decSt;
  }

  if (!encodeExtractResultJson(
          static_cast<std::uint32_t>(ctx.summary.count), ctx.totalBytes, ctx.summary, jsonOut)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

ofsn_status_t createFromDirectoryNative(
    const char* const sourceDir,
    const std::size_t sourceDirLen,
    const char* const archivePath,
    const std::size_t archivePathLen,
    const ofsn_archive_archive_format_t format,
    const std::int32_t level,
    const ResolvedLimits& limits,
    ArchiveByteBuf* const jsonOut) noexcept {
  ArchiveByteBuf srcPathBuf;
  ArchiveByteBuf arcPathBuf;
  if (!srcPathBuf.appendChars(sourceDir, sourceDirLen) || !srcPathBuf.appendByte(0U)
      || !arcPathBuf.appendChars(archivePath, archivePathLen) || !arcPathBuf.appendByte(0U)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  const int rootFd = ::open(
      reinterpret_cast<const char*>(srcPathBuf.data.get()),
      O_RDONLY | O_DIRECTORY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
  if (rootFd < 0) {
    return errno == ELOOP ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : OFSN_ARCHIVE_ERR_IO_ERROR;
  }

  struct PosixWalkFrame final {
    int dirFd = -1;
    ArchiveByteBuf relDir;
    std::uint64_t depth = 0ULL;
  };
  constexpr std::size_t kMaxStack = 1024U;
  std::unique_ptr<PosixWalkFrame[]> stack(new (std::nothrow) PosixWalkFrame[kMaxStack]);
  if (!stack) {
    ::close(rootFd);
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  std::size_t stackTop = 1U;
  stack[0].dirFd = rootFd;
  stack[0].depth = 0ULL;

  auto cleanupStack = [&]() noexcept {
    while (stackTop > 0U) {
      --stackTop;
      if (stack[stackTop].dirFd >= 0) {
        ::close(stack[stackTop].dirFd);
        stack[stackTop].dirFd = -1;
      }
    }
  };

  RawEntryList entries;
  std::uint64_t totalBytes = 0ULL;
  char normBuf[kArchiveMaxPathBytes]{};

  while (stackTop > 0U) {
    PosixWalkFrame frame = std::move(stack[--stackTop]);
    DIR* const dp = ::fdopendir(frame.dirFd);
    if (dp == nullptr) {
      ::close(frame.dirFd);
      cleanupStack();
      return OFSN_ARCHIVE_ERR_IO_ERROR;
    }

    ofsn_status_t loopSt = OFSN_OK;
    for (;;) {
      errno = 0;
      struct dirent* const ent = ::readdir(dp);
      if (ent == nullptr) {
        if (errno != 0) loopSt = OFSN_ARCHIVE_ERR_IO_ERROR;
        break;
      }
      if ((ent->d_name[0] == '.' && ent->d_name[1] == '\0')
          || (ent->d_name[0] == '.' && ent->d_name[1] == '.' && ent->d_name[2] == '\0')) {
        continue;
      }
      struct stat st{};
      if (::fstatat(frame.dirFd, ent->d_name, &st, AT_SYMLINK_NOFOLLOW) != 0) {
        loopSt = OFSN_ARCHIVE_ERR_IO_ERROR;
        break;
      }
      if (S_ISLNK(st.st_mode) || (!S_ISREG(st.st_mode) && !S_ISDIR(st.st_mode))
          || (st.st_mode & 07000U) != 0U) {
        loopSt = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
        break;
      }

      const std::size_t nameLen = std::strlen(ent->d_name);
      ArchiveByteBuf relPath;
      if (frame.relDir.size > 0U) {
        if (!relPath.append(frame.relDir.data.get(), frame.relDir.size) || !relPath.appendByte('/')) {
          loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
          break;
        }
      }
      if (!relPath.appendChars(ent->d_name, nameLen)) {
        loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
        break;
      }

      const bool isDir = S_ISDIR(st.st_mode);
      std::size_t normLen = 0U;
      loopSt = validateAndNormalizeArchivePath(
          reinterpret_cast<const char*>(relPath.data.get()), relPath.size, isDir,
          normBuf, sizeof(normBuf), &normLen);
      if (loopSt != OFSN_OK) break;

      if (entries.count >= static_cast<std::size_t>(limits.maxEntries)) {
        loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        break;
      }

      RawArchiveEntry* const slot = entries.emplaceBack();
      if (slot == nullptr) {
        loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
        break;
      }
      if (!slot->path.appendChars(normBuf, normLen)) {
        loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
        break;
      }
      slot->isDirectory = isDir;
      slot->modifiedUnixSec = static_cast<std::int64_t>(st.st_mtime);

      if (isDir) {
        if (frame.depth + 1ULL >= kArchiveMaxPathDepth) {
          loopSt = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
          break;
        }
        if (stackTop >= kMaxStack) {
          loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          break;
        }
        const int childFd = ::openat(
            frame.dirFd, ent->d_name, O_RDONLY | O_DIRECTORY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
        if (childFd < 0) {
          loopSt = errno == ELOOP ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : OFSN_ARCHIVE_ERR_IO_ERROR;
          break;
        }
        PosixWalkFrame nextFrame{};
        nextFrame.dirFd = childFd;
        if (!nextFrame.relDir.appendChars(normBuf, normLen)) {
          ::close(childFd);
          loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
          break;
        }
        nextFrame.depth = frame.depth + 1ULL;
        stack[stackTop++] = std::move(nextFrame);
      } else {
        const auto fSize = static_cast<std::uint64_t>(st.st_size);
        if (fSize > limits.maxEntryBytes || fSize > OFSN_LIMIT_ARCHIVE_MAX_ENTRY_BYTES_HARD_MAX) {
          loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          break;
        }
        std::uint64_t nextTotal = 0ULL;
        if (!ofsl::runtime::l0::checked_add_u64(totalBytes, fSize, &nextTotal)
            || nextTotal > limits.maxTotalBytes) {
          loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          break;
        }
        PosixFdGuard inFile;
        loopSt = openRegularFileReadOnlySafe(frame.dirFd, ent->d_name, &inFile.fd, nullptr);
        if (loopSt != OFSN_OK) break;
        if (fSize > 0ULL) {
          if (!slot->payload.reserve(static_cast<std::size_t>(fSize))) {
            loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
            break;
          }
          std::uint8_t tmp[kIoChunkBytes]{};
          for (;;) {
            const ssize_t r = ::read(inFile.fd, tmp, sizeof(tmp));
            if (r < 0) {
              if (errno == EINTR) continue;
              loopSt = OFSN_ARCHIVE_ERR_IO_ERROR;
              break;
            }
            if (r == 0) break;
            if (static_cast<std::uint64_t>(slot->payload.size) + static_cast<std::uint64_t>(r)
                > limits.maxEntryBytes) {
              loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
              break;
            }
            if (!slot->payload.append(tmp, static_cast<std::size_t>(r))) {
              loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
              break;
            }
          }
          if (loopSt != OFSN_OK) break;
        }
        slot->size = static_cast<std::uint64_t>(slot->payload.size);
        slot->compressedSize = slot->size;
        slot->crc32 = archiveCrc32Update(0U, slot->payload.data.get(), slot->payload.size);
        totalBytes += slot->size;
        if (totalBytes > limits.maxTotalBytes) {
          loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          break;
        }
      }
    }
    ::closedir(dp);
    if (loopSt != OFSN_OK) {
      cleanupStack();
      return loopSt;
    }
  }

  PosixFdGuard outFile{::open(
      reinterpret_cast<const char*>(arcPathBuf.data.get()),
      O_WRONLY | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0644)};
  if (outFile.fd < 0) {
    return errno == ELOOP ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : OFSN_ARCHIVE_ERR_IO_ERROR;
  }
  struct stat outStat{};
  if (::fstat(outFile.fd, &outStat) != 0 || !S_ISREG(outStat.st_mode)) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }
  if (::ftruncate(outFile.fd, 0) != 0) {
    return OFSN_ARCHIVE_ERR_IO_ERROR;
  }

  ArchiveWriteSink sink{};
  sink.user = &outFile.fd;
  sink.write = &onPosixFileWriteSink;

  const ofsn_status_t encSt = (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP)
      ? zipCreateArchive(entries, level, sink)
      : tarCreateArchive(entries, format, level, sink);
  outFile.closeNow();
  if (encSt != OFSN_OK) return encSt;

  if (!encodeExtractResultJson(
          static_cast<std::uint32_t>(entries.count), totalBytes, entries, jsonOut)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

}  // namespace ofsl::archive::detail

#endif  // !_WIN32 && !__EMSCRIPTEN__ && !__wasm__

// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive Windows Native 落盘安全读写实现（重解析点/符号链接逐级拦截、零逃逸解压与目录打包）。

#include "archive_internal.hpp"

#if defined(_WIN32) && !defined(__EMSCRIPTEN__) && !defined(__wasm__)

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <winternl.h>

#include <cstddef>
#include <cstdint>
#include <memory>
#include <new>

namespace ofsl::archive::detail {
namespace {

using NtCreateFileFn = NTSTATUS(NTAPI*)(
    PHANDLE FileHandle,
    ACCESS_MASK DesiredAccess,
    POBJECT_ATTRIBUTES ObjectAttributes,
    PIO_STATUS_BLOCK IoStatusBlock,
    PLARGE_INTEGER AllocationSize,
    ULONG FileAttributes,
    ULONG ShareAccess,
    ULONG CreateDisposition,
    ULONG CreateOptions,
    PVOID EaBuffer,
    ULONG EaLength);

constexpr ULONG kNtObjCaseInsensitive = 0x00000040UL;
constexpr ULONG kNtFileOpen = 0x00000001UL;
constexpr ULONG kNtFileCreate = 0x00000002UL;
constexpr ULONG kNtFileOpenIf = 0x00000003UL;
constexpr ULONG kNtFileDirectoryFile = 0x00000001UL;
constexpr ULONG kNtFileSynchronousIoNonAlert = 0x00000020UL;
constexpr ULONG kNtFileNonDirectoryFile = 0x00000040UL;
constexpr ULONG kNtFileOpenReparsePoint = 0x00200000UL;
constexpr ULONG kNtStatusObjectNameCollision = 0xC0000035UL;
constexpr ULONG kNtStatusFileIsADirectory = 0xC00000BAUL;
constexpr ULONG kNtStatusNotADirectory = 0xC0000103UL;
constexpr ULONG kNtStatusStoppedOnSymlink = 0x8000002DUL;
constexpr ULONG kNtStatusCantAccessDomainInfo = 0xC0000279UL;
constexpr ULONG kNtStatusReparsePointNotResolved = 0xC0000280UL;

NtCreateFileFn resolveNtCreateFile() noexcept {
  static const NtCreateFileFn fn = reinterpret_cast<NtCreateFileFn>(
      GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtCreateFile"));
  return fn;
}

bool isUnsafeNtStatus(const NTSTATUS status) noexcept {
  const auto code = static_cast<ULONG>(status);
  return code == kNtStatusObjectNameCollision
      || code == kNtStatusFileIsADirectory
      || code == kNtStatusNotADirectory
      || code == kNtStatusStoppedOnSymlink
      || code == kNtStatusCantAccessDomainInfo
      || code == kNtStatusReparsePointNotResolved;
}

bool utf8ToWidePath(
    const char* const utf8,
    const std::size_t utf8Len,
    std::unique_ptr<wchar_t[]>* const out,
    std::size_t* const outLen) noexcept {
  if (utf8 == nullptr || utf8Len == 0U || utf8Len > 32767U) return false;
  const int needed = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, utf8, static_cast<int>(utf8Len), nullptr, 0);
  if (needed <= 0) return false;
  std::unique_ptr<wchar_t[]> buf(new (std::nothrow) wchar_t[static_cast<std::size_t>(needed) + 1U]);
  if (!buf) return false;
  const int written = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, utf8, static_cast<int>(utf8Len), buf.get(), needed);
  if (written != needed) return false;
  buf[static_cast<std::size_t>(needed)] = L'\0';
  *out = std::move(buf);
  if (outLen != nullptr) *outLen = static_cast<std::size_t>(needed);
  return true;
}

bool wideToUtf8Name(const wchar_t* const wide, ArchiveByteBuf* const out) noexcept {
  out->clear();
  if (wide == nullptr || wide[0] == L'\0') return false;
  const int needed = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, wide, -1, nullptr, 0, nullptr, nullptr);
  if (needed <= 1) return false;
  if (!out->reserve(static_cast<std::size_t>(needed))) return false;
  const int written = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, wide, -1,
      reinterpret_cast<char*>(out->data.get()), needed, nullptr, nullptr);
  if (written != needed) return false;
  out->size = static_cast<std::size_t>(needed - 1);
  return true;
}

bool joinHostUtf8Path(
    const char* const base,
    const std::size_t baseLen,
    const char* const rel,
    const std::size_t relLen,
    ArchiveByteBuf* const out) noexcept {
  out->clear();
  if (!out->appendChars(base, baseLen)) return false;
  if (baseLen > 0U && base[baseLen - 1U] != '/' && base[baseLen - 1U] != '\\') {
    if (!out->appendByte('\\')) return false;
  }
  for (std::size_t i = 0U; i < relLen; ++i) {
    const std::uint8_t c = (rel[i] == '/') ? static_cast<std::uint8_t>('\\')
                                           : static_cast<std::uint8_t>(rel[i]);
    if (!out->appendByte(c)) return false;
  }
  return true;
}

ofsn_status_t verifyWindowsRealDirectory(const wchar_t* const dirPath) noexcept {
  const DWORD attrs = GetFileAttributesW(dirPath);
  if (attrs == INVALID_FILE_ATTRIBUTES) return OFSN_ARCHIVE_ERR_IO_ERROR;
  if ((attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0U) return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  if ((attrs & FILE_ATTRIBUTE_DIRECTORY) == 0U) return OFSN_ARCHIVE_ERR_IO_ERROR;
  return OFSN_OK;
}

struct WinHandleGuard final {
  HANDLE h = INVALID_HANDLE_VALUE;
  ~WinHandleGuard() noexcept {
    if (h != INVALID_HANDLE_VALUE && h != nullptr) CloseHandle(h);
  }
  void closeNow() noexcept {
    if (h != INVALID_HANDLE_VALUE && h != nullptr) {
      CloseHandle(h);
      h = INVALID_HANDLE_VALUE;
    }
  }
};

// 通过句柄锚定的 NtCreateFile + FILE_OPEN_REPARSE_POINT 逐级相对打开/创建并核验非重解析点，彻底消除中间目录 Junction TOCTOU。
ofsn_status_t openOrCreateWindowsDirAt(
    const HANDLE rootDirHandle,
    const char* const normPath,
    const std::size_t pathLen,
    const bool includeLeaf,
    const bool allowCreate,
    HANDLE* const outDirHandle) noexcept {
  *outDirHandle = INVALID_HANDLE_VALUE;
  const NtCreateFileFn ntCreate = resolveNtCreateFile();
  if (ntCreate == nullptr) return OFSN_ERR_INTERNAL;

  HANDLE curHandle = INVALID_HANDLE_VALUE;
  if (!DuplicateHandle(
          GetCurrentProcess(), rootDirHandle,
          GetCurrentProcess(), &curHandle,
          0U, FALSE, DUPLICATE_SAME_ACCESS)) {
    return OFSN_ARCHIVE_ERR_IO_ERROR;
  }

  std::size_t segStart = 0U;
  for (std::size_t i = 0U; i <= pathLen; ++i) {
    const bool atEnd = (i == pathLen);
    if (!atEnd && normPath[i] != '/') continue;
    if (atEnd && !includeLeaf) break;
    const std::size_t segLen = i - segStart;
    if (segLen == 0U) {
      CloseHandle(curHandle);
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    std::unique_ptr<wchar_t[]> wSeg;
    std::size_t wSegLen = 0U;
    if (!utf8ToWidePath(normPath + segStart, segLen, &wSeg, &wSegLen)
        || wSegLen == 0U || wSegLen > 32766U) {
      CloseHandle(curHandle);
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }

    UNICODE_STRING uName{};
    uName.Length = static_cast<USHORT>(wSegLen * sizeof(wchar_t));
    uName.MaximumLength = uName.Length;
    uName.Buffer = wSeg.get();

    OBJECT_ATTRIBUTES oa{};
    InitializeObjectAttributes(&oa, &uName, kNtObjCaseInsensitive, curHandle, nullptr);
    IO_STATUS_BLOCK iosb{};
    HANDLE nextHandle = nullptr;
    const NTSTATUS ntSt = ntCreate(
        &nextHandle,
        FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
        &oa,
        &iosb,
        nullptr,
        FILE_ATTRIBUTE_DIRECTORY,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        allowCreate ? kNtFileOpenIf : kNtFileOpen,
        kNtFileDirectoryFile | kNtFileSynchronousIoNonAlert | kNtFileOpenReparsePoint,
        nullptr,
        0U);
    CloseHandle(curHandle);
    if (ntSt < 0 || nextHandle == nullptr || nextHandle == INVALID_HANDLE_VALUE) {
      return isUnsafeNtStatus(ntSt) ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : OFSN_ARCHIVE_ERR_IO_ERROR;
    }

    BY_HANDLE_FILE_INFORMATION dirInfo{};
    if (!GetFileInformationByHandle(nextHandle, &dirInfo)
        || (dirInfo.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
        || (dirInfo.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == 0U) {
      CloseHandle(nextHandle);
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    curHandle = nextHandle;
    segStart = i + 1U;
  }

  *outDirHandle = curHandle;
  return OFSN_OK;
}

// 经锚定根目录句柄安全删除本轮新创建的相对文件（零路径字符串拼装，拒绝删除重解析点或目录）。
void unlinkWindowsExtractedFileSafe(
    const HANDLE rootDirHandle,
    const char* const normPath,
    const std::size_t pathLen) noexcept {
  const NtCreateFileFn ntCreate = resolveNtCreateFile();
  if (ntCreate == nullptr || normPath == nullptr || pathLen == 0U) return;

  HANDLE parentH = INVALID_HANDLE_VALUE;
  if (openOrCreateWindowsDirAt(rootDirHandle, normPath, pathLen, false, false, &parentH) != OFSN_OK) {
    return;
  }
  WinHandleGuard parentGuard{parentH};

  std::size_t lastSlash = pathLen;
  for (std::size_t i = pathLen; i > 0U; --i) {
    if (normPath[i - 1U] == '/') {
      lastSlash = i - 1U;
      break;
    }
  }
  const char* const leaf = (lastSlash == pathLen) ? normPath : (normPath + lastSlash + 1U);
  const std::size_t leafLen = (lastSlash == pathLen) ? pathLen : (pathLen - lastSlash - 1U);
  std::unique_ptr<wchar_t[]> wLeaf;
  std::size_t wLeafLen = 0U;
  if (!utf8ToWidePath(leaf, leafLen, &wLeaf, &wLeafLen) || wLeafLen == 0U || wLeafLen > 32766U) {
    return;
  }

  UNICODE_STRING uLeaf{};
  uLeaf.Length = static_cast<USHORT>(wLeafLen * sizeof(wchar_t));
  uLeaf.MaximumLength = uLeaf.Length;
  uLeaf.Buffer = wLeaf.get();
  OBJECT_ATTRIBUTES oa{};
  InitializeObjectAttributes(&oa, &uLeaf, kNtObjCaseInsensitive, parentGuard.h, nullptr);
  IO_STATUS_BLOCK iosb{};
  HANDLE fh = nullptr;
  const NTSTATUS ntSt = ntCreate(
      &fh,
      DELETE | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
      &oa,
      &iosb,
      nullptr,
      FILE_ATTRIBUTE_NORMAL,
      FILE_SHARE_DELETE,
      kNtFileOpen,
      kNtFileNonDirectoryFile | kNtFileSynchronousIoNonAlert | kNtFileOpenReparsePoint,
      nullptr,
      0U);
  if (ntSt < 0 || fh == nullptr || fh == INVALID_HANDLE_VALUE) return;
  WinHandleGuard fileGuard{fh};
  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(fileGuard.h, &info)
      || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
      || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U) {
    return;
  }
  FILE_DISPOSITION_INFO disp{};
  disp.DeleteFile = TRUE;
  (void)SetFileInformationByHandle(fileGuard.h, FileDispositionInfo, &disp, sizeof(disp));
}

struct DiskExtractContext final {
  HANDLE rootDirHandle = INVALID_HANDLE_VALUE;
  RawEntryList summary;
  RawEntryList createdFiles;
  std::uint64_t totalBytes = 0ULL;
  RawArchiveEntry* activeEntry = nullptr;
  WinHandleGuard activeFile;
};

ofsn_status_t onWinDiskEntryBegin(
    void* const user,
    const char* const normPath,
    const std::size_t pathLen,
    const bool isDirectory,
    const std::uint64_t declaredSize,
    const std::uint64_t compressedSize,
    const std::int64_t modifiedUnixSec,
    const std::uint32_t expectedCrc32) noexcept {
  auto* const ctx = static_cast<DiskExtractContext*>(user);
  ctx->activeFile.closeNow();

  HANDLE parentH = INVALID_HANDLE_VALUE;
  const ofsn_status_t dirSt = openOrCreateWindowsDirAt(
      ctx->rootDirHandle, normPath, pathLen, isDirectory, true, &parentH);
  if (dirSt != OFSN_OK) return dirSt;
  WinHandleGuard parentGuard{parentH};

  if (!isDirectory) {
    const NtCreateFileFn ntCreate = resolveNtCreateFile();
    if (ntCreate == nullptr) return OFSN_ERR_INTERNAL;

    std::size_t lastSlash = pathLen;
    for (std::size_t i = pathLen; i > 0U; --i) {
      if (normPath[i - 1U] == '/') {
        lastSlash = i - 1U;
        break;
      }
    }
    const char* const leaf = (lastSlash == pathLen) ? normPath : (normPath + lastSlash + 1U);
    const std::size_t leafLen = (lastSlash == pathLen) ? pathLen : (pathLen - lastSlash - 1U);
    std::unique_ptr<wchar_t[]> wLeaf;
    std::size_t wLeafLen = 0U;
    if (!utf8ToWidePath(leaf, leafLen, &wLeaf, &wLeafLen) || wLeafLen == 0U || wLeafLen > 32766U) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }

    UNICODE_STRING uLeaf{};
    uLeaf.Length = static_cast<USHORT>(wLeafLen * sizeof(wchar_t));
    uLeaf.MaximumLength = uLeaf.Length;
    uLeaf.Buffer = wLeaf.get();

    OBJECT_ATTRIBUTES oa{};
    InitializeObjectAttributes(&oa, &uLeaf, kNtObjCaseInsensitive, parentGuard.h, nullptr);
    IO_STATUS_BLOCK iosb{};
    HANDLE fh = nullptr;
    // 严格使用 FILE_CREATE + FILE_OPEN_REPARSE_POINT：拒绝覆盖既有文件或重解析点，绝不在校验前截断目标。
    const NTSTATUS ntSt = ntCreate(
        &fh,
        FILE_GENERIC_WRITE | FILE_READ_ATTRIBUTES | DELETE | SYNCHRONIZE,
        &oa,
        &iosb,
        nullptr,
        FILE_ATTRIBUTE_NORMAL,
        0U,
        kNtFileCreate,
        kNtFileNonDirectoryFile | kNtFileSynchronousIoNonAlert | kNtFileOpenReparsePoint,
        nullptr,
        0U);
    if (ntSt < 0 || fh == nullptr || fh == INVALID_HANDLE_VALUE) {
      return isUnsafeNtStatus(ntSt) ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : OFSN_ARCHIVE_ERR_IO_ERROR;
    }

    BY_HANDLE_FILE_INFORMATION info{};
    if (!GetFileInformationByHandle(fh, &info)
        || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
        || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U) {
      FILE_DISPOSITION_INFO disp{};
      disp.DeleteFile = TRUE;
      (void)SetFileInformationByHandle(fh, FileDispositionInfo, &disp, sizeof(disp));
      CloseHandle(fh);
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    ctx->activeFile.h = fh;

    RawArchiveEntry* const createdSlot = ctx->createdFiles.emplaceBack();
    if (createdSlot == nullptr || !createdSlot->path.appendChars(normPath, pathLen)) {
      FILE_DISPOSITION_INFO disp{};
      disp.DeleteFile = TRUE;
      (void)SetFileInformationByHandle(ctx->activeFile.h, FileDispositionInfo, &disp, sizeof(disp));
      ctx->activeFile.closeNow();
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

ofsn_status_t onWinDiskEntryData(
    void* const user,
    const std::uint8_t* const chunk,
    const std::size_t chunkLen) noexcept {
  auto* const ctx = static_cast<DiskExtractContext*>(user);
  if (chunkLen == 0U) return OFSN_OK;
  if (ctx->activeFile.h == INVALID_HANDLE_VALUE) return OFSN_ARCHIVE_ERR_IO_ERROR;
  std::size_t off = 0U;
  while (off < chunkLen) {
    const auto step = static_cast<DWORD>(minVal<std::size_t>(chunkLen - off, 1024U * 1024U));
    DWORD written = 0U;
    if (!WriteFile(ctx->activeFile.h, chunk + off, step, &written, nullptr) || written != step) {
      return OFSN_ARCHIVE_ERR_IO_ERROR;
    }
    off += static_cast<std::size_t>(written);
  }
  return OFSN_OK;
}

ofsn_status_t onWinDiskEntryEnd(
    void* const user,
    const std::uint64_t actualSize,
    const std::uint32_t actualCrc32) noexcept {
  auto* const ctx = static_cast<DiskExtractContext*>(user);
  ctx->activeFile.closeNow();
  if (ctx->activeEntry != nullptr) {
    ctx->activeEntry->size = actualSize;
    ctx->activeEntry->crc32 = actualCrc32;
    ctx->activeEntry = nullptr;
  }
  ctx->totalBytes += actualSize;
  return OFSN_OK;
}

ofsn_status_t onWinFileWriteSink(
    void* const user,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  auto* const fh = static_cast<HANDLE*>(user);
  std::size_t off = 0U;
  while (off < len) {
    const auto step = static_cast<DWORD>(minVal<std::size_t>(len - off, 1024U * 1024U));
    DWORD written = 0U;
    if (!WriteFile(*fh, data + off, step, &written, nullptr) || written != step) {
      return OFSN_ARCHIVE_ERR_IO_ERROR;
    }
    off += static_cast<std::size_t>(written);
  }
  return OFSN_OK;
}

std::int64_t filetimeToUnixSec(const FILETIME& ft) noexcept {
  const std::uint64_t ticks = (static_cast<std::uint64_t>(ft.dwHighDateTime) << 32U)
      | static_cast<std::uint64_t>(ft.dwLowDateTime);
  constexpr std::uint64_t kEpochDiff = 116444736000000000ULL;
  if (ticks < kEpochDiff) return 0LL;
  return static_cast<std::int64_t>((ticks - kEpochDiff) / 10000000ULL);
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
  std::unique_ptr<wchar_t[]> wArchive;
  std::unique_ptr<wchar_t[]> wDest;
  if (!utf8ToWidePath(archivePath, archivePathLen, &wArchive, nullptr)
      || !utf8ToWidePath(destDir, destDirLen, &wDest, nullptr)) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }

  WinHandleGuard destRoot;
  destRoot.h = CreateFileW(
      wDest.get(),
      FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY | FILE_READ_ATTRIBUTES | SYNCHRONIZE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      nullptr,
      OPEN_EXISTING,
      FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
      nullptr);
  if (destRoot.h == INVALID_HANDLE_VALUE) return OFSN_ARCHIVE_ERR_IO_ERROR;
  BY_HANDLE_FILE_INFORMATION destInfo{};
  if (!GetFileInformationByHandle(destRoot.h, &destInfo)
      || (destInfo.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
      || (destInfo.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == 0U) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }

  const DWORD srcAttrs = GetFileAttributesW(wArchive.get());
  if (srcAttrs == INVALID_FILE_ATTRIBUTES) return OFSN_ARCHIVE_ERR_IO_ERROR;
  if ((srcAttrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0U || (srcAttrs & FILE_ATTRIBUTE_DIRECTORY) != 0U) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }

  WinHandleGuard srcFile;
  srcFile.h = CreateFileW(
      wArchive.get(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
      FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (srcFile.h == INVALID_HANDLE_VALUE) return OFSN_ARCHIVE_ERR_IO_ERROR;

  BY_HANDLE_FILE_INFORMATION srcInfo{};
  if (!GetFileInformationByHandle(srcFile.h, &srcInfo)
      || (srcInfo.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
      || (srcInfo.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }

  DiskExtractContext ctx{};
  ctx.rootDirHandle = destRoot.h;

  ArchiveExtractCallbacks callbacks{};
  callbacks.user = &ctx;
  callbacks.onEntryBegin = &onWinDiskEntryBegin;
  callbacks.onEntryData = &onWinDiskEntryData;
  callbacks.onEntryEnd = &onWinDiskEntryEnd;
  callbacks.needPayload = true;

  ofsn_status_t decSt = OFSN_OK;
  if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP) {
    LARGE_INTEGER fileSize{};
    if (!GetFileSizeEx(srcFile.h, &fileSize) || fileSize.QuadPart <= 0LL) {
      return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    }
    const auto bytesLen = static_cast<std::uint64_t>(fileSize.QuadPart);
    if (bytesLen > OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX || bytesLen > limits.maxTotalBytes) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    ArchiveByteBuf zipRaw;
    if (!zipRaw.reserve(static_cast<std::size_t>(bytesLen))) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::unique_ptr<std::uint8_t[]> buf(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
    if (!buf) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::uint64_t totalRead = 0ULL;
    for (;;) {
      DWORD nRead = 0U;
      if (!ReadFile(srcFile.h, buf.get(), static_cast<DWORD>(kIoChunkBytes), &nRead, nullptr)) {
        return OFSN_ARCHIVE_ERR_IO_ERROR;
      }
      if (nRead == 0U) break;
      // 防止源文件并发增长突破 limits.maxTotalBytes 或单分配硬顶。
      if (!ofsl::runtime::l0::checked_add_u64(totalRead, static_cast<std::uint64_t>(nRead), &totalRead)
          || totalRead > OFSN_LIMIT_ALLOC_SINGLE_MAX_BYTES_HARD_MAX
          || totalRead > limits.maxTotalBytes) {
        return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
      }
      if (!zipRaw.append(buf.get(), static_cast<std::size_t>(nRead))) return OFSN_ERR_RESOURCE_EXHAUSTED;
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
      DWORD nRead = 0U;
      if (!ReadFile(srcFile.h, buf.get(), static_cast<DWORD>(kIoChunkBytes), &nRead, nullptr)) {
        decSt = OFSN_ARCHIVE_ERR_IO_ERROR;
        break;
      }
      if (nRead == 0U) break;
      decSt = tarStreamDecoderFeed(dec, buf.get(), static_cast<std::size_t>(nRead));
      if (decSt != OFSN_OK) break;
    }
    if (decSt == OFSN_OK) decSt = tarStreamDecoderFinish(dec);
    tarStreamDecoderDestroy(dec);
  }

  ctx.activeFile.closeNow();
  if (decSt != OFSN_OK) {
    // 解压中途失败时清理本轮已创建的目标文件，避免残留半截或篡改后的落盘文件。
    for (std::size_t i = ctx.createdFiles.count; i > 0U; --i) {
      const RawArchiveEntry& item = ctx.createdFiles.items[i - 1U];
      unlinkWindowsExtractedFileSafe(
          destRoot.h, reinterpret_cast<const char*>(item.path.data.get()), item.path.size);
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
  std::unique_ptr<wchar_t[]> wSource;
  std::unique_ptr<wchar_t[]> wArchive;
  if (!utf8ToWidePath(sourceDir, sourceDirLen, &wSource, nullptr)
      || !utf8ToWidePath(archivePath, archivePathLen, &wArchive, nullptr)) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }
  const ofsn_status_t srcSt = verifyWindowsRealDirectory(wSource.get());
  if (srcSt != OFSN_OK) return srcSt;

  const DWORD dstAttrs = GetFileAttributesW(wArchive.get());
  if (dstAttrs != INVALID_FILE_ATTRIBUTES
      && ((dstAttrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0U || (dstAttrs & FILE_ATTRIBUTE_DIRECTORY) != 0U)) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }

  struct WalkFrame final {
    ArchiveByteBuf relDir;
    std::uint64_t depth = 0ULL;
  };
  constexpr std::size_t kMaxStack = 1024U;
  std::unique_ptr<WalkFrame[]> stack(new (std::nothrow) WalkFrame[kMaxStack]);
  if (!stack) return OFSN_ERR_RESOURCE_EXHAUSTED;
  std::size_t stackTop = 1U;
  stack[0].depth = 0ULL;

  RawEntryList entries;
  std::uint64_t totalBytes = 0ULL;
  char normBuf[kArchiveMaxPathBytes]{};

  while (stackTop > 0U) {
    WalkFrame frame = std::move(stack[--stackTop]);
    ArchiveByteBuf searchUtf8;
    if (frame.relDir.size == 0U) {
      if (!searchUtf8.appendChars(sourceDir, sourceDirLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    } else if (!joinHostUtf8Path(
                   sourceDir, sourceDirLen,
                   reinterpret_cast<const char*>(frame.relDir.data.get()), frame.relDir.size,
                   &searchUtf8)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (searchUtf8.size > 0U && searchUtf8.data[searchUtf8.size - 1U] != '\\'
        && searchUtf8.data[searchUtf8.size - 1U] != '/') {
      if (!searchUtf8.appendByte('\\')) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (!searchUtf8.appendByte('*')) return OFSN_ERR_RESOURCE_EXHAUSTED;

    std::unique_ptr<wchar_t[]> wPattern;
    if (!utf8ToWidePath(reinterpret_cast<const char*>(searchUtf8.data.get()), searchUtf8.size, &wPattern, nullptr)) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }

    WIN32_FIND_DATAW fd{};
    HANDLE findH = FindFirstFileW(wPattern.get(), &fd);
    if (findH == INVALID_HANDLE_VALUE) return OFSN_ARCHIVE_ERR_IO_ERROR;

    ofsn_status_t loopSt = OFSN_OK;
    do {
      if ((fd.cFileName[0] == L'.' && fd.cFileName[1] == L'\0')
          || (fd.cFileName[0] == L'.' && fd.cFileName[1] == L'.' && fd.cFileName[2] == L'\0')) {
        continue;
      }
      if ((fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U) {
        loopSt = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
        break;
      }

      ArchiveByteBuf childName;
      if (!wideToUtf8Name(fd.cFileName, &childName)) {
        loopSt = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
        break;
      }
      ArchiveByteBuf relPath;
      if (frame.relDir.size > 0U) {
        if (!relPath.append(frame.relDir.data.get(), frame.relDir.size) || !relPath.appendByte('/')) {
          loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
          break;
        }
      }
      if (!relPath.append(childName.data.get(), childName.size)) {
        loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
        break;
      }

      const bool isDir = (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U;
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
      slot->modifiedUnixSec = filetimeToUnixSec(fd.ftLastWriteTime);

      if (isDir) {
        if (frame.depth + 1ULL >= kArchiveMaxPathDepth) {
          loopSt = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
          break;
        }
        if (stackTop >= kMaxStack) {
          loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          break;
        }
        WalkFrame nextFrame{};
        if (!nextFrame.relDir.appendChars(normBuf, normLen)) {
          loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
          break;
        }
        nextFrame.depth = frame.depth + 1ULL;
        stack[stackTop++] = std::move(nextFrame);
      } else {
        const std::uint64_t fSize = (static_cast<std::uint64_t>(fd.nFileSizeHigh) << 32U)
            | static_cast<std::uint64_t>(fd.nFileSizeLow);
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

        ArchiveByteBuf fullFile;
        if (!joinHostUtf8Path(sourceDir, sourceDirLen, normBuf, normLen, &fullFile)) {
          loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
          break;
        }
        std::unique_ptr<wchar_t[]> wFile;
        if (!utf8ToWidePath(reinterpret_cast<const char*>(fullFile.data.get()), fullFile.size, &wFile, nullptr)) {
          loopSt = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
          break;
        }
        WinHandleGuard inFile;
        inFile.h = CreateFileW(
            wFile.get(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
        if (inFile.h == INVALID_HANDLE_VALUE) {
          loopSt = OFSN_ARCHIVE_ERR_IO_ERROR;
          break;
        }
        BY_HANDLE_FILE_INFORMATION fInfo{};
        if (!GetFileInformationByHandle(inFile.h, &fInfo)
            || (fInfo.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
            || (fInfo.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U) {
          loopSt = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
          break;
        }
        if (fSize > 0ULL) {
          if (!slot->payload.reserve(static_cast<std::size_t>(fSize))) {
            loopSt = OFSN_ERR_RESOURCE_EXHAUSTED;
            break;
          }
          std::uint8_t tmp[kIoChunkBytes]{};
          for (;;) {
            DWORD nRead = 0U;
            if (!ReadFile(inFile.h, tmp, static_cast<DWORD>(sizeof(tmp)), &nRead, nullptr)) {
              loopSt = OFSN_ARCHIVE_ERR_IO_ERROR;
              break;
            }
            if (nRead == 0U) break;
            if (static_cast<std::uint64_t>(slot->payload.size) + nRead > limits.maxEntryBytes) {
              loopSt = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
              break;
            }
            if (!slot->payload.append(tmp, static_cast<std::size_t>(nRead))) {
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
    } while (FindNextFileW(findH, &fd));

    FindClose(findH);
    if (loopSt != OFSN_OK) return loopSt;
  }

  WinHandleGuard outFile;
  bool createdFreshArchive = false;
  outFile.h = CreateFileW(
      wArchive.get(), GENERIC_WRITE | FILE_READ_ATTRIBUTES | DELETE, 0U, nullptr, CREATE_NEW,
      FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (outFile.h != INVALID_HANDLE_VALUE) {
    createdFreshArchive = true;
  } else if (GetLastError() == ERROR_FILE_EXISTS) {
    // 若目标文件已存在，先以 OPEN_EXISTING 验明非重解析点普通文件后再截断，绝不经 CREATE_ALWAYS 提前破坏重解析点目标。
    outFile.h = CreateFileW(
        wArchive.get(), GENERIC_WRITE | FILE_READ_ATTRIBUTES, 0U, nullptr, OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  }
  if (outFile.h == INVALID_HANDLE_VALUE) return OFSN_ARCHIVE_ERR_IO_ERROR;
  BY_HANDLE_FILE_INFORMATION outInfo{};
  if (!GetFileInformationByHandle(outFile.h, &outInfo)
      || (outInfo.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U
      || (outInfo.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }
  if (!createdFreshArchive) {
    LARGE_INTEGER zeroPos{};
    if (!SetFilePointerEx(outFile.h, zeroPos, nullptr, FILE_BEGIN) || !SetEndOfFile(outFile.h)) {
      return OFSN_ARCHIVE_ERR_IO_ERROR;
    }
  }

  ArchiveWriteSink sink{};
  sink.user = &outFile.h;
  sink.write = &onWinFileWriteSink;

  const ofsn_status_t encSt = (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP)
      ? zipCreateArchive(entries, level, sink)
      : tarCreateArchive(entries, format, level, sink);
  if (encSt != OFSN_OK && createdFreshArchive) {
    FILE_DISPOSITION_INFO disp{};
    disp.DeleteFile = TRUE;
    (void)SetFileInformationByHandle(outFile.h, FileDispositionInfo, &disp, sizeof(disp));
  }
  outFile.closeNow();
  if (encSt != OFSN_OK) return encSt;

  if (!encodeExtractResultJson(
          static_cast<std::uint32_t>(entries.count), totalBytes, entries, jsonOut)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

}  // namespace ofsl::archive::detail

#endif  // _WIN32 && !__EMSCRIPTEN__ && !__wasm__

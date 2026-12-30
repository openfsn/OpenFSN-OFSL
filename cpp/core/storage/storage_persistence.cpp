// storage Native 受控持久化实现：WASM 端显式 fail-closed，Native 端严防路径绕过/链接并原子落盘。
// @aiep ofsl-storage-plan-0001-overview#feature/core-real
#include "storage_persistence.hpp"

#include "../crypto_primitives/crypto_primitives.hpp"

#include <array>
#include <cstring>

#if defined(__EMSCRIPTEN__)
// WASM 环境不直接操作宿主文件系统，须走 exportSnapshot / importSnapshot 容器接口。
#elif defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <string>
#else
#include <cerrno>
#include <fcntl.h>
#include <string>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace ofsl::storage::persistence {
namespace {

bool isPathSeparator(char ch) noexcept {
  return ch == '/' || ch == '\\';
}

bool isAsciiAlpha(char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');
}

bool hasHexRandomSuffix(char out[24]) noexcept {
  std::array<std::uint8_t, 12> rnd{};
  if (!ofsl::crypto::primitives::fillRandomBytes(rnd.data(), rnd.size())) {
    return false;
  }
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0; i < rnd.size(); ++i) {
    out[i * 2] = kHex[(rnd[i] >> 4U) & 0x0FU];
    out[i * 2 + 1] = kHex[rnd[i] & 0x0FU];
  }
  return true;
}

#if !defined(__EMSCRIPTEN__) && defined(_WIN32)
bool utf8ToWide(std::string_view utf8, std::wstring& wide) {
  if (utf8.empty()) return false;
  const int needed = MultiByteToWideChar(
      CP_UTF8,
      MB_ERR_INVALID_CHARS,
      utf8.data(),
      static_cast<int>(utf8.size()),
      nullptr,
      0);
  if (needed <= 0) return false;
  wide.assign(static_cast<std::size_t>(needed), L'\0');
  const int written = MultiByteToWideChar(
      CP_UTF8,
      MB_ERR_INVALID_CHARS,
      utf8.data(),
      static_cast<int>(utf8.size()),
      wide.data(),
      needed);
  return written == needed;
}

bool resolveCanonicalFullPath(const std::wstring& input, std::wstring& fullOut) {
  const DWORD needed = GetFullPathNameW(input.c_str(), 0, nullptr, nullptr);
  if (needed == 0 || needed > 4096) return false;
  std::wstring buf(static_cast<std::size_t>(needed), L'\0');
  const DWORD written = GetFullPathNameW(input.c_str(), needed, buf.data(), nullptr);
  if (written == 0 || written >= needed) return false;
  buf.resize(static_cast<std::size_t>(written));
  // 再次拦截解析后的 UNC/设备前缀，避免任何别名逃逸。
  if (buf.size() >= 2 && (buf[0] == L'\\' || buf[0] == L'/') && (buf[1] == L'\\' || buf[1] == L'/')) {
    return false;
  }
  fullOut = std::move(buf);
  return true;
}

bool hasParentReparsePointOrMissing(const std::wstring& fullPath) {
  const auto slashPos = fullPath.find_last_of(L"\\/");
  if (slashPos == std::wstring::npos || slashPos == 0) {
    return true;
  }
  std::wstring dir = fullPath.substr(0, slashPos);
  if (dir.size() == 2 && dir[1] == L':') {
    dir.push_back(L'\\');
  }
  const DWORD dirAttrs = GetFileAttributesW(dir.c_str());
  if (dirAttrs == INVALID_FILE_ATTRIBUTES) return true;
  if ((dirAttrs & FILE_ATTRIBUTE_DIRECTORY) == 0) return true;
  if ((dirAttrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0) return true;

  // 逐级检查规范完整路径的所有祖先目录，防止任意上级目录符号链接/junction 绕过。
  std::size_t cursor = 0;
  if (dir.size() >= 3 && dir[1] == L':' && (dir[2] == L'\\' || dir[2] == L'/')) {
    cursor = 3;
  }
  while (cursor < dir.size()) {
    const auto nextSep = dir.find_first_of(L"\\/", cursor);
    const std::wstring prefix = (nextSep == std::wstring::npos) ? dir : dir.substr(0, nextSep);
    if (!prefix.empty()) {
      const DWORD attrs = GetFileAttributesW(prefix.c_str());
      if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
        return true;
      }
    }
    if (nextSep == std::wstring::npos) break;
    cursor = nextSep + 1;
  }
  return false;
}

bool isUnsafeExistingTarget(const std::wstring& fullPath) {
  const DWORD attrs = GetFileAttributesW(fullPath.c_str());
  if (attrs == INVALID_FILE_ATTRIBUTES) return false;
  return (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0 || (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0;
}
#elif !defined(__EMSCRIPTEN__)
// WHY：逐级使用 O_NOFOLLOW 打开祖先目录获取 dirfd，消除父目录检查与文件操作之间的 TOCTOU 窗口。
bool openParentDirNoFollow(std::string_view path, int& outDirFd, std::string& outFileName) {
  outDirFd = -1;
  outFileName.clear();
  const auto lastSlash = path.find_last_of('/');
  std::string_view dirPart;
  if (lastSlash == std::string_view::npos) {
    outFileName.assign(path);
    int fd = open(".", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (fd < 0) return false;
    outDirFd = fd;
    return true;
  }
  outFileName.assign(path.substr(lastSlash + 1));
  if (outFileName.empty() || outFileName == "." || outFileName == "..") return false;
  dirPart = path.substr(0, lastSlash);

  int curFd = (!path.empty() && path[0] == '/')
      ? open("/", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
      : open(".", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  if (curFd < 0) return false;

  std::size_t cursor = (!dirPart.empty() && dirPart[0] == '/') ? 1 : 0;
  while (cursor < dirPart.size()) {
    const auto nextSep = dirPart.find('/', cursor);
    const auto seg = (nextSep == std::string_view::npos)
        ? dirPart.substr(cursor)
        : dirPart.substr(cursor, nextSep - cursor);
    if (!seg.empty() && seg != ".") {
      std::string segStr(seg);
      const int nextFd = openat(curFd, segStr.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
      close(curFd);
      if (nextFd < 0) return false;
      curFd = nextFd;
    }
    if (nextSep == std::string_view::npos) break;
    cursor = nextSep + 1;
  }
  outDirFd = curFd;
  return true;
}

ssize_t readRetryEintr(int fd, std::uint8_t* buf, std::size_t len) noexcept {
  for (;;) {
    const ssize_t n = read(fd, buf, len);
    if (n < 0 && errno == EINTR) continue;
    return n;
  }
}

ssize_t writeRetryEintr(int fd, const std::uint8_t* buf, std::size_t len) noexcept {
  for (;;) {
    const ssize_t n = write(fd, buf, len);
    if (n < 0 && errno == EINTR) continue;
    return n;
  }
}
#endif

}  // namespace

bool isSupported() noexcept {
#if defined(__EMSCRIPTEN__)
  return false;
#else
  return true;
#endif
}

bool validatePathSyntax(std::string_view path) noexcept {
  if (path.empty() || path.size() > kMaxPersistencePathBytes) return false;
  // 拦截全部双分隔符 UNC / 设备命名空间前缀（\\、//、/\、\/）以及 NT 内部前缀 \??\。
  if (path.size() >= 2 && isPathSeparator(path[0]) && isPathSeparator(path[1])) return false;
  if (path.size() >= 4 && isPathSeparator(path[0]) && path[1] == '?' && path[2] == '?'
      && isPathSeparator(path[3])) {
    return false;
  }
  if (isPathSeparator(path.back())) return false;

#if defined(_WIN32)
  // Windows 下禁止单前导分隔符（驱动器根相对路径），并禁止除合法盘符前缀 [A-Za-z]:[\/] 外的任何冒号（拦截 C:rel 与 NTFS ADS）。
  if (isPathSeparator(path[0])) return false;
  for (std::size_t i = 0; i < path.size(); ++i) {
    if (path[i] == ':') {
      const bool validDrivePrefix = (i == 1 && isAsciiAlpha(path[0])
          && path.size() >= 3 && isPathSeparator(path[2]));
      if (!validDrivePrefix) return false;
    }
  }
#endif

  std::size_t segStart = 0;
  for (std::size_t i = 0; i <= path.size(); ++i) {
    const bool atEnd = (i == path.size());
    if (!atEnd) {
      const auto ch = static_cast<unsigned char>(path[i]);
      if (ch < 0x20U || ch == 0x7FU) return false;
    }
    if (atEnd || isPathSeparator(path[i])) {
      const auto seg = path.substr(segStart, i - segStart);
      if (seg == "..") return false;
      segStart = i + 1;
    }
  }
  return true;
}

IoStatus readContainerFile(
    std::string_view path,
    bool& exists,
    ofsl::ofstd::ByteStorage& output) {
  exists = false;
  output.clear();
  if (!validatePathSyntax(path)) return IoStatus::invalid_argument;
#if defined(__EMSCRIPTEN__)
  return IoStatus::not_supported;
#elif defined(_WIN32)
  std::wstring rawWidePath;
  if (!utf8ToWide(path, rawWidePath)) return IoStatus::invalid_argument;
  std::wstring fullPath;
  if (!resolveCanonicalFullPath(rawWidePath, fullPath)) return IoStatus::invalid_argument;
  if (hasParentReparsePointOrMissing(fullPath)) return IoStatus::invalid_argument;

  const DWORD attrs = GetFileAttributesW(fullPath.c_str());
  if (attrs == INVALID_FILE_ATTRIBUTES) {
    const DWORD err = GetLastError();
    if (err == ERROR_FILE_NOT_FOUND || err == ERROR_PATH_NOT_FOUND) {
      return IoStatus::ok;
    }
    return IoStatus::io_error;
  }
  if ((attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0 || (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0) {
    return IoStatus::invalid_argument;
  }

  HANDLE file = CreateFileW(
      fullPath.c_str(),
      GENERIC_READ,
      FILE_SHARE_READ,
      nullptr,
      OPEN_EXISTING,
      FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
      nullptr);
  if (file == INVALID_HANDLE_VALUE) return IoStatus::io_error;

  BY_HANDLE_FILE_INFORMATION info{};
  if (!GetFileInformationByHandle(file, &info)
      || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
      || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) {
    CloseHandle(file);
    return IoStatus::invalid_argument;
  }
  const std::uint64_t size =
      (static_cast<std::uint64_t>(info.nFileSizeHigh) << 32U) | info.nFileSizeLow;
  if (size > kMaxContainerFileBytes) {
    CloseHandle(file);
    return IoStatus::resource_exhausted;
  }

  output.resize(static_cast<std::size_t>(size));
  std::size_t totalRead = 0;
  while (totalRead < output.size()) {
    const DWORD toRead = static_cast<DWORD>(
        (output.size() - totalRead) > 0x100000U ? 0x100000U : (output.size() - totalRead));
    DWORD readNow = 0;
    if (!ReadFile(file, output.data() + totalRead, toRead, &readNow, nullptr) || readNow == 0) {
      CloseHandle(file);
      output.clear();
      return IoStatus::io_error;
    }
    totalRead += static_cast<std::size_t>(readNow);
  }
  CloseHandle(file);
  exists = true;
  return IoStatus::ok;
#else
  int dirFd = -1;
  std::string fileName;
  if (!openParentDirNoFollow(path, dirFd, fileName)) return IoStatus::invalid_argument;

  const int fd = openat(dirFd, fileName.c_str(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
  close(dirFd);
  if (fd < 0) {
    if (errno == ENOENT) return IoStatus::ok;
    if (errno == ELOOP || errno == ENOTDIR) return IoStatus::invalid_argument;
    return IoStatus::io_error;
  }
  struct stat fSt {};
  if (fstat(fd, &fSt) != 0 || !S_ISREG(fSt.st_mode)) {
    close(fd);
    return IoStatus::invalid_argument;
  }
  if (fSt.st_size < 0 || static_cast<std::uint64_t>(fSt.st_size) > kMaxContainerFileBytes) {
    close(fd);
    return IoStatus::resource_exhausted;
  }
  const auto size = static_cast<std::size_t>(fSt.st_size);
  output.resize(size);
  std::size_t totalRead = 0;
  while (totalRead < size) {
    const ssize_t n = readRetryEintr(fd, output.data() + totalRead, size - totalRead);
    if (n <= 0) {
      close(fd);
      output.clear();
      return IoStatus::io_error;
    }
    totalRead += static_cast<std::size_t>(n);
  }
  close(fd);
  exists = true;
  return IoStatus::ok;
#endif
}

IoStatus writeContainerFileAtomic(
    std::string_view path,
    const ofsl::ofstd::ByteStorage& data) {
  if (!validatePathSyntax(path)) return IoStatus::invalid_argument;
  if (data.size() > kMaxContainerFileBytes) return IoStatus::resource_exhausted;
#if defined(__EMSCRIPTEN__)
  return IoStatus::not_supported;
#elif defined(_WIN32)
  std::wstring rawWidePath;
  if (!utf8ToWide(path, rawWidePath)) return IoStatus::invalid_argument;
  std::wstring fullPath;
  if (!resolveCanonicalFullPath(rawWidePath, fullPath)) return IoStatus::invalid_argument;
  if (hasParentReparsePointOrMissing(fullPath) || isUnsafeExistingTarget(fullPath)) {
    return IoStatus::invalid_argument;
  }

  char hexSuffix[24];
  if (!hasHexRandomSuffix(hexSuffix)) return IoStatus::io_error;
  std::wstring tmpPath = fullPath + L".ofsltmp.";
  for (char ch : hexSuffix) tmpPath.push_back(static_cast<wchar_t>(ch));

  HANDLE file = CreateFileW(
      tmpPath.c_str(),
      GENERIC_WRITE,
      0,
      nullptr,
      CREATE_NEW,
      FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
      nullptr);
  if (file == INVALID_HANDLE_VALUE) return IoStatus::io_error;

  std::size_t writtenTotal = 0;
  bool writeOk = true;
  while (writtenTotal < data.size()) {
    const DWORD chunk = static_cast<DWORD>(
        (data.size() - writtenTotal) > 0x100000U ? 0x100000U : (data.size() - writtenTotal));
    DWORD writtenNow = 0;
    if (!WriteFile(file, data.data() + writtenTotal, chunk, &writtenNow, nullptr)
        || writtenNow != chunk) {
      writeOk = false;
      break;
    }
    writtenTotal += static_cast<std::size_t>(writtenNow);
  }
  if (writeOk && !FlushFileBuffers(file)) writeOk = false;
  CloseHandle(file);

  if (!writeOk) {
    DeleteFileW(tmpPath.c_str());
    return IoStatus::io_error;
  }
  // 原子替换前再次复核祖先与目标属性，压缩 Windows 窗口期。
  if (hasParentReparsePointOrMissing(fullPath) || isUnsafeExistingTarget(fullPath)) {
    DeleteFileW(tmpPath.c_str());
    return IoStatus::invalid_argument;
  }
  if (!MoveFileExW(
          tmpPath.c_str(),
          fullPath.c_str(),
          MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
    DeleteFileW(tmpPath.c_str());
    return IoStatus::io_error;
  }
  return IoStatus::ok;
#else
  int dirFd = -1;
  std::string fileName;
  if (!openParentDirNoFollow(path, dirFd, fileName)) return IoStatus::invalid_argument;

  struct stat dstSt {};
  if (fstatat(dirFd, fileName.c_str(), &dstSt, AT_SYMLINK_NOFOLLOW) == 0
      && (!S_ISREG(dstSt.st_mode) || S_ISLNK(dstSt.st_mode))) {
    close(dirFd);
    return IoStatus::invalid_argument;
  }

  char hexSuffix[24];
  if (!hasHexRandomSuffix(hexSuffix)) {
    close(dirFd);
    return IoStatus::io_error;
  }
  const std::string tmpName = fileName + ".ofsltmp." + std::string(hexSuffix, sizeof(hexSuffix));

  const int fd = openat(
      dirFd, tmpName.c_str(), O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) {
    close(dirFd);
    return IoStatus::io_error;
  }

  std::size_t writtenTotal = 0;
  bool writeOk = true;
  while (writtenTotal < data.size()) {
    const ssize_t n = writeRetryEintr(fd, data.data() + writtenTotal, data.size() - writtenTotal);
    if (n <= 0) {
      writeOk = false;
      break;
    }
    writtenTotal += static_cast<std::size_t>(n);
  }
  if (writeOk) {
    while (fsync(fd) != 0) {
      if (errno == EINTR) continue;
      writeOk = false;
      break;
    }
  }
  close(fd);

  if (!writeOk || renameat(dirFd, tmpName.c_str(), dirFd, fileName.c_str()) != 0) {
    unlinkat(dirFd, tmpName.c_str(), 0);
    close(dirFd);
    return IoStatus::io_error;
  }
  // 刷盘父目录项，确保断电时原子替换可见。
  while (fsync(dirFd) != 0 && errno == EINTR) {}
  close(dirFd);
  return IoStatus::ok;
#endif
}

}  // namespace ofsl::storage::persistence

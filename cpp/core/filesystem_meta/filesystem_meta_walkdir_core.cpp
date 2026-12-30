// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
// filesystem_meta 有界迭代目录遍历核心（显式有限栈、钳制深度 <= 64 与条目上限、强制不跟随符号链接）。

#include "filesystem_meta_core.h"

#include "../filesystem_io/filesystem_io_core.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

#if !defined(__EMSCRIPTEN__)
#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif
#endif

namespace ofsl::filesystem_meta {

ofsn_status_t generatedCanonicalEncodeWalkDirResult(
    const ofsl::ofstd::ValueStorage<WalkDirEntry>& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

namespace {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

constexpr std::uint32_t kDefaultMaxEntries = 10000U;
constexpr std::uint32_t kHardMaxEntries = 100000U;

struct StackFrame final {
  TextStorage osPath;
  TextStorage normPath;
  TextStorage relPrefix;
  std::uint32_t depth = 0U;
};

[[nodiscard]] bool hasNulByte(const char* data, std::size_t len) noexcept {
  for (std::size_t i = 0; i < len; ++i) {
    if (data[i] == '\0') return true;
  }
  return false;
}

[[nodiscard]] TextStorage normalizeSlashes(const char* data, std::size_t len) {
  TextStorage out;
  out.reserve(len);
  for (std::size_t i = 0; i < len; ++i) {
    out.push_back(data[i] == '\\' ? '/' : data[i]);
  }
  while (out.size() > 1U && out.back() == '/') {
    if (out.size() == 3U && out[1] == ':') break;
    out.pop_back();
  }
  return out;
}

[[nodiscard]] TextStorage joinNormalizedPath(const TextStorage& base, const TextStorage& name) {
  if (base.empty()) return name;
  TextStorage out = base;
  if (out.back() != '/') out.push_back('/');
  out.append(name);
  return out;
}

#if defined(_WIN32) && !defined(__EMSCRIPTEN__)

[[nodiscard]] bool utf8ToWide(const TextStorage& input, ValueStorage<wchar_t>* out) {
  out->clear();
  if (input.empty()) {
    out->push_back(L'\0');
    return true;
  }
  const int needed = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, input.data(), static_cast<int>(input.size()), nullptr, 0);
  if (needed <= 0) return false;
  out->resize(static_cast<std::size_t>(needed) + 1U, L'\0');
  const int written = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, input.data(), static_cast<int>(input.size()), out->data(), needed);
  if (written != needed) return false;
  (*out)[static_cast<std::size_t>(needed)] = L'\0';
  return true;
}

[[nodiscard]] bool wideToUtf8(const wchar_t* input, TextStorage* out) {
  out->clear();
  if (input == nullptr || input[0] == L'\0') return true;
  const int needed = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, input, -1, nullptr, 0, nullptr, nullptr);
  if (needed <= 1) return false;
  out->resize(static_cast<std::size_t>(needed - 1));
  const int written = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, input, -1, out->data(), needed, nullptr, nullptr);
  return written == needed;
}

[[nodiscard]] ofsn_status_t walkNativeWindows(
    const TextStorage& rootDir,
    std::uint32_t maxDepth,
    std::uint32_t maxEntries,
    ValueStorage<WalkDirEntry>* entries) {
  ValueStorage<wchar_t> rootWide;
  if (!utf8ToWide(rootDir, &rootWide)) return OFSN_ERR_INVALID_ARG;

  const DWORD rootAttrs = GetFileAttributesW(rootWide.data());
  if (rootAttrs == INVALID_FILE_ATTRIBUTES) {
    const DWORD err = GetLastError();
    if (err == ERROR_FILE_NOT_FOUND || err == ERROR_PATH_NOT_FOUND) {
      return OFSN_FILESYSTEM_META_ERR_NOT_FOUND;
    }
    if (err == ERROR_ACCESS_DENIED) return OFSN_FILESYSTEM_META_ERR_ACCESS_DENIED;
    return OFSN_FILESYSTEM_META_ERR_IO_FAILED;
  }
  if ((rootAttrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0U) {
    return OFSN_FILESYSTEM_META_ERR_ACCESS_DENIED;
  }
  if ((rootAttrs & FILE_ATTRIBUTE_DIRECTORY) == 0U) {
    return OFSN_ERR_INVALID_ARG;
  }

  ValueStorage<StackFrame> stack;
  stack.push_back(StackFrame{
      rootDir,
      normalizeSlashes(rootDir.data(), rootDir.size()),
      TextStorage(),
      0U});

  while (!stack.empty() && entries->size() < maxEntries) {
    const StackFrame frame = stack.back();
    stack.pop_back();

    TextStorage pattern = frame.osPath;
    if (!pattern.empty() && pattern.back() != '\\' && pattern.back() != '/') {
      pattern.push_back('\\');
    }
    pattern.push_back('*');

    ValueStorage<wchar_t> wPattern;
    if (!utf8ToWide(pattern, &wPattern)) continue;

    WIN32_FIND_DATAW findData{};
    HANDLE findHandle = FindFirstFileExW(
        wPattern.data(),
        FindExInfoBasic,
        &findData,
        FindExSearchNameMatch,
        nullptr,
        FIND_FIRST_EX_LARGE_FETCH);
    if (findHandle == INVALID_HANDLE_VALUE) {
      if (frame.depth == 0U) {
        const DWORD err = GetLastError();
        if (err == ERROR_ACCESS_DENIED) return OFSN_FILESYSTEM_META_ERR_ACCESS_DENIED;
        if (err != ERROR_FILE_NOT_FOUND && err != ERROR_NO_MORE_FILES) {
          return OFSN_FILESYSTEM_META_ERR_IO_FAILED;
        }
      }
      continue;
    }

    ValueStorage<StackFrame> childDirs;
    do {
      if (std::wcscmp(findData.cFileName, L".") == 0 || std::wcscmp(findData.cFileName, L"..") == 0) {
        continue;
      }
      TextStorage nameUtf8;
      if (!wideToUtf8(findData.cFileName, &nameUtf8)) continue;

      const bool isReparse = (findData.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U;
      const bool isDir = (!isReparse) && ((findData.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0U);
      const TextStorage normChild = joinNormalizedPath(frame.normPath, nameUtf8);
      const TextStorage relChild = joinNormalizedPath(frame.relPrefix, nameUtf8);

      WalkDirEntry item{};
      item.path = normChild;
      item.relativePath = relChild;
      item.name = nameUtf8;
      item.depth = frame.depth;
      if (isReparse) {
        // 强制不跟随符号链接/Junction，防环路与目录逃逸。
        item.kind = "symlink";
        item.size = 0U;
      } else if (isDir) {
        item.kind = "directory";
        item.size = 0U;
        if (frame.depth < maxDepth) {
          TextStorage osChild = frame.osPath;
          if (!osChild.empty() && osChild.back() != '\\' && osChild.back() != '/') {
            osChild.push_back('\\');
          }
          osChild.append(nameUtf8);
          childDirs.push_back(StackFrame{osChild, normChild, relChild, frame.depth + 1U});
        }
      } else {
        item.kind = "file";
        item.size = (static_cast<std::uint64_t>(findData.nFileSizeHigh) << 32U)
            | static_cast<std::uint64_t>(findData.nFileSizeLow);
      }
      entries->push_back(std::move(item));
      if (entries->size() >= maxEntries) break;
    } while (FindNextFileW(findHandle, &findData) != 0);

    FindClose(findHandle);
    for (std::size_t i = childDirs.size(); i > 0U; --i) {
      stack.push_back(std::move(childDirs[i - 1U]));
    }
  }
  return OFSN_OK;
}

#elif !defined(__EMSCRIPTEN__)

struct PosixDirFrame final {
  DIR* dir = nullptr;
  TextStorage normPath;
  TextStorage relPrefix;
  std::uint32_t depth = 0U;

  PosixDirFrame(DIR* d, TextStorage norm, TextStorage rel, std::uint32_t dep) noexcept
      : dir(d), normPath(std::move(norm)), relPrefix(std::move(rel)), depth(dep) {}
  PosixDirFrame(const PosixDirFrame&) = delete;
  PosixDirFrame& operator=(const PosixDirFrame&) = delete;
  PosixDirFrame(PosixDirFrame&& other) noexcept
      : dir(other.dir),
        normPath(std::move(other.normPath)),
        relPrefix(std::move(other.relPrefix)),
        depth(other.depth) {
    other.dir = nullptr;
  }
  PosixDirFrame& operator=(PosixDirFrame&& other) noexcept {
    if (this != &other) {
      if (dir != nullptr) ::closedir(dir);
      dir = other.dir;
      other.dir = nullptr;
      normPath = std::move(other.normPath);
      relPrefix = std::move(other.relPrefix);
      depth = other.depth;
    }
    return *this;
  }
  ~PosixDirFrame() noexcept {
    if (dir != nullptr) {
      ::closedir(dir);
      dir = nullptr;
    }
  }
};

[[nodiscard]] ofsn_status_t walkNativePosix(
    const TextStorage& rootDir,
    std::uint32_t maxDepth,
    std::uint32_t maxEntries,
    ValueStorage<WalkDirEntry>* entries) {
  // 直接以 O_DIRECTORY | O_NOFOLLOW 打开根目录，避免 lstat->open 间 TOCTOU；仅失败时用 lstat 区分语义错误码。
  const int rootFd = ::open(rootDir.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (rootFd < 0) {
    const int openErr = errno;
    if (openErr == ENOENT) return OFSN_FILESYSTEM_META_ERR_NOT_FOUND;
    if (openErr == ELOOP || openErr == EACCES || openErr == EPERM) {
      return OFSN_FILESYSTEM_META_ERR_ACCESS_DENIED;
    }
    if (openErr == ENOTDIR) {
      struct stat probe{};
      if (::lstat(rootDir.c_str(), &probe) == 0) {
        if (S_ISLNK(probe.st_mode)) return OFSN_FILESYSTEM_META_ERR_ACCESS_DENIED;
        if (!S_ISDIR(probe.st_mode)) return OFSN_ERR_INVALID_ARG;
      }
      return OFSN_FILESYSTEM_META_ERR_NOT_FOUND;
    }
    return OFSN_FILESYSTEM_META_ERR_IO_FAILED;
  }
  DIR* rootStream = ::fdopendir(rootFd);
  if (rootStream == nullptr) {
    ::close(rootFd);
    return OFSN_FILESYSTEM_META_ERR_IO_FAILED;
  }

  // 显式有界栈保存已打开的 DIR*，所有子目录均经 openat(parentDirFd, ...) 逐级下钻，根除中间目录 symlink TOCTOU。
  ValueStorage<PosixDirFrame> stack;
  stack.push_back(PosixDirFrame(
      rootStream,
      normalizeSlashes(rootDir.data(), rootDir.size()),
      TextStorage(),
      0U));

  while (!stack.empty() && entries->size() < maxEntries) {
    PosixDirFrame& frame = stack.back();
    const int parentDirFd = ::dirfd(frame.dir);
    struct dirent* ent = ::readdir(frame.dir);
    if (ent == nullptr) {
      stack.pop_back();
      continue;
    }
    if (std::strcmp(ent->d_name, ".") == 0 || std::strcmp(ent->d_name, "..") == 0) continue;

    struct stat st{};
    if (::fstatat(parentDirFd, ent->d_name, &st, AT_SYMLINK_NOFOLLOW) != 0) continue;

    TextStorage nameUtf8(ent->d_name);
    const TextStorage normChild = joinNormalizedPath(frame.normPath, nameUtf8);
    const TextStorage relChild = joinNormalizedPath(frame.relPrefix, nameUtf8);
    const std::uint32_t curDepth = frame.depth;

    WalkDirEntry item{};
    item.path = normChild;
    item.relativePath = relChild;
    item.name = nameUtf8;
    item.depth = curDepth;
    bool shouldDescend = false;
    if (S_ISLNK(st.st_mode)) {
      item.kind = "symlink";
      item.size = 0U;
    } else if (S_ISDIR(st.st_mode)) {
      item.kind = "directory";
      item.size = 0U;
      shouldDescend = (curDepth < maxDepth);
    } else if (S_ISREG(st.st_mode)) {
      item.kind = "file";
      item.size = st.st_size > 0 ? static_cast<std::uint64_t>(st.st_size) : 0U;
    } else {
      item.kind = "other";
      item.size = 0U;
    }
    entries->push_back(std::move(item));
    if (entries->size() >= maxEntries) break;

    if (shouldDescend) {
      const int childFd = ::openat(
          parentDirFd, ent->d_name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
      if (childFd >= 0) {
        DIR* childStream = ::fdopendir(childFd);
        if (childStream == nullptr) {
          ::close(childFd);
        } else {
          // 压栈可能触发 stack 重分配，此后不再使用旧 frame 引用。
          stack.push_back(PosixDirFrame(childStream, normChild, relChild, curDepth + 1U));
        }
      }
    }
  }
  return OFSN_OK;
}

#endif

[[nodiscard]] ofsn_status_t walkMemoryCore(
    const TextStorage& rootUri,
    std::uint32_t maxDepth,
    std::uint32_t maxEntries,
    ValueStorage<WalkDirEntry>* entries) {
  std::lock_guard<std::mutex> lock(ofsl::filesystem_io::sharedLegacyCoreMutex());
  auto& core = ofsl::filesystem_io::sharedLegacyCore();
  if (!ofsl::filesystem_io::hasMemoryDirectory(&core, rootUri.data(), rootUri.size())
      && !core.hasAnyFileUnder(rootUri.data(), rootUri.size())) {
    return OFSN_FILESYSTEM_META_ERR_NOT_FOUND;
  }

  ValueStorage<StackFrame> stack;
  stack.push_back(StackFrame{rootUri, rootUri, TextStorage(), 0U});

  while (!stack.empty() && entries->size() < maxEntries) {
    const StackFrame frame = stack.back();
    stack.pop_back();

    const ofsl::filesystem_io::PathRequest req{frame.normPath};
    const auto listed = core.listDirectory(req);
    ValueStorage<StackFrame> childDirs;
    for (const auto& entry : listed) {
      const TextStorage relChild = joinNormalizedPath(frame.relPrefix, entry.name);
      WalkDirEntry item{};
      item.path = entry.uri;
      item.relativePath = relChild;
      item.name = entry.name;
      item.kind = entry.kind;
      item.depth = frame.depth;
      if (entry.kind == "file") {
        const ofsl::filesystem_io::PathRequest statReq{entry.uri};
        const auto st = core.stat(statReq);
        item.size = st.size > 0 ? static_cast<std::uint64_t>(st.size) : 0U;
      } else if (entry.kind == "directory" && frame.depth < maxDepth) {
        childDirs.push_back(StackFrame{entry.uri, entry.uri, relChild, frame.depth + 1U});
      }
      entries->push_back(std::move(item));
      if (entries->size() >= maxEntries) break;
    }
    for (std::size_t i = childDirs.size(); i > 0U; --i) {
      stack.push_back(std::move(childDirs[i - 1U]));
    }
  }
  return OFSN_OK;
}

}  // namespace

ofsn_status_t walkDir(
    const ofsn_context_t* context,
    const char* root_dir,
    std::uint64_t root_dir_len,
    std::uint32_t max_depth,
    std::uint32_t max_entries,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  (void)context;
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  if (root_dir == nullptr && root_dir_len != 0U) return OFSN_ERR_NULL_PTR;
  if (root_dir_len == 0U || root_dir_len > OFSN_LIMIT_MANAGED_URI_MAX_BYTES_HARD_MAX) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (hasNulByte(root_dir, static_cast<std::size_t>(root_dir_len))) {
    return OFSN_ERR_INVALID_ARG;
  }

  constexpr auto kHardDepth = static_cast<std::uint32_t>(OFSN_LIMIT_PATH_DEPTH_MAX_HARD_MAX);
  const std::uint32_t effectiveMaxDepth = (max_depth > kHardDepth) ? kHardDepth : max_depth;
  const std::uint32_t effectiveMaxEntries = (max_entries == 0U)
      ? kDefaultMaxEntries
      : ((max_entries > kHardMaxEntries) ? kHardMaxEntries : max_entries);

  ofsn_status_t status = OFSN_ERR_INTERNAL;
  const ofsn_status_t excStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage rootPath(root_dir, static_cast<std::size_t>(root_dir_len));
    ValueStorage<WalkDirEntry> entries;

    const bool isMemoryUri = rootPath.size() >= 9U && std::memcmp(rootPath.data(), "memory://", 9U) == 0;
#if defined(__EMSCRIPTEN__)
    if (isMemoryUri) {
      status = walkMemoryCore(rootPath, effectiveMaxDepth, effectiveMaxEntries, &entries);
    } else {
      status = OFSN_ERR_NOT_SUPPORTED;
    }
#elif defined(_WIN32)
    if (isMemoryUri) {
      status = walkMemoryCore(rootPath, effectiveMaxDepth, effectiveMaxEntries, &entries);
    } else {
      status = walkNativeWindows(rootPath, effectiveMaxDepth, effectiveMaxEntries, &entries);
    }
#else
    if (isMemoryUri) {
      status = walkMemoryCore(rootPath, effectiveMaxDepth, effectiveMaxEntries, &entries);
    } else {
      status = walkNativePosix(rootPath, effectiveMaxDepth, effectiveMaxEntries, &entries);
    }
#endif
    if (status != OFSN_OK) return;

    std::sort(entries.begin(), entries.end(), [](const WalkDirEntry& a, const WalkDirEntry& b) {
      return a.relativePath < b.relativePath;
    });
    status = generatedCanonicalEncodeWalkDirResult(entries, out_buf, out_cap, out_len);
  });
  return excStatus == OFSN_OK ? status : excStatus;
}

}  // namespace ofsl::filesystem_meta

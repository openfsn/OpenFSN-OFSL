#ifndef OFSL_FILESYSTEM_META_CORE_H
#define OFSL_FILESYSTEM_META_CORE_H

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// 文件系统元数据、目录枚举与符号链接查询核心接口声明。

#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_filesystem_meta.h"

#include <cstdint>
#include <string>

namespace ofsl::filesystem_meta {

struct PathRequest final {
  std::string uri;
};

struct SyncPathRequest final {
  ofsl::ofstd::TextStorage uri;
};

struct FileStat final {
  std::string uri;
  std::string kind;
  std::int64_t size = 0;
};

struct DirectoryEntry final {
  std::string uri;
  std::string name;
  std::string kind;
};

struct ChmodRequest final {
  std::uint32_t mode = 0;
  ofsl::ofstd::TextStorage uri;
};

struct UtimesRequest final {
  std::int64_t atimeMs = 0;
  std::int64_t mtimeMs = 0;
  ofsl::ofstd::TextStorage uri;
};

struct StatExRequest final {
  ofsl::ofstd::TextStorage uri;
  bool followSymlinks = false;
};

struct ExtendedMetadata final {
  std::uint64_t dev = 0;
  std::uint64_t ino = 0;
  std::uint64_t nlink = 0;
  std::uint32_t uid = 0;
  std::uint32_t gid = 0;
  std::uint32_t mode = 0;
  std::uint64_t size = 0;
  bool isDirectory = false;
  bool isSymlink = false;
  std::int64_t atimeMs = 0;
  std::int64_t mtimeMs = 0;
  std::int64_t ctimeMs = 0;
  std::int64_t birthtimeMs = 0;
};

struct FilesystemStats final {
  std::uint64_t totalBytes = 0;
  std::uint64_t freeBytes = 0;
  std::uint64_t availableBytes = 0;
  std::uint64_t blockSize = 0;
};

ofsn_status_t syncExists(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request, std::int32_t* output) noexcept;

ofsn_status_t lstat(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t readlink(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t realpath(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t chmod(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const ChmodRequest& request) noexcept;

ofsn_status_t utimes(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const UtimesRequest& request) noexcept;

ofsn_status_t fileStatEx(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const StatExRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t statfs(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

struct WalkDirEntry final {
  ofsl::ofstd::TextStorage path;
  ofsl::ofstd::TextStorage relativePath;
  ofsl::ofstd::TextStorage name;
  ofsl::ofstd::TextStorage kind;
  std::uint32_t depth = 0U;
  std::uint64_t size = 0U;
};

ofsn_status_t walkDir(
    const ofsn_context_t* context,
    const char* root_dir,
    std::uint64_t root_dir_len,
    std::uint32_t max_depth,
    std::uint32_t max_entries,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::filesystem_meta

#endif /* OFSL_FILESYSTEM_META_CORE_H */

// @aiep ofsl-runtime-authorization-system-development-plan#feature/host
#pragma once
#include "../../runtime/ofsn_status.h"
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::pal::filesystem {
struct RootConfig final {
  std::string rootId, resourceDomain, uriRoot, nativePath;
  std::string persistentNamespace{};
};
// 文件对象不复制root配置；共享root由authority预算持有，此处封顶每个新增文件对象。
inline constexpr uint64_t maximumFilePayloadBytes = 4096;

// 仅供原Runtime ticket的commit回调使用；此层不签发权限或维护资源活性表。
class File {
public:
  virtual ~File() = default;
  // 显式关闭消费底层句柄；错误也不得重试可能已经关闭的系统资源。
  virtual ofsn_status_t close() noexcept = 0;
  virtual ofsn_status_t size(uint64_t* byteLength) noexcept = 0;
  virtual ofsn_status_t read(uint8_t* bytes, uint64_t length, std::optional<uint64_t> position,
      uint64_t* count) noexcept = 0;
  virtual ofsn_status_t write(const uint8_t* bytes, uint64_t length, std::optional<uint64_t> position,
      uint64_t* count) noexcept = 0;
  // 按绝对偏移完成完整范围读写并关闭句柄；Native 可在 PAL 内选择平台 I/O，Web 复用 transfer。
  virtual ofsn_status_t readRange(uint64_t offset, bool hasLength, uint64_t requestedLength,
      uint8_t* output, uint64_t capacity, uint64_t* outputLength) noexcept;
  virtual ofsn_status_t writeRange(uint64_t offset, const uint8_t* data,
      uint64_t dataLength, uint64_t* outputWritten) noexcept;
  virtual ofsn_status_t sync() noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t truncateTo(uint64_t length) noexcept {
    (void)length;
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t statEx(struct ExtendedMetadata* result) noexcept {
    (void)result;
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t lock(bool exclusive, bool nonBlocking) noexcept {
    (void)exclusive;
    (void)nonBlocking;
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t unlock() noexcept { return OFSN_ERR_NOT_SUPPORTED; }
};
struct ExtendedMetadata final {
  uint64_t dev = 0;
  uint64_t ino = 0;
  uint64_t nlink = 0;
  uint32_t uid = 0;
  uint32_t gid = 0;
  uint32_t mode = 0;
  uint64_t size = 0;
  bool isDirectory = false;
  bool isSymlink = false;
  int64_t atimeMs = 0;
  int64_t mtimeMs = 0;
  int64_t ctimeMs = 0;
  int64_t birthtimeMs = 0;
};
struct FilesystemStats final {
  uint64_t totalBytes = 0;
  uint64_t freeBytes = 0;
  uint64_t availableBytes = 0;
  uint64_t blockSize = 0;
};
struct Metadata final {
  bool exists = false;
  uint64_t byteLength = 0;
  bool directory = false;
  bool symlink = false;
};
struct WatchEvent final {
  std::string kind;
  std::string path;
  int64_t timestampMs = 0;
};
struct WatchBatch final {
  std::vector<WatchEvent> events;
  uint64_t droppedCount = 0;
  bool overflowed = false;
};
class Watcher {
public:
  virtual ~Watcher() = default;
  virtual ofsn_status_t poll(WatchBatch* result) noexcept = 0;
  virtual ofsn_status_t next(uint32_t timeoutMs, WatchBatch* result) noexcept = 0;
  virtual ofsn_status_t consume(const WatchBatch& batch) noexcept = 0;
  virtual ofsn_status_t close() noexcept = 0;
  virtual void closeAsync() noexcept { (void)close(); }
};
class PreparedMetadata {
public:
  virtual ~PreparedMetadata() = default;
  virtual ofsn_status_t commit(Metadata* result) noexcept = 0;
};
class PreparedOpen {
public:
  virtual ~PreparedOpen() = default;
  virtual ofsn_status_t commit(std::unique_ptr<File>* result) noexcept = 0;
};
class PreparedCreateDirectory {
public:
  virtual ~PreparedCreateDirectory() = default;
  virtual ofsn_status_t commit() noexcept = 0;
};
class Root {
public:
  virtual ~Root() = default;
  virtual ofsn_status_t prepare(std::string_view relative, bool writable,
      std::unique_ptr<PreparedOpen>* result) noexcept = 0;
  virtual ofsn_status_t prepare(std::string_view relative, bool writable, bool truncate,
      std::unique_ptr<PreparedOpen>* result) noexcept {
    return truncate ? prepare(relative, writable, result) : OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t prepareMetadata(std::string_view relative,
      std::unique_ptr<PreparedMetadata>* result) noexcept = 0;
  virtual ofsn_status_t prepareCreateDirectory(std::string_view relative, bool recursive,
      std::unique_ptr<PreparedCreateDirectory>* result) noexcept = 0;
  // Plan 0006 managed_r1 能力；不支持的平台 fail-closed 返回 OFSN_ERR_NOT_SUPPORTED。
  virtual ofsn_status_t rmRecursive(std::string_view) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t mkdtemp(std::string_view, std::string*) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t lstat(std::string_view, Metadata*) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t symlink(std::string_view, std::string_view, std::optional<bool>) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t readlink(std::string_view, std::string*) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t realpath(std::string_view, std::string*) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t chmod(std::string_view, uint32_t) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t utimes(std::string_view, int64_t, int64_t) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t watchOpen(std::string_view, bool, std::shared_ptr<Watcher>*) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  // v2.19 私有 ACL 与进阶文件句柄能力；不支持的平台 fail-closed 返回 OFSN_ERR_NOT_SUPPORTED。
  virtual ofsn_status_t prepareExclusive(std::string_view, bool,
      std::unique_ptr<PreparedOpen>*) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t statEx(std::string_view, bool, ExtendedMetadata*) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t hardLink(std::string_view, std::string_view) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t fsyncDir(std::string_view) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t statfs(std::string_view, FilesystemStats*) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t writeAtomic(std::string_view, const uint8_t*, uint64_t, bool) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t cpRecursive(std::string_view, std::string_view, bool) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  virtual ofsn_status_t mkstemp(std::string_view, std::string*,
      std::unique_ptr<File>*) noexcept { return OFSN_ERR_NOT_SUPPORTED; }
  virtual ofsn_status_t verifyPrivateAccess(std::string_view) noexcept {
    return OFSN_ERR_NOT_SUPPORTED;
  }
};
class Provider final {
public:
  ofsn_status_t prepareOpen(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, bool writable, std::unique_ptr<PreparedOpen>* result) const noexcept;
  ofsn_status_t prepareOpen(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, bool writable, bool truncate, std::unique_ptr<PreparedOpen>* result) const noexcept;
  ofsn_status_t prepareMetadata(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, std::unique_ptr<PreparedMetadata>* result) const noexcept;
  ofsn_status_t prepareCreateDirectory(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, bool recursive, std::unique_ptr<PreparedCreateDirectory>* result) const noexcept;
  ofsn_status_t rmRecursive(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri) const noexcept;
  ofsn_status_t mkdtemp(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, std::string* result) const noexcept;
  ofsn_status_t lstat(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, Metadata* result) const noexcept;
  ofsn_status_t symlink(std::string_view resourceDomain, std::string_view rootId,
      std::string_view linkUri, std::string_view targetUri, std::optional<bool> isDirectory) const noexcept;
  ofsn_status_t readlink(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, std::string* result) const noexcept;
  ofsn_status_t realpath(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, std::string* result) const noexcept;
  ofsn_status_t chmod(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, uint32_t mode) const noexcept;
  ofsn_status_t utimes(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, int64_t atimeMs, int64_t mtimeMs) const noexcept;
  ofsn_status_t watchOpen(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, bool recursive, std::shared_ptr<Watcher>* result) const noexcept;
  ofsn_status_t prepareExclusive(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, bool privateAcl, std::unique_ptr<PreparedOpen>* result) const noexcept;
  ofsn_status_t statEx(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, bool followSymlinks, ExtendedMetadata* result) const noexcept;
  ofsn_status_t hardLink(std::string_view resourceDomain, std::string_view rootId,
      std::string_view existingUri, std::string_view newUri) const noexcept;
  ofsn_status_t fsyncDir(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri) const noexcept;
  ofsn_status_t statfs(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, FilesystemStats* result) const noexcept;
  ofsn_status_t writeAtomic(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, const uint8_t* data, uint64_t length, bool privateAcl) const noexcept;
  ofsn_status_t cpRecursive(std::string_view resourceDomain, std::string_view rootId,
      std::string_view sourceUri, std::string_view targetUri, bool overwrite) const noexcept;
  ofsn_status_t mkstemp(std::string_view resourceDomain, std::string_view rootId,
      std::string_view prefixUri, std::string* outUri, std::unique_ptr<File>* outFile) const noexcept;
  ofsn_status_t verifyPrivateAccess(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri) const noexcept;
private:
  struct Entry { RootConfig config; std::shared_ptr<Root> root; };
  const Entry* findEntry(std::string_view resourceDomain, std::string_view rootId,
      std::string_view uri, std::string_view* relative, bool allowRoot = false) const noexcept;
  std::vector<Entry> roots_;
  friend ofsn_status_t prepareProvider(std::string_view, const std::vector<RootConfig>&,
      std::shared_ptr<Provider>*) noexcept;
};
bool validUri(std::string_view uri) noexcept;
bool allowsAccess(std::string_view uri, bool writable) noexcept;
enum class ErrorCategory {
  Ok,
  NotFound,
  AlreadyExists,
  IsDirectory,
  NotDirectory,
  AccessDenied,
  Busy,
  Io,
  Other
};
ErrorCategory classifyFilesystemStatus(ofsn_status_t status) noexcept;
ofsn_status_t validateTransfer(uint64_t length, std::optional<uint64_t> position) noexcept;
ofsn_status_t prepareProvider(std::string_view providerId, const std::vector<RootConfig>& roots,
    std::shared_ptr<Provider>* result) noexcept;
ofsn_status_t validatePlatformRoot(const RootConfig& config) noexcept;
ofsn_status_t validatePlatformRoot(std::string_view providerId, const RootConfig& config) noexcept;
ofsn_status_t preparePlatformRoot(const RootConfig& config, std::shared_ptr<Root>* result) noexcept;
ofsn_status_t preparePlatformRoot(std::string_view providerId, const RootConfig& config,
    std::shared_ptr<Root>* result) noexcept;
// Legacy osfile://provider-smoke 受控根打开：复用平台 PAL 句柄链与防重解析点/symlink 校验。
ofsn_status_t openControlledLegacyRootFile(std::string_view relativePath, bool writable, bool truncate,
    std::unique_ptr<File>* result) noexcept;
}

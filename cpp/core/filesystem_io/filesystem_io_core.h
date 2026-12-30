#ifndef OFSL_FILESYSTEM_IO_CORE_H
#define OFSL_FILESYSTEM_IO_CORE_H

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext

#include <atomic>
#include <cstdint>
#include <map>
#include <mutex>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>
#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_filesystem_io.h"

namespace ofsl::filesystem_io {

void validateFilesystemUri(std::string_view uri);

struct OpenFileRequest final {
  std::string uri;
};

struct PathRequest final {
  std::string uri;
};

struct SyncPathRequest final {
  std::string uri;
};

struct SyncOpenRequest final {
  std::string uri;
  std::string mode;
};

struct ReadFileOptions final {
  std::string encoding;
};

struct ReadFileRequest final {
  std::string uri;
  ReadFileOptions options;
};

struct WriteFileRequest final {
  std::string uri;
  std::vector<std::uint8_t> content;
};

struct CopyRequest final {
  std::string sourceUri;
  std::string targetUri;
  bool overwrite = false;
};

struct MoveOptions final {
  bool allowNonAtomic = false;
};

struct MoveRequest final {
  std::string sourceUri;
  std::string targetUri;
  MoveOptions options;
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

struct CreateDirectoryRequest final {
  decltype(PathRequest::uri) uri;
  bool recursive = false;
};

struct SymlinkRequest final {
  ofsl::ofstd::TextStorage targetUri;
  ofsl::ofstd::TextStorage linkUri;
  ofsl::ofstd::Optional<bool> isDirectory;
};

struct HardLinkRequest final {
  ofsl::ofstd::TextStorage existingUri;
  ofsl::ofstd::TextStorage newUri;
};

struct TruncateFileRequest final {
  ofsl::ofstd::TextStorage uri;
  std::uint64_t length = 0;
};

struct CopyRecursiveRequest final {
  ofsl::ofstd::TextStorage sourceUri;
  ofsl::ofstd::TextStorage targetUri;
  bool overwrite = false;
};

struct WriteAtomicRequest final {
  ofsl::ofstd::TextStorage uri;
  bool privateAcl = false;
};

// 仅在受控测试与 Legacy 内存 URI 入口中使用的异常类型。
class NotFound final : public std::runtime_error {
public:
  NotFound() : std::runtime_error("not found") {}
};

class AlreadyExists final : public std::runtime_error {
public:
  AlreadyExists() : std::runtime_error("already exists") {}
};

class FilesystemCore final {
public:
  ~FilesystemCore() noexcept;
  std::uint64_t open(const OpenFileRequest& request);
  std::vector<std::uint8_t> read(std::uint64_t handle, std::int64_t length);
  void close(std::uint64_t handle);
  std::vector<std::uint8_t> readFile(const ReadFileRequest& request);
  std::vector<std::uint8_t> writeFile(const WriteFileRequest& request);
  bool exists(const PathRequest& request);
  FileStat stat(const PathRequest& request);
  std::vector<DirectoryEntry> listDirectory(const PathRequest& request);
  std::vector<std::uint8_t> remove(const PathRequest& request);
  std::vector<std::uint8_t> copy(const CopyRequest& request);
  std::vector<std::uint8_t> move(const MoveRequest& request);
  int createDirectory(const CreateDirectoryRequest& request) noexcept;
  bool hasFileAt(const char* uri, std::size_t len) const noexcept;
  bool hasAnyFileUnder(const char* prefix, std::size_t len) const noexcept;
  int readMemoryRange(
      const char* uri, std::size_t uriLen,
      std::uint64_t offset, bool hasLength, std::uint64_t requestedLength,
      std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outLength) noexcept;
  int writeMemoryRange(
      const char* uri, std::size_t uriLen,
      std::uint64_t offset, bool truncate,
      const std::uint8_t* data, std::uint64_t dataLen, std::uint64_t* outWritten) noexcept;

private:
  std::map<std::string, std::vector<std::uint8_t>> files_;
  static std::atomic<std::uint32_t> next_instance_id_;
  const std::uint32_t instance_id_ = next_instance_id_.fetch_add(1);
  std::uint64_t next_handle_id_ = 1;
  std::map<std::uint64_t, std::string> open_handles_;
};

bool hasMemoryDirectory(const FilesystemCore* core, const char* uri, std::size_t len) noexcept;
bool eraseEmptyMemoryDirectory(const FilesystemCore* core, const char* uri, std::size_t len) noexcept;
void forEachMemoryChildDirectory(
    const FilesystemCore* core, const char* parentUri, std::size_t parentLen,
    void (*visitor)(void* ctx, const char* childUri, std::size_t childUriLen, const char* name, std::size_t nameLen),
    void* ctx);

FilesystemCore& sharedLegacyCore() noexcept;
std::mutex& sharedLegacyCoreMutex() noexcept;
ofsn_status_t cleanupLegacyHandles() noexcept;
ofsn_status_t cleanupManagedSyncFiles() noexcept;

ofsn_status_t ownerCleanup() noexcept;

ofsn_status_t rmRecursive(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request) noexcept;
ofsn_status_t mkdtemp(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t symlink(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SymlinkRequest& request) noexcept;
ofsn_status_t fsyncFile(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request) noexcept;
ofsn_status_t fsyncDir(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request) noexcept;
ofsn_status_t hardLink(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const HardLinkRequest& request) noexcept;
ofsn_status_t ftruncateFile(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const TruncateFileRequest& request) noexcept;
ofsn_status_t cpRecursive(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const CopyRecursiveRequest& request) noexcept;
ofsn_status_t writeAtomic(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const WriteAtomicRequest& request,
    const std::uint8_t* data, std::uint64_t data_len) noexcept;

// RFC-0054 有界文件流打开选项。
struct FileStreamOptions final {
  ofsl::ofstd::TextStorage uri;
  ofsl::ofstd::TextStorage mode;
  std::uint64_t maxBufferedBytes = 0U;
  std::uint32_t chunkBytes = 0U;
  ofsl::ofstd::Optional<std::uint64_t> cancelId;
};

ofsn_status_t fileStreamOpen(const ofsn_context_t* context,
    const std::uint8_t* options, std::uint64_t options_len,
    ofsn_file_stream_t** out_handle) noexcept;
ofsn_status_t fileStreamRead(const ofsn_context_t* context,
    ofsn_file_stream_t* stream, std::uint64_t max_bytes,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t fileStreamWrite(const ofsn_context_t* context,
    ofsn_file_stream_t* stream, const std::uint8_t* data, std::uint64_t data_len,
    std::uint64_t* out_value) noexcept;
ofsn_status_t fileStreamClose(ofsn_file_stream_t* stream) noexcept;
ofsn_status_t cleanupFileStreams() noexcept;

}  // namespace ofsl::filesystem_io

#endif /* OFSL_FILESYSTEM_IO_CORE_H */

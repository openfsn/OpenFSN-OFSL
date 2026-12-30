#ifndef OFSL_FILESYSTEM_LOCK_CORE_H
#define OFSL_FILESYSTEM_LOCK_CORE_H

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// 文件系统受管文件锁与句柄同步原语核心接口声明。

#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_filesystem_lock.h"

#include <cstdint>

namespace ofsl::filesystem_lock {

struct LockOpenRequest final {
  ofsl::ofstd::TextStorage uri;
  bool writable = false;
  bool exclusive = false;
  bool nonBlocking = false;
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

ofsn_status_t ownerCleanup() noexcept;

ofsn_status_t openLockHandle(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const LockOpenRequest& request,
    ofsn_lock_handle_t** out_handle) noexcept;

ofsn_status_t handleFstat(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_lock_handle_t* handle,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t handleFsync(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_lock_handle_t* handle) noexcept;

ofsn_status_t handleFtruncate(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_lock_handle_t* handle, std::uint64_t length) noexcept;

ofsn_status_t unlockAndClose(ofsn_lock_handle_t* handle) noexcept;

}  // namespace ofsl::filesystem_lock

#endif /* OFSL_FILESYSTEM_LOCK_CORE_H */

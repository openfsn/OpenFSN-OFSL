#ifndef OFSL_FILESYSTEM_WATCH_CORE_H
#define OFSL_FILESYSTEM_WATCH_CORE_H

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// 文件系统目录变更监听核心接口声明。

#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_filesystem_watch.h"

#include <cstdint>

namespace ofsl::filesystem_watch {

struct WatchOpenRequest final {
  bool recursive = false;
  ofsl::ofstd::TextStorage uri;
};

struct WatchEvent final {
  ofsl::ofstd::TextStorage kind;
  ofsl::ofstd::TextStorage path;
  std::int64_t timestampMs = 0;
};

struct WatchBatch final {
  ofsl::ofstd::ValueStorage<WatchEvent> events;
  std::uint32_t droppedCount = 0;
  bool overflowed = false;
};

ofsn_status_t ownerCleanup() noexcept;

ofsn_status_t watchOpen(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const WatchOpenRequest& request,
    ofsn_watch_t** out_handle) noexcept;

ofsn_status_t watchPoll(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_watch_t* handle,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t watchNext(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, ofsn_watch_t* handle, std::uint32_t timeout_ms,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t watchClose(ofsn_watch_t* handle) noexcept;

}  // namespace ofsl::filesystem_watch

#endif /* OFSL_FILESYSTEM_WATCH_CORE_H */

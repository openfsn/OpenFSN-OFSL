// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
#pragma once
#include "filesystem_io_core.h"
#include "../../c_api/ofsn_filesystem_io.h"
#include <optional>

// JSON 只在生成 marshalling 解码；本边界接收同一 owned 请求和明确的可空位置。
namespace ofsl::filesystem_io {
ofsn_status_t syncRead(const ofsn_context_t*, const uint8_t*, uint64_t, const SyncPathRequest&, uint8_t*, uint64_t, uint64_t*) noexcept;
ofsn_status_t syncWrite(const ofsn_context_t*, const uint8_t*, uint64_t, const SyncPathRequest&, const uint8_t*, uint64_t, uint64_t*) noexcept;
ofsn_status_t syncOpen(const ofsn_context_t*, const uint8_t*, uint64_t, const SyncOpenRequest&, uint8_t*, uint64_t, uint64_t*, ofsn_file_t**) noexcept;
ofsn_status_t handleRead(const ofsn_context_t*, const uint8_t*, uint64_t, ofsn_file_t*, const uint8_t*, uint64_t,
    uint64_t, uint64_t, uint64_t, std::optional<uint64_t>, uint8_t*, uint64_t, uint64_t*) noexcept;
ofsn_status_t handleWrite(const ofsn_context_t*, const uint8_t*, uint64_t, ofsn_file_t*, const uint8_t*, uint64_t,
    const uint8_t*, uint64_t, uint64_t, uint64_t, uint64_t, std::optional<uint64_t>, uint64_t*) noexcept;
ofsn_status_t handleClose(const ofsn_context_t*, const uint8_t*, uint64_t, ofsn_file_t*, const uint8_t*, uint64_t) noexcept;
ofsn_status_t syncCreateDirectory(const ofsn_context_t*, const uint8_t*, uint64_t, const CreateDirectoryRequest&) noexcept;
}  // namespace ofsl::filesystem_io

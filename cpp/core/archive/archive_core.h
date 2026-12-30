// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive 模块公开契约值类型与 C++ Core 锚点入口声明（零新增三方库、零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_CORE_H_

#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_archive.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::archive {

// 归档条目元信息值类型（供生成 Canonical 适配器与 Core 共享）。
struct ArchiveEntryInfo final {
  ofsl::ofstd::TextStorage path;
  std::uint64_t size = 0ULL;
  std::uint64_t compressedSize = 0ULL;
  std::int64_t modifiedUnixSec = 0LL;
  bool isDirectory = false;
  std::uint32_t crc32 = 0U;
};

// 纯内存归档条目值类型（载荷以标准 Base64 表示）。
struct ArchiveMemoryEntry final {
  ofsl::ofstd::TextStorage path;
  ofsl::ofstd::TextStorage dataBase64;
  std::int64_t modifiedUnixSec = 0LL;
  bool isDirectory = false;
};

// 归档解包安全预算与防膨胀炸弹限制选项值类型。
struct ArchiveLimitsOptions final {
  std::uint64_t maxEntryBytes = 0ULL;
  std::uint64_t maxTotalBytes = 0ULL;
  std::uint32_t maxEntries = 0U;
  std::uint32_t maxInflationRatio = 0U;
};

// 归档解压、打包或流式完成汇总结果值类型。
struct ArchiveExtractResult final {
  std::uint32_t entryCount = 0U;
  std::uint64_t totalBytes = 0ULL;
  ofsl::ofstd::TextStorage entriesJson;
};

ofsn_status_t listMemory(
    const std::uint8_t* archive_bytes,
    std::uint64_t archive_bytes_len,
    ofsn_archive_archive_format_t format,
    const std::uint8_t* limits,
    std::uint64_t limits_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t extractMemory(
    const std::uint8_t* archive_bytes,
    std::uint64_t archive_bytes_len,
    ofsn_archive_archive_format_t format,
    const std::uint8_t* limits,
    std::uint64_t limits_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t createMemory(
    const std::uint8_t* entries,
    std::uint64_t entries_len,
    ofsn_archive_archive_format_t format,
    std::int32_t level,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t extractToDirectory(
    const ofsn_context_t* context,
    const char* archive_path,
    std::uint64_t archive_path_len,
    const char* destination_dir,
    std::uint64_t destination_dir_len,
    ofsn_archive_archive_format_t format,
    const std::uint8_t* limits,
    std::uint64_t limits_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t createFromDirectory(
    const ofsn_context_t* context,
    const char* source_dir,
    std::uint64_t source_dir_len,
    const char* archive_path,
    std::uint64_t archive_path_len,
    ofsn_archive_archive_format_t format,
    std::int32_t level,
    const std::uint8_t* limits,
    std::uint64_t limits_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t streamOpen(
    ofsn_archive_archive_format_t format,
    std::uint64_t max_buffered_bytes,
    const std::uint8_t* limits,
    std::uint64_t limits_len,
    ofsn_archive_stream_t** out_handle) noexcept;

ofsn_status_t streamPush(
    ofsn_archive_stream_t* stream,
    const std::uint8_t* chunk,
    std::uint64_t chunk_len,
    std::uint64_t* out_value) noexcept;

ofsn_status_t streamPull(
    ofsn_archive_stream_t* stream,
    std::uint64_t max_chunk_bytes,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t streamFinish(
    ofsn_archive_stream_t* stream,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t streamClose(ofsn_archive_stream_t* stream) noexcept;

ofsn_status_t streamOwnerCleanup() noexcept;

ofsn_status_t archiveStreamBindCancel(
    ofsn_archive_stream_t* stream,
    std::uint64_t cancel_id) noexcept;

ofsn_status_t archiveStreamCancel(
    ofsn_archive_stream_t* stream,
    const std::uint8_t* cancel_id,
    std::uint64_t cancel_id_len) noexcept;

}  // namespace ofsl::archive

#endif  // OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_CORE_H_

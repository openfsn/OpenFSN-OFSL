// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_FILESYSTEM_MMAP_FILESYSTEM_MMAP_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FILESYSTEM_MMAP_FILESYSTEM_MMAP_CORE_H_

// filesystem_mmap 只读常规文件内存映射核心声明（Native 5 端支持，WASM 返回 OFSN_ERR_NOT_SUPPORTED）。

#include "../../c_api/ofsn_filesystem_mmap.h"

#include <cstdint>

namespace ofsl::filesystem_mmap {

ofsn_status_t mmapOpenReadOnly(
    const ofsn_context_t* context,
    const char* path,
    std::uint64_t path_len,
    std::uint64_t max_bytes,
    ofsn_filesystem_mmap_t** out_handle) noexcept;

ofsn_status_t mmapByteLength(
    const ofsn_context_t* context,
    ofsn_filesystem_mmap_t* mapping,
    std::uint64_t* out_value) noexcept;

ofsn_status_t mmapReadSlice(
    const ofsn_context_t* context,
    ofsn_filesystem_mmap_t* mapping,
    std::uint64_t offset,
    std::uint64_t length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t mmapClose(ofsn_filesystem_mmap_t* mapping) noexcept;

ofsn_status_t mmapOwnerCleanup() noexcept;

}  // namespace ofsl::filesystem_mmap

#endif  // OPENFSN_OFSL_CPP_CORE_FILESYSTEM_MMAP_FILESYSTEM_MMAP_CORE_H_

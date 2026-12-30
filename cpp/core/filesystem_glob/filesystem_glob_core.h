// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_FILESYSTEM_GLOB_FILESYSTEM_GLOB_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FILESYSTEM_GLOB_FILESYSTEM_GLOB_CORE_H_

// filesystem_glob 多项式有界非回溯 Glob 匹配、过滤与安全目录扫描核心声明。

#include "../../c_api/ofsn_filesystem_glob.h"
#include "../ofstd/ofstd_storage.h"

#include <cstdint>

namespace ofsl::filesystem_glob {

ofsn_status_t globMatch(
    const char* pattern,
    std::uint64_t pattern_len,
    const char* path_text,
    std::uint64_t path_text_len,
    std::int32_t case_sensitive,
    std::int32_t* out_value) noexcept;

ofsn_status_t globFilter(
    const char* pattern,
    std::uint64_t pattern_len,
    const std::uint8_t* candidates,
    std::uint64_t candidates_len,
    std::int32_t case_sensitive,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t globScan(
    const ofsn_context_t* context,
    const char* base_dir,
    std::uint64_t base_dir_len,
    const char* pattern,
    std::uint64_t pattern_len,
    std::uint32_t max_depth,
    std::uint32_t max_entries,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::filesystem_glob

#endif  // OPENFSN_OFSL_CPP_CORE_FILESYSTEM_GLOB_FILESYSTEM_GLOB_CORE_H_

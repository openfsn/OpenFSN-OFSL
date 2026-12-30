// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// json 模块 C++ Core 头文件：RFC 8259 校验/规范化/格式化、RFC 6901 Pointer 与 RFC 6902 Patch。
#ifndef OPENFSN_OFSL_CPP_CORE_JSON_JSON_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_JSON_JSON_CORE_H_

#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::json {

ofsn_status_t jsonValidate(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint32_t maxDepth, std::uint64_t maxNodes, std::uint64_t maxBytes,
    std::int32_t* output) noexcept;

ofsn_status_t jsonCanonicalize(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint32_t maxDepth, std::uint64_t maxNodes, std::uint64_t maxBytes,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t jsonFormat(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t indentSpaces,
    std::uint32_t maxDepth, std::uint64_t maxNodes, std::uint64_t maxBytes,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t jsonPointerGet(
    const std::uint8_t* document, std::uint64_t document_len,
    const char* pointer, std::uint64_t pointer_len,
    std::uint32_t max_depth, std::uint64_t max_nodes, std::uint64_t max_bytes,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t jsonPointerExists(
    const std::uint8_t* document, std::uint64_t document_len,
    const char* pointer, std::uint64_t pointer_len,
    std::uint32_t max_depth, std::uint64_t max_nodes, std::uint64_t max_bytes,
    std::int32_t* out_value) noexcept;

ofsn_status_t jsonPatchApply(
    const std::uint8_t* document, std::uint64_t document_len,
    const std::uint8_t* patch, std::uint64_t patch_len,
    std::uint32_t max_depth, std::uint64_t max_nodes, std::uint64_t max_bytes,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

}  // namespace ofsl::json

#endif

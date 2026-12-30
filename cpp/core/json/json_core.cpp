// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// WHY：json 模块 RFC 8259 校验、规范化与格式化唯一核心实现（Native 与 WASM 双轨共用）。
#include "json_core.h"
#include "collections_json.hpp"
#include "../../runtime/ofsn_exception_status.h"

#include <cstring>
#include <exception>
#include <vector>

namespace ofsl::json {
namespace {

ofsn_status_t writeJsonBytes(const std::vector<std::uint8_t>& bytes,
                             std::uint8_t* output,
                             std::uint64_t capacity,
                             std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0) return OFSN_ERR_NULL_PTR;
  *requiredLength = static_cast<std::uint64_t>(bytes.size());
  if (output == nullptr && capacity == 0) return OFSN_OK;
  if (capacity < bytes.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!bytes.empty()) std::memcpy(output, bytes.data(), bytes.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t jsonValidate(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint32_t maxDepth, std::uint64_t maxNodes, std::uint64_t maxBytes,
    std::int32_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0) return OFSN_ERR_NULL_PTR;
  try {
    *output = json_detail::validateRfc8259JsonView(
        input, inputLength, maxDepth, maxNodes, maxBytes) ? 1 : 0;
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t jsonCanonicalize(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint32_t maxDepth, std::uint64_t maxNodes, std::uint64_t maxBytes,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0) return OFSN_ERR_NULL_PTR;
  try {
    const auto formatted = json_detail::formatRfc8259JsonView<std::vector<std::uint8_t>>(
        input, inputLength, 0, maxDepth, maxNodes, maxBytes);
    return writeJsonBytes(formatted, output, capacity, requiredLength);
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t jsonFormat(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t indentSpaces,
    std::uint32_t maxDepth, std::uint64_t maxNodes, std::uint64_t maxBytes,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0) return OFSN_ERR_NULL_PTR;
  try {
    const auto formatted = json_detail::formatRfc8259JsonView<std::vector<std::uint8_t>>(
        input, inputLength, indentSpaces, maxDepth, maxNodes, maxBytes);
    return writeJsonBytes(formatted, output, capacity, requiredLength);
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

}  // namespace ofsl::json

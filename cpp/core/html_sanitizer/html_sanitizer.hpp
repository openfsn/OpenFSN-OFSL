// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// Layer 0 共享纯 C++ HTML 白名单净化器头文件（零外部依赖、零未授权 STL、零异常）。
#ifndef OFSL_CORE_HTML_SANITIZER_HPP
#define OFSL_CORE_HTML_SANITIZER_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

namespace ofsl::html_sanitizer {

// HTML 白名单安全扫描硬上限常量。
inline constexpr std::uint32_t kHardMaxDepth = 64U;
inline constexpr std::uint32_t kHardMaxNodes = 100000U;
inline constexpr std::uint64_t kHardMaxOutputBytes = 16777216ULL;

// 安全违规分类位掩码，用于上层精准输出审计告警列表。
inline constexpr std::uint32_t kViolationDangerousTag = 1U << 0U;
inline constexpr std::uint32_t kViolationDangerousAttr = 1U << 1U;
inline constexpr std::uint32_t kViolationDangerousUri = 1U << 2U;
inline constexpr std::uint32_t kViolationCommentOrPi = 1U << 3U;
inline constexpr std::uint32_t kViolationDepthExceeded = 1U << 4U;
inline constexpr std::uint32_t kViolationNodeLimitExceeded = 1U << 5U;
inline constexpr std::uint32_t kViolationInputLimitExceeded = 1U << 6U;
inline constexpr std::uint32_t kViolationInvalidUtf8 = 1U << 7U;
inline constexpr std::uint32_t kViolationDisallowedTag = 1U << 8U;

// HTML 白名单净化与安全检查预算配置。
struct SanitizeConfig final {
  bool allow_links = true;
  bool allow_images = false;
  bool allow_tables = true;
  bool allow_formatting = true;
  std::uint32_t max_depth = kHardMaxDepth;
  std::uint32_t max_nodes = kHardMaxNodes;
  std::uint64_t max_output_bytes = kHardMaxOutputBytes;
};

// HTML 净化或校验统计指标。
struct SanitizeStats final {
  std::uint32_t removed_tag_count = 0U;
  std::uint32_t removed_attribute_count = 0U;
  std::uint32_t node_count = 0U;
  std::uint32_t max_depth_observed = 0U;
  bool has_unsafe_content = false;
  std::uint32_t violation_flags = 0U;
};

// 执行严格词法白名单 HTML 净化（调用方提供输出缓冲区，遵循两阶段探测语义）。
ofsn_status_t sanitize_html(
    const char* input,
    std::size_t input_len,
    const SanitizeConfig& config,
    char* out_buf,
    std::size_t out_cap,
    std::size_t* out_len,
    SanitizeStats* out_stats) noexcept;

// 单遍 HTML 净化回调类型：由内部受限缓冲完成后一次性交付结果，避免上层双遍扫描。
using OutputSinkFn = bool (*)(const char* data, std::size_t len, void* user_ctx) noexcept;

// 单遍执行严格词法白名单 HTML 净化并通过回调交付结果（零二次扫描、零未授权 STL）。
ofsn_status_t sanitize_html_sink(
    const char* input,
    std::size_t input_len,
    const SanitizeConfig& config,
    OutputSinkFn sink,
    void* user_ctx,
    SanitizeStats* out_stats) noexcept;

// 剥离全部标签并安全解码实体，提取纯文本内容。
ofsn_status_t extract_plain_text(
    const char* input,
    std::size_t input_len,
    std::uint64_t max_output_bytes,
    char* out_buf,
    std::size_t out_cap,
    std::size_t* out_len) noexcept;

// 仅扫描校验 HTML 是否存在危险标签、事件属性、危险协议或超出预算。
ofsn_status_t validate_html(
    const char* input,
    std::size_t input_len,
    const SanitizeConfig& config,
    SanitizeStats* out_stats) noexcept;

}  // namespace ofsl::html_sanitizer

#endif  // OFSL_CORE_HTML_SANITIZER_HPP

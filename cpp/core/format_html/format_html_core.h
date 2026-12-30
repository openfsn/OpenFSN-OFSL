// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_html 纯计算 Core 公开契约类型与 C ABI 入口声明（复用 Layer 0 html_sanitizer、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_HTML_FORMAT_HTML_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_HTML_FORMAT_HTML_CORE_H_

#include "../../c_api/ofsn_format_html.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::format_html {

// HTML 清洗白名单选项值类型。
struct HtmlSanitizeOptions final {
  bool allowLinks = true;
  bool allowImages = false;
  bool allowTables = true;
  bool allowFormatting = true;
  ofsl::ofstd::Optional<std::uint32_t> maxDepth;
  ofsl::ofstd::Optional<std::uint32_t> maxNodes;
  ofsl::ofstd::Optional<std::uint64_t> maxOutputBytes;
};

// HTML 清洗结果值类型。
struct HtmlSanitizeResult final {
  ofsl::ofstd::TextStorage html;
  std::uint32_t removedTagCount = 0U;
  std::uint32_t removedAttributeCount = 0U;
  std::uint32_t nodeCount = 0U;
  std::uint32_t maxDepthObserved = 0U;
};

// HTML 安全审计结果值类型。
struct HtmlValidationResult final {
  bool safe = false;
  std::uint32_t nodeCount = 0U;
  std::uint32_t maxDepthObserved = 0U;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> violations;
};

ofsn_status_t sanitize(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t extractText(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* max_output_bytes,
    std::uint64_t max_output_bytes_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t validate(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::format_html

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_HTML_FORMAT_HTML_CORE_H_

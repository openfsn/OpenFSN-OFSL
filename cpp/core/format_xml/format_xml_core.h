// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_xml 纯计算 Core 公开契约类型与 C ABI 入口声明（零 DTD/XXE/XInclude、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_XML_FORMAT_XML_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_XML_FORMAT_XML_CORE_H_

#include "../../c_api/ofsn_format_xml.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::format_xml {

// XML 解析选项值类型。
struct XmlParseOptions final {
  ofsl::ofstd::Optional<std::uint32_t> maxDepth;
  ofsl::ofstd::Optional<std::uint32_t> maxNodes;
  ofsl::ofstd::Optional<std::uint64_t> maxBytes;
  bool preserveWhitespace = false;
};

// XML 序列化选项值类型。
struct XmlStringifyOptions final {
  ofsl::ofstd::Optional<std::uint32_t> indent;
  bool xmlDeclaration = false;
};

// XML 校验结果值类型。
struct XmlValidationResult final {
  bool valid = false;
  std::uint32_t nodeCount = 0U;
  std::uint32_t maxDepthObserved = 0U;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorCode;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorMessage;
};

ofsn_status_t parse(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t stringify(
    const char* document_json,
    std::uint64_t document_json_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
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

ofsn_status_t queryText(
    const char* input,
    std::uint64_t input_len,
    const char* element_path,
    std::uint64_t element_path_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::format_xml

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_XML_FORMAT_XML_CORE_H_

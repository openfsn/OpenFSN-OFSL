// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_toml_ini 纯计算 Core 公开契约类型与 C ABI 入口声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_TOML_INI_FORMAT_TOML_INI_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_TOML_INI_FORMAT_TOML_INI_CORE_H_

#include "../../c_api/ofsn_format_toml_ini.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::format_toml_ini {

// TOML v1.0 解析选项值类型。
struct TomlParseOptions final {
  ofsl::ofstd::Optional<std::uint32_t> maxDepth;
  ofsl::ofstd::Optional<std::uint32_t> maxKeys;
  ofsl::ofstd::Optional<std::uint64_t> maxBytes;
};

// 严格 INI 解析选项值类型。
struct IniParseOptions final {
  bool allowGlobalKeys = true;
  ofsl::ofstd::Optional<std::uint32_t> maxSections;
  ofsl::ofstd::Optional<std::uint32_t> maxKeys;
  ofsl::ofstd::Optional<std::uint64_t> maxBytes;
};

// TOML/INI 校验结果值类型。
struct ConfigFormatValidationResult final {
  bool valid = false;
  std::uint32_t keyCount = 0U;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorCode;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorMessage;
  ofsl::ofstd::Optional<std::uint32_t> errorLine;
};

ofsn_status_t parseToml(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t stringifyToml(
    const char* document_json,
    std::uint64_t document_json_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t validateToml(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t parseIni(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t stringifyIni(
    const char* document_json,
    std::uint64_t document_json_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t validateIni(
    const char* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::format_toml_ini

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_TOML_INI_FORMAT_TOML_INI_CORE_H_

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_csv 纯计算 Core 公开契约类型与 C ABI 入口声明（零 OS PAL、零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_CSV_FORMAT_CSV_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_CSV_FORMAT_CSV_CORE_H_

#include "../../c_api/ofsn_format_csv.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::format_csv {

// CSV 解析选项值类型。
struct CsvParseOptions final {
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> delimiter;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> quote;
  bool hasHeader = false;
  bool strictCrlf = false;
  ofsl::ofstd::Optional<std::uint32_t> maxRows;
  ofsl::ofstd::Optional<std::uint32_t> maxColumns;
  ofsl::ofstd::Optional<std::uint32_t> maxFieldBytes;
};

// CSV 解析结果值类型。
struct CsvParseResult final {
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> headers;
  ofsl::ofstd::TextStorage rowsJson;
  std::uint32_t rowCount = 0U;
  std::uint32_t columnCount = 0U;
};

// CSV 序列化选项值类型。
struct CsvStringifyOptions final {
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> delimiter;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> quote;
  bool escapeFormula = true;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> lineEnding;
};

// CSV 校验结果值类型。
struct CsvValidationResult final {
  bool valid = false;
  std::uint32_t rowCount = 0U;
  std::uint32_t columnCount = 0U;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorCode;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorMessage;
  ofsl::ofstd::Optional<std::uint32_t> errorRow;
  ofsl::ofstd::Optional<std::uint32_t> errorColumn;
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
    const char* rows_json,
    std::uint64_t rows_json_len,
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

ofsn_status_t escapeFormula(
    const char* cell,
    std::uint64_t cell_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::format_csv

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_CSV_FORMAT_CSV_CORE_H_

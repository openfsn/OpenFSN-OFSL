// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_csv 单元完整实现：RFC 4180 解析、序列化、校验与电子表格公式防注入（零未授权 STL、零异常）。

#include "format_csv_core.h"
#include "format_csv_json_helper.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::format_csv {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

constexpr std::uint64_t kHardMaxBytes = OFSN_LIMIT_STRUCTURED_MAX_BYTES_FORMAT_HARD_MAX;

struct ResolvedParseConfig final {
  char delimiter = ',';
  char quote = '"';
  bool has_header = false;
  bool strict_crlf = false;
  std::uint32_t max_rows = detail::kCsvDefaultMaxRows;
  std::uint32_t max_columns = detail::kCsvDefaultMaxColumns;
  std::uint32_t max_field_bytes = static_cast<std::uint32_t>(kHardMaxBytes);
};

struct ResolvedStringifyConfig final {
  char delimiter = ',';
  char quote = '"';
  bool escape_formula = true;
  bool use_crlf = true;
};

struct CsvParseOutcome final {
  ofsn_status_t status = OFSN_OK;
  const char* error_code = nullptr;
  const char* error_message = nullptr;
  std::uint32_t error_row = 0U;
  std::uint32_t error_col = 0U;
  std::uint32_t row_count = 0U;
  std::uint32_t col_count = 0U;
  ValueStorage<ValueStorage<TextStorage>> rows;
};

bool is_valid_single_csv_char(const TextStorage& s) noexcept {
  if (s.size() != 1U) return false;
  const unsigned char c = static_cast<unsigned char>(s[0]);
  return c >= 0x01U && c <= 0x7FU && c != '\r' && c != '\n';
}

ofsn_status_t decode_parse_options(
    const std::uint8_t* const raw,
    const std::uint64_t raw_len,
    ResolvedParseConfig* const out_cfg) noexcept {
  *out_cfg = ResolvedParseConfig{};
  if (raw_len == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw_len == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (raw_len > 65536ULL) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;

  ByteStorage buf;
  const ofsn_status_t copy_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    buf.assign(raw, raw + static_cast<std::size_t>(raw_len));
  });
  if (copy_st != OFSN_OK) return copy_st;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
  }

  if (const auto* f = obj.findMember("delimiter"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::string || !is_valid_single_csv_char(f->stringValue)) {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
    out_cfg->delimiter = f->stringValue[0];
  }
  if (const auto* f = obj.findMember("quote"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::string || !is_valid_single_csv_char(f->stringValue)) {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
    out_cfg->quote = f->stringValue[0];
  }
  if (out_cfg->delimiter == out_cfg->quote) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;

  if (const auto* f = obj.findMember("hasHeader"); f != nullptr) {
    if (f->kind != CanonicalJsonValue::Kind::boolean) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    out_cfg->has_header = f->booleanValue;
  }
  if (const auto* f = obj.findMember("strictCrlf"); f != nullptr) {
    if (f->kind != CanonicalJsonValue::Kind::boolean) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    out_cfg->strict_crlf = f->booleanValue;
  }
  if (const auto* f = obj.findMember("maxRows"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > static_cast<std::uint64_t>(OFSN_LIMIT_STRUCTURED_MAX_NODES_FORMAT_HARD_MAX)) {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
    out_cfg->max_rows = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxColumns"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > static_cast<std::uint64_t>(OFSN_LIMIT_STRUCTURED_MAX_NODES_FORMAT_HARD_MAX)) {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
    out_cfg->max_columns = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxFieldBytes"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > kHardMaxBytes) {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
    out_cfg->max_field_bytes = static_cast<std::uint32_t>(f->unsignedValue);
  }
  return OFSN_OK;
}

ofsn_status_t decode_stringify_options(
    const std::uint8_t* const raw,
    const std::uint64_t raw_len,
    ResolvedStringifyConfig* const out_cfg) noexcept {
  *out_cfg = ResolvedStringifyConfig{};
  if (raw_len == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw_len == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (raw_len > 65536ULL) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;

  ByteStorage buf;
  const ofsn_status_t copy_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    buf.assign(raw, raw + static_cast<std::size_t>(raw_len));
  });
  if (copy_st != OFSN_OK) return copy_st;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
  }

  if (const auto* f = obj.findMember("delimiter"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::string || !is_valid_single_csv_char(f->stringValue)) {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
    out_cfg->delimiter = f->stringValue[0];
  }
  if (const auto* f = obj.findMember("quote"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::string || !is_valid_single_csv_char(f->stringValue)) {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
    out_cfg->quote = f->stringValue[0];
  }
  if (out_cfg->delimiter == out_cfg->quote) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;

  if (const auto* f = obj.findMember("escapeFormula"); f != nullptr) {
    if (f->kind != CanonicalJsonValue::Kind::boolean) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    out_cfg->escape_formula = f->booleanValue;
  }
  if (const auto* f = obj.findMember("lineEnding"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::string) return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    if (f->stringValue == "\r\n") {
      out_cfg->use_crlf = true;
    } else if (f->stringValue == "\n") {
      out_cfg->use_crlf = false;
    } else {
      return OFSN_FORMAT_CSV_ERR_CSV_INVALID_OPTIONS;
    }
  }
  return OFSN_OK;
}

bool needs_formula_escape(const char* const cell, const std::size_t len) noexcept {
  if (len == 0U || cell == nullptr) return false;
  std::size_t i = 0U;
  // 先跳过可选前导 UTF-8 BOM（EF BB BF）。
  if (len >= 3U &&
      static_cast<unsigned char>(cell[0]) == 0xEFU &&
      static_cast<unsigned char>(cell[1]) == 0xBBU &&
      static_cast<unsigned char>(cell[2]) == 0xBFU) {
    i = 3U;
  }
  if (i >= len) return false;
  const unsigned char first = static_cast<unsigned char>(cell[i]);
  // 任意前导 ASCII 控制字符（0x01..0x1F，含 \t/\r/\n/\v/\f）均须前置单引号防注入。
  if (first >= 0x01U && first <= 0x1FU) return true;
  while (i < len && static_cast<unsigned char>(cell[i]) <= 0x20U) ++i;
  if (i >= len) return false;
  const char c = cell[i];
  return c == '=' || c == '+' || c == '-' || c == '@';
}

TextStorage apply_formula_escape(const char* const cell, const std::size_t len) {
  TextStorage out;
  if (needs_formula_escape(cell, len)) {
    out.reserve(len + 1U);
    out.push_back('\'');
    out.append(cell, len);
  } else if (len > 0U) {
    out.assign(cell, len);
  }
  return out;
}

// 执行严格 RFC 4180 CSV 解析（支持校验模式不物化全部行）。
CsvParseOutcome parse_csv_core(
    const char* const input,
    const std::size_t len,
    const ResolvedParseConfig& cfg,
    const bool store_rows) {
  CsvParseOutcome res{};
  if (static_cast<std::uint64_t>(len) > kHardMaxBytes) {
    res.status = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
    res.error_code = "CSV_LIMIT_EXCEEDED";
    res.error_message = "input exceeds hard byte limit";
    return res;
  }
  std::size_t bad_utf8 = 0U;
  if (!detail::validate_strict_utf8(input, len, &bad_utf8)) {
    res.status = OFSN_FORMAT_CSV_ERR_CSV_INVALID_UTF8;
    res.error_code = "CSV_INVALID_UTF8";
    res.error_message = "invalid UTF-8 or lone surrogate code unit";
    return res;
  }
  if (len == 0U) return res;

  std::size_t pos = 0U;
  std::uint32_t row_idx = 0U;
  std::uint32_t max_cols = 0U;

  while (pos < len) {
    if (row_idx >= cfg.max_rows) {
      res.status = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
      res.error_code = "CSV_LIMIT_EXCEEDED";
      res.error_message = "row count exceeds maxRows";
      res.error_row = row_idx + 1U;
      res.error_col = 1U;
      return res;
    }

    ValueStorage<TextStorage> row;
    std::uint32_t col_idx = 0U;

    while (true) {
      if (col_idx >= cfg.max_columns) {
        res.status = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
        res.error_code = "CSV_LIMIT_EXCEEDED";
        res.error_message = "column count exceeds maxColumns";
        res.error_row = row_idx + 1U;
        res.error_col = col_idx + 1U;
        return res;
      }

      TextStorage field;
      std::size_t field_bytes = 0U;

      if (pos < len && input[pos] == cfg.quote) {
        ++pos;
        bool closed = false;
        while (pos < len) {
          const char ch = input[pos++];
          if (ch == cfg.quote) {
            if (pos < len && input[pos] == cfg.quote) {
              ++pos;
              ++field_bytes;
              if (field_bytes > cfg.max_field_bytes) {
                res.status = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
                res.error_code = "CSV_LIMIT_EXCEEDED";
                res.error_message = "field exceeds maxFieldBytes";
                res.error_row = row_idx + 1U;
                res.error_col = col_idx + 1U;
                return res;
              }
              if (store_rows) field.push_back(cfg.quote);
            } else {
              closed = true;
              break;
            }
          } else {
            ++field_bytes;
            if (field_bytes > cfg.max_field_bytes) {
              res.status = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
              res.error_code = "CSV_LIMIT_EXCEEDED";
              res.error_message = "field exceeds maxFieldBytes";
              res.error_row = row_idx + 1U;
              res.error_col = col_idx + 1U;
              return res;
            }
            if (store_rows) field.push_back(ch);
          }
        }
        if (!closed) {
          res.status = OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR;
          res.error_code = "CSV_SYNTAX_ERROR";
          res.error_message = "unterminated quoted field";
          res.error_row = row_idx + 1U;
          res.error_col = col_idx + 1U;
          return res;
        }
        if (pos < len && input[pos] != cfg.delimiter && input[pos] != '\r' && input[pos] != '\n') {
          res.status = OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR;
          res.error_code = "CSV_SYNTAX_ERROR";
          res.error_message = "unexpected character after closing quote";
          res.error_row = row_idx + 1U;
          res.error_col = col_idx + 1U;
          return res;
        }
      } else {
        const std::size_t f_start = pos;
        while (pos < len && input[pos] != cfg.delimiter && input[pos] != '\r' && input[pos] != '\n') {
          if (input[pos] == cfg.quote) {
            res.status = OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR;
            res.error_code = "CSV_SYNTAX_ERROR";
            res.error_message = "unescaped quote in unquoted field";
            res.error_row = row_idx + 1U;
            res.error_col = col_idx + 1U;
            return res;
          }
          ++pos;
        }
        field_bytes = pos - f_start;
        if (field_bytes > cfg.max_field_bytes) {
          res.status = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
          res.error_code = "CSV_LIMIT_EXCEEDED";
          res.error_message = "field exceeds maxFieldBytes";
          res.error_row = row_idx + 1U;
          res.error_col = col_idx + 1U;
          return res;
        }
        if (store_rows && field_bytes > 0U) field.assign(input + f_start, field_bytes);
      }

      if (store_rows) row.push_back(std::move(field));
      ++col_idx;

      if (pos >= len) break;
      if (input[pos] == cfg.delimiter) {
        ++pos;
        continue;
      }
      if (input[pos] == '\r') {
        if (pos + 1U < len && input[pos + 1U] == '\n') {
          pos += 2U;
        } else {
          if (cfg.strict_crlf) {
            res.status = OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR;
            res.error_code = "CSV_SYNTAX_ERROR";
            res.error_message = "strict CRLF required but bare CR found";
            res.error_row = row_idx + 1U;
            res.error_col = col_idx;
            return res;
          }
          ++pos;
        }
        break;
      }
      if (input[pos] == '\n') {
        if (cfg.strict_crlf) {
          res.status = OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR;
          res.error_code = "CSV_SYNTAX_ERROR";
          res.error_message = "strict CRLF required but bare LF found";
          res.error_row = row_idx + 1U;
          res.error_col = col_idx;
          return res;
        }
        ++pos;
        break;
      }
    }

    if (col_idx > max_cols) max_cols = col_idx;
    if (store_rows) res.rows.push_back(std::move(row));
    ++row_idx;
  }

  res.row_count = row_idx;
  res.col_count = max_cols;
  return res;
}

ofsn_status_t copy_bytes_out(
    const char* const data,
    const std::size_t len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

bool build_rows_json(
    const ValueStorage<ValueStorage<TextStorage>>& rows,
    const bool has_header,
    ValueStorage<TextStorage>& out_headers,
    TextStorage& out_rows_json,
    std::uint32_t* const out_data_rows) {
  out_headers.clear();
  out_rows_json.clear();
  if (rows.empty()) {
    out_rows_json.assign("[]", 2U);
    *out_data_rows = 0U;
    return true;
  }

  if (!has_header) {
    out_rows_json.push_back('[');
    for (std::size_t r = 0U; r < rows.size(); ++r) {
      if (r != 0U) out_rows_json.push_back(',');
      out_rows_json.push_back('[');
      for (std::size_t c = 0U; c < rows[r].size(); ++c) {
        if (c != 0U) out_rows_json.push_back(',');
        if (!detail::append_json_escaped(out_rows_json, rows[r][c].data(), rows[r][c].size(), kHardMaxBytes)) {
          return false;
        }
      }
      out_rows_json.push_back(']');
    }
    out_rows_json.push_back(']');
    *out_data_rows = static_cast<std::uint32_t>(rows.size());
    return true;
  }

  // hasHeader=true：首行作为表头并构造唯一键名，数据行序列化为 JSON 对象数组。
  out_headers = rows[0];
  ValueStorage<TextStorage> unique_keys;
  unique_keys.reserve(out_headers.size());
  for (std::size_t i = 0U; i < out_headers.size(); ++i) {
    TextStorage base = out_headers[i];
    if (base.empty()) {
      char tmp[32]{};
      const auto r = std::to_chars(tmp, tmp + sizeof(tmp), i);
      base.assign("_col", 4U);
      base.append(tmp, static_cast<std::size_t>(r.ptr - tmp));
    }
    TextStorage candidate = base;
    std::uint32_t suffix = 2U;
    while (true) {
      bool dup = false;
      for (const auto& prev : unique_keys) {
        if (prev == candidate) {
          dup = true;
          break;
        }
      }
      if (!dup) break;
      char num[16]{};
      const auto r = std::to_chars(num, num + sizeof(num), suffix++);
      candidate = base;
      candidate.push_back('_');
      candidate.append(num, static_cast<std::size_t>(r.ptr - num));
    }
    unique_keys.push_back(std::move(candidate));
  }

  out_rows_json.push_back('[');
  for (std::size_t r = 1U; r < rows.size(); ++r) {
    if (r != 1U) out_rows_json.push_back(',');
    out_rows_json.push_back('{');
    const std::size_t col_total = rows[r].size() > unique_keys.size() ? rows[r].size() : unique_keys.size();
    // 超表头列自动生成 _colN 时检查既有表头冲突并递增序号避重。
    while (unique_keys.size() < col_total) {
      std::size_t seq = unique_keys.size();
      TextStorage candidate;
      while (true) {
        char num[32]{};
        const auto cr = std::to_chars(num, num + sizeof(num), seq);
        candidate.assign("_col", 4U);
        candidate.append(num, static_cast<std::size_t>(cr.ptr - num));
        bool dup = false;
        for (const auto& prev : unique_keys) {
          if (prev == candidate) {
            dup = true;
            break;
          }
        }
        if (!dup) break;
        ++seq;
      }
      unique_keys.push_back(std::move(candidate));
    }
    for (std::size_t c = 0U; c < col_total; ++c) {
      if (c != 0U) out_rows_json.push_back(',');
      const TextStorage& col_key = unique_keys[c];
      if (!detail::append_json_escaped(out_rows_json, col_key.data(), col_key.size(), kHardMaxBytes)) {
        return false;
      }
      out_rows_json.push_back(':');
      const char* const val_ptr = (c < rows[r].size()) ? rows[r][c].data() : "";
      const std::size_t val_len = (c < rows[r].size()) ? rows[r][c].size() : 0U;
      if (!detail::append_json_escaped(out_rows_json, val_ptr, val_len, kHardMaxBytes)) {
        return false;
      }
    }
    out_rows_json.push_back('}');
  }
  out_rows_json.push_back(']');
  *out_data_rows = static_cast<std::uint32_t>(rows.size() - 1U);
  return true;
}

}  // namespace

ofsn_status_t parse(
    const char* const input,
    const std::uint64_t input_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && input_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;

  ResolvedParseConfig cfg{};
  const ofsn_status_t opt_st = decode_parse_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (input_len > kHardMaxBytes) return OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto parsed = parse_csv_core(input, static_cast<std::size_t>(input_len), cfg, true);
    if (parsed.status != OFSN_OK) {
      inner_st = parsed.status;
      return;
    }

    ValueStorage<TextStorage> headers;
    TextStorage rows_json;
    std::uint32_t data_row_count = 0U;
    if (!build_rows_json(parsed.rows, cfg.has_header, headers, rows_json, &data_row_count)) {
      inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
      return;
    }

    CanonicalJsonValue headers_arr = CanonicalJsonValue::emptyArray();
    for (const auto& h : headers) {
      headers_arr.pushElement(CanonicalJsonValue::text(h.data(), h.size()));
    }
    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("columnCount", CanonicalJsonValue::unsignedInteger(parsed.col_count));
    result.setMember("headers", std::move(headers_arr));
    result.setMember("rowCount", CanonicalJsonValue::unsignedInteger(data_row_count));
    result.setMember("rowsJson", CanonicalJsonValue::text(rows_json.data(), rows_json.size()));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            result, encoded, JsonBudget{kHardMaxBytes + 65536ULL, kHardMaxBytes + 65536ULL, 16U, 65536U})) {
      inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t stringify(
    const char* const rows_json,
    const std::uint64_t rows_json_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (rows_json == nullptr && rows_json_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;

  ResolvedStringifyConfig cfg{};
  const ofsn_status_t opt_st = decode_stringify_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (rows_json_len > kHardMaxBytes) return OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
  if (!detail::validate_strict_utf8(rows_json, static_cast<std::size_t>(rows_json_len), nullptr)) {
    return OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR;
  }

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    detail::CsvJsonRowsReader reader(rows_json, static_cast<std::size_t>(rows_json_len), kHardMaxBytes);
    ValueStorage<ValueStorage<TextStorage>> rows;
    const auto st = reader.parse_rows(rows);
    if (st == detail::CsvJsonRowsReader::Status::LimitExceeded) {
      inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
      return;
    }
    if (st != detail::CsvJsonRowsReader::Status::Ok) {
      inner_st = OFSN_FORMAT_CSV_ERR_CSV_SYNTAX_ERROR;
      return;
    }

    TextStorage out;
    const char* const eol = cfg.use_crlf ? "\r\n" : "\n";
    const std::size_t eol_len = cfg.use_crlf ? 2U : 1U;
    for (std::size_t r = 0U; r < rows.size(); ++r) {
      if (r != 0U) {
        if (out.size() + eol_len > kHardMaxBytes) {
          inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
          return;
        }
        out.append(eol, eol_len);
      }
      for (std::size_t c = 0U; c < rows[r].size(); ++c) {
        if (c != 0U) {
          if (out.size() + 1U > kHardMaxBytes) {
            inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
            return;
          }
          out.push_back(cfg.delimiter);
        }
        const TextStorage safe_cell =
            cfg.escape_formula ? apply_formula_escape(rows[r][c].data(), rows[r][c].size()) : rows[r][c];
        bool need_quote = false;
        for (const char ch : safe_cell) {
          if (ch == cfg.delimiter || ch == cfg.quote || ch == '\r' || ch == '\n') {
            need_quote = true;
            break;
          }
        }
        if (!need_quote) {
          if (out.size() + safe_cell.size() > kHardMaxBytes) {
            inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
            return;
          }
          out.append(safe_cell.data(), safe_cell.size());
        } else {
          if (out.size() + 2U > kHardMaxBytes) {
            inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
            return;
          }
          out.push_back(cfg.quote);
          for (const char ch : safe_cell) {
            if (ch == cfg.quote) {
              if (out.size() + 2U > kHardMaxBytes) {
                inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
                return;
              }
              out.push_back(cfg.quote);
              out.push_back(cfg.quote);
            } else {
              if (out.size() + 1U > kHardMaxBytes) {
                inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
                return;
              }
              out.push_back(ch);
            }
          }
          if (out.size() + 1U > kHardMaxBytes) {
            inner_st = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
            return;
          }
          out.push_back(cfg.quote);
        }
      }
    }
    inner_st = copy_bytes_out(out.data(), out.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t validate(
    const char* const input,
    const std::uint64_t input_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && input_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;

  ResolvedParseConfig cfg{};
  const ofsn_status_t opt_st = decode_parse_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    CsvParseOutcome parsed{};
    if (input_len > kHardMaxBytes) {
      parsed.status = OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;
      parsed.error_code = "CSV_LIMIT_EXCEEDED";
      parsed.error_message = "input exceeds hard byte limit";
    } else {
      parsed = parse_csv_core(input, static_cast<std::size_t>(input_len), cfg, false);
    }

    const bool ok = parsed.status == OFSN_OK;
    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("columnCount", CanonicalJsonValue::unsignedInteger(parsed.col_count));
    result.setMember("errorCode", ok || parsed.error_code == nullptr
                                      ? CanonicalJsonValue{}
                                      : CanonicalJsonValue::text(parsed.error_code));
    result.setMember("errorColumn", ok || parsed.error_col == 0U
                                        ? CanonicalJsonValue{}
                                        : CanonicalJsonValue::unsignedInteger(parsed.error_col));
    result.setMember("errorMessage", ok || parsed.error_message == nullptr
                                         ? CanonicalJsonValue{}
                                         : CanonicalJsonValue::text(parsed.error_message));
    result.setMember("errorRow", ok || parsed.error_row == 0U
                                     ? CanonicalJsonValue{}
                                     : CanonicalJsonValue::unsignedInteger(parsed.error_row));
    result.setMember("rowCount", CanonicalJsonValue::unsignedInteger(parsed.row_count));
    result.setMember("valid", CanonicalJsonValue::boolean(ok));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(result, encoded)) {
      inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t escapeFormula(
    const char* const cell,
    const std::uint64_t cell_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (cell == nullptr && cell_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (cell_len > kHardMaxBytes) return OFSN_FORMAT_CSV_ERR_CSV_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    const TextStorage escaped = apply_formula_escape(cell, static_cast<std::size_t>(cell_len));
    inner_st = copy_bytes_out(escaped.data(), escaped.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

}  // namespace ofsl::format_csv

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_toml_ini 单元公开 C++ Core 入口实现：选项解析、任务分发与脱敏校验结果编码（零未授权 STL、零异常）。

#include "format_toml_ini_core.h"
#include "format_toml_ini_internal.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::format_toml_ini {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;

bool parse_u64_decimal(const char* const s, const std::size_t len, std::uint64_t* const out) noexcept {
  if (s == nullptr || len == 0U || len > 20U || out == nullptr) return false;
  std::uint64_t v = 0ULL;
  const auto r = std::from_chars(s, s + len, v);
  if (r.ec != std::errc{} || r.ptr != s + len) return false;
  *out = v;
  return true;
}

ofsn_status_t decode_toml_options(
    const std::uint8_t* const raw,
    const std::uint64_t raw_len,
    detail::TomlConfig* const out_cfg) noexcept {
  *out_cfg = detail::TomlConfig{};
  if (raw_len == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw_len == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (raw_len > 65536ULL) return OFSN_ERR_INVALID_ARG;

  ByteStorage buf;
  const ofsn_status_t cst = ofsl::runtime::invokeWithExceptionStatus([&] {
    buf.assign(raw, raw + static_cast<std::size_t>(raw_len));
  });
  if (cst != OFSN_OK) return cst;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (const auto* f = obj.findMember("maxDepth"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kHardMaxDepth) {
      return OFSN_ERR_INVALID_ARG;
    }
    out_cfg->max_depth = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxKeys"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kHardMaxKeys) {
      return OFSN_ERR_INVALID_ARG;
    }
    out_cfg->max_keys = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxBytes"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    std::uint64_t val = 0ULL;
    if (f->kind == CanonicalJsonValue::Kind::unsigned_integer) {
      val = f->unsignedValue;
    } else if (f->kind == CanonicalJsonValue::Kind::string) {
      if (!parse_u64_decimal(f->stringValue.data(), f->stringValue.size(), &val)) return OFSN_ERR_INVALID_ARG;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }
    if (val == 0ULL || val > detail::kHardMaxBytes) return OFSN_ERR_INVALID_ARG;
    out_cfg->max_bytes = val;
  }
  return OFSN_OK;
}

ofsn_status_t decode_ini_options(
    const std::uint8_t* const raw,
    const std::uint64_t raw_len,
    detail::IniConfig* const out_cfg) noexcept {
  *out_cfg = detail::IniConfig{};
  if (raw_len == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw_len == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (raw_len > 65536ULL) return OFSN_ERR_INVALID_ARG;

  ByteStorage buf;
  const ofsn_status_t cst = ofsl::runtime::invokeWithExceptionStatus([&] {
    buf.assign(raw, raw + static_cast<std::size_t>(raw_len));
  });
  if (cst != OFSN_OK) return cst;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (const auto* f = obj.findMember("allowGlobalKeys"); f != nullptr) {
    if (f->kind != CanonicalJsonValue::Kind::boolean) return OFSN_ERR_INVALID_ARG;
    out_cfg->allow_global_keys = f->booleanValue;
  }
  if (const auto* f = obj.findMember("maxSections"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kHardMaxKeys) {
      return OFSN_ERR_INVALID_ARG;
    }
    out_cfg->max_sections = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxKeys"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kHardMaxKeys) {
      return OFSN_ERR_INVALID_ARG;
    }
    out_cfg->max_keys = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxBytes"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    std::uint64_t val = 0ULL;
    if (f->kind == CanonicalJsonValue::Kind::unsigned_integer) {
      val = f->unsignedValue;
    } else if (f->kind == CanonicalJsonValue::Kind::string) {
      if (!parse_u64_decimal(f->stringValue.data(), f->stringValue.size(), &val)) return OFSN_ERR_INVALID_ARG;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }
    if (val == 0ULL || val > detail::kHardMaxBytes) return OFSN_ERR_INVALID_ARG;
    out_cfg->max_bytes = val;
  }
  return OFSN_OK;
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

ofsn_status_t encode_validation_report(
    const detail::FormatReport& rep,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) {
  const bool ok = rep.status == OFSN_OK;
  CanonicalJsonValue res = CanonicalJsonValue::emptyObject();
  res.setMember("errorCode", ok || rep.error_code == nullptr
                                 ? CanonicalJsonValue{}
                                 : CanonicalJsonValue::text(rep.error_code));
  res.setMember("errorLine", ok || rep.error_line == 0U
                                 ? CanonicalJsonValue{}
                                 : CanonicalJsonValue::unsignedInteger(rep.error_line));
  res.setMember("errorMessage", ok || rep.error_message.empty()
                                    ? CanonicalJsonValue{}
                                    : CanonicalJsonValue::text(rep.error_message.data(), rep.error_message.size()));
  res.setMember("keyCount", CanonicalJsonValue::unsignedInteger(rep.key_count));
  res.setMember("valid", CanonicalJsonValue::boolean(ok));

  TextStorage encoded;
  if (!ofsl::ofstd::tryEncodeCanonicalJsonText(res, encoded)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
}

}  // namespace

ofsn_status_t parseToml(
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

  detail::TomlConfig cfg{};
  const ofsn_status_t opt_st = decode_toml_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (input_len > cfg.max_bytes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto rep = detail::parse_toml_document(input, static_cast<std::size_t>(input_len), cfg);
    if (rep.status != OFSN_OK) {
      inner_st = rep.status;
      return;
    }
    TextStorage json_out;
    if (!detail::serialize_doc_to_json(rep.doc, cfg.max_bytes, json_out)) {
      inner_st = OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(json_out.data(), json_out.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t stringifyToml(
    const char* const document_json,
    const std::uint64_t document_json_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (document_json == nullptr && document_json_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (document_json_len > detail::kHardMaxBytes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage out;
    const ofsn_status_t st = detail::stringify_toml_document(
        document_json, static_cast<std::size_t>(document_json_len), out);
    if (st != OFSN_OK) {
      inner_st = st;
      return;
    }
    inner_st = copy_bytes_out(out.data(), out.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t validateToml(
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

  detail::TomlConfig cfg{};
  const ofsn_status_t opt_st = decode_toml_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    detail::FormatReport rep{};
    if (input_len > cfg.max_bytes) {
      rep.status = OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
      rep.error_code = "TOML_LIMIT_EXCEEDED";
      rep.error_message = detail::make_sanitized_line_error("TOML input exceeds maxBytes", 0U);
    } else {
      rep = detail::parse_toml_document(input, static_cast<std::size_t>(input_len), cfg);
    }
    inner_st = encode_validation_report(rep, out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t parseIni(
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

  detail::IniConfig cfg{};
  const ofsn_status_t opt_st = decode_ini_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (input_len > cfg.max_bytes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto rep = detail::parse_ini_document(input, static_cast<std::size_t>(input_len), cfg);
    if (rep.status != OFSN_OK) {
      inner_st = rep.status;
      return;
    }
    TextStorage json_out;
    if (!detail::serialize_doc_to_json(rep.doc, cfg.max_bytes, json_out)) {
      inner_st = OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(json_out.data(), json_out.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t stringifyIni(
    const char* const document_json,
    const std::uint64_t document_json_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (document_json == nullptr && document_json_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (document_json_len > detail::kHardMaxBytes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage out;
    const ofsn_status_t st = detail::stringify_ini_document(
        document_json, static_cast<std::size_t>(document_json_len), out);
    if (st != OFSN_OK) {
      inner_st = st;
      return;
    }
    inner_st = copy_bytes_out(out.data(), out.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t validateIni(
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

  detail::IniConfig cfg{};
  const ofsn_status_t opt_st = decode_ini_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    detail::FormatReport rep{};
    if (input_len > cfg.max_bytes) {
      rep.status = OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
      rep.error_code = "TOML_LIMIT_EXCEEDED";
      rep.error_message = detail::make_sanitized_line_error("INI input exceeds maxBytes", 0U);
    } else {
      rep = detail::parse_ini_document(input, static_cast<std::size_t>(input_len), cfg);
    }
    inner_st = encode_validation_report(rep, out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

}  // namespace ofsl::format_toml_ini

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_html 单元核心实现：复用 Layer 0 ofsl_html_sanitizer 执行白名单净化、纯文本提取与安全审计（零未授权 STL、零异常）。

#include "format_html_core.h"
#include "../html_sanitizer/html_sanitizer.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::format_html {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

constexpr std::uint64_t kHardMaxBytes = ofsl::html_sanitizer::kHardMaxOutputBytes;
constexpr std::uint32_t kHardMaxDepth = ofsl::html_sanitizer::kHardMaxDepth;
constexpr std::uint32_t kHardMaxNodes = ofsl::html_sanitizer::kHardMaxNodes;

bool parse_u64_decimal(const char* const data, const std::size_t len, std::uint64_t* const out) noexcept {
  if (data == nullptr || len == 0U || len > 20U || out == nullptr) return false;
  std::uint64_t val = 0U;
  const auto res = std::from_chars(data, data + len, val);
  if (res.ec != std::errc{} || res.ptr != data + len) return false;
  *out = val;
  return true;
}

bool read_optional_u32(
    const CanonicalJsonValue& obj,
    const char* const key,
    std::uint32_t* const out_value,
    const std::uint32_t hard_max) noexcept {
  const auto* const field = obj.findMember(key);
  if (field == nullptr || field->kind == CanonicalJsonValue::Kind::null_value) return true;
  if (field->kind == CanonicalJsonValue::Kind::unsigned_integer) {
    if (field->unsignedValue == 0ULL || field->unsignedValue > static_cast<std::uint64_t>(hard_max)) {
      return false;
    }
    *out_value = static_cast<std::uint32_t>(field->unsignedValue);
    return true;
  }
  return false;
}

bool read_optional_u64(
    const CanonicalJsonValue& obj,
    const char* const key,
    std::uint64_t* const out_value,
    const std::uint64_t hard_max) noexcept {
  const auto* const field = obj.findMember(key);
  if (field == nullptr || field->kind == CanonicalJsonValue::Kind::null_value) return true;
  std::uint64_t parsed = 0ULL;
  if (field->kind == CanonicalJsonValue::Kind::unsigned_integer) {
    parsed = field->unsignedValue;
  } else if (field->kind == CanonicalJsonValue::Kind::string) {
    if (!parse_u64_decimal(field->stringValue.data(), field->stringValue.size(), &parsed)) {
      return false;
    }
  } else {
    return false;
  }
  if (parsed == 0ULL || parsed > hard_max) return false;
  *out_value = parsed;
  return true;
}

bool read_optional_bool(
    const CanonicalJsonValue& obj,
    const char* const key,
    bool* const out_value) noexcept {
  const auto* const field = obj.findMember(key);
  if (field == nullptr) return true;
  if (field->kind != CanonicalJsonValue::Kind::boolean) return false;
  *out_value = field->booleanValue;
  return true;
}

ofsn_status_t decode_options(
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    ofsl::html_sanitizer::SanitizeConfig* const out_cfg) noexcept {
  *out_cfg = ofsl::html_sanitizer::SanitizeConfig{};
  if (options_len == 0ULL) return OFSN_OK;
  if (options == nullptr) return OFSN_ERR_NULL_PTR;
  if (options_len == 4ULL && std::memcmp(options, "null", 4U) == 0) return OFSN_OK;
  if (options_len > 65536ULL) return OFSN_FORMAT_HTML_ERR_HTML_INVALID_OPTIONS;

  ByteStorage bytes;
  const ofsn_status_t copy_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    bytes.assign(options, options + static_cast<std::size_t>(options_len));
  });
  if (copy_st != OFSN_OK) return copy_st;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(bytes, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_FORMAT_HTML_ERR_HTML_INVALID_OPTIONS;
  }
  if (!read_optional_bool(obj, "allowLinks", &out_cfg->allow_links) ||
      !read_optional_bool(obj, "allowImages", &out_cfg->allow_images) ||
      !read_optional_bool(obj, "allowTables", &out_cfg->allow_tables) ||
      !read_optional_bool(obj, "allowFormatting", &out_cfg->allow_formatting) ||
      !read_optional_u32(obj, "maxDepth", &out_cfg->max_depth, kHardMaxDepth) ||
      !read_optional_u32(obj, "maxNodes", &out_cfg->max_nodes, kHardMaxNodes) ||
      !read_optional_u64(obj, "maxOutputBytes", &out_cfg->max_output_bytes, kHardMaxBytes)) {
    return OFSN_FORMAT_HTML_ERR_HTML_INVALID_OPTIONS;
  }
  return OFSN_OK;
}

ofsn_status_t decode_optional_max_output_bytes(
    const std::uint8_t* const raw,
    const std::uint64_t raw_len,
    std::uint64_t* const out_limit) noexcept {
  *out_limit = kHardMaxBytes;
  if (raw_len == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw_len == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (raw_len > 32ULL) return OFSN_FORMAT_HTML_ERR_HTML_INVALID_OPTIONS;

  const char* ptr = reinterpret_cast<const char*>(raw);
  std::size_t len = static_cast<std::size_t>(raw_len);
  if (len >= 2U && ptr[0] == '"' && ptr[len - 1U] == '"') {
    ++ptr;
    len -= 2U;
  }
  std::uint64_t val = 0ULL;
  if (!parse_u64_decimal(ptr, len, &val) || val == 0ULL || val > kHardMaxBytes) {
    return OFSN_FORMAT_HTML_ERR_HTML_INVALID_OPTIONS;
  }
  *out_limit = val;
  return OFSN_OK;
}

ofsn_status_t map_sanitizer_error(
    const ofsn_status_t st,
    const ofsl::html_sanitizer::SanitizeStats& stats) noexcept {
  if (st == OFSN_OK) return OFSN_OK;
  if ((stats.violation_flags & ofsl::html_sanitizer::kViolationDepthExceeded) != 0U) {
    return OFSN_FORMAT_HTML_ERR_HTML_DEPTH_EXCEEDED;
  }
  if ((stats.violation_flags & ofsl::html_sanitizer::kViolationNodeLimitExceeded) != 0U) {
    return OFSN_FORMAT_HTML_ERR_HTML_NODE_LIMIT_EXCEEDED;
  }
  if ((stats.violation_flags & ofsl::html_sanitizer::kViolationInputLimitExceeded) != 0U) {
    return OFSN_FORMAT_HTML_ERR_HTML_INPUT_LIMIT_EXCEEDED;
  }
  return st;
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

void push_violation_if(
    const std::uint32_t flags,
    const std::uint32_t mask,
    const char* const code,
    CanonicalJsonValue& arr) {
  if ((flags & mask) != 0U) {
    arr.pushElement(CanonicalJsonValue::text(code));
  }
}

}  // namespace

ofsn_status_t sanitize(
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

  ofsl::html_sanitizer::SanitizeConfig cfg{};
  const ofsn_status_t opt_st = decode_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (input_len > kHardMaxBytes) return OFSN_FORMAT_HTML_ERR_HTML_INPUT_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    TextStorage html_out;
    struct SinkCtx final {
      TextStorage* dst = nullptr;
      bool failed = false;
    };
    SinkCtx sink_ctx{&html_out, false};
    const auto sink_fn = [](const char* const data, const std::size_t len, void* const ctx_ptr) noexcept -> bool {
      auto* const ctx = static_cast<SinkCtx*>(ctx_ptr);
      const ofsn_status_t cp_st = ofsl::runtime::invokeWithExceptionStatus([&] {
        if (len > 0U && data != nullptr) {
          ctx->dst->assign(data, len);
        } else {
          ctx->dst->clear();
        }
      });
      if (cp_st != OFSN_OK) {
        ctx->failed = true;
        return false;
      }
      return true;
    };
    ofsl::html_sanitizer::SanitizeStats stats{};
    const ofsn_status_t run_st = ofsl::html_sanitizer::sanitize_html_sink(
        input, static_cast<std::size_t>(input_len), cfg, sink_fn, &sink_ctx, &stats);
    if (run_st != OFSN_OK) {
      inner_st = sink_ctx.failed ? OFSN_ERR_RESOURCE_EXHAUSTED : map_sanitizer_error(run_st, stats);
      return;
    }

    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("html", CanonicalJsonValue::text(html_out.data(), html_out.size()));
    result.setMember("maxDepthObserved", CanonicalJsonValue::unsignedInteger(stats.max_depth_observed));
    result.setMember("nodeCount", CanonicalJsonValue::unsignedInteger(stats.node_count));
    result.setMember("removedAttributeCount", CanonicalJsonValue::unsignedInteger(stats.removed_attribute_count));
    result.setMember("removedTagCount", CanonicalJsonValue::unsignedInteger(stats.removed_tag_count));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            result, encoded, JsonBudget{kHardMaxBytes + 4096ULL, kHardMaxBytes + 4096ULL, 16U, 1024U})) {
      inner_st = OFSN_FORMAT_HTML_ERR_HTML_INPUT_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t extractText(
    const char* const input,
    const std::uint64_t input_len,
    const std::uint8_t* const max_output_bytes,
    const std::uint64_t max_output_bytes_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && input_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;

  std::uint64_t limit = kHardMaxBytes;
  const ofsn_status_t lim_st = decode_optional_max_output_bytes(max_output_bytes, max_output_bytes_len, &limit);
  if (lim_st != OFSN_OK) return lim_st;
  if (input_len > kHardMaxBytes) return OFSN_FORMAT_HTML_ERR_HTML_INPUT_LIMIT_EXCEEDED;

  std::size_t req_len = 0U;
  const ofsn_status_t st = ofsl::html_sanitizer::extract_plain_text(
      input,
      static_cast<std::size_t>(input_len),
      limit,
      reinterpret_cast<char*>(out_buf),
      out_cap > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())
          ? std::numeric_limits<std::size_t>::max()
          : static_cast<std::size_t>(out_cap),
      &req_len);
  *out_len = static_cast<std::uint64_t>(req_len);
  if (st == OFSN_ERR_RESOURCE_EXHAUSTED) return OFSN_FORMAT_HTML_ERR_HTML_INPUT_LIMIT_EXCEEDED;
  return st;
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

  ofsl::html_sanitizer::SanitizeConfig cfg{};
  const ofsn_status_t opt_st = decode_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::html_sanitizer::SanitizeStats stats{};
    if (input_len > kHardMaxBytes) {
      stats.has_unsafe_content = true;
      stats.violation_flags |= ofsl::html_sanitizer::kViolationInputLimitExceeded;
    } else {
      static_cast<void>(ofsl::html_sanitizer::validate_html(
          input, static_cast<std::size_t>(input_len), cfg, &stats));
    }

    CanonicalJsonValue violations = CanonicalJsonValue::emptyArray();
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationDangerousTag, "HTML_DANGEROUS_TAG", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationDisallowedTag, "HTML_DISALLOWED_TAG", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationDangerousAttr, "HTML_DANGEROUS_ATTRIBUTE", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationDangerousUri, "HTML_DANGEROUS_URI", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationCommentOrPi, "HTML_COMMENT_OR_PI", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationDepthExceeded, "HTML_DEPTH_EXCEEDED", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationNodeLimitExceeded, "HTML_NODE_LIMIT_EXCEEDED", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationInputLimitExceeded, "HTML_INPUT_LIMIT_EXCEEDED", violations);
    push_violation_if(stats.violation_flags, ofsl::html_sanitizer::kViolationInvalidUtf8, "HTML_INVALID_UTF8", violations);

    const bool is_safe = !stats.has_unsafe_content && stats.violation_flags == 0U &&
                         stats.removed_tag_count == 0U && stats.removed_attribute_count == 0U;

    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("maxDepthObserved", CanonicalJsonValue::unsignedInteger(stats.max_depth_observed));
    result.setMember("nodeCount", CanonicalJsonValue::unsignedInteger(stats.node_count));
    result.setMember("safe", CanonicalJsonValue::boolean(is_safe));
    result.setMember("violations", std::move(violations));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(result, encoded)) {
      inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

}  // namespace ofsl::format_html

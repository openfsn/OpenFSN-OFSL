// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// Layer 0 共享纯 C++ HTML 白名单净化器完整实现（严格有限状态机词法扫描、防 XSS/mXSS、严格幂等、零 STL、零异常）。
#include "html_sanitizer.hpp"
#include "html_sanitizer_tables.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::html_sanitizer {
namespace {

using detail::BoundedBuffer;
using detail::TagClass;
using detail::TagInfo;

constexpr std::size_t kMaxTagNameLen = 64U;

struct OpenTagEntry final {
  const char* canonical = nullptr;
};

struct DropSubtreeState final {
  bool active = false;
  char tag_name[kMaxTagNameLen]{};
  std::size_t tag_len = 0U;
  std::uint32_t depth = 0U;
};

bool is_valid_config(const SanitizeConfig& cfg) noexcept {
  if (cfg.max_depth == 0U || cfg.max_depth > kHardMaxDepth) return false;
  if (cfg.max_nodes == 0U || cfg.max_nodes > kHardMaxNodes) return false;
  if (cfg.max_output_bytes == 0ULL || cfg.max_output_bytes > kHardMaxOutputBytes) return false;
  return true;
}

bool emit_close_tag(BoundedBuffer& out, const char* const name, const bool write_output) noexcept {
  if (!write_output) return true;
  return out.append_bytes("</", 2U) && out.append_cstr(name) && out.append_char('>');
}

bool check_and_add_node(const SanitizeConfig& cfg, SanitizeStats& stats) noexcept {
  if (stats.node_count >= cfg.max_nodes) {
    stats.has_unsafe_content = true;
    stats.violation_flags |= kViolationNodeLimitExceeded;
    return false;
  }
  ++stats.node_count;
  return true;
}

// 跳过 HTML 注释 <!-- ... --> 或畸形注释，返回结束后的新偏移。
std::size_t skip_html_comment(const char* const src, const std::size_t len, const std::size_t pos) noexcept {
  // pos 指向 '<' 且已确认前缀 "<!--"
  std::size_t i = pos + 4U;
  // 处理 HTML5 畸形短注释 <!--> 与 <!--->
  if (i < len && src[i] == '>') return i + 1U;
  if (i + 1U < len && src[i] == '-' && src[i + 1U] == '>') return i + 2U;
  while (i + 2U < len) {
    if (src[i] == '-' && src[i + 1U] == '-' && src[i + 2U] == '>') {
      return i + 3U;
    }
    ++i;
  }
  return len;
}

// 跳过 <![CDATA[ ... ]]>、<? ... ?> 或 <! ... > 声明。
std::size_t skip_declaration_or_pi(const char* const src, const std::size_t len, const std::size_t pos) noexcept {
  if (pos + 9U <= len && detail::starts_with_ascii_ci(src + pos, len - pos, "<![cdata[")) {
    std::size_t i = pos + 9U;
    while (i + 2U < len) {
      if (src[i] == ']' && src[i + 1U] == ']' && src[i + 2U] == '>') return i + 3U;
      ++i;
    }
    return len;
  }
  if (pos + 2U <= len && src[pos + 1U] == '?') {
    std::size_t i = pos + 2U;
    while (i + 1U < len) {
      if (src[i] == '?' && src[i + 1U] == '>') return i + 2U;
      ++i;
    }
    return len;
  }
  std::size_t i = pos + 2U;
  while (i < len) {
    if (src[i] == '>') return i + 1U;
    ++i;
  }
  return len;
}

// 在不区分大小写扫描标签属性列表，并过滤输出到 attr_buf（仅当 emit_attrs 为真时写出）。
ofsn_status_t parse_and_filter_attributes(
    const char* const src,
    const std::size_t len,
    std::size_t& pos,
    const char* const canonical_tag,
    const bool emit_attrs,
    const std::size_t max_bytes,
    BoundedBuffer& attr_buf,
    SanitizeStats& stats,
    bool* const out_self_closing) noexcept {
  *out_self_closing = false;
  attr_buf.clear();
  BoundedBuffer decoded_val(max_bytes);
  BoundedBuffer norm_uri(max_bytes);
  // 同标签内白名单属性去重位掩码：只保留首个有效白名单属性值。
  std::uint32_t seen_attr_mask = 0U;
  constexpr std::uint32_t kAttrBitHref = 1U << 0U;
  constexpr std::uint32_t kAttrBitSrc = 1U << 1U;
  constexpr std::uint32_t kAttrBitTitle = 1U << 2U;
  constexpr std::uint32_t kAttrBitAlt = 1U << 3U;
  constexpr std::uint32_t kAttrBitRel = 1U << 4U;
  constexpr std::uint32_t kAttrBitDir = 1U << 5U;
  constexpr std::uint32_t kAttrBitWidth = 1U << 6U;
  constexpr std::uint32_t kAttrBitHeight = 1U << 7U;
  constexpr std::uint32_t kAttrBitColspan = 1U << 8U;
  constexpr std::uint32_t kAttrBitRowspan = 1U << 9U;

  while (pos < len) {
    while (pos < len && detail::is_ascii_space(static_cast<unsigned char>(src[pos]))) ++pos;
    if (pos >= len) break;
    if (src[pos] == '>') {
      ++pos;
      return OFSN_OK;
    }
    if (src[pos] == '/') {
      ++pos;
      while (pos < len && detail::is_ascii_space(static_cast<unsigned char>(src[pos]))) ++pos;
      if (pos < len && src[pos] == '>') {
        *out_self_closing = true;
        ++pos;
        return OFSN_OK;
      }
      continue;
    }
    if (src[pos] == '<') {
      // 未闭合标签提前遇到下一个 '<'，按截断容错终止当前标签解析。
      return OFSN_OK;
    }

    const std::size_t name_start = pos;
    while (pos < len && detail::is_attr_name_char(static_cast<unsigned char>(src[pos]))) ++pos;
    const std::size_t name_len = pos - name_start;
    if (name_len == 0U) {
      ++pos;
      continue;
    }

    while (pos < len && detail::is_ascii_space(static_cast<unsigned char>(src[pos]))) ++pos;
    const char* val_ptr = "";
    std::size_t val_len = 0U;
    bool has_value = false;
    if (pos < len && src[pos] == '=') {
      has_value = true;
      ++pos;
      while (pos < len && detail::is_ascii_space(static_cast<unsigned char>(src[pos]))) ++pos;
      if (pos < len && (src[pos] == '"' || src[pos] == '\'')) {
        const char quote = src[pos++];
        const std::size_t v_start = pos;
        while (pos < len && src[pos] != quote) ++pos;
        val_ptr = src + v_start;
        val_len = pos - v_start;
        if (pos < len && src[pos] == quote) ++pos;
      } else {
        const std::size_t v_start = pos;
        while (pos < len && !detail::is_ascii_space(static_cast<unsigned char>(src[pos])) &&
               src[pos] != '>' && src[pos] != '<') {
          ++pos;
        }
        val_ptr = src + v_start;
        val_len = pos - v_start;
      }
    }

    const char* const attr_name = src + name_start;
    if (detail::is_explicit_dangerous_attr(attr_name, name_len)) {
      ++stats.removed_attribute_count;
      stats.has_unsafe_content = true;
      stats.violation_flags |= kViolationDangerousAttr;
      continue;
    }

    // 校验 URI 类属性即使当前标签不被保留也需记入危险 URI 违规（供 validate 审计）。
    const bool is_href = detail::eq_ascii_ci(attr_name, name_len, "href");
    const bool is_src = detail::eq_ascii_ci(attr_name, name_len, "src");
    if (is_href || is_src) {
      decoded_val.clear();
      if (!detail::decode_entities_into(val_ptr, val_len, decoded_val)) {
        stats.violation_flags |= kViolationInputLimitExceeded;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const bool uri_ok = has_value && detail::is_safe_uri_decoded(decoded_val.data(), decoded_val.size(), norm_uri);
      if (!uri_ok) {
        ++stats.removed_attribute_count;
        stats.has_unsafe_content = true;
        stats.violation_flags |= kViolationDangerousUri;
        continue;
      }
      const bool tag_permits =
          (canonical_tag != nullptr) &&
          ((is_href && std::strcmp(canonical_tag, "a") == 0) ||
           (is_src && std::strcmp(canonical_tag, "img") == 0));
      if (!tag_permits) {
        ++stats.removed_attribute_count;
        continue;
      }
      const std::uint32_t uri_bit = is_href ? kAttrBitHref : kAttrBitSrc;
      if ((seen_attr_mask & uri_bit) != 0U) {
        ++stats.removed_attribute_count;
        continue;
      }
      seen_attr_mask |= uri_bit;
      if (emit_attrs) {
        const char* const out_name = is_href ? "href" : "src";
        if (!attr_buf.append_char(' ') || !attr_buf.append_cstr(out_name) ||
            !attr_buf.append_bytes("=\"", 2U) ||
            !detail::append_escaped_html(attr_buf, norm_uri.data(), norm_uri.size()) ||
            !attr_buf.append_char('"')) {
          stats.violation_flags |= kViolationInputLimitExceeded;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
      continue;
    }

    // 其他按标签限定的安全白名单属性。
    const char* out_attr = nullptr;
    std::uint32_t attr_bit = 0U;
    bool numeric_only = false;
    bool dir_only = false;
    if (canonical_tag != nullptr && has_value) {
      if (detail::eq_ascii_ci(attr_name, name_len, "title")) {
        out_attr = "title";
        attr_bit = kAttrBitTitle;
      } else if (detail::eq_ascii_ci(attr_name, name_len, "alt") && std::strcmp(canonical_tag, "img") == 0) {
        out_attr = "alt";
        attr_bit = kAttrBitAlt;
      } else if (detail::eq_ascii_ci(attr_name, name_len, "rel") && std::strcmp(canonical_tag, "a") == 0) {
        out_attr = "rel";
        attr_bit = kAttrBitRel;
      } else if (detail::eq_ascii_ci(attr_name, name_len, "dir")) {
        out_attr = "dir";
        attr_bit = kAttrBitDir;
        dir_only = true;
      } else if ((detail::eq_ascii_ci(attr_name, name_len, "width") ||
                  detail::eq_ascii_ci(attr_name, name_len, "height")) &&
                 std::strcmp(canonical_tag, "img") == 0) {
        const bool is_w = detail::eq_ascii_ci(attr_name, name_len, "width");
        out_attr = is_w ? "width" : "height";
        attr_bit = is_w ? kAttrBitWidth : kAttrBitHeight;
        numeric_only = true;
      } else if ((detail::eq_ascii_ci(attr_name, name_len, "colspan") ||
                  detail::eq_ascii_ci(attr_name, name_len, "rowspan")) &&
                 (std::strcmp(canonical_tag, "td") == 0 || std::strcmp(canonical_tag, "th") == 0)) {
        const bool is_c = detail::eq_ascii_ci(attr_name, name_len, "colspan");
        out_attr = is_c ? "colspan" : "rowspan";
        attr_bit = is_c ? kAttrBitColspan : kAttrBitRowspan;
        numeric_only = true;
      }
    }

    if (out_attr == nullptr) {
      ++stats.removed_attribute_count;
      continue;
    }

    decoded_val.clear();
    if (!detail::decode_entities_into(val_ptr, val_len, decoded_val)) {
      stats.violation_flags |= kViolationInputLimitExceeded;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (numeric_only && !detail::is_positive_ascii_uint(decoded_val.data(), decoded_val.size(), 16384U)) {
      ++stats.removed_attribute_count;
      continue;
    }
    if (dir_only &&
        !detail::eq_ascii_ci(decoded_val.data(), decoded_val.size(), "ltr") &&
        !detail::eq_ascii_ci(decoded_val.data(), decoded_val.size(), "rtl") &&
        !detail::eq_ascii_ci(decoded_val.data(), decoded_val.size(), "auto")) {
      ++stats.removed_attribute_count;
      continue;
    }
    if ((seen_attr_mask & attr_bit) != 0U) {
      ++stats.removed_attribute_count;
      continue;
    }
    seen_attr_mask |= attr_bit;
    if (emit_attrs) {
      if (!attr_buf.append_char(' ') || !attr_buf.append_cstr(out_attr) ||
          !attr_buf.append_bytes("=\"", 2U) ||
          !detail::append_escaped_html(attr_buf, decoded_val.data(), decoded_val.size()) ||
          !attr_buf.append_char('"')) {
        stats.violation_flags |= kViolationInputLimitExceeded;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
  }
  return OFSN_OK;
}

ofsn_status_t run_html_engine(
    const char* const input,
    const std::size_t input_len,
    const SanitizeConfig& config,
    const bool plain_text_mode,
    const bool write_output,
    BoundedBuffer& output,
    SanitizeStats& stats) noexcept {
  stats = SanitizeStats{};
  if (!is_valid_config(config)) return OFSN_ERR_INVALID_ARG;
  if (input == nullptr && input_len != 0U) return OFSN_ERR_NULL_PTR;
  if (static_cast<std::uint64_t>(input_len) > kHardMaxOutputBytes) {
    stats.has_unsafe_content = true;
    stats.violation_flags |= kViolationInputLimitExceeded;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (!detail::validate_strict_utf8(input, input_len)) {
    stats.has_unsafe_content = true;
    stats.violation_flags |= kViolationInvalidUtf8;
    return OFSN_ERR_INVALID_ARG;
  }

  OpenTagEntry open_stack[kHardMaxDepth]{};
  std::uint32_t stack_depth = 0U;
  DropSubtreeState drop{};
  const std::size_t max_out = static_cast<std::size_t>(config.max_output_bytes);
  BoundedBuffer text_scratch(max_out);
  BoundedBuffer attr_scratch(max_out);

  std::size_t pos = 0U;
  while (pos < input_len) {
    // 1. 危险子树跳过状态：完全丢弃一切内部内容直到匹配闭合标签或 EOF。
    if (drop.active) {
      if (input[pos] != '<') {
        ++pos;
        continue;
      }
      // 检测嵌套同名开启标签或匹配闭合标签。
      if (pos + 2U < input_len && input[pos + 1U] == '/' &&
          detail::is_ascii_alpha(static_cast<unsigned char>(input[pos + 2U]))) {
        std::size_t name_end = pos + 2U;
        while (name_end < input_len &&
               detail::is_tag_name_char(static_cast<unsigned char>(input[name_end]))) {
          ++name_end;
        }
        const std::size_t n_len = name_end - (pos + 2U);
        if (n_len == drop.tag_len &&
            detail::eq_ascii_ci(input + pos + 2U, n_len, drop.tag_name)) {
          std::size_t gt = name_end;
          while (gt < input_len && input[gt] != '>') ++gt;
          pos = (gt < input_len) ? (gt + 1U) : input_len;
          if (drop.depth > 1U) {
            --drop.depth;
          } else {
            drop.active = false;
            drop.depth = 0U;
          }
          continue;
        }
      } else if (pos + 1U < input_len &&
                 detail::is_ascii_alpha(static_cast<unsigned char>(input[pos + 1U]))) {
        std::size_t name_end = pos + 1U;
        while (name_end < input_len &&
               detail::is_tag_name_char(static_cast<unsigned char>(input[name_end]))) {
          ++name_end;
        }
        const std::size_t n_len = name_end - (pos + 1U);
        // 仅对可嵌套容器累加嵌套深度；rawtext/rcdata 标签（script/style/iframe/noembed/noframes/noscript 等）不嵌套。
        const bool is_rawtext = detail::is_rawtext_drop_tag(drop.tag_name, drop.tag_len);
        if (!is_rawtext && n_len == drop.tag_len &&
            detail::eq_ascii_ci(input + pos + 1U, n_len, drop.tag_name)) {
          // 扫描同名开启标签直至 '>'，跳过引号内字符，判断 foreign 容器内是否自闭合（如 <svg/>）。
          std::size_t scan = name_end;
          bool nested_self_closing = false;
          while (scan < input_len) {
            const char ch = input[scan];
            if (ch == '"' || ch == '\'') {
              const char q = ch;
              ++scan;
              while (scan < input_len && input[scan] != q) ++scan;
              if (scan < input_len) ++scan;
              continue;
            }
            if (ch == '/') {
              std::size_t k = scan + 1U;
              while (k < input_len && detail::is_ascii_space(static_cast<unsigned char>(input[k]))) ++k;
              if (k < input_len && input[k] == '>') {
                nested_self_closing = true;
                scan = k + 1U;
                break;
              }
              ++scan;
              continue;
            }
            if (ch == '>') {
              ++scan;
              break;
            }
            if (ch == '<') break;
            ++scan;
          }
          const bool is_foreign_drop = detail::is_foreign_container_tag(drop.tag_name, drop.tag_len);
          if (!(is_foreign_drop && nested_self_closing)) {
            if (drop.depth < kHardMaxNodes) ++drop.depth;
          }
          pos = scan;
          continue;
        }
      }
      ++pos;
      continue;
    }

    // 2. 文本段扫描（到下一个 '<'）。
    if (input[pos] != '<') {
      const std::size_t t_start = pos;
      while (pos < input_len && input[pos] != '<') ++pos;
      if (!check_and_add_node(config, stats)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (write_output) {
        text_scratch.clear();
        if (!detail::decode_entities_into(input + t_start, pos - t_start, text_scratch)) {
          stats.violation_flags |= kViolationInputLimitExceeded;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        const bool ok = plain_text_mode
                            ? output.append_bytes(text_scratch.data(), text_scratch.size())
                            : detail::append_escaped_html(output, text_scratch.data(), text_scratch.size());
        if (!ok) {
          stats.violation_flags |= kViolationInputLimitExceeded;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
      continue;
    }

    // 3. 遇到 '<'：判断注释、处理指令/声明、闭合标签、开启标签或孤立 '<'。
    if (pos + 4U <= input_len && std::memcmp(input + pos, "<!--", 4U) == 0) {
      if (!check_and_add_node(config, stats)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      pos = skip_html_comment(input, input_len, pos);
      ++stats.removed_tag_count;
      stats.has_unsafe_content = true;
      stats.violation_flags |= kViolationCommentOrPi;
      continue;
    }
    if (pos + 1U < input_len && (input[pos + 1U] == '!' || input[pos + 1U] == '?')) {
      if (!check_and_add_node(config, stats)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      pos = skip_declaration_or_pi(input, input_len, pos);
      ++stats.removed_tag_count;
      stats.has_unsafe_content = true;
      stats.violation_flags |= kViolationCommentOrPi;
      continue;
    }

    // 3a. 闭合标签 </tag>
    if (pos + 2U <= input_len && input[pos + 1U] == '/' &&
        pos + 2U < input_len && detail::is_ascii_alpha(static_cast<unsigned char>(input[pos + 2U]))) {
      if (!check_and_add_node(config, stats)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      const std::size_t n_start = pos + 2U;
      std::size_t n_end = n_start;
      while (n_end < input_len && detail::is_tag_name_char(static_cast<unsigned char>(input[n_end]))) {
        ++n_end;
      }
      const std::size_t n_len = n_end - n_start;
      std::size_t after = n_end;
      while (after < input_len && input[after] != '>' && input[after] != '<') ++after;
      if (after < input_len && input[after] == '>') ++after;
      pos = after;

      const TagInfo info = detail::classify_tag(input + n_start, n_len, config);
      if (info.kind == TagClass::DangerousSubtree || info.kind == TagClass::DangerousVoid) {
        ++stats.removed_tag_count;
        stats.has_unsafe_content = true;
        stats.violation_flags |= kViolationDangerousTag;
        continue;
      }
      if (info.kind == TagClass::StripTagOnly) {
        ++stats.removed_tag_count;
        stats.has_unsafe_content = true;
        stats.violation_flags |= kViolationDisallowedTag;
        continue;
      }
      if (!plain_text_mode && info.kind == TagClass::AllowedPair && info.canonical != nullptr) {
        // 在开放栈中从栈顶向下寻找最近匹配，按 LIFO 安全闭合全部嵌套项。
        std::uint32_t match_idx = stack_depth;
        for (std::uint32_t k = stack_depth; k > 0U; --k) {
          if (std::strcmp(open_stack[k - 1U].canonical, info.canonical) == 0) {
            match_idx = k - 1U;
            break;
          }
        }
        if (match_idx < stack_depth) {
          while (stack_depth > match_idx) {
            --stack_depth;
            if (!emit_close_tag(output, open_stack[stack_depth].canonical, write_output)) {
              stats.violation_flags |= kViolationInputLimitExceeded;
              return OFSN_ERR_RESOURCE_EXHAUSTED;
            }
          }
        }
      }
      continue;
    }

    // 3b. 开启标签 <tag ...>
    if (pos + 1U < input_len && detail::is_ascii_alpha(static_cast<unsigned char>(input[pos + 1U]))) {
      const std::size_t n_start = pos + 1U;
      std::size_t n_end = n_start;
      while (n_end < input_len && detail::is_tag_name_char(static_cast<unsigned char>(input[n_end]))) {
        ++n_end;
      }
      const std::size_t n_len = n_end - n_start;
      pos = n_end;

      if (!check_and_add_node(config, stats)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      const TagInfo info = detail::classify_tag(input + n_start, n_len, config);
      bool self_closing = false;
      const bool emit_attrs = (!plain_text_mode) && write_output &&
                              (info.kind == TagClass::AllowedPair || info.kind == TagClass::AllowedVoid);
      const ofsn_status_t attr_st = parse_and_filter_attributes(
          input, input_len, pos, info.canonical, emit_attrs, max_out, attr_scratch, stats, &self_closing);
      if (attr_st != OFSN_OK) return attr_st;

      if (info.kind == TagClass::DangerousSubtree) {
        ++stats.removed_tag_count;
        stats.has_unsafe_content = true;
        stats.violation_flags |= kViolationDangerousTag;
        // 仅 foreign 命名空间（svg/math）支持 '/>' 自闭合；非 foreign 危险容器标签一律无条件进入 drop.active。
        const bool is_foreign = detail::is_foreign_container_tag(input + n_start, n_len);
        if (!is_foreign || !self_closing) {
          drop.active = true;
          drop.depth = 1U;
          drop.tag_len = n_len < (kMaxTagNameLen - 1U) ? n_len : (kMaxTagNameLen - 1U);
          for (std::size_t j = 0U; j < drop.tag_len; ++j) {
            drop.tag_name[j] = static_cast<char>(detail::ascii_lower(static_cast<unsigned char>(input[n_start + j])));
          }
          drop.tag_name[drop.tag_len] = '\0';
        }
        continue;
      }
      if (info.kind == TagClass::DangerousVoid) {
        ++stats.removed_tag_count;
        stats.has_unsafe_content = true;
        stats.violation_flags |= kViolationDangerousTag;
        continue;
      }
      if (info.kind == TagClass::StripTagOnly) {
        ++stats.removed_tag_count;
        stats.has_unsafe_content = true;
        stats.violation_flags |= kViolationDisallowedTag;
        continue;
      }

      if (plain_text_mode) {
        // 纯文本提取模式下块级/换行标签适当输出换行以保留可读性。
        if (write_output && info.canonical != nullptr &&
            (std::strcmp(info.canonical, "br") == 0 || std::strcmp(info.canonical, "hr") == 0)) {
          if (!output.append_char('\n')) {
            stats.violation_flags |= kViolationInputLimitExceeded;
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          }
        }
        continue;
      }

      if (info.kind == TagClass::AllowedVoid) {
        if (write_output) {
          if (!output.append_char('<') || !output.append_cstr(info.canonical) ||
              !output.append_bytes(attr_scratch.data(), attr_scratch.size()) ||
              !output.append_char('>')) {
            stats.violation_flags |= kViolationInputLimitExceeded;
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          }
        }
        continue;
      }

      // AllowedPair：严格检查嵌套深度硬上限。
      if (stack_depth >= config.max_depth) {
        stats.has_unsafe_content = true;
        stats.violation_flags |= kViolationDepthExceeded;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const std::uint32_t next_depth = stack_depth + 1U;
      if (next_depth > stats.max_depth_observed) stats.max_depth_observed = next_depth;

      if (write_output) {
        if (!output.append_char('<') || !output.append_cstr(info.canonical) ||
            !output.append_bytes(attr_scratch.data(), attr_scratch.size()) ||
            !output.append_char('>')) {
          stats.violation_flags |= kViolationInputLimitExceeded;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
      if (self_closing) {
        if (!emit_close_tag(output, info.canonical, write_output)) {
          stats.violation_flags |= kViolationInputLimitExceeded;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      } else {
        open_stack[stack_depth++].canonical = info.canonical;
      }
      continue;
    }

    // 3c. 孤立 '<' 视作普通文本并安全转义。
    if (!check_and_add_node(config, stats)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (write_output) {
      const bool ok = plain_text_mode ? output.append_char('<') : output.append_bytes("&lt;", 4U);
      if (!ok) {
        stats.violation_flags |= kViolationInputLimitExceeded;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
    ++pos;
  }

  // 自动按 LIFO 闭合所有遗留未闭合白名单标签，保证良构与严格幂等性。
  if (!plain_text_mode) {
    while (stack_depth > 0U) {
      --stack_depth;
      if (!emit_close_tag(output, open_stack[stack_depth].canonical, write_output)) {
        stats.violation_flags |= kViolationInputLimitExceeded;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
  }
  return OFSN_OK;
}

ofsn_status_t copy_out_buffer(
    const BoundedBuffer& buf,
    char* const out_buf,
    const std::size_t out_cap,
    std::size_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = buf.size();
  if (out_buf == nullptr && out_cap == 0U) return OFSN_OK;
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < buf.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (buf.size() > 0U) std::memcpy(out_buf, buf.data(), buf.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t sanitize_html(
    const char* const input,
    const std::size_t input_len,
    const SanitizeConfig& config,
    char* const out_buf,
    const std::size_t out_cap,
    std::size_t* const out_len,
    SanitizeStats* const out_stats) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  SanitizeStats stats{};
  const std::size_t cap = is_valid_config(config) ? static_cast<std::size_t>(config.max_output_bytes) : 0U;
  BoundedBuffer out(cap);
  const ofsn_status_t st = run_html_engine(input, input_len, config, false, true, out, stats);
  if (out_stats != nullptr) *out_stats = stats;
  if (st != OFSN_OK) return st;
  return copy_out_buffer(out, out_buf, out_cap, out_len);
}

ofsn_status_t sanitize_html_sink(
    const char* const input,
    const std::size_t input_len,
    const SanitizeConfig& config,
    const OutputSinkFn sink,
    void* const user_ctx,
    SanitizeStats* const out_stats) noexcept {
  if (sink == nullptr) return OFSN_ERR_NULL_PTR;
  SanitizeStats stats{};
  const std::size_t cap = is_valid_config(config) ? static_cast<std::size_t>(config.max_output_bytes) : 0U;
  BoundedBuffer out(cap);
  const ofsn_status_t st = run_html_engine(input, input_len, config, false, true, out, stats);
  if (out_stats != nullptr) *out_stats = stats;
  if (st != OFSN_OK) return st;
  return sink(out.data(), out.size(), user_ctx) ? OFSN_OK : OFSN_ERR_RESOURCE_EXHAUSTED;
}

ofsn_status_t extract_plain_text(
    const char* const input,
    const std::size_t input_len,
    const std::uint64_t max_output_bytes,
    char* const out_buf,
    const std::size_t out_cap,
    std::size_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0U)) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (max_output_bytes == 0ULL || max_output_bytes > kHardMaxOutputBytes) return OFSN_ERR_INVALID_ARG;
  SanitizeConfig cfg{};
  cfg.max_output_bytes = max_output_bytes;
  SanitizeStats stats{};
  BoundedBuffer out(static_cast<std::size_t>(max_output_bytes));
  const ofsn_status_t st = run_html_engine(input, input_len, cfg, true, true, out, stats);
  if (st != OFSN_OK) return st;
  return copy_out_buffer(out, out_buf, out_cap, out_len);
}

ofsn_status_t validate_html(
    const char* const input,
    const std::size_t input_len,
    const SanitizeConfig& config,
    SanitizeStats* const out_stats) noexcept {
  if (out_stats == nullptr) return OFSN_ERR_NULL_PTR;
  *out_stats = SanitizeStats{};
  if (!is_valid_config(config)) return OFSN_ERR_INVALID_ARG;
  BoundedBuffer dummy(0U);
  SanitizeStats stats{};
  const ofsn_status_t st = run_html_engine(input, input_len, config, false, false, dummy, stats);
  *out_stats = stats;
  return st;
}

}  // namespace ofsl::html_sanitizer

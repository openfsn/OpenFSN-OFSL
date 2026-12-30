// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_xml 单元完整实现：零 DTD/零 XXE/零 XInclude 严格 XML 解析、序列化、校验与路径文本查询（零未授权 STL、零异常）。

#include "format_xml_core.h"
#include "format_xml_internal.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::format_xml {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

struct ResolvedParseConfig final {
  std::uint32_t max_depth = detail::kXmlHardMaxDepth;
  std::uint32_t max_nodes = detail::kXmlHardMaxNodes;
  std::uint64_t max_bytes = detail::kXmlHardMaxBytes;
  bool preserve_whitespace = false;
};

struct ResolvedStringifyConfig final {
  std::uint32_t indent = 0U;
  bool xml_declaration = false;
};

bool parse_u64_decimal(const char* const s, const std::size_t len, std::uint64_t* const out) noexcept {
  if (s == nullptr || len == 0U || len > 20U || out == nullptr) return false;
  std::uint64_t v = 0ULL;
  const auto r = std::from_chars(s, s + len, v);
  if (r.ec != std::errc{} || r.ptr != s + len) return false;
  *out = v;
  return true;
}

ofsn_status_t decode_parse_options(
    const std::uint8_t* const raw,
    const std::uint64_t raw_len,
    ResolvedParseConfig* const out_cfg) noexcept {
  *out_cfg = ResolvedParseConfig{};
  if (raw_len == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw_len == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (raw_len > 65536ULL) return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;

  ByteStorage buf;
  const ofsn_status_t copy_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    buf.assign(raw, raw + static_cast<std::size_t>(raw_len));
  });
  if (copy_st != OFSN_OK) return copy_st;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
  }
  if (const auto* f = obj.findMember("maxDepth"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kXmlHardMaxDepth) {
      return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
    }
    out_cfg->max_depth = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxNodes"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kXmlHardMaxNodes) {
      return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
    }
    out_cfg->max_nodes = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxBytes"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    std::uint64_t val = 0ULL;
    if (f->kind == CanonicalJsonValue::Kind::unsigned_integer) {
      val = f->unsignedValue;
    } else if (f->kind == CanonicalJsonValue::Kind::string) {
      if (!parse_u64_decimal(f->stringValue.data(), f->stringValue.size(), &val)) {
        return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
      }
    } else {
      return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
    }
    if (val == 0ULL || val > detail::kXmlHardMaxBytes) return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
    out_cfg->max_bytes = val;
  }
  if (const auto* f = obj.findMember("preserveWhitespace"); f != nullptr) {
    if (f->kind != CanonicalJsonValue::Kind::boolean) return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
    out_cfg->preserve_whitespace = f->booleanValue;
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
  if (raw_len > 65536ULL) return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;

  ByteStorage buf;
  const ofsn_status_t copy_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    buf.assign(raw, raw + static_cast<std::size_t>(raw_len));
  });
  if (copy_st != OFSN_OK) return copy_st;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
  }
  if (const auto* f = obj.findMember("indent"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue > 8ULL) {
      return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
    }
    out_cfg->indent = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("xmlDeclaration"); f != nullptr) {
    if (f->kind != CanonicalJsonValue::Kind::boolean) return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
    out_cfg->xml_declaration = f->booleanValue;
  }
  return OFSN_OK;
}

bool is_forbidden_dtd_decl(const char* const s, const std::size_t rem) noexcept {
  return detail::starts_with_ci(s, rem, "<!doctype") ||
         detail::starts_with_ci(s, rem, "<!entity") ||
         detail::starts_with_ci(s, rem, "<!element") ||
         detail::starts_with_ci(s, rem, "<!attlist") ||
         detail::starts_with_ci(s, rem, "<!notation");
}

bool is_xinclude_token(const char* const s, const std::size_t len) noexcept {
  if (detail::eq_ascii_ci(s, len, "xi:include") || detail::eq_ascii_ci(s, len, "xinclude:include")) {
    return true;
  }
  static constexpr const char kNs[] = "http://www.w3.org/2001/xinclude";
  if (len >= sizeof(kNs) - 1U) {
    for (std::size_t i = 0U; i + (sizeof(kNs) - 1U) <= len; ++i) {
      if (detail::eq_ascii_ci(s + i, sizeof(kNs) - 1U, kNs)) return true;
    }
  }
  return false;
}

void trim_xml_whitespace(TextStorage& s) noexcept {
  std::size_t start = 0U;
  while (start < s.size() && detail::is_xml_space(static_cast<unsigned char>(s[start]))) ++start;
  std::size_t end = s.size();
  while (end > start && detail::is_xml_space(static_cast<unsigned char>(s[end - 1U]))) --end;
  if (start == 0U && end == s.size()) return;
  if (start >= end) {
    s.clear();
  } else {
    s.erase(end);
    s.erase(0U, start);
  }
}

struct XmlParseReport final {
  ofsn_status_t status = OFSN_OK;
  const char* error_code = nullptr;
  const char* error_message = nullptr;
  detail::XmlDocument doc;
};

// 严格零 DTD/零 XXE/零 XInclude 迭代式 XML 解析器。
XmlParseReport parse_xml_strict(
    const char* const input,
    const std::size_t len,
    const ResolvedParseConfig& cfg) {
  XmlParseReport rep{};
  if (static_cast<std::uint64_t>(len) > cfg.max_bytes) {
    rep.status = OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
    rep.error_code = "XML_NODE_LIMIT_EXCEEDED";
    rep.error_message = "input exceeds maxBytes";
    return rep;
  }
  if (!detail::validate_strict_utf8_xml(input, len)) {
    rep.status = OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
    rep.error_code = "XML_SYNTAX_ERROR";
    rep.error_message = "invalid UTF-8 or forbidden XML control character";
    return rep;
  }

  std::size_t pos = 0U;
  // 跳过可选 UTF-8 BOM。
  if (len >= 3U && static_cast<unsigned char>(input[0]) == 0xEFU &&
      static_cast<unsigned char>(input[1]) == 0xBBU &&
      static_cast<unsigned char>(input[2]) == 0xBFU) {
    pos = 3U;
  }

  ValueStorage<std::uint32_t> stack;
  bool seen_root = false;
  bool seen_prolog_xml_decl = false;

  const auto fail = [&](const ofsn_status_t st, const char* const code, const char* const msg) -> XmlParseReport {
    rep.status = st;
    rep.error_code = code;
    rep.error_message = msg;
    return rep;
  };

  while (pos < len) {
    if (input[pos] != '<') {
      const std::size_t start = pos;
      while (pos < len && input[pos] != '<') {
        if (pos + 2U < len && input[pos] == ']' && input[pos + 1U] == ']' && input[pos + 2U] == '>') {
          return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "illegal ]]> in character data");
        }
        ++pos;
      }
      if (stack.empty()) {
        for (std::size_t i = start; i < pos; ++i) {
          if (!detail::is_xml_space(static_cast<unsigned char>(input[i]))) {
            return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "character data outside root element");
          }
        }
        continue;
      }
      TextStorage decoded;
      const ofsn_status_t dec_st = detail::decode_xml_entities(input + start, pos - start, cfg.max_bytes, decoded);
      if (dec_st == OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN) {
        return fail(dec_st, "XML_DTD_FORBIDDEN", "custom entity reference is forbidden");
      }
      if (dec_st != OFSN_OK) {
        return fail(dec_st, dec_st == OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED ? "XML_NODE_LIMIT_EXCEEDED" : "XML_SYNTAX_ERROR",
                    "invalid entity or text limit exceeded");
      }
      if (!cfg.preserve_whitespace) {
        bool all_ws = true;
        for (const char c : decoded) {
          if (!detail::is_xml_space(static_cast<unsigned char>(c))) {
            all_ws = false;
            break;
          }
        }
        if (all_ws) continue;
      }
      auto& parent = rep.doc.pool[stack.back()];
      if (parent.text.size() + decoded.size() > cfg.max_bytes) {
        return fail(OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED, "XML_NODE_LIMIT_EXCEEDED", "text exceeds maxBytes");
      }
      parent.text.append(decoded.data(), decoded.size());
      continue;
    }

    // 遇到 '<'。
    const std::size_t rem = len - pos;
    if (rem >= 2U && input[pos + 1U] == '!') {
      // 1. 铁律零 DTD/ENTITY/ELEMENT/ATTLIST/NOTATION。
      if (is_forbidden_dtd_decl(input + pos, rem)) {
        return fail(OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN, "XML_DTD_FORBIDDEN", "DTD and ENTITY declarations are strictly forbidden");
      }
      // 2. 注释 <!-- ... -->
      if (rem >= 4U && std::memcmp(input + pos, "<!--", 4U) == 0) {
        std::size_t i = pos + 4U;
        bool closed = false;
        while (i + 2U < len) {
          if (input[i] == '-' && input[i + 1U] == '-') {
            if (input[i + 2U] == '>') {
              pos = i + 3U;
              closed = true;
              break;
            }
            return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "double hyphen inside XML comment");
          }
          ++i;
        }
        if (!closed) return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unterminated XML comment");
        continue;
      }
      // 3. CDATA <![CDATA[ ... ]]>
      if (rem >= 9U && std::memcmp(input + pos, "<![CDATA[", 9U) == 0) {
        if (stack.empty()) {
          return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "CDATA outside root element");
        }
        std::size_t i = pos + 9U;
        bool closed = false;
        while (i + 2U < len) {
          if (input[i] == ']' && input[i + 1U] == ']' && input[i + 2U] == '>') {
            auto& parent = rep.doc.pool[stack.back()];
            const std::size_t c_len = i - (pos + 9U);
            if (parent.text.size() + c_len > cfg.max_bytes) {
              return fail(OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED, "XML_NODE_LIMIT_EXCEEDED", "CDATA exceeds maxBytes");
            }
            parent.text.append(input + pos + 9U, c_len);
            pos = i + 3U;
            closed = true;
            break;
          }
          ++i;
        }
        if (!closed) return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unterminated CDATA section");
        continue;
      }
      return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unsupported markup declaration");
    }

    // 处理指令 <? ... ?>
    if (rem >= 2U && input[pos + 1U] == '?') {
      const std::size_t t_start = pos + 2U;
      std::size_t t_end = t_start;
      while (t_end < len && detail::is_xml_name_char(static_cast<unsigned char>(input[t_end]))) ++t_end;
      if (t_end == t_start || !detail::is_valid_xml_name(input + t_start, t_end - t_start)) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "invalid processing instruction target");
      }
      if (detail::eq_ascii_ci(input + t_start, t_end - t_start, "xml")) {
        if (seen_root || seen_prolog_xml_decl || !stack.empty()) {
          return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "misplaced XML declaration");
        }
        seen_prolog_xml_decl = true;
      }
      std::size_t i = t_end;
      bool closed = false;
      while (i + 1U < len) {
        if (input[i] == '?' && input[i + 1U] == '>') {
          pos = i + 2U;
          closed = true;
          break;
        }
        ++i;
      }
      if (!closed) return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unterminated processing instruction");
      continue;
    }

    // 闭合标签 </name>
    if (rem >= 2U && input[pos + 1U] == '/') {
      if (stack.empty()) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unexpected closing tag");
      }
      const std::size_t n_start = pos + 2U;
      std::size_t n_end = n_start;
      while (n_end < len && detail::is_xml_name_char(static_cast<unsigned char>(input[n_end]))) ++n_end;
      const std::size_t n_len = n_end - n_start;
      if (!detail::is_valid_xml_name(input + n_start, n_len)) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "invalid closing tag name");
      }
      std::size_t cur = n_end;
      while (cur < len && detail::is_xml_space(static_cast<unsigned char>(input[cur]))) ++cur;
      if (cur >= len || input[cur] != '>') {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unterminated closing tag");
      }
      auto& top_el = rep.doc.pool[stack.back()];
      if (top_el.name.size() != n_len || std::memcmp(top_el.name.data(), input + n_start, n_len) != 0) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "mismatched closing tag");
      }
      if (!cfg.preserve_whitespace) trim_xml_whitespace(top_el.text);
      stack.pop_back();
      pos = cur + 1U;
      continue;
    }

    // 开启标签 <name attrs... /?>
    if (stack.empty() && seen_root) {
      return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "multiple root elements forbidden");
    }
    const std::size_t n_start = pos + 1U;
    std::size_t n_end = n_start;
    while (n_end < len && detail::is_xml_name_char(static_cast<unsigned char>(input[n_end]))) ++n_end;
    const std::size_t n_len = n_end - n_start;
    if (!detail::is_valid_xml_name(input + n_start, n_len)) {
      return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "invalid start tag name");
    }
    if (is_xinclude_token(input + n_start, n_len)) {
      return fail(OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN, "XML_DTD_FORBIDDEN", "XInclude is strictly forbidden");
    }

    const std::uint32_t next_depth = static_cast<std::uint32_t>(stack.size()) + 1U;
    if (next_depth > cfg.max_depth) {
      return fail(OFSN_FORMAT_XML_ERR_XML_DEPTH_EXCEEDED, "XML_DEPTH_EXCEEDED", "nesting depth exceeds maxDepth");
    }
    if (next_depth > rep.doc.max_depth_observed) rep.doc.max_depth_observed = next_depth;

    if (rep.doc.node_count >= cfg.max_nodes) {
      return fail(OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED, "XML_NODE_LIMIT_EXCEEDED", "node count exceeds maxNodes");
    }
    ++rep.doc.node_count;

    detail::XmlElement el;
    el.name.assign(input + n_start, n_len);

    std::size_t cur = n_end;
    bool self_closing = false;
    while (true) {
      const std::size_t ws_start = cur;
      while (cur < len && detail::is_xml_space(static_cast<unsigned char>(input[cur]))) ++cur;
      if (cur >= len) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unterminated start tag");
      }
      if (input[cur] == '>') {
        ++cur;
        break;
      }
      if (input[cur] == '/') {
        if (cur + 1U >= len || input[cur + 1U] != '>') {
          return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "invalid self-closing tag");
        }
        self_closing = true;
        cur += 2U;
        break;
      }
      if (cur == ws_start) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "missing whitespace before attribute");
      }

      const std::size_t a_start = cur;
      while (cur < len && detail::is_xml_name_char(static_cast<unsigned char>(input[cur]))) ++cur;
      const std::size_t a_len = cur - a_start;
      if (!detail::is_valid_xml_name(input + a_start, a_len)) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "invalid attribute name");
      }
      while (cur < len && detail::is_xml_space(static_cast<unsigned char>(input[cur]))) ++cur;
      if (cur >= len || input[cur] != '=') {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "missing '=' after attribute name");
      }
      ++cur;
      while (cur < len && detail::is_xml_space(static_cast<unsigned char>(input[cur]))) ++cur;
      if (cur >= len || (input[cur] != '"' && input[cur] != '\'')) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "attribute value must be quoted");
      }
      const char q = input[cur++];
      const std::size_t v_start = cur;
      while (cur < len && input[cur] != q) {
        if (input[cur] == '<') {
          return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unescaped '<' inside attribute value");
        }
        ++cur;
      }
      if (cur >= len) {
        return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unterminated attribute value");
      }
      const std::size_t v_len = cur - v_start;
      ++cur;

      if (rep.doc.node_count >= cfg.max_nodes) {
        return fail(OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED, "XML_NODE_LIMIT_EXCEEDED", "attribute count exceeds maxNodes");
      }
      ++rep.doc.node_count;

      TextStorage a_name(input + a_start, a_len);
      for (const auto& existing : el.attrs) {
        if (existing.name == a_name) {
          return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "duplicate attribute name");
        }
      }
      TextStorage a_val;
      const ofsn_status_t dec_st = detail::decode_xml_entities(input + v_start, v_len, cfg.max_bytes, a_val);
      if (dec_st == OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN) {
        return fail(dec_st, "XML_DTD_FORBIDDEN", "custom entity in attribute is forbidden");
      }
      if (dec_st != OFSN_OK) {
        return fail(dec_st, "XML_SYNTAX_ERROR", "invalid entity in attribute");
      }
      if (is_xinclude_token(a_name.data(), a_name.size()) || is_xinclude_token(a_val.data(), a_val.size())) {
        return fail(OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN, "XML_DTD_FORBIDDEN", "XInclude namespace is forbidden");
      }
      el.attrs.push_back({std::move(a_name), std::move(a_val)});
    }

    const std::uint32_t new_idx = static_cast<std::uint32_t>(rep.doc.pool.size());
    rep.doc.pool.push_back(std::move(el));
    if (stack.empty()) {
      rep.doc.root_index = new_idx;
      seen_root = true;
    } else {
      rep.doc.pool[stack.back()].children.push_back(new_idx);
    }
    if (!self_closing) {
      stack.push_back(new_idx);
    }
    pos = cur;
  }

  if (!seen_root) {
    return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "empty XML document");
  }
  if (!stack.empty()) {
    return fail(OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR, "XML_SYNTAX_ERROR", "unclosed XML element");
  }
  return rep;
}

bool render_xml_document(
    const detail::XmlDocument& doc,
    const ResolvedStringifyConfig& cfg,
    TextStorage& out) {
  if (doc.root_index >= doc.pool.size()) return false;
  if (cfg.xml_declaration) {
    out.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>", 38U);
    if (cfg.indent > 0U) out.push_back('\n');
  }
  struct Frame final {
    std::uint32_t idx = 0U;
    std::uint32_t depth = 0U;
    std::size_t child_pos = 0U;
    bool opened = false;
  };
  ValueStorage<Frame> stack;
  stack.push_back({doc.root_index, 0U, 0U, false});

  const auto append_indent = [&](const std::uint32_t depth) -> bool {
    if (cfg.indent == 0U) return true;
    const std::size_t spaces = static_cast<std::size_t>(depth) * static_cast<std::size_t>(cfg.indent);
    if (out.size() + spaces > detail::kXmlHardMaxBytes) return false;
    out.append(spaces, ' ');
    return true;
  };

  while (!stack.empty()) {
    Frame& f = stack.back();
    const detail::XmlElement& el = doc.pool[f.idx];
    if (!f.opened) {
      f.opened = true;
      if (!append_indent(f.depth)) return false;
      if (out.size() + el.name.size() + 4U > detail::kXmlHardMaxBytes) return false;
      out.push_back('<');
      out.append(el.name.data(), el.name.size());
      for (const auto& a : el.attrs) {
        if (out.size() + a.name.size() + 4U > detail::kXmlHardMaxBytes) return false;
        out.push_back(' ');
        out.append(a.name.data(), a.name.size());
        out.append("=\"", 2U);
        if (!detail::append_xml_escaped(out, a.value, true, detail::kXmlHardMaxBytes)) return false;
        out.push_back('"');
      }
      if (el.children.empty() && el.text.empty()) {
        if (out.size() + 3U > detail::kXmlHardMaxBytes) return false;
        out.append("/>", 2U);
        if (cfg.indent > 0U && stack.size() > 1U) out.push_back('\n');
        stack.pop_back();
        continue;
      }
      out.push_back('>');
      if (!el.text.empty()) {
        if (!detail::append_xml_escaped(out, el.text, false, detail::kXmlHardMaxBytes)) return false;
      }
      if (!el.children.empty() && cfg.indent > 0U) out.push_back('\n');
    }

    if (f.child_pos < el.children.size()) {
      const std::uint32_t child_idx = el.children[f.child_pos++];
      stack.push_back({child_idx, f.depth + 1U, 0U, false});
      continue;
    }

    if (!el.children.empty() && cfg.indent > 0U) {
      if (!append_indent(f.depth)) return false;
    }
    if (out.size() + el.name.size() + 4U > detail::kXmlHardMaxBytes) return false;
    out.append("</", 2U);
    out.append(el.name.data(), el.name.size());
    out.push_back('>');
    if (cfg.indent > 0U && stack.size() > 1U) out.push_back('\n');
    stack.pop_back();
  }
  return true;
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
  if (input_len > cfg.max_bytes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto rep = parse_xml_strict(input, static_cast<std::size_t>(input_len), cfg);
    if (rep.status != OFSN_OK) {
      inner_st = rep.status;
      return;
    }
    TextStorage json_out;
    if (!detail::serialize_dom_to_json(rep.doc, cfg.max_bytes, json_out)) {
      inner_st = OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(json_out.data(), json_out.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t stringify(
    const char* const document_json,
    const std::uint64_t document_json_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (document_json == nullptr && document_json_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;

  ResolvedStringifyConfig cfg{};
  const ofsn_status_t opt_st = decode_stringify_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (document_json_len > detail::kXmlHardMaxBytes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    detail::XmlDocument doc;
    const ofsn_status_t dom_st = detail::parse_json_to_xml_dom(
        document_json, static_cast<std::size_t>(document_json_len), doc);
    if (dom_st != OFSN_OK) {
      inner_st = dom_st;
      return;
    }
    TextStorage xml_out;
    if (!render_xml_document(doc, cfg, xml_out)) {
      inner_st = OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(xml_out.data(), xml_out.size(), out_buf, out_cap, out_len);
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
    XmlParseReport rep{};
    if (input_len > cfg.max_bytes) {
      rep.status = OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
      rep.error_code = "XML_NODE_LIMIT_EXCEEDED";
      rep.error_message = "input exceeds maxBytes";
    } else {
      rep = parse_xml_strict(input, static_cast<std::size_t>(input_len), cfg);
    }

    const bool ok = rep.status == OFSN_OK;
    CanonicalJsonValue result = CanonicalJsonValue::emptyObject();
    result.setMember("errorCode", ok || rep.error_code == nullptr
                                      ? CanonicalJsonValue{}
                                      : CanonicalJsonValue::text(rep.error_code));
    result.setMember("errorMessage", ok || rep.error_message == nullptr
                                         ? CanonicalJsonValue{}
                                         : CanonicalJsonValue::text(rep.error_message));
    result.setMember("maxDepthObserved", CanonicalJsonValue::unsignedInteger(rep.doc.max_depth_observed));
    result.setMember("nodeCount", CanonicalJsonValue::unsignedInteger(rep.doc.node_count));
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

ofsn_status_t queryText(
    const char* const input,
    const std::uint64_t input_len,
    const char* const element_path,
    const std::uint64_t element_path_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if ((input == nullptr && input_len != 0ULL) || (element_path == nullptr && element_path_len != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  *out_len = 0ULL;

  ResolvedParseConfig cfg{};
  const ofsn_status_t opt_st = decode_parse_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (element_path_len == 0ULL || element_path_len > 4096ULL) {
    return OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
  }
  if (input_len > cfg.max_bytes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    // 解析斜杠路径（兼容 /root/a/b 与 root/a/b）。
    ValueStorage<TextStorage> segments;
    std::size_t p = 0U;
    const std::size_t plen = static_cast<std::size_t>(element_path_len);
    if (p < plen && element_path[p] == '/') ++p;
    while (p < plen) {
      std::size_t next = p;
      while (next < plen && element_path[next] != '/') ++next;
      if (next == p || !detail::is_valid_xml_name(element_path + p, next - p)) {
        inner_st = OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
        return;
      }
      segments.push_back(TextStorage(element_path + p, next - p));
      p = (next < plen) ? (next + 1U) : plen;
    }
    if (segments.empty() || segments.size() > detail::kXmlHardMaxDepth) {
      inner_st = OFSN_FORMAT_XML_ERR_XML_INVALID_OPTIONS;
      return;
    }

    const auto rep = parse_xml_strict(input, static_cast<std::size_t>(input_len), cfg);
    if (rep.status != OFSN_OK) {
      inner_st = rep.status;
      return;
    }

    CanonicalJsonValue matches = CanonicalJsonValue::emptyArray();
    if (rep.doc.root_index < rep.doc.pool.size() &&
        rep.doc.pool[rep.doc.root_index].name == segments[0]) {
      struct Visit final {
        std::uint32_t idx = 0U;
        std::size_t seg_pos = 0U;
      };
      ValueStorage<Visit> work;
      work.push_back({rep.doc.root_index, 0U});
      while (!work.empty()) {
        const Visit v = work.back();
        work.pop_back();
        const auto& el = rep.doc.pool[v.idx];
        if (v.seg_pos + 1U == segments.size()) {
          matches.pushElement(CanonicalJsonValue::text(el.text.data(), el.text.size()));
          continue;
        }
        const TextStorage& want = segments[v.seg_pos + 1U];
        for (std::size_t i = el.children.size(); i > 0U; --i) {
          const std::uint32_t c_idx = el.children[i - 1U];
          if (rep.doc.pool[c_idx].name == want) {
            work.push_back({c_idx, v.seg_pos + 1U});
          }
        }
      }
    }

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            matches, encoded, JsonBudget{cfg.max_bytes + 4096ULL, cfg.max_bytes + 4096ULL, 16U, cfg.max_nodes + 16U})) {
      inner_st = OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

}  // namespace ofsl::format_xml

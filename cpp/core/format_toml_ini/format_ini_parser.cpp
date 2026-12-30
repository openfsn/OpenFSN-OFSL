// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// 严格 INI 解析器、校验器与确定性序列化器（拒重复键、拒控制符与 CR/LF 注入、零未授权 STL、零异常）。

#include "format_toml_ini_internal.hpp"

#include <algorithm>
#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::format_toml_ini::detail {
namespace {

bool is_ini_forbidden_ctrl(const unsigned char c) noexcept {
  return c == 0x7FU || (c < 0x20U && c != '\t');
}

bool contains_forbidden_ctrl(const char* const s, const std::size_t len, const bool forbid_eol) noexcept {
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    if (forbid_eol && (c == '\r' || c == '\n')) return true;
    if (is_ini_forbidden_ctrl(c)) return true;
  }
  return false;
}

void trim_horizontal(const char* const data, std::size_t& start, std::size_t& end) noexcept {
  while (start < end && (data[start] == ' ' || data[start] == '\t')) ++start;
  while (end > start && (data[end - 1U] == ' ' || data[end - 1U] == '\t')) --end;
}

bool is_valid_ini_key(const char* const s, const std::size_t len) noexcept {
  if (len == 0U) return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    if (c < 0x20U || c == 0x7FU || c == '=' || c == '[' || c == ']' || c == ';' || c == '#') {
      return false;
    }
  }
  return true;
}

bool is_valid_ini_section(const char* const s, const std::size_t len) noexcept {
  if (len == 0U) return false;
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    if (c < 0x20U || c == 0x7FU || c == '[' || c == ']') return false;
  }
  return true;
}

bool append_ini_scalar(const DocNode& n, TextStorage& out) {
  switch (n.kind) {
    case NodeKind::String: {
      if (contains_forbidden_ctrl(n.str_val.data(), n.str_val.size(), true)) return false;
      bool need_quote = false;
      if (!n.str_val.empty() &&
          (n.str_val.front() == ' ' || n.str_val.front() == '\t' ||
           n.str_val.back() == ' ' || n.str_val.back() == '\t')) {
        need_quote = true;
      }
      for (const char c : n.str_val) {
        if (c == ';' || c == '#' || c == '"') {
          need_quote = true;
          break;
        }
      }
      if (!need_quote) {
        if (out.size() + n.str_val.size() > kHardMaxBytes) return false;
        out.append(n.str_val.data(), n.str_val.size());
        return true;
      }
      return append_json_escaped(out, n.str_val, kHardMaxBytes);
    }
    case NodeKind::Bool:
      out.append(n.bool_val ? "true" : "false", n.bool_val ? 4U : 5U);
      return out.size() <= kHardMaxBytes;
    case NodeKind::Int64: {
      char buf[32]{};
      const auto r = std::to_chars(buf, buf + sizeof(buf), n.int_val);
      out.append(buf, static_cast<std::size_t>(r.ptr - buf));
      return out.size() <= kHardMaxBytes;
    }
    case NodeKind::Float64: {
      char buf[64]{};
      const auto r = std::to_chars(buf, buf + sizeof(buf), n.float_val, std::chars_format::general);
      out.append(buf, static_cast<std::size_t>(r.ptr - buf));
      return out.size() <= kHardMaxBytes;
    }
    default:
      return false;
  }
}

}  // namespace

FormatReport parse_ini_document(const char* const input, const std::size_t len, const IniConfig& cfg) {
  FormatReport rep{};
  if (static_cast<std::uint64_t>(len) > cfg.max_bytes) {
    rep.status = OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
    rep.error_code = "TOML_LIMIT_EXCEEDED";
    rep.error_message = make_sanitized_line_error("INI input exceeds maxBytes", 0U);
    return rep;
  }
  if (!validate_strict_utf8(input, len)) {
    rep.status = OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
    rep.error_code = "INI_SYNTAX_ERROR";
    rep.error_message = make_sanitized_line_error("invalid UTF-8 in INI", 0U);
    return rep;
  }

  rep.doc.root_idx = rep.doc.alloc_node(NodeKind::Table);
  std::uint32_t current_section = rep.doc.root_idx;
  bool in_section = false;
  std::uint32_t section_count = 0U;

  std::size_t pos = 0U;
  std::uint32_t line_no = 1U;

  const auto fail = [&](const ofsn_status_t st, const char* const code, const char* const msg) -> FormatReport {
    rep.status = st;
    rep.error_code = code;
    rep.error_line = line_no;
    rep.error_message = make_sanitized_line_error(msg, line_no);
    return rep;
  };

  while (pos < len) {
    const std::size_t line_start = pos;
    while (pos < len && input[pos] != '\n' && input[pos] != '\r') ++pos;
    const std::size_t line_end = pos;

    // 消耗行结束符；裸 CR 视作非法控制符注入。
    if (pos < len) {
      if (input[pos] == '\r') {
        if (pos + 1U < len && input[pos + 1U] == '\n') {
          pos += 2U;
        } else {
          return fail(OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN,
                      "INI_CONTROL_CHAR_FORBIDDEN", "bare CR control character forbidden");
        }
      } else {
        ++pos;
      }
    }

    // 整行检测禁止控制符。
    if (contains_forbidden_ctrl(input + line_start, line_end - line_start, false)) {
      return fail(OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN,
                  "INI_CONTROL_CHAR_FORBIDDEN", "control character forbidden in INI line");
    }

    std::size_t s = line_start;
    std::size_t e = line_end;
    trim_horizontal(input, s, e);
    if (s == e || input[s] == ';' || input[s] == '#') {
      ++line_no;
      continue;
    }

    // 分节头 [section]
    if (input[s] == '[') {
      std::size_t close_idx = s + 1U;
      while (close_idx < e && input[close_idx] != ']') ++close_idx;
      if (close_idx >= e) {
        return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "unclosed section header");
      }
      // ']' 后仅允许空白或注释。
      std::size_t after = close_idx + 1U;
      while (after < e && (input[after] == ' ' || input[after] == '\t')) ++after;
      if (after < e && input[after] != ';' && input[after] != '#') {
        return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "trailing characters after section");
      }
      std::size_t sec_s = s + 1U;
      std::size_t sec_e = close_idx;
      trim_horizontal(input, sec_s, sec_e);
      if (!is_valid_ini_section(input + sec_s, sec_e - sec_s)) {
        return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "invalid section name");
      }
      const std::uint32_t existing = rep.doc.find_member(rep.doc.root_idx, input + sec_s, sec_e - sec_s);
      if (existing != UINT32_MAX) {
        if (rep.doc.nodes[existing].kind != NodeKind::Table) {
          return fail(OFSN_FORMAT_TOML_INI_ERR_INI_DUPLICATE_KEY, "INI_DUPLICATE_KEY", "section conflicts with key");
        }
        current_section = existing;
      } else {
        if (section_count >= cfg.max_sections) {
          return fail(OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED, "TOML_LIMIT_EXCEEDED", "section count exceeds maxSections");
        }
        ++section_count;
        const std::uint32_t sec_idx = rep.doc.alloc_node(NodeKind::Table);
        rep.doc.add_member(rep.doc.root_idx, TextStorage(input + sec_s, sec_e - sec_s), sec_idx);
        current_section = sec_idx;
      }
      in_section = true;
      ++line_no;
      continue;
    }

    // 键值对 key = value
    if (!in_section && !cfg.allow_global_keys) {
      return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "global keys disallowed");
    }
    std::size_t eq_pos = s;
    while (eq_pos < e && input[eq_pos] != '=') ++eq_pos;
    if (eq_pos >= e) {
      return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "missing '=' in key-value line");
    }
    std::size_t ks = s;
    std::size_t ke = eq_pos;
    trim_horizontal(input, ks, ke);
    if (!is_valid_ini_key(input + ks, ke - ks)) {
      return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "invalid INI key name");
    }
    if (rep.doc.find_member(current_section, input + ks, ke - ks) != UINT32_MAX) {
      return fail(OFSN_FORMAT_TOML_INI_ERR_INI_DUPLICATE_KEY, "INI_DUPLICATE_KEY", "duplicate INI key");
    }
    if (rep.key_count >= cfg.max_keys) {
      return fail(OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED, "TOML_LIMIT_EXCEEDED", "key count exceeds maxKeys");
    }
    ++rep.key_count;

    std::size_t vs = eq_pos + 1U;
    std::size_t ve = e;
    trim_horizontal(input, vs, ve);

    TextStorage value_str;
    if (vs < ve && (input[vs] == '"' || input[vs] == '\'')) {
      const char q = input[vs++];
      bool closed = false;
      while (vs < ve) {
        const char ch = input[vs++];
        if (ch == q) {
          closed = true;
          break;
        }
        if (q == '"' && ch == '\\') {
          if (vs >= ve) return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "unterminated escape");
          const char esc = input[vs++];
          switch (esc) {
            case '"': value_str.push_back('"'); break;
            case '\\': value_str.push_back('\\'); break;
            case 't': value_str.push_back('\t'); break;
            case 'n': value_str.push_back('\n'); break;
            case 'r': value_str.push_back('\r'); break;
            default:
              return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "unsupported escape in INI");
          }
        } else {
          value_str.push_back(ch);
        }
      }
      if (!closed) return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "unterminated quoted value");
      while (vs < ve && (input[vs] == ' ' || input[vs] == '\t')) ++vs;
      if (vs < ve && input[vs] != ';' && input[vs] != '#') {
        return fail(OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR, "INI_SYNTAX_ERROR", "trailing characters after quoted value");
      }
    } else {
      // 未加引号值：剥离行尾独立注释（空白后的 ; 或 #）。
      std::size_t val_end = ve;
      for (std::size_t i = vs; i < ve; ++i) {
        if ((input[i] == ';' || input[i] == '#') &&
            (i == vs || input[i - 1U] == ' ' || input[i - 1U] == '\t')) {
          val_end = i;
          break;
        }
      }
      trim_horizontal(input, vs, val_end);
      value_str.assign(input + vs, val_end - vs);
    }

    const std::uint32_t v_idx = rep.doc.alloc_node(NodeKind::String);
    rep.doc.nodes[v_idx].str_val = std::move(value_str);
    rep.doc.add_member(current_section, TextStorage(input + ks, ke - ks), v_idx);
    ++line_no;
  }

  return rep;
}

ofsn_status_t stringify_ini_document(const char* const json_in, const std::size_t json_len, TextStorage& out_ini) {
  DocPool doc;
  const ofsn_status_t pst = parse_json_to_doc(json_in, json_len, 4U, kHardMaxKeys, kHardMaxBytes, doc);
  if (pst == OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED) return pst;
  if (pst != OFSN_OK) return OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
  if (doc.root_idx >= doc.nodes.size() || doc.nodes[doc.root_idx].kind != NodeKind::Table) {
    return OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
  }

  out_ini.clear();
  const DocNode& root = doc.nodes[doc.root_idx];
  ValueStorage<std::size_t> order;
  order.reserve(root.members.size());
  for (std::size_t i = 0U; i < root.members.size(); ++i) order.push_back(i);
  std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
    return root.members[a].key < root.members[b].key;
  });

  // 1. 先输出顶层全局标量键。
  for (const std::size_t i : order) {
    const auto& m = root.members[i];
    const DocNode& v = doc.nodes[m.node_idx];
    if (v.kind == NodeKind::Table) continue;
    if (contains_forbidden_ctrl(m.key.data(), m.key.size(), true)) {
      return OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN;
    }
    if (!is_valid_ini_key(m.key.data(), m.key.size())) return OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
    out_ini.append(m.key.data(), m.key.size());
    out_ini.append(" = ", 3U);
    if (!append_ini_scalar(v, out_ini)) {
      return (v.kind == NodeKind::String && contains_forbidden_ctrl(v.str_val.data(), v.str_val.size(), true))
                 ? OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN
                 : OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
    }
    out_ini.push_back('\n');
  }

  // 2. 再输出各 [section]。
  for (const std::size_t i : order) {
    const auto& m = root.members[i];
    const DocNode& sec = doc.nodes[m.node_idx];
    if (sec.kind != NodeKind::Table) continue;
    if (contains_forbidden_ctrl(m.key.data(), m.key.size(), true)) {
      return OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN;
    }
    if (!is_valid_ini_section(m.key.data(), m.key.size())) return OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
    if (!out_ini.empty()) out_ini.push_back('\n');
    out_ini.push_back('[');
    out_ini.append(m.key.data(), m.key.size());
    out_ini.append("]\n", 2U);

    ValueStorage<std::size_t> korder;
    korder.reserve(sec.members.size());
    for (std::size_t j = 0U; j < sec.members.size(); ++j) korder.push_back(j);
    std::sort(korder.begin(), korder.end(), [&](std::size_t a, std::size_t b) {
      return sec.members[a].key < sec.members[b].key;
    });
    for (const std::size_t j : korder) {
      const auto& km = sec.members[j];
      const DocNode& kv = doc.nodes[km.node_idx];
      if (contains_forbidden_ctrl(km.key.data(), km.key.size(), true)) {
        return OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN;
      }
      if (!is_valid_ini_key(km.key.data(), km.key.size())) return OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
      out_ini.append(km.key.data(), km.key.size());
      out_ini.append(" = ", 3U);
      if (!append_ini_scalar(kv, out_ini)) {
        return (kv.kind == NodeKind::String && contains_forbidden_ctrl(kv.str_val.data(), kv.str_val.size(), true))
                   ? OFSN_FORMAT_TOML_INI_ERR_INI_CONTROL_CHAR_FORBIDDEN
                   : OFSN_FORMAT_TOML_INI_ERR_INI_SYNTAX_ERROR;
      }
      out_ini.push_back('\n');
    }
  }
  return out_ini.size() <= kHardMaxBytes ? OFSN_OK : OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
}

}  // namespace ofsl::format_toml_ini::detail

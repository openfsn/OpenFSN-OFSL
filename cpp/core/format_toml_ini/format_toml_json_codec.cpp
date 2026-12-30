// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_toml_ini 通用迭代式 RFC 8259 JSON 解析器与 TOML v1.0 确定性序列化器（从 format_toml_parser.cpp 拆分控体积，零未授权 STL、零异常）。

#include "format_toml_ini_internal.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::format_toml_ini::detail {
namespace {

bool is_hex(const char c) noexcept {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
}

std::uint32_t hex_val(const char c) noexcept {
  if (c >= '0' && c <= '9') return static_cast<std::uint32_t>(c - '0');
  if (c >= 'a' && c <= 'f') return static_cast<std::uint32_t>(c - 'a' + 10);
  return static_cast<std::uint32_t>(c - 'A' + 10);
}

bool parse_hex_n(const char* const p, const std::size_t n, std::uint32_t* const out) noexcept {
  std::uint32_t v = 0U;
  for (std::size_t i = 0U; i < n; ++i) {
    if (!is_hex(p[i])) return false;
    v = (v << 4U) | hex_val(p[i]);
  }
  *out = v;
  return true;
}

bool is_bare_key_char(const unsigned char c) noexcept {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
         (c >= '0' && c <= '9') || c == '_' || c == '-';
}

bool append_toml_key(TextStorage& out, const TextStorage& key) {
  bool bare = !key.empty();
  for (const char c : key) {
    if (!is_bare_key_char(static_cast<unsigned char>(c))) {
      bare = false;
      break;
    }
  }
  if (bare) {
    if (out.size() + key.size() > kHardMaxBytes) return false;
    out.append(key.data(), key.size());
    return true;
  }
  return append_json_escaped(out, key, kHardMaxBytes);
}

bool append_toml_value(const DocPool& doc, const std::uint32_t idx, const std::uint32_t depth, TextStorage& out) {
  if (depth > kHardMaxDepth) return false;
  const DocNode& n = doc.nodes[idx];
  switch (n.kind) {
    case NodeKind::Null: return false;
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
      double v = (n.float_val == 0.0) ? 0.0 : n.float_val;
      char buf[64]{};
      const auto r = std::to_chars(buf, buf + sizeof(buf), v, std::chars_format::general);
      const std::size_t l = static_cast<std::size_t>(r.ptr - buf);
      out.append(buf, l);
      bool has_dot = false;
      for (std::size_t i = 0U; i < l; ++i) {
        if (buf[i] == '.' || buf[i] == 'e' || buf[i] == 'E') has_dot = true;
      }
      if (!has_dot) out.append(".0", 2U);
      return out.size() <= kHardMaxBytes;
    }
    case NodeKind::String:
      return append_json_escaped(out, n.str_val, kHardMaxBytes);
    case NodeKind::Array:
      out.push_back('[');
      for (std::size_t i = 0U; i < n.elements.size(); ++i) {
        if (i != 0U) out.append(", ", 2U);
        if (!append_toml_value(doc, n.elements[i], depth + 1U, out)) return false;
      }
      out.push_back(']');
      return out.size() <= kHardMaxBytes;
    case NodeKind::Table: {
      out.push_back('{');
      ValueStorage<std::size_t> order;
      order.reserve(n.members.size());
      for (std::size_t i = 0U; i < n.members.size(); ++i) order.push_back(i);
      std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
        return n.members[a].key < n.members[b].key;
      });
      for (std::size_t i = 0U; i < order.size(); ++i) {
        if (i != 0U) out.append(", ", 2U);
        if (!append_toml_key(out, n.members[order[i]].key)) return false;
        out.append(" = ", 3U);
        if (!append_toml_value(doc, n.members[order[i]].node_idx, depth + 1U, out)) return false;
      }
      out.push_back('}');
      return out.size() <= kHardMaxBytes;
    }
  }
  return false;
}

bool emit_toml_table_section(
    const DocPool& doc,
    const std::uint32_t tbl_idx,
    const TextStorage& prefix,
    const std::uint32_t depth,
    TextStorage& out) {
  if (depth > kHardMaxDepth) return false;
  const DocNode& tbl = doc.nodes[tbl_idx];
  ValueStorage<std::size_t> order;
  order.reserve(tbl.members.size());
  for (std::size_t i = 0U; i < tbl.members.size(); ++i) order.push_back(i);
  std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
    return tbl.members[a].key < tbl.members[b].key;
  });

  if (!prefix.empty()) {
    if (!out.empty()) out.push_back('\n');
    out.push_back('[');
    out.append(prefix.data(), prefix.size());
    out.append("]\n", 2U);
  }
  for (const std::size_t i : order) {
    const auto& m = tbl.members[i];
    if (doc.nodes[m.node_idx].kind == NodeKind::Table) continue;
    if (!append_toml_key(out, m.key)) return false;
    out.append(" = ", 3U);
    if (!append_toml_value(doc, m.node_idx, depth + 1U, out)) return false;
    out.push_back('\n');
  }
  for (const std::size_t i : order) {
    const auto& m = tbl.members[i];
    if (doc.nodes[m.node_idx].kind != NodeKind::Table) continue;
    TextStorage sub_prefix = prefix;
    if (!sub_prefix.empty()) sub_prefix.push_back('.');
    if (!append_toml_key(sub_prefix, m.key)) return false;
    if (!emit_toml_table_section(doc, m.node_idx, sub_prefix, depth + 1U, out)) return false;
  }
  return out.size() <= kHardMaxBytes;
}

}  // namespace

ofsn_status_t parse_json_to_doc(
    const char* const input,
    const std::size_t len,
    const std::uint32_t max_depth,
    const std::uint32_t max_nodes,
    const std::uint64_t max_bytes,
    DocPool& out_doc) {
  if (static_cast<std::uint64_t>(len) > max_bytes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
  if (!validate_strict_utf8(input, len)) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;

  std::size_t pos = 0U;
  std::uint32_t nodes = 0U;
  const auto skip_ws = [&]() noexcept {
    while (pos < len && (input[pos] == ' ' || input[pos] == '\t' || input[pos] == '\n' || input[pos] == '\r')) ++pos;
  };
  const auto parse_str = [&](TextStorage& s) -> ofsn_status_t {
    s.clear();
    if (pos >= len || input[pos] != '"') return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
    ++pos;
    while (pos < len) {
      const unsigned char c = static_cast<unsigned char>(input[pos++]);
      if (c == '"') return OFSN_OK;
      if (c < 0x20U) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      if (c != '\\') {
        s.push_back(static_cast<char>(c));
        continue;
      }
      if (pos >= len) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      const char e = input[pos++];
      switch (e) {
        case '"': s.push_back('"'); break;
        case '\\': s.push_back('\\'); break;
        case '/': s.push_back('/'); break;
        case 'b': s.push_back('\b'); break;
        case 'f': s.push_back('\f'); break;
        case 'n': s.push_back('\n'); break;
        case 'r': s.push_back('\r'); break;
        case 't': s.push_back('\t'); break;
        case 'u': {
          if (pos + 4U > len) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
          std::uint32_t hi = 0U;
          if (!parse_hex_n(input + pos, 4U, &hi)) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
          pos += 4U;
          std::uint32_t cp = hi;
          if (hi >= 0xDC00U && hi <= 0xDFFFU) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
          if (hi >= 0xD800U && hi <= 0xDBFFU) {
            if (pos + 6U > len || input[pos] != '\\' || input[pos + 1U] != 'u') return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
            std::uint32_t lo = 0U;
            if (!parse_hex_n(input + pos + 2U, 4U, &lo) || lo < 0xDC00U || lo > 0xDFFFU) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
            pos += 6U;
            cp = 0x10000U + ((hi - 0xD800U) << 10U) + (lo - 0xDC00U);
          }
          if (cp == 0U || !append_utf8_cp(s, cp, max_bytes)) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
          break;
        }
        default: return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      }
    }
    return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
  };

  struct Frame final {
    std::uint32_t container_idx = 0U;
    bool is_obj = false;
    TextStorage pending_key;
    bool has_key = false;
  };
  ValueStorage<Frame> stack;
  bool expect_val = true;
  std::uint32_t completed = UINT32_MAX;

  while (true) {
    if (expect_val) {
      skip_ws();
      if (stack.size() > max_depth) return OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED;
      if (++nodes > max_nodes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
      if (pos >= len) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      const char ch = input[pos];
      if (ch == '{') {
        if (stack.size() >= max_depth) return OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED;
        ++pos;
        const std::uint32_t idx = out_doc.alloc_node(NodeKind::Table);
        skip_ws();
        if (pos < len && input[pos] == '}') {
          ++pos;
          completed = idx;
          expect_val = false;
          continue;
        }
        TextStorage k;
        const ofsn_status_t kst = parse_str(k);
        if (kst != OFSN_OK) return kst;
        skip_ws();
        if (pos >= len || input[pos] != ':') return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        ++pos;
        stack.push_back({idx, true, std::move(k), true});
        continue;
      }
      if (ch == '[') {
        if (stack.size() >= max_depth) return OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED;
        ++pos;
        const std::uint32_t idx = out_doc.alloc_node(NodeKind::Array);
        skip_ws();
        if (pos < len && input[pos] == ']') {
          ++pos;
          completed = idx;
          expect_val = false;
          continue;
        }
        stack.push_back({idx, false, {}, false});
        continue;
      }
      if (ch == '"') {
        TextStorage s;
        const ofsn_status_t sst = parse_str(s);
        if (sst != OFSN_OK) return sst;
        completed = out_doc.alloc_node(NodeKind::String);
        out_doc.nodes[completed].str_val = std::move(s);
        expect_val = false;
        continue;
      }
      if (ch == 't' && pos + 4U <= len && std::memcmp(input + pos, "true", 4U) == 0) {
        pos += 4U;
        completed = out_doc.alloc_node(NodeKind::Bool);
        out_doc.nodes[completed].bool_val = true;
        expect_val = false;
        continue;
      }
      if (ch == 'f' && pos + 5U <= len && std::memcmp(input + pos, "false", 5U) == 0) {
        pos += 5U;
        completed = out_doc.alloc_node(NodeKind::Bool);
        out_doc.nodes[completed].bool_val = false;
        expect_val = false;
        continue;
      }
      if (ch == 'n' && pos + 4U <= len && std::memcmp(input + pos, "null", 4U) == 0) {
        pos += 4U;
        completed = out_doc.alloc_node(NodeKind::Null);
        expect_val = false;
        continue;
      }
      if (ch == '-' || (ch >= '0' && ch <= '9')) {
        const std::size_t ns = pos;
        if (input[pos] == '-') ++pos;
        if (pos >= len) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        if (input[pos] == '0') {
          ++pos;
          if (pos < len && input[pos] >= '0' && input[pos] <= '9') return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        } else if (input[pos] >= '1' && input[pos] <= '9') {
          while (pos < len && input[pos] >= '0' && input[pos] <= '9') ++pos;
        } else {
          return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        }
        bool is_float = false;
        if (pos < len && input[pos] == '.') {
          is_float = true;
          ++pos;
          const std::size_t fs = pos;
          while (pos < len && input[pos] >= '0' && input[pos] <= '9') ++pos;
          if (pos == fs) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        }
        if (pos < len && (input[pos] == 'e' || input[pos] == 'E')) {
          is_float = true;
          ++pos;
          if (pos < len && (input[pos] == '+' || input[pos] == '-')) ++pos;
          const std::size_t es = pos;
          while (pos < len && input[pos] >= '0' && input[pos] <= '9') ++pos;
          if (pos == es) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        }
        if (!is_float) {
          std::int64_t iv = 0;
          const auto r = std::from_chars(input + ns, input + pos, iv);
          if (r.ec == std::errc{} && r.ptr == input + pos) {
            completed = out_doc.alloc_node(NodeKind::Int64);
            out_doc.nodes[completed].int_val = iv;
            expect_val = false;
            continue;
          }
        }
        double dv = 0.0;
        const auto r = std::from_chars(input + ns, input + pos, dv, std::chars_format::general);
        if (r.ec != std::errc{} || r.ptr != input + pos || !std::isfinite(dv)) {
          return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        }
        completed = out_doc.alloc_node(NodeKind::Float64);
        out_doc.nodes[completed].float_val = dv;
        expect_val = false;
        continue;
      }
      return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
    } else {
      if (stack.empty()) {
        skip_ws();
        if (pos != len) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        out_doc.root_idx = completed;
        return OFSN_OK;
      }
      Frame& top = stack.back();
      if (top.is_obj) {
        if (out_doc.find_member(top.container_idx, top.pending_key) != UINT32_MAX) {
          return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        }
        out_doc.add_member(top.container_idx, std::move(top.pending_key), completed);
        top.has_key = false;
        skip_ws();
        if (pos < len && input[pos] == ',') {
          ++pos;
          skip_ws();
          TextStorage k;
          const ofsn_status_t kst = parse_str(k);
          if (kst != OFSN_OK) return kst;
          skip_ws();
          if (pos >= len || input[pos] != ':') return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
          ++pos;
          top.pending_key = std::move(k);
          top.has_key = true;
          expect_val = true;
          continue;
        }
        if (pos < len && input[pos] == '}') {
          ++pos;
          completed = top.container_idx;
          stack.pop_back();
          continue;
        }
        return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      } else {
        out_doc.nodes[top.container_idx].elements.push_back(completed);
        skip_ws();
        if (pos < len && input[pos] == ',') {
          ++pos;
          expect_val = true;
          continue;
        }
        if (pos < len && input[pos] == ']') {
          ++pos;
          completed = top.container_idx;
          stack.pop_back();
          continue;
        }
        return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      }
    }
  }
}

ofsn_status_t stringify_toml_document(const char* const json_in, const std::size_t json_len, TextStorage& out_toml) {
  DocPool doc;
  const ofsn_status_t pst = parse_json_to_doc(json_in, json_len, kHardMaxDepth, kHardMaxKeys, kHardMaxBytes, doc);
  if (pst != OFSN_OK) return pst;
  if (doc.root_idx >= doc.nodes.size() || doc.nodes[doc.root_idx].kind != NodeKind::Table) {
    return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
  }
  out_toml.clear();
  if (!emit_toml_table_section(doc, doc.root_idx, TextStorage{}, 0U, out_toml)) {
    return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
  }
  return OFSN_OK;
}

}  // namespace ofsl::format_toml_ini::detail

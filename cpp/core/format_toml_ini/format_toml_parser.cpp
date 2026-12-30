// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// TOML v1.0 完整严格解析器、校验器、确定性序列化器与通用迭代式 JSON 解析器（零未授权 STL、零异常）。

#include "format_toml_ini_internal.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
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

bool is_bare_key_char(const unsigned char c) noexcept {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
         (c >= '0' && c <= '9') || c == '_' || c == '-';
}

bool is_toml_ws(const char c) noexcept { return c == ' ' || c == '\t'; }

bool is_disallowed_ctrl(const unsigned char c, const bool allow_tab) noexcept {
  if (c == 0x7FU) return true;
  if (c < 0x20U) return !(allow_tab && c == '\t');
  return false;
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

bool is_valid_rfc3339_datetime(const char* const s, const std::size_t len) noexcept {
  const auto dig2 = [](const char* p, std::uint32_t* out) noexcept {
    if (p[0] < '0' || p[0] > '9' || p[1] < '0' || p[1] > '9') return false;
    *out = static_cast<std::uint32_t>((p[0] - '0') * 10 + (p[1] - '0'));
    return true;
  };
  const auto check_time = [&](std::size_t off, std::size_t* out_end) noexcept {
    if (off + 8U > len || s[off + 2U] != ':' || s[off + 5U] != ':') return false;
    std::uint32_t hh = 0U, mm = 0U, ss = 0U;
    if (!dig2(s + off, &hh) || !dig2(s + off + 3U, &mm) || !dig2(s + off + 6U, &ss)) return false;
    if (hh > 23U || mm > 59U || ss > 60U) return false;
    std::size_t cur = off + 8U;
    if (cur < len && s[cur] == '.') {
      ++cur;
      const std::size_t fs = cur;
      while (cur < len && s[cur] >= '0' && s[cur] <= '9') ++cur;
      if (cur == fs) return false;
    }
    *out_end = cur;
    return true;
  };

  // 纯本地时间 HH:MM:SS(.frac)
  if (len >= 8U && s[2] == ':' && s[5] == ':') {
    std::size_t end = 0U;
    return check_time(0U, &end) && end == len;
  }
  // 日期 YYYY-MM-DD
  if (len < 10U || s[4] != '-' || s[7] != '-') return false;
  for (std::size_t i : {0U, 1U, 2U, 3U}) {
    if (s[i] < '0' || s[i] > '9') return false;
  }
  std::uint32_t mo = 0U, dy = 0U;
  if (!dig2(s + 5U, &mo) || !dig2(s + 8U, &dy)) return false;
  if (mo < 1U || mo > 12U || dy < 1U || dy > 31U) return false;
  if (len == 10U) return true;

  if (s[10] != 'T' && s[10] != 't' && s[10] != ' ') return false;
  std::size_t t_end = 0U;
  if (!check_time(11U, &t_end)) return false;
  if (t_end == len) return true;
  if (t_end + 1U == len && (s[t_end] == 'Z' || s[t_end] == 'z')) return true;
  if (t_end + 6U == len && (s[t_end] == '+' || s[t_end] == '-') && s[t_end + 3U] == ':') {
    std::uint32_t oh = 0U, om = 0U;
    return dig2(s + t_end + 1U, &oh) && dig2(s + t_end + 4U, &om) && oh <= 23U && om <= 59U;
  }
  return false;
}

class TomlParser final {
 public:
  TomlParser(const char* const data, const std::size_t len, const TomlConfig& cfg) noexcept
      : data_(data), len_(len), cfg_(cfg) {}

  FormatReport parse() {
    FormatReport rep{};
    if (static_cast<std::uint64_t>(len_) > cfg_.max_bytes) {
      return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED, "TOML_LIMIT_EXCEEDED", "input exceeds maxBytes");
    }
    if (!validate_strict_utf8(data_, len_)) {
      return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid UTF-8");
    }

    rep.doc.root_idx = rep.doc.alloc_node(NodeKind::Table);
    rep.doc.nodes[rep.doc.root_idx].table_origin = TableOrigin::ExplicitHeader;
    std::uint32_t current_table = rep.doc.root_idx;

    while (pos_ < len_) {
      if (!skip_ws_and_comments()) {
        return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "disallowed control character in comment");
      }
      if (pos_ >= len_) break;
      if (consume_newline()) continue;

      if (data_[pos_] == '[') {
        const bool is_aot = (pos_ + 1U < len_ && data_[pos_ + 1U] == '[');
        pos_ += is_aot ? 2U : 1U;
        ValueStorage<TextStorage> key_path;
        const ofsn_status_t kst = parse_key_path(key_path);
        if (kst != OFSN_OK) {
          return fail(rep, kst, kst == OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED ? "TOML_DEPTH_EXCEEDED" : "TOML_SYNTAX_ERROR",
                      "invalid table header key");
        }
        skip_ws();
        if (is_aot) {
          if (pos_ + 1U >= len_ || data_[pos_] != ']' || data_[pos_ + 1U] != ']') {
            return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "unclosed array-of-tables header");
          }
          pos_ += 2U;
        } else {
          if (pos_ >= len_ || data_[pos_] != ']') {
            return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "unclosed table header");
          }
          ++pos_;
        }
        if (!skip_ws_and_comments()) {
          return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "disallowed control character in comment");
        }
        if (pos_ < len_ && !consume_newline()) {
          return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "trailing tokens after table header");
        }
        std::uint32_t target = 0U;
        const ofsn_status_t tst = resolve_table_header(rep, key_path, is_aot, &target);
        if (tst != OFSN_OK) return rep;
        current_table = target;
        continue;
      }

      // 键值对：key.path = value
      ValueStorage<TextStorage> key_path;
      const ofsn_status_t kst = parse_key_path(key_path);
      if (kst != OFSN_OK) {
        return fail(rep, kst, kst == OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED ? "TOML_DEPTH_EXCEEDED" : "TOML_SYNTAX_ERROR",
                    "invalid key");
      }
      skip_ws();
      if (pos_ >= len_ || data_[pos_] != '=') {
        return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "expected '='");
      }
      ++pos_;
      skip_ws();

      std::uint32_t target_table = current_table;
      const std::uint32_t base_depth = compute_table_depth(rep, current_table);
      if (base_depth + static_cast<std::uint32_t>(key_path.size()) > cfg_.max_depth) {
        return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "nesting depth exceeds maxDepth");
      }
      const ofsn_status_t dst_st = navigate_dotted_key_owner(rep, current_table, key_path, &target_table);
      if (dst_st != OFSN_OK) return rep;

      const TextStorage& leaf_key = key_path.back();
      if (rep.doc.find_member(target_table, leaf_key) != UINT32_MAX) {
        return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY, "TOML_DUPLICATE_KEY", "duplicate key");
      }

      std::uint32_t val_idx = 0U;
      const ofsn_status_t vst = parse_value(rep, base_depth + static_cast<std::uint32_t>(key_path.size()), &val_idx);
      if (vst != OFSN_OK) return rep;
      if (!consume_key_budget(rep)) return rep;
      rep.doc.add_member(target_table, leaf_key, val_idx);

      if (!skip_ws_and_comments()) {
        return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "disallowed control character in comment");
      }
      if (pos_ < len_ && !consume_newline()) {
        return fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "trailing tokens after value");
      }
    }
    return rep;
  }

 private:
  FormatReport& fail(FormatReport& rep, const ofsn_status_t st, const char* const code, const char* const msg) {
    rep.status = st;
    rep.error_code = code;
    rep.error_line = line_;
    rep.error_message = make_sanitized_line_error(msg, line_);
    return rep;
  }

  bool consume_key_budget(FormatReport& rep) {
    if (rep.key_count >= cfg_.max_keys) {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED, "TOML_LIMIT_EXCEEDED", "key count exceeds maxKeys");
      return false;
    }
    ++rep.key_count;
    return true;
  }

  void skip_ws() noexcept {
    while (pos_ < len_ && is_toml_ws(data_[pos_])) ++pos_;
  }

  bool skip_ws_and_comments() noexcept {
    while (pos_ < len_) {
      if (is_toml_ws(data_[pos_])) {
        ++pos_;
      } else if (data_[pos_] == '#') {
        ++pos_;
        while (pos_ < len_ && data_[pos_] != '\n' && data_[pos_] != '\r') {
          if (is_disallowed_ctrl(static_cast<unsigned char>(data_[pos_]), true)) return false;
          ++pos_;
        }
        break;
      } else {
        break;
      }
    }
    return true;
  }

  bool consume_newline() noexcept {
    if (pos_ >= len_) return false;
    if (data_[pos_] == '\r' && pos_ + 1U < len_ && data_[pos_ + 1U] == '\n') {
      pos_ += 2U;
      ++line_;
      return true;
    }
    if (data_[pos_] == '\n') {
      ++pos_;
      ++line_;
      return true;
    }
    return false;
  }

  bool skip_ws_newlines_comments() noexcept {
    while (pos_ < len_) {
      if (!skip_ws_and_comments()) return false;
      if (!consume_newline()) break;
    }
    return true;
  }

  ofsn_status_t parse_basic_string(const bool multiline, TextStorage& out) {
    out.clear();
    if (multiline) {
      pos_ += 3U;
      consume_newline();  // TOML 规范：紧随开启 """ 的首个换行忽略。
    } else {
      ++pos_;
    }

    while (pos_ < len_) {
      const char ch = data_[pos_];
      if (!multiline && ch == '"') {
        ++pos_;
        return OFSN_OK;
      }
      if (multiline && ch == '"' && pos_ + 2U < len_ && data_[pos_ + 1U] == '"' && data_[pos_ + 2U] == '"') {
        // 允许尾部至多 2 个额外引号属于字符串内容（如 """hello"""""）。
        std::size_t q_count = 0U;
        while (pos_ + q_count < len_ && data_[pos_ + q_count] == '"' && q_count < 6U) ++q_count;
        if (q_count > 5U) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        for (std::size_t i = 0U; i < q_count - 3U; ++i) out.push_back('"');
        pos_ += q_count;
        return OFSN_OK;
      }
      if (!multiline && (ch == '\n' || ch == '\r')) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      if (multiline && consume_newline()) {
        out.push_back('\n');
        continue;
      }
      if (ch == '\\') {
        ++pos_;
        if (pos_ >= len_) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        const char e = data_[pos_];
        if (multiline && (is_toml_ws(e) || e == '\n' || e == '\r')) {
          while (pos_ < len_ && is_toml_ws(data_[pos_])) ++pos_;
          if (!consume_newline()) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
          while (pos_ < len_ && (is_toml_ws(data_[pos_]) || data_[pos_] == '\n' || data_[pos_] == '\r')) {
            if (!consume_newline()) ++pos_;
          }
          continue;
        }
        ++pos_;
        switch (e) {
          case 'b': out.push_back('\b'); break;
          case 't': out.push_back('\t'); break;
          case 'n': out.push_back('\n'); break;
          case 'f': out.push_back('\f'); break;
          case 'r': out.push_back('\r'); break;
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case 'u':
          case 'U': {
            const std::size_t hex_len = (e == 'u') ? 4U : 8U;
            if (pos_ + hex_len > len_) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
            std::uint32_t cp = 0U;
            if (!parse_hex_n(data_ + pos_, hex_len, &cp) || !append_utf8_cp(out, cp, cfg_.max_bytes)) {
              return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
            }
            pos_ += hex_len;
            break;
          }
          default:
            return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        }
        continue;
      }
      if (is_disallowed_ctrl(static_cast<unsigned char>(ch), true)) {
        return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      }
      if (out.size() >= cfg_.max_bytes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
      out.push_back(ch);
      ++pos_;
    }
    return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
  }

  ofsn_status_t parse_literal_string(const bool multiline, TextStorage& out) {
    out.clear();
    if (multiline) {
      pos_ += 3U;
      consume_newline();
    } else {
      ++pos_;
    }
    while (pos_ < len_) {
      const char ch = data_[pos_];
      if (!multiline && ch == '\'') {
        ++pos_;
        return OFSN_OK;
      }
      if (multiline && ch == '\'' && pos_ + 2U < len_ && data_[pos_ + 1U] == '\'' && data_[pos_ + 2U] == '\'') {
        std::size_t q_count = 0U;
        while (pos_ + q_count < len_ && data_[pos_ + q_count] == '\'' && q_count < 6U) ++q_count;
        if (q_count > 5U) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
        for (std::size_t i = 0U; i < q_count - 3U; ++i) out.push_back('\'');
        pos_ += q_count;
        return OFSN_OK;
      }
      if (!multiline && (ch == '\n' || ch == '\r')) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      if (multiline && consume_newline()) {
        out.push_back('\n');
        continue;
      }
      if (is_disallowed_ctrl(static_cast<unsigned char>(ch), true)) {
        return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
      }
      if (out.size() >= cfg_.max_bytes) return OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED;
      out.push_back(ch);
      ++pos_;
    }
    return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
  }

  ofsn_status_t parse_simple_key(TextStorage& out) {
    skip_ws();
    if (pos_ >= len_) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
    if (data_[pos_] == '"') return parse_basic_string(false, out);
    if (data_[pos_] == '\'') return parse_literal_string(false, out);
    const std::size_t start = pos_;
    while (pos_ < len_ && is_bare_key_char(static_cast<unsigned char>(data_[pos_]))) ++pos_;
    if (pos_ == start) return OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR;
    out.assign(data_ + start, pos_ - start);
    return OFSN_OK;
  }

  ofsn_status_t parse_key_path(ValueStorage<TextStorage>& out_path) {
    out_path.clear();
    while (true) {
      if (out_path.size() >= cfg_.max_depth) return OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED;
      TextStorage seg;
      const ofsn_status_t st = parse_simple_key(seg);
      if (st != OFSN_OK) return st;
      out_path.push_back(std::move(seg));
      skip_ws();
      if (pos_ < len_ && data_[pos_] == '.') {
        ++pos_;
        continue;
      }
      break;
    }
    return OFSN_OK;
  }

  std::uint32_t compute_table_depth(const FormatReport& rep, const std::uint32_t target_idx) const noexcept {
    if (target_idx == rep.doc.root_idx) return 0U;
    return current_header_depth_;
  }

  ofsn_status_t resolve_table_header(
      FormatReport& rep,
      const ValueStorage<TextStorage>& path,
      const bool is_aot,
      std::uint32_t* const out_table) {
    if (path.size() > cfg_.max_depth) {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "table depth exceeds maxDepth");
      return rep.status;
    }
    // 按真实 DOM/JSON 容器层数累加：每个 ArrayOfTables 节点占用 Array+Table 共 +2 层，普通表节点 +1 层。
    std::uint32_t container_depth = 0U;
    std::uint32_t cur = rep.doc.root_idx;
    for (std::size_t i = 0U; i + 1U < path.size(); ++i) {
      const std::uint32_t next = rep.doc.find_member(cur, path[i]);
      if (next == UINT32_MAX) {
        if (container_depth + 1U > cfg_.max_depth) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "table depth exceeds maxDepth");
          return rep.status;
        }
        if (!consume_key_budget(rep)) return rep.status;
        const std::uint32_t tbl = rep.doc.alloc_node(NodeKind::Table);
        rep.doc.nodes[tbl].table_origin = TableOrigin::Implicit;
        rep.doc.add_member(cur, path[i], tbl);
        cur = tbl;
        container_depth += 1U;
      } else if (rep.doc.nodes[next].kind == NodeKind::Table) {
        if (rep.doc.nodes[next].table_origin == TableOrigin::Inline) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY, "TOML_DUPLICATE_KEY", "cannot extend inline table");
          return rep.status;
        }
        if (container_depth + 1U > cfg_.max_depth) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "table depth exceeds maxDepth");
          return rep.status;
        }
        cur = next;
        container_depth += 1U;
      } else if (rep.doc.nodes[next].kind == NodeKind::Array && rep.doc.nodes[next].is_array_of_tables &&
                 !rep.doc.nodes[next].elements.empty()) {
        if (container_depth + 2U > cfg_.max_depth) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "array-of-tables depth exceeds maxDepth");
          return rep.status;
        }
        cur = rep.doc.nodes[next].elements.back();
        container_depth += 2U;
      } else {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY, "TOML_DUPLICATE_KEY", "key conflicts with non-table");
        return rep.status;
      }
    }

    const std::uint32_t leaf_cost = is_aot ? 2U : 1U;
    if (container_depth + leaf_cost > cfg_.max_depth) {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "table depth exceeds maxDepth");
      return rep.status;
    }
    container_depth += leaf_cost;

    const TextStorage& leaf = path.back();
    const std::uint32_t existing = rep.doc.find_member(cur, leaf);
    if (!is_aot) {
      if (existing == UINT32_MAX) {
        if (!consume_key_budget(rep)) return rep.status;
        const std::uint32_t tbl = rep.doc.alloc_node(NodeKind::Table);
        rep.doc.nodes[tbl].table_origin = TableOrigin::ExplicitHeader;
        rep.doc.add_member(cur, leaf, tbl);
        *out_table = tbl;
      } else if (rep.doc.nodes[existing].kind == NodeKind::Table &&
                 rep.doc.nodes[existing].table_origin == TableOrigin::Implicit) {
        rep.doc.nodes[existing].table_origin = TableOrigin::ExplicitHeader;
        *out_table = existing;
      } else {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY, "TOML_DUPLICATE_KEY", "redefined table");
        return rep.status;
      }
    } else {
      std::uint32_t arr_idx = existing;
      if (arr_idx == UINT32_MAX) {
        if (!consume_key_budget(rep)) return rep.status;
        arr_idx = rep.doc.alloc_node(NodeKind::Array);
        rep.doc.nodes[arr_idx].is_array_of_tables = true;
        rep.doc.add_member(cur, leaf, arr_idx);
      } else if (rep.doc.nodes[arr_idx].kind != NodeKind::Array || !rep.doc.nodes[arr_idx].is_array_of_tables) {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY, "TOML_DUPLICATE_KEY", "array of tables conflicts with existing key");
        return rep.status;
      }
      if (!consume_key_budget(rep)) return rep.status;
      const std::uint32_t elem_tbl = rep.doc.alloc_node(NodeKind::Table);
      rep.doc.nodes[elem_tbl].table_origin = TableOrigin::ArrayOfTables;
      rep.doc.nodes[arr_idx].elements.push_back(elem_tbl);
      *out_table = elem_tbl;
    }
    current_header_depth_ = container_depth;
    return OFSN_OK;
  }

  ofsn_status_t navigate_dotted_key_owner(
      FormatReport& rep,
      const std::uint32_t start_table,
      const ValueStorage<TextStorage>& path,
      std::uint32_t* const out_owner) {
    std::uint32_t cur = start_table;
    for (std::size_t i = 0U; i + 1U < path.size(); ++i) {
      const std::uint32_t next = rep.doc.find_member(cur, path[i]);
      if (next == UINT32_MAX) {
        if (!consume_key_budget(rep)) return rep.status;
        const std::uint32_t tbl = rep.doc.alloc_node(NodeKind::Table);
        rep.doc.nodes[tbl].table_origin = TableOrigin::DottedImplicit;
        rep.doc.add_member(cur, path[i], tbl);
        cur = tbl;
      } else if (rep.doc.nodes[next].kind == NodeKind::Table &&
                 (rep.doc.nodes[next].table_origin == TableOrigin::DottedImplicit ||
                  rep.doc.nodes[next].table_origin == TableOrigin::Implicit)) {
        cur = next;
      } else {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY, "TOML_DUPLICATE_KEY", "cannot redefine dotted table");
        return rep.status;
      }
    }
    *out_owner = cur;
    return OFSN_OK;
  }

  ofsn_status_t parse_number_or_datetime(FormatReport& rep, std::uint32_t* const out_idx) {
    const std::size_t start = pos_;
    while (pos_ < len_) {
      const char c = data_[pos_];
      if (c == ',' || c == ']' || c == '}' || c == '#' || c == '\n' || c == '\r') break;
      if (c == ' ' || c == '\t') {
        // 允许 RFC 3339 日期与时间之间单个空格（YYYY-MM-DD HH:MM:SS）。
        if (pos_ - start == 10U && c == ' ' && pos_ + 8U < len_ &&
            data_[pos_ + 3U] == ':' && data_[pos_ + 6U] == ':') {
          ++pos_;
          continue;
        }
        break;
      }
      ++pos_;
    }
    const std::size_t tok_len = pos_ - start;
    if (tok_len == 0U || tok_len > 128U) {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid scalar token");
      return rep.status;
    }
    const char* const tok = data_ + start;

    if (tok_len == 4U && std::memcmp(tok, "true", 4U) == 0) {
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Bool);
      rep.doc.nodes[idx].bool_val = true;
      *out_idx = idx;
      return OFSN_OK;
    }
    if (tok_len == 5U && std::memcmp(tok, "false", 5U) == 0) {
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Bool);
      rep.doc.nodes[idx].bool_val = false;
      *out_idx = idx;
      return OFSN_OK;
    }

    // 特殊浮点值 inf / nan。
    if ((tok_len == 3U && std::memcmp(tok, "inf", 3U) == 0) ||
        (tok_len == 4U && std::memcmp(tok, "+inf", 4U) == 0)) {
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Float64);
      rep.doc.nodes[idx].float_val = std::numeric_limits<double>::infinity();
      *out_idx = idx;
      return OFSN_OK;
    }
    if (tok_len == 4U && std::memcmp(tok, "-inf", 4U) == 0) {
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Float64);
      rep.doc.nodes[idx].float_val = -std::numeric_limits<double>::infinity();
      *out_idx = idx;
      return OFSN_OK;
    }
    if ((tok_len == 3U && std::memcmp(tok, "nan", 3U) == 0) ||
        (tok_len == 4U && (std::memcmp(tok, "+nan", 4U) == 0 || std::memcmp(tok, "-nan", 4U) == 0))) {
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Float64);
      rep.doc.nodes[idx].float_val = std::numeric_limits<double>::quiet_NaN();
      *out_idx = idx;
      return OFSN_OK;
    }

    // RFC 3339 日期/时间。
    if (is_valid_rfc3339_datetime(tok, tok_len)) {
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::String);
      rep.doc.nodes[idx].str_val.assign(tok, tok_len);
      *out_idx = idx;
      return OFSN_OK;
    }

    // 进制整数 0x / 0o / 0b。
    if (tok_len >= 3U && tok[0] == '0' && (tok[1] == 'x' || tok[1] == 'o' || tok[1] == 'b')) {
      const int base = (tok[1] == 'x') ? 16 : (tok[1] == 'o' ? 8 : 2);
      char cleaned[128]{};
      std::size_t cl = 0U;
      bool prev_us = true;
      for (std::size_t i = 2U; i < tok_len; ++i) {
        if (tok[i] == '_') {
          if (prev_us || i + 1U >= tok_len) {
            fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid underscore in integer");
            return rep.status;
          }
          prev_us = true;
          continue;
        }
        prev_us = false;
        cleaned[cl++] = tok[i];
      }
      std::uint64_t uv = 0ULL;
      const auto r = std::from_chars(cleaned, cleaned + cl, uv, base);
      if (r.ec != std::errc{} || r.ptr != cleaned + cl ||
          uv > static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max())) {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid radix integer");
        return rep.status;
      }
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Int64);
      rep.doc.nodes[idx].int_val = static_cast<std::int64_t>(uv);
      *out_idx = idx;
      return OFSN_OK;
    }

    // 十进制整数或浮点（去除合法下划线）。
    char cleaned[128]{};
    std::size_t cl = 0U;
    bool has_dot_or_exp = false;
    for (std::size_t i = 0U; i < tok_len; ++i) {
      const char c = tok[i];
      if (c == '_') {
        if (i == 0U || i + 1U >= tok_len) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "misplaced underscore in number");
          return rep.status;
        }
        const char prev = tok[i - 1U];
        const char next = tok[i + 1U];
        if (prev < '0' || prev > '9' || next < '0' || next > '9') {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "underscore must sit between digits");
          return rep.status;
        }
        continue;
      }
      if (c == '.' || c == 'e' || c == 'E') has_dot_or_exp = true;
      cleaned[cl++] = c;
    }

    // 校验无非法前导零（如 01 或 +01）。
    const std::size_t num_start = (cl > 0U && (cleaned[0] == '+' || cleaned[0] == '-')) ? 1U : 0U;
    if (num_start >= cl || cleaned[num_start] < '0' || cleaned[num_start] > '9') {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid number");
      return rep.status;
    }
    if (cleaned[num_start] == '0' && num_start + 1U < cl &&
        cleaned[num_start + 1U] >= '0' && cleaned[num_start + 1U] <= '9') {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "leading zero forbidden");
      return rep.status;
    }

    const std::size_t parse_off = (cleaned[0] == '+') ? 1U : 0U;
    if (!has_dot_or_exp) {
      std::int64_t iv = 0;
      const auto r = std::from_chars(cleaned + parse_off, cleaned + cl, iv);
      if (r.ec != std::errc{} || r.ptr != cleaned + cl) {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid integer");
        return rep.status;
      }
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Int64);
      rep.doc.nodes[idx].int_val = iv;
      *out_idx = idx;
      return OFSN_OK;
    }

    // 校验小数点后必须有数字。
    for (std::size_t i = num_start; i < cl; ++i) {
      if (cleaned[i] == '.') {
        if (i == num_start || i + 1U >= cl || cleaned[i + 1U] < '0' || cleaned[i + 1U] > '9') {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid float fraction");
          return rep.status;
        }
      }
    }
    double dv = 0.0;
    const auto r = std::from_chars(cleaned + parse_off, cleaned + cl, dv, std::chars_format::general);
    if (r.ec != std::errc{} || r.ptr != cleaned + cl || !std::isfinite(dv)) {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "invalid float");
      return rep.status;
    }
    const std::uint32_t idx = rep.doc.alloc_node(NodeKind::Float64);
    rep.doc.nodes[idx].float_val = dv;
    *out_idx = idx;
    return OFSN_OK;
  }

  // 解析任意 TOML 值（受 max_depth 硬上限保护，递归深度 <= 64 绝对安全）。
  ofsn_status_t parse_value(FormatReport& rep, const std::uint32_t depth, std::uint32_t* const out_idx) {
    if (depth > cfg_.max_depth) {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "nesting depth exceeds maxDepth");
      return rep.status;
    }
    skip_ws();
    if (pos_ >= len_) {
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "expected value");
      return rep.status;
    }

    const char ch = data_[pos_];
    if (ch == '"') {
      const bool multi = (pos_ + 2U < len_ && data_[pos_ + 1U] == '"' && data_[pos_ + 2U] == '"');
      TextStorage s;
      const ofsn_status_t st = parse_basic_string(multi, s);
      if (st != OFSN_OK) {
        fail(rep, st, st == OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED ? "TOML_LIMIT_EXCEEDED" : "TOML_SYNTAX_ERROR",
             "invalid basic string");
        return st;
      }
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::String);
      rep.doc.nodes[idx].str_val = std::move(s);
      *out_idx = idx;
      return OFSN_OK;
    }
    if (ch == '\'') {
      const bool multi = (pos_ + 2U < len_ && data_[pos_ + 1U] == '\'' && data_[pos_ + 2U] == '\'');
      TextStorage s;
      const ofsn_status_t st = parse_literal_string(multi, s);
      if (st != OFSN_OK) {
        fail(rep, st, st == OFSN_FORMAT_TOML_INI_ERR_TOML_LIMIT_EXCEEDED ? "TOML_LIMIT_EXCEEDED" : "TOML_SYNTAX_ERROR",
             "invalid literal string");
        return st;
      }
      const std::uint32_t idx = rep.doc.alloc_node(NodeKind::String);
      rep.doc.nodes[idx].str_val = std::move(s);
      *out_idx = idx;
      return OFSN_OK;
    }
    if (ch == '[') {
      if (depth + 1U > cfg_.max_depth) {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "array depth exceeds maxDepth");
        return rep.status;
      }
      ++pos_;
      const std::uint32_t arr_idx = rep.doc.alloc_node(NodeKind::Array);
      if (!skip_ws_newlines_comments()) {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "disallowed control character in comment");
        return rep.status;
      }
      if (pos_ < len_ && data_[pos_] == ']') {
        ++pos_;
        *out_idx = arr_idx;
        return OFSN_OK;
      }
      while (pos_ < len_) {
        if (!consume_key_budget(rep)) return rep.status;
        std::uint32_t item_idx = 0U;
        const ofsn_status_t ist = parse_value(rep, depth + 1U, &item_idx);
        if (ist != OFSN_OK) return ist;
        rep.doc.nodes[arr_idx].elements.push_back(item_idx);
        if (!skip_ws_newlines_comments()) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "disallowed control character in comment");
          return rep.status;
        }
        if (pos_ >= len_) break;
        if (data_[pos_] == ',') {
          ++pos_;
          if (!skip_ws_newlines_comments()) {
            fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "disallowed control character in comment");
            return rep.status;
          }
          if (pos_ < len_ && data_[pos_] == ']') {
            ++pos_;
            *out_idx = arr_idx;
            return OFSN_OK;
          }
          continue;
        }
        if (data_[pos_] == ']') {
          ++pos_;
          *out_idx = arr_idx;
          return OFSN_OK;
        }
        break;
      }
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "unclosed array");
      return rep.status;
    }
    if (ch == '{') {
      if (depth + 1U > cfg_.max_depth) {
        fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "inline table depth exceeds maxDepth");
        return rep.status;
      }
      ++pos_;
      const std::uint32_t tbl_idx = rep.doc.alloc_node(NodeKind::Table);
      rep.doc.nodes[tbl_idx].table_origin = TableOrigin::Inline;
      skip_ws();
      if (pos_ < len_ && data_[pos_] == '}') {
        ++pos_;
        *out_idx = tbl_idx;
        return OFSN_OK;
      }
      while (pos_ < len_) {
        ValueStorage<TextStorage> kpath;
        const ofsn_status_t kst = parse_key_path(kpath);
        if (kst != OFSN_OK) {
          fail(rep, kst, kst == OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED ? "TOML_DEPTH_EXCEEDED" : "TOML_SYNTAX_ERROR",
               "invalid inline table key");
          return rep.status;
        }
        if (depth + static_cast<std::uint32_t>(kpath.size()) > cfg_.max_depth) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DEPTH_EXCEEDED, "TOML_DEPTH_EXCEEDED", "inline key depth exceeds maxDepth");
          return rep.status;
        }
        skip_ws();
        if (pos_ >= len_ || data_[pos_] != '=') {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "expected '=' in inline table");
          return rep.status;
        }
        ++pos_;
        skip_ws();
        std::uint32_t owner = tbl_idx;
        const ofsn_status_t ost = navigate_dotted_key_owner(rep, tbl_idx, kpath, &owner);
        if (ost != OFSN_OK) return ost;
        if (rep.doc.find_member(owner, kpath.back()) != UINT32_MAX) {
          fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_DUPLICATE_KEY, "TOML_DUPLICATE_KEY", "duplicate key in inline table");
          return rep.status;
        }
        if (!consume_key_budget(rep)) return rep.status;
        std::uint32_t v_idx = 0U;
        const ofsn_status_t vst = parse_value(rep, depth + static_cast<std::uint32_t>(kpath.size()), &v_idx);
        if (vst != OFSN_OK) return vst;
        rep.doc.add_member(owner, kpath.back(), v_idx);
        skip_ws();
        if (pos_ >= len_) break;
        if (data_[pos_] == ',') {
          ++pos_;
          skip_ws();
          if (pos_ < len_ && data_[pos_] == '}') {
            fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "trailing comma forbidden in inline table");
            return rep.status;
          }
          continue;
        }
        if (data_[pos_] == '}') {
          ++pos_;
          *out_idx = tbl_idx;
          return OFSN_OK;
        }
        break;
      }
      fail(rep, OFSN_FORMAT_TOML_INI_ERR_TOML_SYNTAX_ERROR, "TOML_SYNTAX_ERROR", "unclosed inline table");
      return rep.status;
    }

    return parse_number_or_datetime(rep, out_idx);
  }

  const char* data_ = nullptr;
  std::size_t len_ = 0U;
  TomlConfig cfg_{};
  std::size_t pos_ = 0U;
  std::uint32_t line_ = 1U;
  std::uint32_t current_header_depth_ = 0U;
};

}  // namespace

FormatReport parse_toml_document(const char* const input, const std::size_t len, const TomlConfig& cfg) {
  TomlParser parser(input, len, cfg);
  return parser.parse();
}

}  // namespace ofsl::format_toml_ini::detail

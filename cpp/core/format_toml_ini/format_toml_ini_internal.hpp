// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_toml_ini 内部无 STL 平面节点池、UTF-8/控制符校验与通用 RFC 8259 JSON 编解码工具（零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_TOML_INI_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_TOML_INI_INTERNAL_HPP_

#include "../../c_api/ofsn_format_toml_ini.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::format_toml_ini::detail {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

inline constexpr std::uint32_t kHardMaxDepth =
    static_cast<std::uint32_t>(OFSN_LIMIT_STRUCTURED_MAX_DEPTH_FORMAT_HARD_MAX);
inline constexpr std::uint32_t kHardMaxKeys =
    static_cast<std::uint32_t>(OFSN_LIMIT_STRUCTURED_MAX_NODES_FORMAT_HARD_MAX);
inline constexpr std::uint64_t kHardMaxBytes =
    OFSN_LIMIT_STRUCTURED_MAX_BYTES_FORMAT_HARD_MAX;

enum class NodeKind : std::uint8_t {
  Null = 0U,
  Bool = 1U,
  Int64 = 2U,
  Float64 = 3U,
  String = 4U,
  Array = 5U,
  Table = 6U,
};

enum class TableOrigin : std::uint8_t {
  Implicit = 0U,
  ExplicitHeader = 1U,
  DottedImplicit = 2U,
  Inline = 3U,
  ArrayOfTables = 4U,
};

struct TableMember final {
  TextStorage key;
  std::uint32_t node_idx = 0U;
};

struct DocNode final {
  NodeKind kind = NodeKind::Table;
  TableOrigin table_origin = TableOrigin::Implicit;
  bool bool_val = false;
  std::int64_t int_val = 0;
  double float_val = 0.0;
  TextStorage str_val;
  ValueStorage<std::uint32_t> elements;
  ValueStorage<TableMember> members;
  // 纯 C++ 零未授权 STL 开放寻址哈希桶（存 members 下标 + 1，0 为空槽，大表自动扩容保证 O(1) 查找/查重）。
  ValueStorage<std::uint32_t> member_buckets;
  bool is_array_of_tables = false;
};

inline std::uint64_t hash_key_bytes(const char* const key, const std::size_t key_len) noexcept {
  std::uint64_t h = 14695981039346656037ULL;
  for (std::size_t i = 0U; i < key_len; ++i) {
    h ^= static_cast<std::uint8_t>(key[i]);
    h *= 1099511628211ULL;
  }
  return h;
}

struct DocPool final {
  ValueStorage<DocNode> nodes;
  std::uint32_t root_idx = 0U;

  std::uint32_t alloc_node(const NodeKind kind) {
    DocNode n{};
    n.kind = kind;
    const std::uint32_t idx = static_cast<std::uint32_t>(nodes.size());
    nodes.push_back(std::move(n));
    return idx;
  }

  void add_member(const std::uint32_t table_idx, TextStorage key, const std::uint32_t node_idx) {
    auto& tbl = nodes[table_idx];
    const std::size_t new_pos = tbl.members.size();
    tbl.members.push_back({std::move(key), node_idx});
    if (tbl.members.size() < 8U && tbl.member_buckets.empty()) return;
    if (tbl.member_buckets.empty() || tbl.members.size() * 2U >= tbl.member_buckets.size()) {
      std::size_t cap = tbl.member_buckets.empty() ? 16U : (tbl.member_buckets.size() * 2U);
      while (cap < tbl.members.size() * 2U) cap *= 2U;
      tbl.member_buckets.assign(cap, 0U);
      const std::size_t mask = cap - 1U;
      for (std::size_t i = 0U; i < tbl.members.size(); ++i) {
        const auto& k = tbl.members[i].key;
        std::size_t slot = static_cast<std::size_t>(hash_key_bytes(k.data(), k.size())) & mask;
        while (tbl.member_buckets[slot] != 0U) slot = (slot + 1U) & mask;
        tbl.member_buckets[slot] = static_cast<std::uint32_t>(i + 1U);
      }
      return;
    }
    const std::size_t mask = tbl.member_buckets.size() - 1U;
    const auto& k = tbl.members[new_pos].key;
    std::size_t slot = static_cast<std::size_t>(hash_key_bytes(k.data(), k.size())) & mask;
    while (tbl.member_buckets[slot] != 0U) slot = (slot + 1U) & mask;
    tbl.member_buckets[slot] = static_cast<std::uint32_t>(new_pos + 1U);
  }

  std::uint32_t find_member(const std::uint32_t table_idx, const char* const key, const std::size_t key_len) const noexcept {
    const auto& tbl = nodes[table_idx];
    if (tbl.member_buckets.empty()) {
      for (const auto& item : tbl.members) {
        if (item.key.size() == key_len && (key_len == 0U || std::memcmp(item.key.data(), key, key_len) == 0)) {
          return item.node_idx;
        }
      }
      return UINT32_MAX;
    }
    const std::size_t mask = tbl.member_buckets.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_key_bytes(key, key_len)) & mask;
    while (tbl.member_buckets[slot] != 0U) {
      const auto& item = tbl.members[static_cast<std::size_t>(tbl.member_buckets[slot] - 1U)];
      if (item.key.size() == key_len && (key_len == 0U || std::memcmp(item.key.data(), key, key_len) == 0)) {
        return item.node_idx;
      }
      slot = (slot + 1U) & mask;
    }
    return UINT32_MAX;
  }

  std::uint32_t find_member(const std::uint32_t table_idx, const TextStorage& key) const noexcept {
    return find_member(table_idx, key.data(), key.size());
  }
};

struct FormatReport final {
  ofsn_status_t status = OFSN_OK;
  const char* error_code = nullptr;
  TextStorage error_message;
  std::uint32_t error_line = 0U;
  std::uint32_t key_count = 0U;
  DocPool doc;
};

struct TomlConfig final {
  std::uint32_t max_depth = kHardMaxDepth;
  std::uint32_t max_keys = kHardMaxKeys;
  std::uint64_t max_bytes = kHardMaxBytes;
};

struct IniConfig final {
  bool allow_global_keys = true;
  std::uint32_t max_sections = 10000U;
  std::uint32_t max_keys = kHardMaxKeys;
  std::uint64_t max_bytes = kHardMaxBytes;
};

// 生成脱敏错误消息（仅包含固定错误描述与行号，严禁回显原始配置值）。
inline TextStorage make_sanitized_line_error(const char* const prefix, const std::uint32_t line) {
  TextStorage msg(prefix);
  if (line > 0U) {
    msg.append(" at line ", 9U);
    char tmp[16]{};
    const auto r = std::to_chars(tmp, tmp + sizeof(tmp), line);
    msg.append(tmp, static_cast<std::size_t>(r.ptr - tmp));
  }
  return msg;
}

inline bool validate_strict_utf8(const char* const data, const std::size_t len) noexcept {
  std::size_t i = 0U;
  while (i < len) {
    const unsigned char b0 = static_cast<unsigned char>(data[i]);
    if (b0 == 0x00U) return false;
    if (b0 <= 0x7FU) {
      ++i;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len || (static_cast<unsigned char>(data[i + 1U]) & 0xC0U) != 0x80U) return false;
      i += 2U;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U ||
          (b0 == 0xE0U && b1 < 0xA0U) || (b0 == 0xEDU && b1 > 0x9FU)) {
        return false;
      }
      i += 3U;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      const unsigned char b3 = static_cast<unsigned char>(data[i + 3U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U ||
          (b0 == 0xF0U && b1 < 0x90U) || (b0 == 0xF4U && b1 > 0x8FU)) {
        return false;
      }
      i += 4U;
      continue;
    }
    return false;
  }
  return true;
}

inline bool append_utf8_cp(TextStorage& out, const std::uint32_t cp, const std::uint64_t max_bytes) {
  if (cp > 0x10FFFFU || (cp >= 0xD800U && cp <= 0xDFFFU)) return false;
  char buf[4]{};
  std::size_t n = 0U;
  if (cp <= 0x7FU) {
    buf[0] = static_cast<char>(cp);
    n = 1U;
  } else if (cp <= 0x7FFU) {
    buf[0] = static_cast<char>(0xC0U | (cp >> 6U));
    buf[1] = static_cast<char>(0x80U | (cp & 0x3FU));
    n = 2U;
  } else if (cp <= 0xFFFFU) {
    buf[0] = static_cast<char>(0xE0U | (cp >> 12U));
    buf[1] = static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU));
    buf[2] = static_cast<char>(0x80U | (cp & 0x3FU));
    n = 3U;
  } else {
    buf[0] = static_cast<char>(0xF0U | (cp >> 18U));
    buf[1] = static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU));
    buf[2] = static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU));
    buf[3] = static_cast<char>(0x80U | (cp & 0x3FU));
    n = 4U;
  }
  if (out.size() + n > max_bytes) return false;
  out.append(buf, n);
  return true;
}

inline bool append_json_escaped(TextStorage& out, const TextStorage& s, const std::uint64_t max_bytes) {
  if (out.size() + 2U > max_bytes) return false;
  out.push_back('"');
  static constexpr char kHex[] = "0123456789abcdef";
  for (const char ch : s) {
    const unsigned char c = static_cast<unsigned char>(ch);
    if (out.size() + 8U > max_bytes) return false;
    switch (c) {
      case '"': out.append("\\\"", 2U); break;
      case '\\': out.append("\\\\", 2U); break;
      case '\b': out.append("\\b", 2U); break;
      case '\f': out.append("\\f", 2U); break;
      case '\n': out.append("\\n", 2U); break;
      case '\r': out.append("\\r", 2U); break;
      case '\t': out.append("\\t", 2U); break;
      default:
        if (c < 0x20U) {
          char esc[6] = {'\\', 'u', '0', '0', kHex[(c >> 4U) & 0x0FU], kHex[c & 0x0FU]};
          out.append(esc, 6U);
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  if (out.size() + 1U > max_bytes) return false;
  out.push_back('"');
  return true;
}

// 迭代将 DocPool 序列化为键按 UTF-8 升序排列的规范 JSON 文本。
inline bool serialize_doc_to_json(const DocPool& doc, const std::uint64_t max_bytes, TextStorage& out) {
  if (doc.root_idx >= doc.nodes.size()) return false;
  struct Frame final {
    std::uint32_t idx = 0U;
    std::size_t pos = 0U;
    bool opened = false;
    ValueStorage<std::size_t> sorted_order;
  };
  ValueStorage<Frame> stack;
  stack.push_back({doc.root_idx, 0U, false, {}});

  while (!stack.empty()) {
    Frame& f = stack.back();
    const DocNode& n = doc.nodes[f.idx];
    switch (n.kind) {
      case NodeKind::Null:
        if (out.size() + 4U > max_bytes) return false;
        out.append("null", 4U);
        stack.pop_back();
        break;
      case NodeKind::Bool: {
        const char* const s = n.bool_val ? "true" : "false";
        const std::size_t l = n.bool_val ? 4U : 5U;
        if (out.size() + l > max_bytes) return false;
        out.append(s, l);
        stack.pop_back();
        break;
      }
      case NodeKind::Int64: {
        char buf[32]{};
        const auto r = std::to_chars(buf, buf + sizeof(buf), n.int_val);
        const std::size_t l = static_cast<std::size_t>(r.ptr - buf);
        if (out.size() + l > max_bytes) return false;
        out.append(buf, l);
        stack.pop_back();
        break;
      }
      case NodeKind::Float64: {
        if (std::isnan(n.float_val)) {
          if (out.size() + 5U > max_bytes) return false;
          out.append("\"nan\"", 5U);
        } else if (std::isinf(n.float_val)) {
          const char* const s = n.float_val < 0.0 ? "\"-inf\"" : "\"inf\"";
          const std::size_t l = n.float_val < 0.0 ? 6U : 5U;
          if (out.size() + l > max_bytes) return false;
          out.append(s, l);
        } else {
          double v = (n.float_val == 0.0) ? 0.0 : n.float_val;
          char buf[64]{};
          const auto r = std::to_chars(buf, buf + sizeof(buf), v, std::chars_format::general);
          const std::size_t l = static_cast<std::size_t>(r.ptr - buf);
          if (out.size() + l > max_bytes) return false;
          out.append(buf, l);
        }
        stack.pop_back();
        break;
      }
      case NodeKind::String:
        if (!append_json_escaped(out, n.str_val, max_bytes)) return false;
        stack.pop_back();
        break;
      case NodeKind::Array: {
        if (!f.opened) {
          if (out.size() + 1U > max_bytes) return false;
          out.push_back('[');
          f.opened = true;
        }
        if (f.pos < n.elements.size()) {
          if (f.pos != 0U) {
            if (out.size() + 1U > max_bytes) return false;
            out.push_back(',');
          }
          const std::uint32_t child = n.elements[f.pos++];
          stack.push_back({child, 0U, false, {}});
        } else {
          if (out.size() + 1U > max_bytes) return false;
          out.push_back(']');
          stack.pop_back();
        }
        break;
      }
      case NodeKind::Table: {
        if (!f.opened) {
          if (out.size() + 1U > max_bytes) return false;
          out.push_back('{');
          f.opened = true;
          f.sorted_order.reserve(n.members.size());
          for (std::size_t i = 0U; i < n.members.size(); ++i) f.sorted_order.push_back(i);
          std::sort(f.sorted_order.begin(), f.sorted_order.end(),
                    [&](const std::size_t a, const std::size_t b) {
                      return n.members[a].key < n.members[b].key;
                    });
        }
        if (f.pos < f.sorted_order.size()) {
          if (f.pos != 0U) {
            if (out.size() + 1U > max_bytes) return false;
            out.push_back(',');
          }
          const TableMember& m = n.members[f.sorted_order[f.pos++]];
          if (!append_json_escaped(out, m.key, max_bytes)) return false;
          if (out.size() + 1U > max_bytes) return false;
          out.push_back(':');
          stack.push_back({m.node_idx, 0U, false, {}});
        } else {
          if (out.size() + 1U > max_bytes) return false;
          out.push_back('}');
          stack.pop_back();
        }
        break;
      }
    }
  }
  return true;
}

// 迭代式通用 RFC 8259 JSON -> DocPool 解析器（供 stringifyToml / stringifyIni 复用）。
ofsn_status_t parse_json_to_doc(
    const char* const input,
    const std::size_t len,
    const std::uint32_t max_depth,
    const std::uint32_t max_nodes,
    const std::uint64_t max_bytes,
    DocPool& out_doc);

FormatReport parse_toml_document(const char* input, std::size_t len, const TomlConfig& cfg);
ofsn_status_t stringify_toml_document(const char* json_in, std::size_t json_len, TextStorage& out_toml);

FormatReport parse_ini_document(const char* input, std::size_t len, const IniConfig& cfg);
ofsn_status_t stringify_ini_document(const char* json_in, std::size_t json_len, TextStorage& out_ini);

}  // namespace ofsl::format_toml_ini::detail

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_TOML_INI_INTERNAL_HPP_

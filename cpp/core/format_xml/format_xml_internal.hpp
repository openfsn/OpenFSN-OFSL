// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_xml 内部安全 DOM 节点、XML 字符与实体解码、JSON DOM 互转辅助（零 DTD/XXE、零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_XML_FORMAT_XML_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_XML_FORMAT_XML_INTERNAL_HPP_

#include "../../c_api/ofsn_format_xml.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::format_xml::detail {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

inline constexpr std::uint32_t kXmlHardMaxDepth =
    static_cast<std::uint32_t>(OFSN_LIMIT_STRUCTURED_MAX_DEPTH_FORMAT_HARD_MAX);
inline constexpr std::uint32_t kXmlHardMaxNodes =
    static_cast<std::uint32_t>(OFSN_LIMIT_STRUCTURED_MAX_NODES_FORMAT_HARD_MAX);
inline constexpr std::uint64_t kXmlHardMaxBytes =
    OFSN_LIMIT_STRUCTURED_MAX_BYTES_FORMAT_HARD_MAX;

struct XmlAttr final {
  TextStorage name;
  TextStorage value;
};

// 平面节点池表示 XML 元素树，确保 100% O(1) 栈深析构与遍历（绝无递归栈溢出）。
struct XmlElement final {
  TextStorage name;
  ValueStorage<XmlAttr> attrs;
  TextStorage text;
  ValueStorage<std::uint32_t> children;
};

struct XmlDocument final {
  ValueStorage<XmlElement> pool;
  std::uint32_t root_index = UINT32_MAX;
  std::uint32_t node_count = 0U;
  std::uint32_t max_depth_observed = 0U;
};

inline bool is_xml_space(const unsigned char c) noexcept {
  return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

inline bool is_xml_name_start(const unsigned char c) noexcept {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_' || c == ':' || c >= 0x80U;
}

inline bool is_xml_name_char(const unsigned char c) noexcept {
  return is_xml_name_start(c) || (c >= '0' && c <= '9') || c == '-' || c == '.';
}

inline bool is_valid_xml_name(const char* const s, const std::size_t len) noexcept {
  if (len == 0U || s == nullptr) return false;
  if (!is_xml_name_start(static_cast<unsigned char>(s[0]))) return false;
  for (std::size_t i = 1U; i < len; ++i) {
    if (!is_xml_name_char(static_cast<unsigned char>(s[i]))) return false;
  }
  return true;
}

inline bool is_valid_xml_codepoint(const std::uint32_t cp) noexcept {
  return cp == 0x09U || cp == 0x0AU || cp == 0x0DU ||
         (cp >= 0x20U && cp <= 0xD7FFU) ||
         (cp >= 0xE000U && cp <= 0xFFFDU) ||
         (cp >= 0x10000U && cp <= 0x10FFFFU);
}

inline bool eq_ascii_ci(const char* const a, const std::size_t len, const char* const lit) noexcept {
  const std::size_t l = std::strlen(lit);
  if (len != l) return false;
  for (std::size_t i = 0U; i < len; ++i) {
    unsigned char ca = static_cast<unsigned char>(a[i]);
    unsigned char cb = static_cast<unsigned char>(lit[i]);
    if (ca >= 'A' && ca <= 'Z') ca = static_cast<unsigned char>(ca + ('a' - 'A'));
    if (cb >= 'A' && cb <= 'Z') cb = static_cast<unsigned char>(cb + ('a' - 'A'));
    if (ca != cb) return false;
  }
  return true;
}

inline bool starts_with_ci(const char* const s, const std::size_t rem, const char* const prefix) noexcept {
  const std::size_t plen = std::strlen(prefix);
  if (rem < plen) return false;
  return eq_ascii_ci(s, plen, prefix);
}

inline bool validate_strict_utf8_xml(const char* const data, const std::size_t len) noexcept {
  std::size_t i = 0U;
  while (i < len) {
    const unsigned char b0 = static_cast<unsigned char>(data[i]);
    std::uint32_t cp = 0U;
    std::size_t w = 1U;
    if (b0 <= 0x7FU) {
      cp = b0;
      w = 1U;
    } else if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      if ((b1 & 0xC0U) != 0x80U) return false;
      cp = ((static_cast<std::uint32_t>(b0 & 0x1FU)) << 6U) | static_cast<std::uint32_t>(b1 & 0x3FU);
      w = 2U;
    } else if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U ||
          (b0 == 0xE0U && b1 < 0xA0U) || (b0 == 0xEDU && b1 > 0x9FU)) {
        return false;
      }
      cp = ((static_cast<std::uint32_t>(b0 & 0x0FU)) << 12U) |
           ((static_cast<std::uint32_t>(b1 & 0x3FU)) << 6U) |
           static_cast<std::uint32_t>(b2 & 0x3FU);
      w = 3U;
    } else if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      const unsigned char b3 = static_cast<unsigned char>(data[i + 3U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U ||
          (b0 == 0xF0U && b1 < 0x90U) || (b0 == 0xF4U && b1 > 0x8FU)) {
        return false;
      }
      cp = ((static_cast<std::uint32_t>(b0 & 0x07U)) << 18U) |
           ((static_cast<std::uint32_t>(b1 & 0x3FU)) << 12U) |
           ((static_cast<std::uint32_t>(b2 & 0x3FU)) << 6U) |
           static_cast<std::uint32_t>(b3 & 0x3FU);
      w = 4U;
    } else {
      return false;
    }
    if (!is_valid_xml_codepoint(cp)) return false;
    i += w;
  }
  return true;
}

inline bool append_utf8_cp(TextStorage& out, const std::uint32_t cp, const std::uint64_t max_bytes) {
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

// 仅解码 XML 5 个预定义实体与合法数字字符引用；任何自定义命名实体返回 XML_DTD_FORBIDDEN。
inline ofsn_status_t decode_xml_entities(
    const char* const src,
    const std::size_t len,
    const std::uint64_t max_bytes,
    TextStorage& out) {
  std::size_t i = 0U;
  while (i < len) {
    if (src[i] != '&') {
      if (out.size() + 1U > max_bytes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
      out.push_back(src[i++]);
      continue;
    }
    const std::size_t semi = [&]() noexcept {
      for (std::size_t k = i + 1U; k < len && k <= i + 32U; ++k) {
        if (src[k] == ';') return k;
        if (src[k] == '&' || src[k] == '<') return len;
      }
      return len;
    }();
    if (semi >= len || semi <= i + 1U) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
    const char* const ent = src + i + 1U;
    const std::size_t ent_len = semi - (i + 1U);

    if (ent[0] == '#') {
      if (ent_len < 2U) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      bool hex = (ent[1] == 'x' || ent[1] == 'X');
      std::size_t start = hex ? 2U : 1U;
      if (start >= ent_len) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      std::uint64_t val = 0U;
      for (std::size_t k = start; k < ent_len; ++k) {
        const char c = ent[k];
        std::uint32_t d = 0U;
        if (c >= '0' && c <= '9') d = static_cast<std::uint32_t>(c - '0');
        else if (hex && c >= 'a' && c <= 'f') d = static_cast<std::uint32_t>(c - 'a' + 10);
        else if (hex && c >= 'A' && c <= 'F') d = static_cast<std::uint32_t>(c - 'A' + 10);
        else return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
        val = val * (hex ? 16ULL : 10ULL) + d;
        if (val > 0x10FFFFULL) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      }
      if (!is_valid_xml_codepoint(static_cast<std::uint32_t>(val))) {
        return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      }
      if (!append_utf8_cp(out, static_cast<std::uint32_t>(val), max_bytes)) {
        return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
      }
      i = semi + 1U;
      continue;
    }

    char mapped = '\0';
    if (ent_len == 2U && std::memcmp(ent, "lt", 2U) == 0) mapped = '<';
    else if (ent_len == 2U && std::memcmp(ent, "gt", 2U) == 0) mapped = '>';
    else if (ent_len == 3U && std::memcmp(ent, "amp", 3U) == 0) mapped = '&';
    else if (ent_len == 4U && std::memcmp(ent, "quot", 4U) == 0) mapped = '"';
    else if (ent_len == 4U && std::memcmp(ent, "apos", 4U) == 0) mapped = '\'';
    else return OFSN_FORMAT_XML_ERR_XML_DTD_FORBIDDEN;

    if (out.size() + 1U > max_bytes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
    out.push_back(mapped);
    i = semi + 1U;
  }
  return OFSN_OK;
}

inline bool append_json_string(TextStorage& out, const TextStorage& s, const std::uint64_t max_bytes) {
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

inline bool append_xml_escaped(TextStorage& out, const TextStorage& s, const bool attr, const std::uint64_t max_bytes) {
  for (const char ch : s) {
    if (out.size() + 6U > max_bytes) return false;
    switch (ch) {
      case '&': out.append("&amp;", 5U); break;
      case '<': out.append("&lt;", 4U); break;
      case '>': out.append("&gt;", 4U); break;
      case '"':
        if (attr) out.append("&quot;", 6U);
        else out.push_back('"');
        break;
      case '\'':
        if (attr) out.append("&apos;", 6U);
        else out.push_back('\'');
        break;
      default:
        out.push_back(ch);
        break;
    }
  }
  return true;
}

// 迭代将 XmlDocument 序列化为规范 UTF-8 JSON DOM。
inline bool serialize_dom_to_json(const XmlDocument& doc, const std::uint64_t max_bytes, TextStorage& out) {
  if (doc.root_index >= doc.pool.size()) return false;
  struct Frame final {
    std::uint32_t idx = 0U;
    std::size_t child_pos = 0U;
    bool opened = false;
  };
  ValueStorage<Frame> stack;
  stack.push_back({doc.root_index, 0U, false});

  while (!stack.empty()) {
    Frame& f = stack.back();
    const XmlElement& el = doc.pool[f.idx];
    if (!f.opened) {
      f.opened = true;
      if (out.size() + 32U > max_bytes) return false;
      out.append("{\"attributes\":{", 15U);
      // 按键 UTF-8 字节序排序保证 JSON 确定性。
      ValueStorage<std::size_t> order;
      order.reserve(el.attrs.size());
      for (std::size_t i = 0U; i < el.attrs.size(); ++i) order.push_back(i);
      std::sort(order.begin(), order.end(), [&](const std::size_t a, const std::size_t b) {
        return el.attrs[a].name < el.attrs[b].name;
      });
      for (std::size_t i = 0U; i < order.size(); ++i) {
        if (i != 0U) out.push_back(',');
        const XmlAttr& a = el.attrs[order[i]];
        if (!append_json_string(out, a.name, max_bytes)) return false;
        out.push_back(':');
        if (!append_json_string(out, a.value, max_bytes)) return false;
      }
      if (out.size() + 16U > max_bytes) return false;
      out.append("},\"children\":[", 14U);
    }

    if (f.child_pos < el.children.size()) {
      if (f.child_pos != 0U) {
        if (out.size() + 1U > max_bytes) return false;
        out.push_back(',');
      }
      const std::uint32_t child_idx = el.children[f.child_pos++];
      stack.push_back({child_idx, 0U, false});
      continue;
    }

    if (out.size() + 24U > max_bytes) return false;
    out.append("],\"name\":", 9U);
    if (!append_json_string(out, el.name, max_bytes)) return false;
    if (out.size() + 10U > max_bytes) return false;
    out.append(",\"text\":", 8U);
    if (!append_json_string(out, el.text, max_bytes)) return false;
    if (out.size() + 1U > max_bytes) return false;
    out.push_back('}');
    stack.pop_back();
  }
  return true;
}

// 迭代式标准 RFC 8259 JSON -> XmlDocument 解析器（支持紧凑与任意缩进/键序 XML JSON DOM）。
inline ofsn_status_t parse_json_to_xml_dom(
    const char* const input,
    const std::size_t len,
    XmlDocument& doc) {
  if (!validate_strict_utf8_xml(input, len)) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
  std::size_t pos = 0U;
  const auto skip_ws = [&]() noexcept {
    while (pos < len && (input[pos] == ' ' || input[pos] == '\t' || input[pos] == '\n' || input[pos] == '\r')) ++pos;
  };
  const auto parse_hex4 = [&](const std::size_t off, std::uint32_t* out) noexcept -> bool {
    if (off + 4U > len) return false;
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const char c = input[off + i];
      std::uint32_t d = 0U;
      if (c >= '0' && c <= '9') d = static_cast<std::uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') d = static_cast<std::uint32_t>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') d = static_cast<std::uint32_t>(c - 'A' + 10);
      else return false;
      v = (v << 4U) | d;
    }
    *out = v;
    return true;
  };
  const auto parse_str = [&](TextStorage& out) -> ofsn_status_t {
    out.clear();
    skip_ws();
    if (pos >= len || input[pos] != '"') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
    ++pos;
    while (pos < len) {
      const unsigned char c = static_cast<unsigned char>(input[pos++]);
      if (c == '"') return OFSN_OK;
      if (c < 0x20U) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      if (c != '\\') {
        if (out.size() >= kXmlHardMaxBytes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
        out.push_back(static_cast<char>(c));
        continue;
      }
      if (pos >= len) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      const char e = input[pos++];
      switch (e) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b':
        case 'f':
          // XML 1.0 严禁 U+0008 (\b) 与 U+000C (\f) 非法控制字符。
          return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          std::uint32_t hi = 0U;
          if (!parse_hex4(pos, &hi)) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
          pos += 4U;
          if (hi >= 0xDC00U && hi <= 0xDFFFU) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
          std::uint32_t cp = hi;
          if (hi >= 0xD800U && hi <= 0xDBFFU) {
            if (pos + 6U > len || input[pos] != '\\' || input[pos + 1U] != 'u') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
            std::uint32_t lo = 0U;
            if (!parse_hex4(pos + 2U, &lo) || lo < 0xDC00U || lo > 0xDFFFU) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
            pos += 6U;
            cp = 0x10000U + ((hi - 0xD800U) << 10U) + (lo - 0xDC00U);
          }
          if (!is_valid_xml_codepoint(cp) || !append_utf8_cp(out, cp, kXmlHardMaxBytes)) {
            return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
          }
          break;
        }
        default: return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      }
    }
    return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
  };

  struct ParseElemFrame final {
    std::uint32_t elem_idx = 0U;
    bool in_children = false;
    bool expect_first_field = true;
    bool expect_first_child = true;
  };
  ValueStorage<ParseElemFrame> stack;

  const auto start_element = [&]() -> ofsn_status_t {
    skip_ws();
    if (pos >= len || input[pos] != '{') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
    if (stack.size() + 1U > kXmlHardMaxDepth) return OFSN_FORMAT_XML_ERR_XML_DEPTH_EXCEEDED;
    if (doc.node_count >= kXmlHardMaxNodes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
    ++pos;
    ++doc.node_count;
    const std::uint32_t idx = static_cast<std::uint32_t>(doc.pool.size());
    doc.pool.push_back(XmlElement{});
    if (stack.empty()) {
      doc.root_index = idx;
    } else {
      doc.pool[stack.back().elem_idx].children.push_back(idx);
    }
    stack.push_back({idx, false, true, true});
    return OFSN_OK;
  };

  if (const ofsn_status_t st = start_element(); st != OFSN_OK) return st;

  while (!stack.empty()) {
    ParseElemFrame& f = stack.back();
    skip_ws();
    if (f.in_children) {
      if (pos >= len) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      if (input[pos] == ']') {
        ++pos;
        f.in_children = false;
        continue;
      }
      if (!f.expect_first_child) {
        if (input[pos] != ',') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
        ++pos;
      }
      f.expect_first_child = false;
      if (const ofsn_status_t st = start_element(); st != OFSN_OK) return st;
      continue;
    }

    if (pos >= len) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
    if (input[pos] == '}') {
      ++pos;
      const auto& el = doc.pool[f.elem_idx];
      if (!is_valid_xml_name(el.name.data(), el.name.size())) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      stack.pop_back();
      continue;
    }
    if (!f.expect_first_field) {
      if (input[pos] != ',') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      ++pos;
    }
    f.expect_first_field = false;

    TextStorage key;
    if (const ofsn_status_t kst = parse_str(key); kst != OFSN_OK) return kst;
    skip_ws();
    if (pos >= len || input[pos] != ':') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
    ++pos;
    skip_ws();

    if (key == "name") {
      if (const ofsn_status_t st = parse_str(doc.pool[f.elem_idx].name); st != OFSN_OK) return st;
    } else if (key == "text") {
      if (pos + 4U <= len && std::memcmp(input + pos, "null", 4U) == 0) {
        pos += 4U;
        doc.pool[f.elem_idx].text.clear();
      } else if (const ofsn_status_t st = parse_str(doc.pool[f.elem_idx].text); st != OFSN_OK) {
        return st;
      }
    } else if (key == "attributes") {
      if (pos + 4U <= len && std::memcmp(input + pos, "null", 4U) == 0) {
        pos += 4U;
        continue;
      }
      if (pos >= len || input[pos] != '{') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      ++pos;
      skip_ws();
      if (pos < len && input[pos] == '}') {
        ++pos;
        continue;
      }
      while (true) {
        TextStorage ak, av;
        if (const ofsn_status_t st = parse_str(ak); st != OFSN_OK) return st;
        if (!is_valid_xml_name(ak.data(), ak.size())) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
        skip_ws();
        if (pos >= len || input[pos] != ':') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
        ++pos;
        if (const ofsn_status_t st = parse_str(av); st != OFSN_OK) return st;
        if (!validate_strict_utf8_xml(av.data(), av.size())) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
        for (const auto& existing : doc.pool[f.elem_idx].attrs) {
          if (existing.name == ak) return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
        }
        if (doc.node_count >= kXmlHardMaxNodes) return OFSN_FORMAT_XML_ERR_XML_NODE_LIMIT_EXCEEDED;
        ++doc.node_count;
        doc.pool[f.elem_idx].attrs.push_back({std::move(ak), std::move(av)});
        skip_ws();
        if (pos < len && input[pos] == ',') {
          ++pos;
          continue;
        }
        if (pos < len && input[pos] == '}') {
          ++pos;
          break;
        }
        return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      }
    } else if (key == "children") {
      if (pos + 4U <= len && std::memcmp(input + pos, "null", 4U) == 0) {
        pos += 4U;
        continue;
      }
      if (pos >= len || input[pos] != '[') return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
      ++pos;
      f.in_children = true;
      f.expect_first_child = true;
    } else {
      return OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
    }
  }

  skip_ws();
  return pos == len ? OFSN_OK : OFSN_FORMAT_XML_ERR_XML_SYNTAX_ERROR;
}

}  // namespace ofsl::format_xml::detail

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_XML_FORMAT_XML_INTERNAL_HPP_

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// Layer 0 HTML 白名单净化器内部缓冲、UTF-8 校验、标签/属性表与实体/URI 消毒辅助（零 STL、零异常）。
#ifndef OFSL_CORE_HTML_SANITIZER_TABLES_HPP
#define OFSL_CORE_HTML_SANITIZER_TABLES_HPP

#include "html_sanitizer.hpp"
#include "ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>

namespace ofsl::html_sanitizer::detail {

// 零 STL 受限动态字节缓冲，强制受 max_bytes 与 checked_mul_size 保护。
class BoundedBuffer final {
 public:
  explicit BoundedBuffer(const std::size_t max_bytes) noexcept : max_bytes_(max_bytes) {}
  BoundedBuffer(const BoundedBuffer&) = delete;
  BoundedBuffer& operator=(const BoundedBuffer&) = delete;

  ~BoundedBuffer() noexcept {
    if (data_ != nullptr) {
      std::free(data_);
      data_ = nullptr;
    }
  }

  bool append_char(const char ch) noexcept {
    if (size_ >= max_bytes_) {
      overflowed_ = true;
      return false;
    }
    if (!ensure_capacity(size_ + 1U)) return false;
    data_[size_++] = ch;
    return true;
  }

  bool append_bytes(const char* const ptr, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (ptr == nullptr) return false;
    if (len > max_bytes_ || size_ > max_bytes_ - len) {
      overflowed_ = true;
      return false;
    }
    if (!ensure_capacity(size_ + len)) return false;
    std::memcpy(data_ + size_, ptr, len);
    size_ += len;
    return true;
  }

  bool append_cstr(const char* const s) noexcept {
    return append_bytes(s, std::strlen(s));
  }

  void clear() noexcept { size_ = 0U; }
  const char* data() const noexcept { return data_; }
  std::size_t size() const noexcept { return size_; }
  bool overflowed() const noexcept { return overflowed_; }

 private:
  bool ensure_capacity(const std::size_t needed) noexcept {
    if (needed <= cap_) return true;
    std::size_t next_cap = cap_ == 0U ? 256U : cap_;
    while (next_cap < needed) {
      std::size_t doubled = 0U;
      if (!ofsl::runtime::l0::checked_mul_size(next_cap, 2U, &doubled) || doubled > max_bytes_) {
        next_cap = needed;
        break;
      }
      next_cap = doubled;
    }
    if (next_cap > max_bytes_) next_cap = max_bytes_;
    if (next_cap < needed) {
      overflowed_ = true;
      return false;
    }
    char* const grown = static_cast<char*>(std::realloc(data_, next_cap));
    if (grown == nullptr) {
      overflowed_ = true;
      return false;
    }
    data_ = grown;
    cap_ = next_cap;
    return true;
  }

  char* data_ = nullptr;
  std::size_t size_ = 0U;
  std::size_t cap_ = 0U;
  std::size_t max_bytes_ = 0U;
  bool overflowed_ = false;
};

inline unsigned char ascii_lower(const unsigned char ch) noexcept {
  return (ch >= 'A' && ch <= 'Z') ? static_cast<unsigned char>(ch + ('a' - 'A')) : ch;
}

inline bool is_ascii_alpha(const unsigned char ch) noexcept {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
}

inline bool is_ascii_digit(const unsigned char ch) noexcept {
  return ch >= '0' && ch <= '9';
}

inline bool is_ascii_alnum(const unsigned char ch) noexcept {
  return is_ascii_alpha(ch) || is_ascii_digit(ch);
}

inline bool is_ascii_space(const unsigned char ch) noexcept {
  return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f';
}

inline bool is_tag_name_char(const unsigned char ch) noexcept {
  return is_ascii_alnum(ch) || ch == '-' || ch == ':' || ch == '_';
}

inline bool is_attr_name_char(const unsigned char ch) noexcept {
  return is_ascii_alnum(ch) || ch == '-' || ch == '_' || ch == ':' || ch == '.';
}

inline bool eq_ascii_ci(
    const char* const a,
    const std::size_t a_len,
    const char* const b) noexcept {
  const std::size_t b_len = std::strlen(b);
  if (a_len != b_len) return false;
  for (std::size_t i = 0U; i < a_len; ++i) {
    if (ascii_lower(static_cast<unsigned char>(a[i])) !=
        ascii_lower(static_cast<unsigned char>(b[i]))) {
      return false;
    }
  }
  return true;
}

inline bool starts_with_ascii_ci(
    const char* const a,
    const std::size_t a_len,
    const char* const prefix) noexcept {
  const std::size_t p_len = std::strlen(prefix);
  if (a_len < p_len) return false;
  for (std::size_t i = 0U; i < p_len; ++i) {
    if (ascii_lower(static_cast<unsigned char>(a[i])) !=
        ascii_lower(static_cast<unsigned char>(prefix[i]))) {
      return false;
    }
  }
  return true;
}

// 严格 RFC 3629 UTF-8 检验（拒绝过长编码、截断续字节与 U+D800..U+DFFF 代理码点）。
inline bool validate_strict_utf8(const char* const data, const std::size_t len) noexcept {
  if (len == 0U) return true;
  if (data == nullptr) return false;
  std::size_t i = 0U;
  while (i < len) {
    const unsigned char b0 = static_cast<unsigned char>(data[i]);
    if (b0 <= 0x7FU) {
      ++i;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      if ((b1 & 0xC0U) != 0x80U) return false;
      i += 2U;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return false;
      if (b0 == 0xE0U && b1 < 0xA0U) return false;
      if (b0 == 0xEDU && b1 > 0x9FU) return false;
      i += 3U;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) return false;
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      const unsigned char b3 = static_cast<unsigned char>(data[i + 3U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) {
        return false;
      }
      if (b0 == 0xF0U && b1 < 0x90U) return false;
      if (b0 == 0xF4U && b1 > 0x8FU) return false;
      i += 4U;
      continue;
    }
    return false;
  }
  return true;
}

inline bool append_utf8_cp(BoundedBuffer& out, const std::uint32_t cp) noexcept {
  if (cp == 0U || cp > 0x10FFFFU || (cp >= 0xD800U && cp <= 0xDFFFU)) return true;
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
  return out.append_bytes(buf, n);
}

// 标签分类。
enum class TagClass : std::uint8_t {
  AllowedPair = 0U,
  AllowedVoid = 1U,
  DangerousSubtree = 2U,
  DangerousVoid = 3U,
  StripTagOnly = 4U,
};

struct TagInfo final {
  const char* canonical = nullptr;
  TagClass kind = TagClass::StripTagOnly;
};

inline bool is_dangerous_void_tag(const char* const name, const std::size_t len) noexcept {
  static constexpr const char* kList[] = {
      "input", "base", "meta", "link", "source", "track", "param", "area",
  };
  for (const char* const item : kList) {
    if (eq_ascii_ci(name, len, item)) return true;
  }
  return false;
}

inline bool is_dangerous_subtree_tag(const char* const name, const std::size_t len) noexcept {
  static constexpr const char* kList[] = {
      "script", "style", "iframe", "object", "embed", "svg", "math", "template",
      "noscript", "textarea", "title", "xmp", "form", "button", "applet",
      "frame", "frameset", "audio", "video", "canvas", "portal", "dialog",
      "select", "option", "marquee", "noembed", "noframes", "plaintext",
  };
  for (const char* const item : kList) {
    if (eq_ascii_ci(name, len, item)) return true;
  }
  return false;
}

// 判定是否为 HTML5 foreign content 容器（仅 svg/math 命名空间认可 '/>' 自闭合）。
inline bool is_foreign_container_tag(const char* const name, const std::size_t len) noexcept {
  return eq_ascii_ci(name, len, "svg") || eq_ascii_ci(name, len, "math");
}

// 判定在危险子树丢弃状态下是否属于不可嵌套的 rawtext/rcdata 容器标签。
inline bool is_rawtext_drop_tag(const char* const name, const std::size_t len) noexcept {
  static constexpr const char* kRaw[] = {
      "script", "style", "xmp", "textarea", "title",
      "iframe", "noembed", "noframes", "noscript", "plaintext",
  };
  for (const char* const item : kRaw) {
    if (eq_ascii_ci(name, len, item)) return true;
  }
  return false;
}

inline TagInfo classify_tag(
    const char* const name,
    const std::size_t len,
    const SanitizeConfig& cfg) noexcept {
  if (is_dangerous_subtree_tag(name, len)) {
    return {nullptr, TagClass::DangerousSubtree};
  }
  if (is_dangerous_void_tag(name, len)) {
    return {nullptr, TagClass::DangerousVoid};
  }

  static constexpr const char* kBaseVoid[] = {"br", "hr"};
  for (const char* const item : kBaseVoid) {
    if (eq_ascii_ci(name, len, item)) return {item, TagClass::AllowedVoid};
  }
  static constexpr const char* kBasePair[] = {
      "p", "div", "span", "blockquote", "ul", "ol", "li",
      "h1", "h2", "h3", "h4", "h5", "h6", "pre", "code",
  };
  for (const char* const item : kBasePair) {
    if (eq_ascii_ci(name, len, item)) return {item, TagClass::AllowedPair};
  }

  if (cfg.allow_formatting) {
    static constexpr const char* kFmtPair[] = {
        "b", "strong", "i", "em", "u", "s", "sub", "sup", "small", "mark", "del", "ins",
    };
    for (const char* const item : kFmtPair) {
      if (eq_ascii_ci(name, len, item)) return {item, TagClass::AllowedPair};
    }
  }
  if (cfg.allow_links && eq_ascii_ci(name, len, "a")) {
    return {"a", TagClass::AllowedPair};
  }
  if (cfg.allow_images && eq_ascii_ci(name, len, "img")) {
    return {"img", TagClass::AllowedVoid};
  }
  if (cfg.allow_tables) {
    static constexpr const char* kTablePair[] = {
        "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
    };
    for (const char* const item : kTablePair) {
      if (eq_ascii_ci(name, len, item)) return {item, TagClass::AllowedPair};
    }
  }
  return {nullptr, TagClass::StripTagOnly};
}

// 命名与数字 HTML 实体解码（含无分号数字实体容错以防 URI 绕过）。
inline bool decode_html_entity(
    const char* const src,
    const std::size_t len,
    std::size_t& pos,
    std::uint32_t* const out_cp) noexcept {
  if (pos >= len || src[pos] != '&') return false;
  const std::size_t start = pos;
  std::size_t cur = pos + 1U;
  if (cur >= len) return false;

  if (src[cur] == '#') {
    ++cur;
    if (cur >= len) return false;
    bool hex = false;
    if (src[cur] == 'x' || src[cur] == 'X') {
      hex = true;
      ++cur;
    }
    std::uint64_t val = 0U;
    std::size_t digits = 0U;
    while (cur < len && digits < 10U) {
      const unsigned char c = static_cast<unsigned char>(src[cur]);
      std::uint32_t d = 0U;
      if (c >= '0' && c <= '9') {
        d = static_cast<std::uint32_t>(c - '0');
      } else if (hex && c >= 'a' && c <= 'f') {
        d = static_cast<std::uint32_t>(c - 'a' + 10);
      } else if (hex && c >= 'A' && c <= 'F') {
        d = static_cast<std::uint32_t>(c - 'A' + 10);
      } else {
        break;
      }
      val = val * (hex ? 16ULL : 10ULL) + d;
      if (val > 0x10FFFFULL) val = 0x110000ULL;
      ++cur;
      ++digits;
    }
    // 跳过过多前导零之后的数字（如 &#0000000000106;）。
    while (cur < len) {
      const unsigned char c = static_cast<unsigned char>(src[cur]);
      const bool is_d = (c >= '0' && c <= '9') ||
                        (hex && ((c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')));
      if (!is_d) break;
      val = val * (hex ? 16ULL : 10ULL) +
            static_cast<std::uint64_t>((c <= '9') ? (c - '0') : ((ascii_lower(c) - 'a') + 10));
      if (val > 0x10FFFFULL) val = 0x110000ULL;
      ++cur;
      ++digits;
    }
    if (digits == 0U) return false;
    if (cur < len && src[cur] == ';') ++cur;
    pos = cur;
    if (val == 0ULL || val > 0x10FFFFULL || (val >= 0xD800ULL && val <= 0xDFFFULL)) {
      *out_cp = 0xFFFDUL;
    } else {
      *out_cp = static_cast<std::uint32_t>(val);
    }
    return true;
  }

  std::size_t name_end = cur;
  while (name_end < len && is_ascii_alnum(static_cast<unsigned char>(src[name_end])) &&
         (name_end - cur) < 16U) {
    ++name_end;
  }
  const std::size_t name_len = name_end - cur;
  if (name_len == 0U || name_end >= len || src[name_end] != ';') {
    pos = start;
    return false;
  }

  struct NamedEntity final {
    const char* name;
    std::uint32_t cp;
  };
  static constexpr NamedEntity kEntities[] = {
      {"amp", '&'},   {"lt", '<'},       {"gt", '>'},       {"quot", '"'},
      {"apos", '\''}, {"nbsp", 0x00A0U}, {"colon", ':'},    {"tab", '\t'},
      {"newline", '\n'}, {"sol", '/'},   {"bsol", '\\'},    {"lpar", '('},
      {"rpar", ')'},  {"semi", ';'},     {"num", '#'},      {"excl", '!'},
      {"equals", '='}, {"copy", 0x00A9U}, {"mdash", 0x2014U}, {"ndash", 0x2013U},
  };
  for (const auto& entry : kEntities) {
    if (eq_ascii_ci(src + cur, name_len, entry.name)) {
      *out_cp = entry.cp;
      pos = name_end + 1U;
      return true;
    }
  }
  pos = start;
  return false;
}

// 解码字符串中全部实体到 BoundedBuffer（跳过 NUL 控制符）。
inline bool decode_entities_into(
    const char* const src,
    const std::size_t len,
    BoundedBuffer& dst) noexcept {
  std::size_t i = 0U;
  while (i < len) {
    if (src[i] == '&') {
      std::size_t next = i;
      std::uint32_t cp = 0U;
      if (decode_html_entity(src, len, next, &cp)) {
        if (!append_utf8_cp(dst, cp)) return false;
        i = next;
        continue;
      }
    }
    if (src[i] != '\0') {
      if (!dst.append_char(src[i])) return false;
    }
    ++i;
  }
  return true;
}

// 严格转义输出 HTML 文本/属性值（& < > " ' 全部转义确保绝对幂等）。
inline bool append_escaped_html(
    BoundedBuffer& out,
    const char* const src,
    const std::size_t len) noexcept {
  for (std::size_t i = 0U; i < len; ++i) {
    const char ch = src[i];
    bool ok = true;
    switch (ch) {
      case '&': ok = out.append_bytes("&amp;", 5U); break;
      case '<': ok = out.append_bytes("&lt;", 4U); break;
      case '>': ok = out.append_bytes("&gt;", 4U); break;
      case '"': ok = out.append_bytes("&quot;", 6U); break;
      case '\'': ok = out.append_bytes("&#39;", 5U); break;
      case '\0': ok = true; break;
      default: ok = out.append_char(ch); break;
    }
    if (!ok) return false;
  }
  return true;
}

// 校验已解码的 URI：剔除控制符/空白后仅放行 https://, http://, mailto: 及安全相对路径。
inline bool is_safe_uri_decoded(
    const char* const decoded,
    const std::size_t len,
    BoundedBuffer& normalized_out) noexcept {
  normalized_out.clear();
  std::size_t start = 0U;
  while (start < len && static_cast<unsigned char>(decoded[start]) <= 0x20U) ++start;
  std::size_t end = len;
  while (end > start && static_cast<unsigned char>(decoded[end - 1U]) <= 0x20U) --end;
  if (start >= end) return false;

  // 构建去除所有控制符与空白的方案检测串。
  char compact[64]{};
  std::size_t compact_len = 0U;
  bool seen_colon = false;
  bool seen_path_delim_before_colon = false;
  for (std::size_t i = start; i < end; ++i) {
    const unsigned char c = static_cast<unsigned char>(decoded[i]);
    if (c < 0x20U || c == 0x7FU) continue;  // 剔除控制符防止 java\tscript: 绕过
    if (!normalized_out.append_char(static_cast<char>(c))) return false;
    if (c == ' ') continue;
    if (!seen_colon) {
      if (c == ':') {
        seen_colon = true;
      } else if (c == '/' || c == '?' || c == '#') {
        seen_path_delim_before_colon = true;
      }
      if (compact_len + 1U < sizeof(compact)) {
        compact[compact_len++] = static_cast<char>(ascii_lower(c));
      }
    }
  }

  if (normalized_out.size() == 0U) return false;
  // 拒绝协议相对 URL（//evil.com 或 \\evil.com）。
  if (normalized_out.size() >= 2U) {
    const char c0 = normalized_out.data()[0];
    const char c1 = normalized_out.data()[1];
    if ((c0 == '/' || c0 == '\\') && (c1 == '/' || c1 == '\\')) return false;
  }

  if (seen_colon && !seen_path_delim_before_colon) {
    // 必须严格匹配白名单协议：https://, http://, mailto:
    const char* const norm = normalized_out.data();
    const std::size_t norm_len = normalized_out.size();
    if (starts_with_ascii_ci(norm, norm_len, "https://")) return true;
    if (starts_with_ascii_ci(norm, norm_len, "http://")) return true;
    if (starts_with_ascii_ci(norm, norm_len, "mailto:")) return true;
    return false;
  }
  return true;
}

inline bool is_positive_ascii_uint(const char* const s, const std::size_t len, const std::uint32_t max_val) noexcept {
  if (len == 0U || len > 8U) return false;
  std::uint64_t v = 0U;
  for (std::size_t i = 0U; i < len; ++i) {
    if (s[i] < '0' || s[i] > '9') return false;
    v = v * 10ULL + static_cast<std::uint64_t>(s[i] - '0');
    if (v > static_cast<std::uint64_t>(max_val)) return false;
  }
  return v > 0ULL;
}

// 判定属性名是否为明确危险属性（on* 事件、style、srcdoc、formaction 等）。
inline bool is_explicit_dangerous_attr(const char* const name, const std::size_t len) noexcept {
  if (len >= 3U && starts_with_ascii_ci(name, len, "on")) return true;
  static constexpr const char* kBad[] = {
      "style", "srcdoc", "formaction", "xmlns", "xlink:href", "dynsrc",
      "lowsrc", "background", "poster", "action", "ping", "autofocus",
  };
  for (const char* const item : kBad) {
    if (eq_ascii_ci(name, len, item)) return true;
  }
  return false;
}

}  // namespace ofsl::html_sanitizer::detail

#endif  // OFSL_CORE_HTML_SANITIZER_TABLES_HPP

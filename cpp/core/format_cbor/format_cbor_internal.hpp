// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_cbor 内部平面值池、大端字节加载、Float16/Base64/Hex/UTF-8 辅助与 JSON 渲染（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_CBOR_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_CBOR_INTERNAL_HPP_

#include "../../c_api/ofsn_format_cbor.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::format_cbor::detail {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

inline constexpr std::uint32_t kHardMaxDepth =
    static_cast<std::uint32_t>(OFSN_LIMIT_STRUCTURED_MAX_DEPTH_FORMAT_HARD_MAX);
inline constexpr std::uint32_t kHardMaxNodes =
    static_cast<std::uint32_t>(OFSN_LIMIT_STRUCTURED_MAX_NODES_FORMAT_HARD_MAX);
inline constexpr std::uint64_t kHardMaxBytes =
    OFSN_LIMIT_STRUCTURED_MAX_BYTES_FORMAT_HARD_MAX;

struct DecodeConfig final {
  std::uint32_t max_depth = kHardMaxDepth;
  std::uint32_t max_nodes = kHardMaxNodes;
  std::uint64_t max_bytes = kHardMaxBytes;
  bool allow_indefinite = false;
};

enum class CborKind : std::uint8_t {
  Unsigned = 0U,
  Negative = 1U,  // 真实值 = -1 - neg_arg
  Bytes = 2U,
  Text = 3U,
  Array = 4U,
  Map = 5U,
  Bool = 6U,
  Null = 7U,
  Float64 = 8U,
};

struct CborMapEntry final {
  std::uint32_t key_idx = 0U;
  std::uint32_t val_idx = 0U;
};

struct CborNode final {
  CborKind kind = CborKind::Null;
  bool bool_val = false;
  std::uint64_t uint_val = 0ULL;
  double float_val = 0.0;
  ByteStorage bytes_val;
  TextStorage text_val;
  ValueStorage<std::uint32_t> elements;
  ValueStorage<CborMapEntry> entries;
};

struct CborPool final {
  ValueStorage<CborNode> nodes;
  std::uint32_t root_idx = UINT32_MAX;

  std::uint32_t alloc_node(const CborKind kind) {
    CborNode n{};
    n.kind = kind;
    const std::uint32_t idx = static_cast<std::uint32_t>(nodes.size());
    nodes.push_back(std::move(n));
    return idx;
  }
};

// 纯 C++ 零未授权 STL 开放寻址字符串键集合（将 Map 重复键检测降至均摊 O(1)）。
class CborKeyHashSet final {
 public:
  bool insert_unique(TextStorage key) {
    if (buckets_.empty()) {
      for (const auto& k : keys_) {
        if (k == key) return false;
      }
      keys_.push_back(std::move(key));
      if (keys_.size() >= 8U) rebuild(16U);
      return true;
    }
    if (keys_.size() * 2U >= buckets_.size()) {
      rebuild(buckets_.size() * 2U);
    }
    const std::size_t mask = buckets_.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_text(key)) & mask;
    while (buckets_[slot] != 0U) {
      if (keys_[static_cast<std::size_t>(buckets_[slot] - 1U)] == key) return false;
      slot = (slot + 1U) & mask;
    }
    const std::size_t idx = keys_.size();
    keys_.push_back(std::move(key));
    buckets_[slot] = static_cast<std::uint32_t>(idx + 1U);
    return true;
  }

 private:
  static std::uint64_t hash_text(const TextStorage& s) noexcept {
    std::uint64_t h = 14695981039346656037ULL;
    for (const char c : s) {
      h ^= static_cast<std::uint8_t>(c);
      h *= 1099511628211ULL;
    }
    return h;
  }

  void rebuild(std::size_t cap) {
    while (cap < keys_.size() * 2U) cap *= 2U;
    buckets_.assign(cap, 0U);
    const std::size_t mask = cap - 1U;
    for (std::size_t i = 0U; i < keys_.size(); ++i) {
      std::size_t slot = static_cast<std::size_t>(hash_text(keys_[i])) & mask;
      while (buckets_[slot] != 0U) slot = (slot + 1U) & mask;
      buckets_[slot] = static_cast<std::uint32_t>(i + 1U);
    }
  }

  ValueStorage<TextStorage> keys_;
  ValueStorage<std::uint32_t> buckets_;
};

struct CborDecodeReport final {
  ofsn_status_t status = OFSN_OK;
  const char* error_code = nullptr;
  const char* error_message = nullptr;
  std::uint32_t node_count = 0U;
  std::uint32_t max_depth_observed = 0U;
  std::uint64_t consumed_bytes = 0ULL;
  CborPool pool;
};

inline std::uint16_t load_be16(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint16_t>((static_cast<std::uint16_t>(p[0]) << 8U) |
                                    static_cast<std::uint16_t>(p[1]));
}

inline std::uint32_t load_be32(const std::uint8_t* const p) noexcept {
  return (static_cast<std::uint32_t>(p[0]) << 24U) |
         (static_cast<std::uint32_t>(p[1]) << 16U) |
         (static_cast<std::uint32_t>(p[2]) << 8U) |
         static_cast<std::uint32_t>(p[3]);
}

inline std::uint64_t load_be64(const std::uint8_t* const p) noexcept {
  return (static_cast<std::uint64_t>(load_be32(p)) << 32U) |
         static_cast<std::uint64_t>(load_be32(p + 4U));
}

// IEEE 754 半精度浮点（RFC 8949 Appendix D）精确位级解码为 double。
inline double decode_float16(const std::uint16_t half) noexcept {
  const std::uint32_t sign = static_cast<std::uint32_t>((half >> 15U) & 0x1U);
  const std::uint32_t exp = static_cast<std::uint32_t>((half >> 10U) & 0x1FU);
  const std::uint32_t mant = static_cast<std::uint32_t>(half & 0x3FFU);
  double val = 0.0;
  if (exp == 0U) {
    val = std::ldexp(static_cast<double>(mant), -24);
  } else if (exp == 31U) {
    val = (mant == 0U) ? std::numeric_limits<double>::infinity()
                       : std::numeric_limits<double>::quiet_NaN();
  } else {
    val = std::ldexp(static_cast<double>(mant + 1024U), static_cast<int>(exp) - 25);
  }
  return sign != 0U ? -val : val;
}

inline bool validate_strict_utf8(const std::uint8_t* const data, const std::size_t len) noexcept {
  std::size_t i = 0U;
  while (i < len) {
    const std::uint8_t b0 = data[i];
    if (b0 <= 0x7FU) {
      ++i;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len || (data[i + 1U] & 0xC0U) != 0x80U) return false;
      i += 2U;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U ||
          (b0 == 0xE0U && b1 < 0xA0U) || (b0 == 0xEDU && b1 > 0x9FU)) {
        return false;
      }
      i += 3U;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      const std::uint8_t b3 = data[i + 3U];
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

inline TextStorage encode_hex_lower(const std::uint8_t* const data, const std::size_t len) {
  static constexpr char kHex[] = "0123456789abcdef";
  TextStorage out;
  out.resize(len * 2U);
  for (std::size_t i = 0U; i < len; ++i) {
    out[i * 2U] = kHex[(data[i] >> 4U) & 0x0FU];
    out[i * 2U + 1U] = kHex[data[i] & 0x0FU];
  }
  return out;
}

inline TextStorage encode_base64_std(const std::uint8_t* const data, const std::size_t len) {
  static constexpr char kB64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  TextStorage out;
  if (len == 0U) return out;
  out.reserve(((len + 2U) / 3U) * 4U);
  std::size_t i = 0U;
  while (i + 3U <= len) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[i]) << 16U) |
                            (static_cast<std::uint32_t>(data[i + 1U]) << 8U) |
                            static_cast<std::uint32_t>(data[i + 2U]);
    out.push_back(kB64[(v >> 18U) & 0x3FU]);
    out.push_back(kB64[(v >> 12U) & 0x3FU]);
    out.push_back(kB64[(v >> 6U) & 0x3FU]);
    out.push_back(kB64[v & 0x3FU]);
    i += 3U;
  }
  const std::size_t rem = len - i;
  if (rem == 1U) {
    const std::uint32_t v = static_cast<std::uint32_t>(data[i]) << 16U;
    out.push_back(kB64[(v >> 18U) & 0x3FU]);
    out.push_back(kB64[(v >> 12U) & 0x3FU]);
    out.push_back('=');
    out.push_back('=');
  } else if (rem == 2U) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[i]) << 16U) |
                            (static_cast<std::uint32_t>(data[i + 1U]) << 8U);
    out.push_back(kB64[(v >> 18U) & 0x3FU]);
    out.push_back(kB64[(v >> 12U) & 0x3FU]);
    out.push_back(kB64[(v >> 6U) & 0x3FU]);
    out.push_back('=');
  }
  return out;
}

inline TextStorage format_cbor_negative(const std::uint64_t neg_arg) {
  // 真实值为 -1 - neg_arg；若 neg_arg <= INT64_MAX 可精确转 int64，否则输出高精度负数十进制串。
  if (neg_arg <= static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max())) {
    const std::int64_t val = -1LL - static_cast<std::int64_t>(neg_arg);
    char buf[32]{};
    const auto r = std::to_chars(buf, buf + sizeof(buf), val);
    return TextStorage(buf, static_cast<std::size_t>(r.ptr - buf));
  }
  // 超过 int64 范围的极大负数：以字符串表示避免 JSON 溢出。
  char buf[32]{};
  // -(neg_arg + 1)：最高位仅在 neg_arg == UINT64_MAX 时进位为 -18446744073709551616
  if (neg_arg == std::numeric_limits<std::uint64_t>::max()) {
    return TextStorage("-18446744073709551616");
  }
  const std::uint64_t mag = neg_arg + 1ULL;
  buf[0] = '-';
  const auto r = std::to_chars(buf + 1U, buf + sizeof(buf), mag);
  return TextStorage(buf, static_cast<std::size_t>(r.ptr - buf));
}

inline bool cbor_key_to_text(const CborNode& key_node, TextStorage& out) {
  switch (key_node.kind) {
    case CborKind::Text:
      out = key_node.text_val;
      return true;
    case CborKind::Unsigned: {
      char buf[32]{};
      const auto r = std::to_chars(buf, buf + sizeof(buf), key_node.uint_val);
      out.assign(buf, static_cast<std::size_t>(r.ptr - buf));
      return true;
    }
    case CborKind::Negative:
      out = format_cbor_negative(key_node.uint_val);
      return true;
    case CborKind::Bytes:
      out = encode_base64_std(key_node.bytes_val.data(), key_node.bytes_val.size());
      return true;
    case CborKind::Bool:
      out.assign(key_node.bool_val ? "true" : "false");
      return true;
    default:
      return false;
  }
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

// 迭代将 CBOR 节点子树渲染为规范 UTF-8 JSON 字符串（键按 UTF-8 字典序排列）。
inline bool serialize_cbor_node_to_json(
    const CborPool& pool,
    const std::uint32_t root_idx,
    const std::uint64_t max_bytes,
    TextStorage& out) {
  if (root_idx >= pool.nodes.size()) return false;
  struct KeyedEntry final {
    TextStorage key;
    std::uint32_t val_idx = 0U;
  };
  struct Frame final {
    std::uint32_t idx = 0U;
    std::size_t pos = 0U;
    bool opened = false;
    ValueStorage<KeyedEntry> sorted_map;
  };
  ValueStorage<Frame> stack;
  stack.push_back({root_idx, 0U, false, {}});

  while (!stack.empty()) {
    Frame& f = stack.back();
    const CborNode& n = pool.nodes[f.idx];
    switch (n.kind) {
      case CborKind::Null:
        if (out.size() + 4U > max_bytes) return false;
        out.append("null", 4U);
        stack.pop_back();
        break;
      case CborKind::Bool: {
        const char* const s = n.bool_val ? "true" : "false";
        const std::size_t l = n.bool_val ? 4U : 5U;
        if (out.size() + l > max_bytes) return false;
        out.append(s, l);
        stack.pop_back();
        break;
      }
      case CborKind::Unsigned: {
        char buf[32]{};
        const auto r = std::to_chars(buf, buf + sizeof(buf), n.uint_val);
        const std::size_t l = static_cast<std::size_t>(r.ptr - buf);
        if (out.size() + l > max_bytes) return false;
        out.append(buf, l);
        stack.pop_back();
        break;
      }
      case CborKind::Negative: {
        const TextStorage s = format_cbor_negative(n.uint_val);
        if (out.size() + s.size() > max_bytes) return false;
        out.append(s.data(), s.size());
        stack.pop_back();
        break;
      }
      case CborKind::Float64: {
        if (std::isnan(n.float_val)) {
          if (out.size() + 4U > max_bytes) return false;
          out.append("null", 4U);
        } else if (std::isinf(n.float_val)) {
          if (out.size() + 4U > max_bytes) return false;
          out.append("null", 4U);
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
      case CborKind::Text:
        if (!append_json_escaped(out, n.text_val, max_bytes)) return false;
        stack.pop_back();
        break;
      case CborKind::Bytes: {
        const std::uint64_t b64_len = ((static_cast<std::uint64_t>(n.bytes_val.size()) + 2ULL) / 3ULL) * 4ULL;
        const std::uint64_t need = b64_len + 2ULL;
        if (need > max_bytes || static_cast<std::uint64_t>(out.size()) > max_bytes - need) return false;
        const TextStorage b64 = encode_base64_std(n.bytes_val.data(), n.bytes_val.size());
        if (!append_json_escaped(out, b64, max_bytes)) return false;
        stack.pop_back();
        break;
      }
      case CborKind::Array: {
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
      case CborKind::Map: {
        if (!f.opened) {
          if (out.size() + 1U > max_bytes) return false;
          out.push_back('{');
          f.opened = true;
          f.sorted_map.reserve(n.entries.size());
          for (const auto& e : n.entries) {
            TextStorage ks;
            if (!cbor_key_to_text(pool.nodes[e.key_idx], ks)) return false;
            f.sorted_map.push_back({std::move(ks), e.val_idx});
          }
          std::sort(f.sorted_map.begin(), f.sorted_map.end(),
                    [](const KeyedEntry& a, const KeyedEntry& b) { return a.key < b.key; });
        }
        if (f.pos < f.sorted_map.size()) {
          if (f.pos != 0U) {
            if (out.size() + 1U > max_bytes) return false;
            out.push_back(',');
          }
          const auto& entry = f.sorted_map[f.pos++];
          if (!append_json_escaped(out, entry.key, max_bytes)) return false;
          if (out.size() + 1U > max_bytes) return false;
          out.push_back(':');
          stack.push_back({entry.val_idx, 0U, false, {}});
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

CborDecodeReport decode_cbor_bytes(
    const std::uint8_t* input,
    std::size_t len,
    const DecodeConfig& cfg);

ofsn_status_t encode_json_to_cbor(
    const char* json_in,
    std::size_t json_len,
    ByteStorage& out_cbor);

}  // namespace ofsl::format_cbor::detail

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_CBOR_INTERNAL_HPP_

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_msgpack 内部平面节点池、UTF-8/Base64 工具与迭代式 JSON 渲染（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_MSGPACK_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_MSGPACK_INTERNAL_HPP_

#include "../../c_api/ofsn_format_msgpack.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>

namespace ofsl::format_msgpack::detail {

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
};

enum class MpKind : std::uint8_t {
  Nil = 0U,
  Bool = 1U,
  Signed = 2U,
  Unsigned = 3U,
  Float64 = 4U,
  Str = 5U,
  Bin = 6U,
  Ext = 7U,
  Array = 8U,
  Map = 9U,
};

struct MpMapEntry final {
  std::uint32_t key_idx = 0U;
  std::uint32_t val_idx = 0U;
};

struct MpNode final {
  MpKind kind = MpKind::Nil;
  bool bool_val = false;
  std::int8_t ext_type = 0;
  std::int64_t signed_val = 0;
  std::uint64_t unsigned_val = 0ULL;
  double float_val = 0.0;
  TextStorage str_val;
  ByteStorage bin_val;
  ValueStorage<std::uint32_t> elements;
  ValueStorage<MpMapEntry> entries;
};

struct MpPool final {
  ValueStorage<MpNode> nodes;
  std::uint32_t root_idx = UINT32_MAX;

  std::uint32_t alloc_node(const MpKind kind) {
    MpNode n{};
    n.kind = kind;
    const std::uint32_t idx = static_cast<std::uint32_t>(nodes.size());
    nodes.push_back(std::move(n));
    return idx;
  }
};

// 纯 C++ 零未授权 STL 开放寻址字符串键集合（将 Map 重复键检测降至均摊 O(1)）。
class MpKeyHashSet final {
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

struct MpDecodeReport final {
  ofsn_status_t status = OFSN_OK;
  const char* error_code = nullptr;
  const char* error_message = nullptr;
  std::uint32_t node_count = 0U;
  std::uint32_t max_depth_observed = 0U;
  std::uint64_t consumed_bytes = 0ULL;
  MpPool pool;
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

inline bool mp_key_to_text(const MpNode& k, TextStorage& out) {
  switch (k.kind) {
    case MpKind::Str:
      out = k.str_val;
      return true;
    case MpKind::Signed: {
      char buf[32]{};
      const auto r = std::to_chars(buf, buf + sizeof(buf), k.signed_val);
      out.assign(buf, static_cast<std::size_t>(r.ptr - buf));
      return true;
    }
    case MpKind::Unsigned: {
      char buf[32]{};
      const auto r = std::to_chars(buf, buf + sizeof(buf), k.unsigned_val);
      out.assign(buf, static_cast<std::size_t>(r.ptr - buf));
      return true;
    }
    case MpKind::Bin:
      out = encode_base64_std(k.bin_val.data(), k.bin_val.size());
      return true;
    case MpKind::Bool:
      out.assign(k.bool_val ? "true" : "false");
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

inline bool serialize_mp_to_json(const MpPool& pool, const std::uint32_t root_idx, const std::uint64_t max_bytes, TextStorage& out) {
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
    const MpNode& n = pool.nodes[f.idx];
    switch (n.kind) {
      case MpKind::Nil:
        if (out.size() + 4U > max_bytes) return false;
        out.append("null", 4U);
        stack.pop_back();
        break;
      case MpKind::Bool: {
        const char* const s = n.bool_val ? "true" : "false";
        const std::size_t l = n.bool_val ? 4U : 5U;
        if (out.size() + l > max_bytes) return false;
        out.append(s, l);
        stack.pop_back();
        break;
      }
      case MpKind::Signed: {
        char buf[32]{};
        const auto r = std::to_chars(buf, buf + sizeof(buf), n.signed_val);
        const std::size_t l = static_cast<std::size_t>(r.ptr - buf);
        if (out.size() + l > max_bytes) return false;
        out.append(buf, l);
        stack.pop_back();
        break;
      }
      case MpKind::Unsigned: {
        char buf[32]{};
        const auto r = std::to_chars(buf, buf + sizeof(buf), n.unsigned_val);
        const std::size_t l = static_cast<std::size_t>(r.ptr - buf);
        if (out.size() + l > max_bytes) return false;
        out.append(buf, l);
        stack.pop_back();
        break;
      }
      case MpKind::Float64: {
        if (!std::isfinite(n.float_val)) {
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
      case MpKind::Str:
        if (!append_json_escaped(out, n.str_val, max_bytes)) return false;
        stack.pop_back();
        break;
      case MpKind::Bin: {
        const std::uint64_t b64_len = ((static_cast<std::uint64_t>(n.bin_val.size()) + 2ULL) / 3ULL) * 4ULL;
        const std::uint64_t need = b64_len + 2ULL;
        if (need > max_bytes || static_cast<std::uint64_t>(out.size()) > max_bytes - need) return false;
        const TextStorage b64 = encode_base64_std(n.bin_val.data(), n.bin_val.size());
        if (!append_json_escaped(out, b64, max_bytes)) return false;
        stack.pop_back();
        break;
      }
      case MpKind::Ext: {
        char tbuf[16]{};
        const auto r = std::to_chars(tbuf, tbuf + sizeof(tbuf), static_cast<int>(n.ext_type));
        const std::size_t tlen = static_cast<std::size_t>(r.ptr - tbuf);
        const std::uint64_t b64_len = ((static_cast<std::uint64_t>(n.bin_val.size()) + 2ULL) / 3ULL) * 4ULL;
        // 严格预检整个 {"$ext":{"data":"<b64>","type":<int>}} 输出长度 <= max_bytes。
        const std::uint64_t need = 16ULL + 2ULL + b64_len + 8ULL + static_cast<std::uint64_t>(tlen) + 2ULL;
        if (need > max_bytes || static_cast<std::uint64_t>(out.size()) > max_bytes - need) return false;
        const TextStorage b64 = encode_base64_std(n.bin_val.data(), n.bin_val.size());
        out.append("{\"$ext\":{\"data\":", 16U);
        if (!append_json_escaped(out, b64, max_bytes)) return false;
        if (static_cast<std::uint64_t>(out.size()) + 10ULL + static_cast<std::uint64_t>(tlen) > max_bytes) return false;
        out.append(",\"type\":", 8U);
        out.append(tbuf, tlen);
        out.append("}}", 2U);
        stack.pop_back();
        break;
      }
      case MpKind::Array:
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
      case MpKind::Map:
        if (!f.opened) {
          if (out.size() + 1U > max_bytes) return false;
          out.push_back('{');
          f.opened = true;
          f.sorted_map.reserve(n.entries.size());
          for (const auto& e : n.entries) {
            TextStorage ks;
            if (!mp_key_to_text(pool.nodes[e.key_idx], ks)) return false;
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
  return true;
}

ofsn_status_t encode_json_to_msgpack(
    const char* json_in,
    std::size_t json_len,
    ByteStorage& out_mp);

}  // namespace ofsl::format_msgpack::detail

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_MSGPACK_INTERNAL_HPP_

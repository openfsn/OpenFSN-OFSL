// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_msgpack 确定性 JSON -> MessagePack 编码器（从 format_msgpack_core.cpp 拆分控体积，零未授权 STL、零异常）。

#include "format_msgpack_internal.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::format_msgpack::detail {
namespace {

void push_be16(ByteStorage& out, const std::uint16_t v) {
  out.push_back(static_cast<std::uint8_t>((v >> 8U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>(v & 0xFFU));
}

void push_be32(ByteStorage& out, const std::uint32_t v) {
  out.push_back(static_cast<std::uint8_t>((v >> 24U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>((v >> 16U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>((v >> 8U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>(v & 0xFFU));
}

void push_be64(ByteStorage& out, const std::uint64_t v) {
  for (int shift = 56; shift >= 0; shift -= 8) {
    out.push_back(static_cast<std::uint8_t>((v >> static_cast<unsigned>(shift)) & 0xFFU));
  }
}

void encode_mp_str(const TextStorage& s, ByteStorage& out) {
  const std::size_t n = s.size();
  if (n <= 31U) {
    out.push_back(static_cast<std::uint8_t>(0xA0U | static_cast<std::uint8_t>(n)));
  } else if (n <= 0xFFU) {
    out.push_back(0xD9U);
    out.push_back(static_cast<std::uint8_t>(n));
  } else if (n <= 0xFFFFU) {
    out.push_back(0xDAU);
    push_be16(out, static_cast<std::uint16_t>(n));
  } else {
    out.push_back(0xDBU);
    push_be32(out, static_cast<std::uint32_t>(n));
  }
  if (n > 0U) {
    out.insert(out.end(),
               reinterpret_cast<const std::uint8_t*>(s.data()),
               reinterpret_cast<const std::uint8_t*>(s.data()) + n);
  }
}

bool parse_hex4(const char* const p, std::uint32_t* const out) noexcept {
  std::uint32_t v = 0U;
  for (std::size_t i = 0U; i < 4U; ++i) {
    const char c = p[i];
    std::uint32_t d = 0U;
    if (c >= '0' && c <= '9') d = static_cast<std::uint32_t>(c - '0');
    else if (c >= 'a' && c <= 'f') d = static_cast<std::uint32_t>(c - 'a' + 10);
    else if (c >= 'A' && c <= 'F') d = static_cast<std::uint32_t>(c - 'A' + 10);
    else return false;
    v = (v << 4U) | d;
  }
  *out = v;
  return true;
}

bool append_utf8_cp(TextStorage& out, const std::uint32_t cp) {
  if (cp == 0U || cp > 0x10FFFFU || (cp >= 0xD800U && cp <= 0xDFFFU)) return false;
  char b[4]{};
  std::size_t n = 0U;
  if (cp <= 0x7FU) {
    b[0] = static_cast<char>(cp);
    n = 1U;
  } else if (cp <= 0x7FFU) {
    b[0] = static_cast<char>(0xC0U | (cp >> 6U));
    b[1] = static_cast<char>(0x80U | (cp & 0x3FU));
    n = 2U;
  } else if (cp <= 0xFFFFU) {
    b[0] = static_cast<char>(0xE0U | (cp >> 12U));
    b[1] = static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU));
    b[2] = static_cast<char>(0x80U | (cp & 0x3FU));
    n = 3U;
  } else {
    b[0] = static_cast<char>(0xF0U | (cp >> 18U));
    b[1] = static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU));
    b[2] = static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU));
    b[3] = static_cast<char>(0x80U | (cp & 0x3FU));
    n = 4U;
  }
  if (out.size() + n > kHardMaxBytes) return false;
  out.append(b, n);
  return true;
}

}  // namespace

ofsn_status_t encode_json_to_msgpack(
    const char* const json_in,
    const std::size_t json_len,
    ByteStorage& out_mp) {
  if (static_cast<std::uint64_t>(json_len) > kHardMaxBytes) {
    return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED;
  }
  if (!validate_strict_utf8(reinterpret_cast<const std::uint8_t*>(json_in), json_len)) {
    return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
  }

  MpPool pool;
  std::size_t pos = 0U;
  std::uint32_t nodes = 0U;
  const auto skip_ws = [&]() noexcept {
    while (pos < json_len &&
           (json_in[pos] == ' ' || json_in[pos] == '\t' || json_in[pos] == '\n' || json_in[pos] == '\r')) {
      ++pos;
    }
  };
  const auto parse_str = [&](TextStorage& s) -> ofsn_status_t {
    s.clear();
    if (pos >= json_len || json_in[pos] != '"') return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
    ++pos;
    while (pos < json_len) {
      const unsigned char c = static_cast<unsigned char>(json_in[pos++]);
      if (c == '"') return OFSN_OK;
      if (c < 0x20U) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
      if (c != '\\') {
        s.push_back(static_cast<char>(c));
        continue;
      }
      if (pos >= json_len) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
      const char e = json_in[pos++];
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
          if (pos + 4U > json_len) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
          std::uint32_t hi = 0U;
          if (!parse_hex4(json_in + pos, &hi)) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
          pos += 4U;
          std::uint32_t cp = hi;
          if (hi >= 0xDC00U && hi <= 0xDFFFU) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
          if (hi >= 0xD800U && hi <= 0xDBFFU) {
            if (pos + 6U > json_len || json_in[pos] != '\\' || json_in[pos + 1U] != 'u') {
              return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
            }
            std::uint32_t lo = 0U;
            if (!parse_hex4(json_in + pos + 2U, &lo) || lo < 0xDC00U || lo > 0xDFFFU) {
              return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
            }
            pos += 6U;
            cp = 0x10000U + ((hi - 0xD800U) << 10U) + (lo - 0xDC00U);
          }
          if (!append_utf8_cp(s, cp)) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
          break;
        }
        default: return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
      }
    }
    return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
  };

  struct JFrame final {
    std::uint32_t container_idx = 0U;
    bool is_map = false;
    std::uint32_t pending_key_idx = UINT32_MAX;
    MpKeyHashSet seen_keys;
  };
  ValueStorage<JFrame> jstack;
  bool expect_val = true;
  std::uint32_t completed = UINT32_MAX;

  while (true) {
    if (expect_val) {
      skip_ws();
      if (jstack.size() > kHardMaxDepth) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_DEPTH_EXCEEDED;
      if (++nodes > kHardMaxNodes) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_NODE_LIMIT_EXCEEDED;
      if (pos >= json_len) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
      const char ch = json_in[pos];
      if (ch == '{') {
        if (jstack.size() + 1U > kHardMaxDepth) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_DEPTH_EXCEEDED;
        ++pos;
        const std::uint32_t m_idx = pool.alloc_node(MpKind::Map);
        skip_ws();
        if (pos < json_len && json_in[pos] == '}') {
          ++pos;
          completed = m_idx;
          expect_val = false;
          continue;
        }
        TextStorage k;
        const ofsn_status_t kst = parse_str(k);
        if (kst != OFSN_OK) return kst;
        skip_ws();
        if (pos >= json_len || json_in[pos] != ':') return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        ++pos;
        const std::uint32_t k_idx = pool.alloc_node(MpKind::Str);
        pool.nodes[k_idx].str_val = std::move(k);
        JFrame jf{};
        jf.container_idx = m_idx;
        jf.is_map = true;
        jf.pending_key_idx = k_idx;
        jstack.push_back(std::move(jf));
        continue;
      }
      if (ch == '[') {
        if (jstack.size() + 1U > kHardMaxDepth) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_DEPTH_EXCEEDED;
        ++pos;
        const std::uint32_t a_idx = pool.alloc_node(MpKind::Array);
        skip_ws();
        if (pos < json_len && json_in[pos] == ']') {
          ++pos;
          completed = a_idx;
          expect_val = false;
          continue;
        }
        JFrame jf{};
        jf.container_idx = a_idx;
        jf.is_map = false;
        jf.pending_key_idx = UINT32_MAX;
        jstack.push_back(std::move(jf));
        continue;
      }
      if (ch == '"') {
        TextStorage s;
        const ofsn_status_t sst = parse_str(s);
        if (sst != OFSN_OK) return sst;
        completed = pool.alloc_node(MpKind::Str);
        pool.nodes[completed].str_val = std::move(s);
        expect_val = false;
        continue;
      }
      if (ch == 't' && pos + 4U <= json_len && std::memcmp(json_in + pos, "true", 4U) == 0) {
        pos += 4U;
        completed = pool.alloc_node(MpKind::Bool);
        pool.nodes[completed].bool_val = true;
        expect_val = false;
        continue;
      }
      if (ch == 'f' && pos + 5U <= json_len && std::memcmp(json_in + pos, "false", 5U) == 0) {
        pos += 5U;
        completed = pool.alloc_node(MpKind::Bool);
        pool.nodes[completed].bool_val = false;
        expect_val = false;
        continue;
      }
      if (ch == 'n' && pos + 4U <= json_len && std::memcmp(json_in + pos, "null", 4U) == 0) {
        pos += 4U;
        completed = pool.alloc_node(MpKind::Nil);
        expect_val = false;
        continue;
      }
      if (ch == '-' || (ch >= '0' && ch <= '9')) {
        const std::size_t ns = pos;
        const bool neg = (json_in[pos] == '-');
        if (neg) ++pos;
        if (pos >= json_len) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        if (json_in[pos] == '0') {
          ++pos;
          if (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') {
            return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
          }
        } else if (json_in[pos] >= '1' && json_in[pos] <= '9') {
          while (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') ++pos;
        } else {
          return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        }
        bool is_float = false;
        if (pos < json_len && json_in[pos] == '.') {
          is_float = true;
          ++pos;
          const std::size_t fs = pos;
          while (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') ++pos;
          if (pos == fs) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        }
        if (pos < json_len && (json_in[pos] == 'e' || json_in[pos] == 'E')) {
          is_float = true;
          ++pos;
          if (pos < json_len && (json_in[pos] == '+' || json_in[pos] == '-')) ++pos;
          const std::size_t es = pos;
          while (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') ++pos;
          if (pos == es) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        }
        if (!is_float) {
          if (!neg) {
            std::uint64_t uv = 0ULL;
            const auto r = std::from_chars(json_in + ns, json_in + pos, uv);
            if (r.ec == std::errc{} && r.ptr == json_in + pos) {
              completed = pool.alloc_node(MpKind::Unsigned);
              pool.nodes[completed].unsigned_val = uv;
              expect_val = false;
              continue;
            }
          } else {
            std::int64_t iv = 0;
            const auto r = std::from_chars(json_in + ns, json_in + pos, iv);
            if (r.ec == std::errc{} && r.ptr == json_in + pos) {
              completed = pool.alloc_node(MpKind::Signed);
              pool.nodes[completed].signed_val = iv;
              expect_val = false;
              continue;
            }
          }
        }
        double dv = 0.0;
        const auto r = std::from_chars(json_in + ns, json_in + pos, dv, std::chars_format::general);
        if (r.ec != std::errc{} || r.ptr != json_in + pos || !std::isfinite(dv)) {
          return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        }
        completed = pool.alloc_node(MpKind::Float64);
        pool.nodes[completed].float_val = dv;
        expect_val = false;
        continue;
      }
      return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
    } else {
      if (jstack.empty()) {
        skip_ws();
        if (pos != json_len) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        pool.root_idx = completed;
        break;
      }
      JFrame& top = jstack.back();
      if (top.is_map) {
        if (!top.seen_keys.insert_unique(pool.nodes[top.pending_key_idx].str_val)) {
          return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        }
        pool.nodes[top.container_idx].entries.push_back({top.pending_key_idx, completed});
        skip_ws();
        if (pos < json_len && json_in[pos] == ',') {
          ++pos;
          skip_ws();
          TextStorage k;
          const ofsn_status_t kst = parse_str(k);
          if (kst != OFSN_OK) return kst;
          skip_ws();
          if (pos >= json_len || json_in[pos] != ':') return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
          ++pos;
          const std::uint32_t k_idx = pool.alloc_node(MpKind::Str);
          pool.nodes[k_idx].str_val = std::move(k);
          top.pending_key_idx = k_idx;
          expect_val = true;
          continue;
        }
        if (pos < json_len && json_in[pos] == '}') {
          ++pos;
          completed = top.container_idx;
          jstack.pop_back();
          continue;
        }
        return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
      } else {
        pool.nodes[top.container_idx].elements.push_back(completed);
        skip_ws();
        if (pos < json_len && json_in[pos] == ',') {
          ++pos;
          expect_val = true;
          continue;
        }
        if (pos < json_len && json_in[pos] == ']') {
          ++pos;
          completed = top.container_idx;
          jstack.pop_back();
          continue;
        }
        return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
      }
    }
  }

  out_mp.clear();
  struct EmitFrame final {
    std::uint32_t idx = 0U;
    std::size_t pos = 0U;
    bool opened = false;
    ValueStorage<std::size_t> map_order;
  };
  ValueStorage<EmitFrame> estack;
  estack.push_back({pool.root_idx, 0U, false, {}});

  while (!estack.empty()) {
    if (out_mp.size() > kHardMaxBytes) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED;
    EmitFrame& f = estack.back();
    const MpNode& n = pool.nodes[f.idx];
    switch (n.kind) {
      case MpKind::Nil:
        out_mp.push_back(0xC0U);
        estack.pop_back();
        break;
      case MpKind::Bool:
        out_mp.push_back(n.bool_val ? 0xC3U : 0xC2U);
        estack.pop_back();
        break;
      case MpKind::Unsigned:
        if (n.unsigned_val <= 0x7FULL) {
          out_mp.push_back(static_cast<std::uint8_t>(n.unsigned_val));
        } else if (n.unsigned_val <= 0xFFULL) {
          out_mp.push_back(0xCCU);
          out_mp.push_back(static_cast<std::uint8_t>(n.unsigned_val));
        } else if (n.unsigned_val <= 0xFFFFULL) {
          out_mp.push_back(0xCDU);
          push_be16(out_mp, static_cast<std::uint16_t>(n.unsigned_val));
        } else if (n.unsigned_val <= 0xFFFFFFFFULL) {
          out_mp.push_back(0xCEU);
          push_be32(out_mp, static_cast<std::uint32_t>(n.unsigned_val));
        } else {
          out_mp.push_back(0xCFU);
          push_be64(out_mp, n.unsigned_val);
        }
        estack.pop_back();
        break;
      case MpKind::Signed:
        if (n.signed_val >= 0) {
          const auto uv = static_cast<std::uint64_t>(n.signed_val);
          if (uv <= 0x7FULL) {
            out_mp.push_back(static_cast<std::uint8_t>(uv));
          } else if (uv <= 0xFFULL) {
            out_mp.push_back(0xCCU);
            out_mp.push_back(static_cast<std::uint8_t>(uv));
          } else if (uv <= 0xFFFFULL) {
            out_mp.push_back(0xCDU);
            push_be16(out_mp, static_cast<std::uint16_t>(uv));
          } else if (uv <= 0xFFFFFFFFULL) {
            out_mp.push_back(0xCEU);
            push_be32(out_mp, static_cast<std::uint32_t>(uv));
          } else {
            out_mp.push_back(0xCFU);
            push_be64(out_mp, uv);
          }
        } else if (n.signed_val >= -32) {
          out_mp.push_back(static_cast<std::uint8_t>(static_cast<std::int8_t>(n.signed_val)));
        } else if (n.signed_val >= -128) {
          out_mp.push_back(0xD0U);
          out_mp.push_back(static_cast<std::uint8_t>(static_cast<std::int8_t>(n.signed_val)));
        } else if (n.signed_val >= -32768) {
          out_mp.push_back(0xD1U);
          push_be16(out_mp, static_cast<std::uint16_t>(static_cast<std::int16_t>(n.signed_val)));
        } else if (n.signed_val >= std::numeric_limits<std::int32_t>::min()) {
          out_mp.push_back(0xD2U);
          push_be32(out_mp, static_cast<std::uint32_t>(static_cast<std::int32_t>(n.signed_val)));
        } else {
          out_mp.push_back(0xD3U);
          push_be64(out_mp, static_cast<std::uint64_t>(n.signed_val));
        }
        estack.pop_back();
        break;
      case MpKind::Float64: {
        std::uint64_t bits = 0ULL;
        std::memcpy(&bits, &n.float_val, sizeof(bits));
        out_mp.push_back(0xCBU);
        push_be64(out_mp, bits);
        estack.pop_back();
        break;
      }
      case MpKind::Str:
        encode_mp_str(n.str_val, out_mp);
        estack.pop_back();
        break;
      case MpKind::Array:
        if (!f.opened) {
          const std::size_t sz = n.elements.size();
          if (sz <= 15U) {
            out_mp.push_back(static_cast<std::uint8_t>(0x90U | static_cast<std::uint8_t>(sz)));
          } else if (sz <= 0xFFFFU) {
            out_mp.push_back(0xDCU);
            push_be16(out_mp, static_cast<std::uint16_t>(sz));
          } else {
            out_mp.push_back(0xDDU);
            push_be32(out_mp, static_cast<std::uint32_t>(sz));
          }
          f.opened = true;
        }
        if (f.pos < n.elements.size()) {
          const std::uint32_t child = n.elements[f.pos++];
          estack.push_back({child, 0U, false, {}});
        } else {
          estack.pop_back();
        }
        break;
      case MpKind::Map:
        if (!f.opened) {
          const std::size_t sz = n.entries.size();
          if (sz <= 15U) {
            out_mp.push_back(static_cast<std::uint8_t>(0x80U | static_cast<std::uint8_t>(sz)));
          } else if (sz <= 0xFFFFU) {
            out_mp.push_back(0xDEU);
            push_be16(out_mp, static_cast<std::uint16_t>(sz));
          } else {
            out_mp.push_back(0xDFU);
            push_be32(out_mp, static_cast<std::uint32_t>(sz));
          }
          f.opened = true;
          f.map_order.reserve(sz);
          for (std::size_t i = 0U; i < sz; ++i) f.map_order.push_back(i);
          std::sort(f.map_order.begin(), f.map_order.end(), [&](std::size_t a, std::size_t b) {
            return pool.nodes[n.entries[a].key_idx].str_val < pool.nodes[n.entries[b].key_idx].str_val;
          });
        }
        if (f.pos < f.map_order.size()) {
          const auto& entry = n.entries[f.map_order[f.pos++]];
          encode_mp_str(pool.nodes[entry.key_idx].str_val, out_mp);
          estack.push_back({entry.val_idx, 0U, false, {}});
        } else {
          estack.pop_back();
        }
        break;
      default:
        return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
    }
  }
  return out_mp.size() <= kHardMaxBytes ? OFSN_OK : OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED;
}

}  // namespace ofsl::format_msgpack::detail

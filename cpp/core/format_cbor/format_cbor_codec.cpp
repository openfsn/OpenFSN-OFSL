// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// RFC 8949 CBOR 全迭代式安全解码器（强制 len <= remaining 预检防 OOM）与确定性编码器（零未授权 STL、零异常）。

#include "format_cbor_internal.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::format_cbor::detail {
namespace {

bool read_cbor_arg(
    const std::uint8_t* const data,
    const std::size_t len,
    std::size_t& pos,
    const std::uint8_t ai,
    std::uint64_t* const out_arg) noexcept {
  if (ai < 24U) {
    *out_arg = ai;
    return true;
  }
  if (ai == 24U) {
    if (len - pos < 1U) return false;
    *out_arg = data[pos++];
    return true;
  }
  if (ai == 25U) {
    if (len - pos < 2U) return false;
    *out_arg = load_be16(data + pos);
    pos += 2U;
    return true;
  }
  if (ai == 26U) {
    if (len - pos < 4U) return false;
    *out_arg = load_be32(data + pos);
    pos += 4U;
    return true;
  }
  if (ai == 27U) {
    if (len - pos < 8U) return false;
    *out_arg = load_be64(data + pos);
    pos += 8U;
    return true;
  }
  return false;
}

void encode_cbor_head(const std::uint8_t major, const std::uint64_t arg, ByteStorage& out) {
  const std::uint8_t prefix = static_cast<std::uint8_t>(major << 5U);
  if (arg < 24ULL) {
    out.push_back(static_cast<std::uint8_t>(prefix | static_cast<std::uint8_t>(arg)));
  } else if (arg <= 0xFFULL) {
    out.push_back(static_cast<std::uint8_t>(prefix | 24U));
    out.push_back(static_cast<std::uint8_t>(arg));
  } else if (arg <= 0xFFFFULL) {
    out.push_back(static_cast<std::uint8_t>(prefix | 25U));
    out.push_back(static_cast<std::uint8_t>((arg >> 8U) & 0xFFU));
    out.push_back(static_cast<std::uint8_t>(arg & 0xFFU));
  } else if (arg <= 0xFFFFFFFFULL) {
    out.push_back(static_cast<std::uint8_t>(prefix | 26U));
    out.push_back(static_cast<std::uint8_t>((arg >> 24U) & 0xFFU));
    out.push_back(static_cast<std::uint8_t>((arg >> 16U) & 0xFFU));
    out.push_back(static_cast<std::uint8_t>((arg >> 8U) & 0xFFU));
    out.push_back(static_cast<std::uint8_t>(arg & 0xFFU));
  } else {
    out.push_back(static_cast<std::uint8_t>(prefix | 27U));
    for (int shift = 56; shift >= 0; shift -= 8) {
      out.push_back(static_cast<std::uint8_t>((arg >> static_cast<unsigned>(shift)) & 0xFFU));
    }
  }
}

void encode_cbor_float64(const double v, ByteStorage& out) {
  std::uint64_t bits = 0ULL;
  std::memcpy(&bits, &v, sizeof(bits));
  out.push_back(0xFBU);
  for (int shift = 56; shift >= 0; shift -= 8) {
    out.push_back(static_cast<std::uint8_t>((bits >> static_cast<unsigned>(shift)) & 0xFFU));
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

bool append_utf8_cp(TextStorage& out, const std::uint32_t cp, const std::uint64_t max_bytes) {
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
  if (out.size() + n > max_bytes) return false;
  out.append(b, n);
  return true;
}

}  // namespace

CborDecodeReport decode_cbor_bytes(
    const std::uint8_t* const input,
    const std::size_t len,
    const DecodeConfig& cfg) {
  CborDecodeReport rep{};
  const auto fail = [&](const ofsn_status_t st, const char* const code, const char* const msg) -> CborDecodeReport {
    rep.status = st;
    rep.error_code = code;
    rep.error_message = msg;
    return rep;
  };

  if (static_cast<std::uint64_t>(len) > cfg.max_bytes) {
    return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED, "CBOR_SIZE_LIMIT_EXCEEDED", "input exceeds maxBytes");
  }
  if (len == 0U) {
    return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "empty CBOR input");
  }

  struct ContainerFrame final {
    bool is_map = false;
    bool indefinite = false;
    std::uint64_t remaining = 0ULL;
    std::uint32_t container_idx = 0U;
    std::uint32_t depth = 0U;
    bool has_pending_key = false;
    std::uint32_t pending_key_idx = 0U;
    CborKeyHashSet seen_keys;
  };
  ValueStorage<ContainerFrame> stack;
  std::size_t pos = 0U;
  std::uint64_t total_payload_bytes = 0ULL;

  const auto attach_value = [&](std::uint32_t val_idx) -> ofsn_status_t {
    while (true) {
      if (stack.empty()) {
        rep.pool.root_idx = val_idx;
        return OFSN_OK;
      }
      ContainerFrame& top = stack.back();
      if (!top.is_map) {
        rep.pool.nodes[top.container_idx].elements.push_back(val_idx);
        if (!top.indefinite) {
          --top.remaining;
          if (top.remaining == 0ULL) {
            val_idx = top.container_idx;
            stack.pop_back();
            continue;
          }
        }
        return OFSN_OK;
      }
      // Map：先收键，再收值；按最终 JSON 字符串键用哈希集合 O(1) 查重，统一拦截跨类型冲突（如 1 与 "1"）。
      if (!top.has_pending_key) {
        const auto& kn = rep.pool.nodes[val_idx];
        TextStorage canon_key;
        if (!cbor_key_to_text(kn, canon_key)) {
          return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        }
        if (!top.seen_keys.insert_unique(std::move(canon_key))) {
          return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        }
        top.pending_key_idx = val_idx;
        top.has_pending_key = true;
        return OFSN_OK;
      }
      rep.pool.nodes[top.container_idx].entries.push_back({top.pending_key_idx, val_idx});
      top.has_pending_key = false;
      if (!top.indefinite) {
        --top.remaining;
        if (top.remaining == 0ULL) {
          val_idx = top.container_idx;
          stack.pop_back();
          continue;
        }
      }
      return OFSN_OK;
    }
  };

  while (true) {
    // 优先检查不定长容器的 break 结束符 0xFF。
    if (!stack.empty() && stack.back().indefinite) {
      if (pos >= len) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "unterminated indefinite container");
      }
      if (input[pos] == 0xFFU) {
        if (stack.back().is_map && stack.back().has_pending_key) {
          return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "indefinite map ended with dangling key");
        }
        ++pos;
        const std::uint32_t finished = stack.back().container_idx;
        stack.pop_back();
        const ofsn_status_t ast = attach_value(finished);
        if (ast != OFSN_OK) {
          return fail(ast, "CBOR_SYNTAX_ERROR", "invalid map key");
        }
        if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
        continue;
      }
    }

    if (pos >= len) {
      return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "unexpected end of CBOR input");
    }

    // 处理语义标签链（Major 6），严格将 tag_depth 叠加进总深度（parent_depth + tag_depth <= max_depth）。
    const std::uint32_t parent_depth = stack.empty() ? 0U : stack.back().depth;
    std::uint32_t tag_depth = 0U;
    while (pos < len && ((input[pos] >> 5U) == 6U)) {
      if (parent_depth + tag_depth + 1U > cfg.max_depth) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED, "CBOR_DEPTH_EXCEEDED", "CBOR tag depth exceeds maxDepth");
      }
      if (rep.node_count >= cfg.max_nodes) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_NODE_LIMIT_EXCEEDED, "CBOR_NODE_LIMIT_EXCEEDED", "CBOR node limit exceeded");
      }
      ++rep.node_count;
      ++tag_depth;
      const std::uint8_t ai = static_cast<std::uint8_t>(input[pos++] & 0x1FU);
      std::uint64_t tag_num = 0ULL;
      if (!read_cbor_arg(input, len, pos, ai, &tag_num)) {
        return fail(ai >= 28U ? OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR : OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED,
                    ai >= 28U ? "CBOR_SYNTAX_ERROR" : "CBOR_TRUNCATED", "invalid semantic tag");
      }
    }
    if (pos >= len) {
      return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "missing tagged item");
    }

    const std::uint32_t cur_depth = parent_depth + tag_depth;
    if (cur_depth > rep.max_depth_observed) rep.max_depth_observed = cur_depth;
    if (cur_depth > cfg.max_depth) {
      return fail(OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED, "CBOR_DEPTH_EXCEEDED", "CBOR depth exceeds maxDepth");
    }
    if (rep.node_count >= cfg.max_nodes) {
      return fail(OFSN_FORMAT_CBOR_ERR_CBOR_NODE_LIMIT_EXCEEDED, "CBOR_NODE_LIMIT_EXCEEDED", "CBOR node limit exceeded");
    }
    ++rep.node_count;

    const std::uint8_t initial = input[pos++];
    const std::uint8_t major = static_cast<std::uint8_t>(initial >> 5U);
    const std::uint8_t ai = static_cast<std::uint8_t>(initial & 0x1FU);
    const std::size_t remaining_bytes = len - pos;

    if (major == 0U || major == 1U) {
      std::uint64_t arg = 0ULL;
      if (!read_cbor_arg(input, len, pos, ai, &arg)) {
        return fail(ai >= 28U ? OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR : OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED,
                    ai >= 28U ? "CBOR_SYNTAX_ERROR" : "CBOR_TRUNCATED", "invalid integer");
      }
      const std::uint32_t idx = rep.pool.alloc_node(major == 0U ? CborKind::Unsigned : CborKind::Negative);
      rep.pool.nodes[idx].uint_val = arg;
      const ofsn_status_t ast = attach_value(idx);
      if (ast != OFSN_OK) return fail(ast, "CBOR_SYNTAX_ERROR", "invalid map key");
      if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
      continue;
    }

    if (major == 2U || major == 3U) {
      if (ai == 31U) {
        if (!cfg.allow_indefinite) {
          return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "indefinite-length string disallowed");
        }
        ByteStorage assembled;
        bool closed = false;
        while (pos < len) {
          if (input[pos] == 0xFFU) {
            ++pos;
            closed = true;
            break;
          }
          if (rep.node_count >= cfg.max_nodes) {
            return fail(OFSN_FORMAT_CBOR_ERR_CBOR_NODE_LIMIT_EXCEEDED, "CBOR_NODE_LIMIT_EXCEEDED", "chunk node limit exceeded");
          }
          ++rep.node_count;
          const std::uint8_t c_init = input[pos++];
          const std::uint8_t c_major = static_cast<std::uint8_t>(c_init >> 5U);
          const std::uint8_t c_ai = static_cast<std::uint8_t>(c_init & 0x1FU);
          if (c_major != major || c_ai == 31U) {
            return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "invalid indefinite string chunk");
          }
          std::uint64_t chunk_len = 0ULL;
          if (!read_cbor_arg(input, len, pos, c_ai, &chunk_len)) {
            return fail(c_ai >= 28U ? OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR : OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED,
                        c_ai >= 28U ? "CBOR_SYNTAX_ERROR" : "CBOR_TRUNCATED", "truncated string chunk");
          }
          if (chunk_len > static_cast<std::uint64_t>(len - pos)) {
            return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "chunk length exceeds remaining bytes");
          }
          if (chunk_len > cfg.max_bytes - total_payload_bytes) {
            return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED, "CBOR_SIZE_LIMIT_EXCEEDED", "payload exceeds maxBytes");
          }
          if (major == 3U && !validate_strict_utf8(input + pos, static_cast<std::size_t>(chunk_len))) {
            return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "invalid UTF-8 in text chunk");
          }
          assembled.insert(assembled.end(), input + pos, input + pos + static_cast<std::size_t>(chunk_len));
          total_payload_bytes += chunk_len;
          pos += static_cast<std::size_t>(chunk_len);
        }
        if (!closed) {
          return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "unterminated indefinite string");
        }
        const std::uint32_t idx = rep.pool.alloc_node(major == 2U ? CborKind::Bytes : CborKind::Text);
        if (major == 2U) {
          rep.pool.nodes[idx].bytes_val = std::move(assembled);
        } else {
          rep.pool.nodes[idx].text_val.assign(reinterpret_cast<const char*>(assembled.data()), assembled.size());
        }
        const ofsn_status_t ast = attach_value(idx);
        if (ast != OFSN_OK) return fail(ast, "CBOR_SYNTAX_ERROR", "invalid map key");
        if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
        continue;
      }

      std::uint64_t str_len = 0ULL;
      if (!read_cbor_arg(input, len, pos, ai, &str_len)) {
        return fail(ai >= 28U ? OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR : OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED,
                    ai >= 28U ? "CBOR_SYNTAX_ERROR" : "CBOR_TRUNCATED", "invalid string length header");
      }
      // 铁律：定长类型必须先验 len <= remaining 再分配/推进，彻底阻断 0xffffffffffffffff 伪造 OOM。
      if (str_len > static_cast<std::uint64_t>(len - pos)) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "string length exceeds remaining bytes");
      }
      if (str_len > cfg.max_bytes - total_payload_bytes) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED, "CBOR_SIZE_LIMIT_EXCEEDED", "payload exceeds maxBytes");
      }
      const std::size_t slen = static_cast<std::size_t>(str_len);
      if (major == 3U && !validate_strict_utf8(input + pos, slen)) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "invalid UTF-8 in text string");
      }
      const std::uint32_t idx = rep.pool.alloc_node(major == 2U ? CborKind::Bytes : CborKind::Text);
      if (major == 2U) {
        if (slen > 0U) rep.pool.nodes[idx].bytes_val.assign(input + pos, input + pos + slen);
      } else {
        if (slen > 0U) rep.pool.nodes[idx].text_val.assign(reinterpret_cast<const char*>(input + pos), slen);
      }
      total_payload_bytes += str_len;
      pos += slen;
      const ofsn_status_t ast = attach_value(idx);
      if (ast != OFSN_OK) return fail(ast, "CBOR_SYNTAX_ERROR", "invalid map key");
      if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
      continue;
    }

    if (major == 4U || major == 5U) {
      const bool is_map = (major == 5U);
      const std::uint32_t next_depth = cur_depth + 1U;
      if (next_depth > cfg.max_depth) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED, "CBOR_DEPTH_EXCEEDED", "container depth exceeds maxDepth");
      }
      if (next_depth > rep.max_depth_observed) rep.max_depth_observed = next_depth;

      if (ai == 31U) {
        if (!cfg.allow_indefinite) {
          return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "indefinite-length container disallowed");
        }
        const std::uint32_t c_idx = rep.pool.alloc_node(is_map ? CborKind::Map : CborKind::Array);
        ContainerFrame frame{};
        frame.is_map = is_map;
        frame.indefinite = true;
        frame.container_idx = c_idx;
        frame.depth = next_depth;
        stack.push_back(std::move(frame));
        continue;
      }

      std::uint64_t count = 0ULL;
      if (!read_cbor_arg(input, len, pos, ai, &count)) {
        return fail(ai >= 28U ? OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR : OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED,
                    ai >= 28U ? "CBOR_SYNTAX_ERROR" : "CBOR_TRUNCATED", "invalid container length header");
      }
      const std::size_t rem_after = len - pos;
      // 铁律预检：array 每项 >= 1 字节，map 每对 >= 2 字节，绝不按伪造 count 预分配。
      const std::uint64_t max_possible_items = is_map ? (static_cast<std::uint64_t>(rem_after) / 2ULL)
                                                      : static_cast<std::uint64_t>(rem_after);
      if (count > max_possible_items) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "container item count exceeds remaining bytes");
      }
      const std::uint64_t min_needed_nodes = is_map ? (count * 2ULL) : count;
      if (min_needed_nodes > static_cast<std::uint64_t>(cfg.max_nodes - rep.node_count)) {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_NODE_LIMIT_EXCEEDED, "CBOR_NODE_LIMIT_EXCEEDED", "container exceeds maxNodes");
      }

      const std::uint32_t c_idx = rep.pool.alloc_node(is_map ? CborKind::Map : CborKind::Array);
      if (count == 0ULL) {
        const ofsn_status_t ast = attach_value(c_idx);
        if (ast != OFSN_OK) return fail(ast, "CBOR_SYNTAX_ERROR", "invalid map key");
        if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
      } else {
        ContainerFrame frame{};
        frame.is_map = is_map;
        frame.indefinite = false;
        frame.remaining = count;
        frame.container_idx = c_idx;
        frame.depth = next_depth;
        stack.push_back(std::move(frame));
      }
      continue;
    }

    // Major 7：simple values 与 IEEE 754 float16/32/64。
    if (major == 7U) {
      std::uint32_t idx = UINT32_MAX;
      if (ai == 20U || ai == 21U) {
        idx = rep.pool.alloc_node(CborKind::Bool);
        rep.pool.nodes[idx].bool_val = (ai == 21U);
      } else if (ai == 22U || ai == 23U) {
        idx = rep.pool.alloc_node(CborKind::Null);
      } else if (ai == 25U) {
        if (remaining_bytes < 2U) {
          return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "truncated float16");
        }
        const std::uint16_t h = load_be16(input + pos);
        pos += 2U;
        idx = rep.pool.alloc_node(CborKind::Float64);
        rep.pool.nodes[idx].float_val = decode_float16(h);
      } else if (ai == 26U) {
        if (remaining_bytes < 4U) {
          return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "truncated float32");
        }
        const std::uint32_t u = load_be32(input + pos);
        pos += 4U;
        float fv = 0.0f;
        std::memcpy(&fv, &u, sizeof(fv));
        idx = rep.pool.alloc_node(CborKind::Float64);
        rep.pool.nodes[idx].float_val = static_cast<double>(fv);
      } else if (ai == 27U) {
        if (remaining_bytes < 8U) {
          return fail(OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED, "CBOR_TRUNCATED", "truncated float64");
        }
        const std::uint64_t u = load_be64(input + pos);
        pos += 8U;
        double dv = 0.0;
        std::memcpy(&dv, &u, sizeof(dv));
        idx = rep.pool.alloc_node(CborKind::Float64);
        rep.pool.nodes[idx].float_val = dv;
      } else {
        return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "unsupported simple value or misplaced break");
      }
      const ofsn_status_t ast = attach_value(idx);
      if (ast != OFSN_OK) return fail(ast, "CBOR_SYNTAX_ERROR", "invalid map key");
      if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
      continue;
    }

    return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "invalid major type");
  }

  rep.consumed_bytes = static_cast<std::uint64_t>(pos);
  if (pos != len) {
    return fail(OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR, "CBOR_SYNTAX_ERROR", "trailing bytes after CBOR root item");
  }
  return rep;
}

ofsn_status_t encode_json_to_cbor(
    const char* const json_in,
    const std::size_t json_len,
    ByteStorage& out_cbor) {
  if (static_cast<std::uint64_t>(json_len) > kHardMaxBytes) {
    return OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
  }
  if (!validate_strict_utf8(reinterpret_cast<const std::uint8_t*>(json_in), json_len)) {
    return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
  }

  CborPool pool;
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
    if (pos >= json_len || json_in[pos] != '"') return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
    ++pos;
    while (pos < json_len) {
      const unsigned char c = static_cast<unsigned char>(json_in[pos++]);
      if (c == '"') return OFSN_OK;
      if (c < 0x20U) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
      if (c != '\\') {
        s.push_back(static_cast<char>(c));
        continue;
      }
      if (pos >= json_len) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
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
          if (pos + 4U > json_len) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
          std::uint32_t hi = 0U;
          if (!parse_hex4(json_in + pos, &hi)) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
          pos += 4U;
          std::uint32_t cp = hi;
          if (hi >= 0xDC00U && hi <= 0xDFFFU) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
          if (hi >= 0xD800U && hi <= 0xDBFFU) {
            if (pos + 6U > json_len || json_in[pos] != '\\' || json_in[pos + 1U] != 'u') {
              return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
            }
            std::uint32_t lo = 0U;
            if (!parse_hex4(json_in + pos + 2U, &lo) || lo < 0xDC00U || lo > 0xDFFFU) {
              return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
            }
            pos += 6U;
            cp = 0x10000U + ((hi - 0xD800U) << 10U) + (lo - 0xDC00U);
          }
          if (!append_utf8_cp(s, cp, kHardMaxBytes)) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
          break;
        }
        default: return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
      }
    }
    return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
  };

  struct JFrame final {
    std::uint32_t container_idx = 0U;
    bool is_map = false;
    std::uint32_t pending_key_idx = UINT32_MAX;
    CborKeyHashSet seen_keys;
  };
  ValueStorage<JFrame> jstack;
  bool expect_val = true;
  std::uint32_t completed = UINT32_MAX;

  while (true) {
    if (expect_val) {
      skip_ws();
      if (jstack.size() > kHardMaxDepth) return OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED;
      if (++nodes > kHardMaxNodes) return OFSN_FORMAT_CBOR_ERR_CBOR_NODE_LIMIT_EXCEEDED;
      if (pos >= json_len) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
      const char ch = json_in[pos];
      if (ch == '{') {
        if (jstack.size() + 1U > kHardMaxDepth) return OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED;
        ++pos;
        const std::uint32_t m_idx = pool.alloc_node(CborKind::Map);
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
        if (pos >= json_len || json_in[pos] != ':') return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        ++pos;
        const std::uint32_t k_idx = pool.alloc_node(CborKind::Text);
        pool.nodes[k_idx].text_val = std::move(k);
        JFrame jf{};
        jf.container_idx = m_idx;
        jf.is_map = true;
        jf.pending_key_idx = k_idx;
        jstack.push_back(std::move(jf));
        continue;
      }
      if (ch == '[') {
        if (jstack.size() + 1U > kHardMaxDepth) return OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED;
        ++pos;
        const std::uint32_t a_idx = pool.alloc_node(CborKind::Array);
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
        completed = pool.alloc_node(CborKind::Text);
        pool.nodes[completed].text_val = std::move(s);
        expect_val = false;
        continue;
      }
      if (ch == 't' && pos + 4U <= json_len && std::memcmp(json_in + pos, "true", 4U) == 0) {
        pos += 4U;
        completed = pool.alloc_node(CborKind::Bool);
        pool.nodes[completed].bool_val = true;
        expect_val = false;
        continue;
      }
      if (ch == 'f' && pos + 5U <= json_len && std::memcmp(json_in + pos, "false", 5U) == 0) {
        pos += 5U;
        completed = pool.alloc_node(CborKind::Bool);
        pool.nodes[completed].bool_val = false;
        expect_val = false;
        continue;
      }
      if (ch == 'n' && pos + 4U <= json_len && std::memcmp(json_in + pos, "null", 4U) == 0) {
        pos += 4U;
        completed = pool.alloc_node(CborKind::Null);
        expect_val = false;
        continue;
      }
      if (ch == '-' || (ch >= '0' && ch <= '9')) {
        const std::size_t ns = pos;
        const bool neg = (json_in[pos] == '-');
        if (neg) ++pos;
        if (pos >= json_len) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        if (json_in[pos] == '0') {
          ++pos;
          if (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        } else if (json_in[pos] >= '1' && json_in[pos] <= '9') {
          while (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') ++pos;
        } else {
          return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        }
        bool is_float = false;
        if (pos < json_len && json_in[pos] == '.') {
          is_float = true;
          ++pos;
          const std::size_t fs = pos;
          while (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') ++pos;
          if (pos == fs) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        }
        if (pos < json_len && (json_in[pos] == 'e' || json_in[pos] == 'E')) {
          is_float = true;
          ++pos;
          if (pos < json_len && (json_in[pos] == '+' || json_in[pos] == '-')) ++pos;
          const std::size_t es = pos;
          while (pos < json_len && json_in[pos] >= '0' && json_in[pos] <= '9') ++pos;
          if (pos == es) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        }
        if (!is_float) {
          if (!neg) {
            std::uint64_t uv = 0ULL;
            const auto r = std::from_chars(json_in + ns, json_in + pos, uv);
            if (r.ec == std::errc{} && r.ptr == json_in + pos) {
              completed = pool.alloc_node(CborKind::Unsigned);
              pool.nodes[completed].uint_val = uv;
              expect_val = false;
              continue;
            }
          } else {
            std::int64_t iv = 0;
            const auto r = std::from_chars(json_in + ns, json_in + pos, iv);
            if (r.ec == std::errc{} && r.ptr == json_in + pos) {
              if (iv >= 0) {
                completed = pool.alloc_node(CborKind::Unsigned);
                pool.nodes[completed].uint_val = static_cast<std::uint64_t>(iv);
              } else {
                completed = pool.alloc_node(CborKind::Negative);
                pool.nodes[completed].uint_val = static_cast<std::uint64_t>(-(iv + 1LL));
              }
              expect_val = false;
              continue;
            }
          }
        }
        double dv = 0.0;
        const auto r = std::from_chars(json_in + ns, json_in + pos, dv, std::chars_format::general);
        if (r.ec != std::errc{} || r.ptr != json_in + pos || !std::isfinite(dv)) {
          return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        }
        completed = pool.alloc_node(CborKind::Float64);
        pool.nodes[completed].float_val = dv;
        expect_val = false;
        continue;
      }
      return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
    } else {
      if (jstack.empty()) {
        skip_ws();
        if (pos != json_len) return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
        pool.root_idx = completed;
        break;
      }
      JFrame& top = jstack.back();
      if (top.is_map) {
        if (!top.seen_keys.insert_unique(pool.nodes[top.pending_key_idx].text_val)) {
          return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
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
          if (pos >= json_len || json_in[pos] != ':') return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
          ++pos;
          const std::uint32_t k_idx = pool.alloc_node(CborKind::Text);
          pool.nodes[k_idx].text_val = std::move(k);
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
        return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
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
        return OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR;
      }
    }
  }

  // 迭代将 CborPool 按 RFC 8949 确定性规则编码为字节流。
  out_cbor.clear();
  struct EmitFrame final {
    std::uint32_t idx = 0U;
    std::size_t pos = 0U;
    bool opened = false;
    ValueStorage<std::size_t> map_order;
  };
  ValueStorage<EmitFrame> estack;
  estack.push_back({pool.root_idx, 0U, false, {}});

  while (!estack.empty()) {
    if (out_cbor.size() > kHardMaxBytes) return OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
    EmitFrame& f = estack.back();
    const CborNode& n = pool.nodes[f.idx];
    switch (n.kind) {
      case CborKind::Null:
        out_cbor.push_back(0xF6U);
        estack.pop_back();
        break;
      case CborKind::Bool:
        out_cbor.push_back(n.bool_val ? 0xF5U : 0xF4U);
        estack.pop_back();
        break;
      case CborKind::Unsigned:
        encode_cbor_head(0U, n.uint_val, out_cbor);
        estack.pop_back();
        break;
      case CborKind::Negative:
        encode_cbor_head(1U, n.uint_val, out_cbor);
        estack.pop_back();
        break;
      case CborKind::Float64:
        encode_cbor_float64(n.float_val, out_cbor);
        estack.pop_back();
        break;
      case CborKind::Text:
        encode_cbor_head(3U, static_cast<std::uint64_t>(n.text_val.size()), out_cbor);
        if (out_cbor.size() + n.text_val.size() > kHardMaxBytes) {
          return OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
        }
        out_cbor.insert(out_cbor.end(),
                        reinterpret_cast<const std::uint8_t*>(n.text_val.data()),
                        reinterpret_cast<const std::uint8_t*>(n.text_val.data()) + n.text_val.size());
        estack.pop_back();
        break;
      case CborKind::Bytes:
        encode_cbor_head(2U, static_cast<std::uint64_t>(n.bytes_val.size()), out_cbor);
        out_cbor.insert(out_cbor.end(), n.bytes_val.begin(), n.bytes_val.end());
        estack.pop_back();
        break;
      case CborKind::Array:
        if (!f.opened) {
          encode_cbor_head(4U, static_cast<std::uint64_t>(n.elements.size()), out_cbor);
          f.opened = true;
        }
        if (f.pos < n.elements.size()) {
          const std::uint32_t child = n.elements[f.pos++];
          estack.push_back({child, 0U, false, {}});
        } else {
          estack.pop_back();
        }
        break;
      case CborKind::Map:
        if (!f.opened) {
          encode_cbor_head(5U, static_cast<std::uint64_t>(n.entries.size()), out_cbor);
          f.opened = true;
          f.map_order.reserve(n.entries.size());
          for (std::size_t i = 0U; i < n.entries.size(); ++i) f.map_order.push_back(i);
          // RFC 8949 §4.2.1 确定性排序：短文本键在前，等长按 UTF-8 字典序。
          std::sort(f.map_order.begin(), f.map_order.end(), [&](std::size_t a, std::size_t b) {
            const auto& ka = pool.nodes[n.entries[a].key_idx].text_val;
            const auto& kb = pool.nodes[n.entries[b].key_idx].text_val;
            return ka.size() != kb.size() ? ka.size() < kb.size() : ka < kb;
          });
        }
        if (f.pos < f.map_order.size()) {
          const auto& entry = n.entries[f.map_order[f.pos++]];
          const auto& ks = pool.nodes[entry.key_idx].text_val;
          encode_cbor_head(3U, static_cast<std::uint64_t>(ks.size()), out_cbor);
          if (out_cbor.size() + ks.size() > kHardMaxBytes) {
            return OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
          }
          out_cbor.insert(out_cbor.end(),
                          reinterpret_cast<const std::uint8_t*>(ks.data()),
                          reinterpret_cast<const std::uint8_t*>(ks.data()) + ks.size());
          estack.push_back({entry.val_idx, 0U, false, {}});
        } else {
          estack.pop_back();
        }
        break;
    }
  }
  return out_cbor.size() <= kHardMaxBytes ? OFSN_OK : OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
}

}  // namespace ofsl::format_cbor::detail

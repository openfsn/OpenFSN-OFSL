// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_msgpack 完整实现：全迭代式安全 MessagePack 解码（强制 len <= remaining 预检防 OOM）、确定性编码与校验（零未授权 STL、零异常）。

#include "format_msgpack_core.h"
#include "format_msgpack_internal.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::format_msgpack {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

bool parse_u64_decimal(const char* const s, const std::size_t len, std::uint64_t* const out) noexcept {
  if (s == nullptr || len == 0U || len > 20U || out == nullptr) return false;
  std::uint64_t v = 0ULL;
  const auto r = std::from_chars(s, s + len, v);
  if (r.ec != std::errc{} || r.ptr != s + len) return false;
  *out = v;
  return true;
}

TextStorage u64_to_decimal(const std::uint64_t v) {
  char buf[32]{};
  const auto r = std::to_chars(buf, buf + sizeof(buf), v);
  return TextStorage(buf, static_cast<std::size_t>(r.ptr - buf));
}

ofsn_status_t decode_options(
    const std::uint8_t* const raw,
    const std::uint64_t raw_len,
    detail::DecodeConfig* const out_cfg) noexcept {
  *out_cfg = detail::DecodeConfig{};
  if (raw_len == 0ULL) return OFSN_OK;
  if (raw == nullptr) return OFSN_ERR_NULL_PTR;
  if (raw_len == 4ULL && std::memcmp(raw, "null", 4U) == 0) return OFSN_OK;
  if (raw_len > 65536ULL) return OFSN_ERR_INVALID_ARG;

  ByteStorage buf;
  const ofsn_status_t cst = ofsl::runtime::invokeWithExceptionStatus([&] {
    buf.assign(raw, raw + static_cast<std::size_t>(raw_len));
  });
  if (cst != OFSN_OK) return cst;

  CanonicalJsonValue obj;
  if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(buf, obj, JsonBudget{65536ULL, 65536ULL, 16U, 1024U})) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (const auto* f = obj.findMember("maxDepth"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kHardMaxDepth) {
      return OFSN_ERR_INVALID_ARG;
    }
    out_cfg->max_depth = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxNodes"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    if (f->kind != CanonicalJsonValue::Kind::unsigned_integer || f->unsignedValue == 0ULL ||
        f->unsignedValue > detail::kHardMaxNodes) {
      return OFSN_ERR_INVALID_ARG;
    }
    out_cfg->max_nodes = static_cast<std::uint32_t>(f->unsignedValue);
  }
  if (const auto* f = obj.findMember("maxBytes"); f != nullptr && f->kind != CanonicalJsonValue::Kind::null_value) {
    std::uint64_t val = 0ULL;
    if (f->kind == CanonicalJsonValue::Kind::unsigned_integer) {
      val = f->unsignedValue;
    } else if (f->kind == CanonicalJsonValue::Kind::string) {
      if (!parse_u64_decimal(f->stringValue.data(), f->stringValue.size(), &val)) return OFSN_ERR_INVALID_ARG;
    } else {
      return OFSN_ERR_INVALID_ARG;
    }
    if (val == 0ULL || val > detail::kHardMaxBytes) return OFSN_ERR_INVALID_ARG;
    out_cfg->max_bytes = val;
  }
  return OFSN_OK;
}

detail::MpDecodeReport decode_msgpack_bytes(
    const std::uint8_t* const input,
    const std::size_t len,
    const detail::DecodeConfig& cfg) {
  detail::MpDecodeReport rep{};
  const auto fail = [&](const ofsn_status_t st, const char* const code, const char* const msg) -> detail::MpDecodeReport {
    rep.status = st;
    rep.error_code = code;
    rep.error_message = msg;
    return rep;
  };

  if (static_cast<std::uint64_t>(len) > cfg.max_bytes) {
    return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED, "MSGPACK_SIZE_LIMIT_EXCEEDED", "input exceeds maxBytes");
  }
  if (len == 0U) {
    return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "empty MessagePack input");
  }

  struct Frame final {
    bool is_map = false;
    std::uint32_t remaining = 0U;
    std::uint32_t container_idx = 0U;
    bool has_pending_key = false;
    std::uint32_t pending_key_idx = 0U;
    detail::MpKeyHashSet seen_keys;
  };
  ValueStorage<Frame> stack;
  std::size_t pos = 0U;

  const auto attach = [&](std::uint32_t val_idx) -> ofsn_status_t {
    while (true) {
      if (stack.empty()) {
        rep.pool.root_idx = val_idx;
        return OFSN_OK;
      }
      Frame& top = stack.back();
      if (!top.is_map) {
        rep.pool.nodes[top.container_idx].elements.push_back(val_idx);
        --top.remaining;
        if (top.remaining == 0U) {
          val_idx = top.container_idx;
          stack.pop_back();
          continue;
        }
        return OFSN_OK;
      }
      if (!top.has_pending_key) {
        const auto& kn = rep.pool.nodes[val_idx];
        TextStorage canon_key;
        if (!detail::mp_key_to_text(kn, canon_key)) {
          return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        }
        // 按最终 JSON 字符串键用哈希集合 O(1) 查重，统一拦截跨类型冲突（如 1 与 "1"）。
        if (!top.seen_keys.insert_unique(std::move(canon_key))) {
          return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR;
        }
        top.pending_key_idx = val_idx;
        top.has_pending_key = true;
        return OFSN_OK;
      }
      rep.pool.nodes[top.container_idx].entries.push_back({top.pending_key_idx, val_idx});
      top.has_pending_key = false;
      --top.remaining;
      if (top.remaining == 0U) {
        val_idx = top.container_idx;
        stack.pop_back();
        continue;
      }
      return OFSN_OK;
    }
  };

  while (true) {
    if (pos >= len) {
      return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "unexpected end of MessagePack");
    }
    if (rep.node_count >= cfg.max_nodes) {
      return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_NODE_LIMIT_EXCEEDED, "MSGPACK_NODE_LIMIT_EXCEEDED", "node limit exceeded");
    }
    ++rep.node_count;

    const std::uint8_t b = input[pos++];
    const std::size_t rem = len - pos;
    std::uint32_t scalar_idx = UINT32_MAX;

    if (b <= 0x7FU) {
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Unsigned);
      rep.pool.nodes[scalar_idx].unsigned_val = b;
    } else if (b >= 0xE0U) {
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Signed);
      rep.pool.nodes[scalar_idx].signed_val = static_cast<std::int8_t>(b);
    } else if ((b & 0xE0U) == 0xA0U) {
      // fixstr
      const std::size_t slen = static_cast<std::size_t>(b & 0x1FU);
      if (slen > rem) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated fixstr");
      if (!detail::validate_strict_utf8(input + pos, slen)) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR, "MSGPACK_SYNTAX_ERROR", "invalid UTF-8 in fixstr");
      }
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Str);
      if (slen > 0U) rep.pool.nodes[scalar_idx].str_val.assign(reinterpret_cast<const char*>(input + pos), slen);
      pos += slen;
    } else if ((b & 0xF0U) == 0x90U || b == 0xDCU || b == 0xDDU ||
               (b & 0xF0U) == 0x80U || b == 0xDEU || b == 0xDFU) {
      const bool is_map = ((b & 0xF0U) == 0x80U || b == 0xDEU || b == 0xDFU);
      const std::uint32_t next_depth = static_cast<std::uint32_t>(stack.size()) + 1U;
      if (next_depth > cfg.max_depth) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_DEPTH_EXCEEDED, "MSGPACK_DEPTH_EXCEEDED", "depth exceeds maxDepth");
      }
      if (next_depth > rep.max_depth_observed) rep.max_depth_observed = next_depth;

      std::uint32_t count = 0U;
      if ((b & 0xF0U) == 0x90U || (b & 0xF0U) == 0x80U) {
        count = static_cast<std::uint32_t>(b & 0x0FU);
      } else if (b == 0xDCU || b == 0xDEU) {
        if (rem < 2U) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated container16");
        count = detail::load_be16(input + pos);
        pos += 2U;
      } else {
        if (rem < 4U) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated container32");
        count = detail::load_be32(input + pos);
        pos += 4U;
      }
      const std::size_t rem_after = len - pos;
      // 铁律：先验 count <= remaining（map 为 remaining/2）防伪造 0xffffffff OOM！
      const std::uint64_t max_items = is_map ? (static_cast<std::uint64_t>(rem_after) / 2ULL)
                                             : static_cast<std::uint64_t>(rem_after);
      if (static_cast<std::uint64_t>(count) > max_items) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "container count exceeds remaining bytes");
      }
      const std::uint64_t min_nodes = is_map ? (static_cast<std::uint64_t>(count) * 2ULL)
                                             : static_cast<std::uint64_t>(count);
      if (min_nodes > static_cast<std::uint64_t>(cfg.max_nodes - rep.node_count)) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_NODE_LIMIT_EXCEEDED, "MSGPACK_NODE_LIMIT_EXCEEDED", "container exceeds maxNodes");
      }

      const std::uint32_t c_idx = rep.pool.alloc_node(is_map ? detail::MpKind::Map : detail::MpKind::Array);
      if (count == 0U) {
        const ofsn_status_t ast = attach(c_idx);
        if (ast != OFSN_OK) return fail(ast, "MSGPACK_SYNTAX_ERROR", "invalid map key");
        if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
      } else {
        Frame frame{};
        frame.is_map = is_map;
        frame.remaining = count;
        frame.container_idx = c_idx;
        stack.push_back(std::move(frame));
      }
      continue;
    } else if (b == 0xC0U) {
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Nil);
    } else if (b == 0xC1U) {
      return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR, "MSGPACK_SYNTAX_ERROR", "reserved 0xC1 byte forbidden");
    } else if (b == 0xC2U || b == 0xC3U) {
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Bool);
      rep.pool.nodes[scalar_idx].bool_val = (b == 0xC3U);
    } else if (b >= 0xC4U && b <= 0xC6U) {
      const std::size_t hdr = (b == 0xC4U) ? 1U : (b == 0xC5U ? 2U : 4U);
      if (rem < hdr) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated bin header");
      const std::uint32_t blen = (hdr == 1U) ? input[pos]
                                             : (hdr == 2U ? detail::load_be16(input + pos) : detail::load_be32(input + pos));
      pos += hdr;
      if (static_cast<std::uint64_t>(blen) > static_cast<std::uint64_t>(len - pos)) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "bin length exceeds remaining bytes");
      }
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Bin);
      if (blen > 0U) rep.pool.nodes[scalar_idx].bin_val.assign(input + pos, input + pos + blen);
      pos += blen;
    } else if (b >= 0xC7U && b <= 0xC9U) {
      const std::size_t hdr = (b == 0xC7U) ? 1U : (b == 0xC8U ? 2U : 4U);
      if (rem < hdr + 1U) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated ext header");
      const std::uint32_t elen = (hdr == 1U) ? input[pos]
                                             : (hdr == 2U ? detail::load_be16(input + pos) : detail::load_be32(input + pos));
      pos += hdr;
      const std::int8_t etype = static_cast<std::int8_t>(input[pos++]);
      if (static_cast<std::uint64_t>(elen) > static_cast<std::uint64_t>(len - pos)) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "ext length exceeds remaining bytes");
      }
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Ext);
      rep.pool.nodes[scalar_idx].ext_type = etype;
      if (elen > 0U) rep.pool.nodes[scalar_idx].bin_val.assign(input + pos, input + pos + elen);
      pos += elen;
    } else if (b == 0xCAU) {
      if (rem < 4U) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated float32");
      const std::uint32_t u = detail::load_be32(input + pos);
      pos += 4U;
      float fv = 0.0f;
      std::memcpy(&fv, &u, sizeof(fv));
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Float64);
      rep.pool.nodes[scalar_idx].float_val = static_cast<double>(fv);
    } else if (b == 0xCBU) {
      if (rem < 8U) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated float64");
      const std::uint64_t u = detail::load_be64(input + pos);
      pos += 8U;
      double dv = 0.0;
      std::memcpy(&dv, &u, sizeof(dv));
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Float64);
      rep.pool.nodes[scalar_idx].float_val = dv;
    } else if (b >= 0xCCU && b <= 0xCFU) {
      const std::size_t sz = std::size_t{1U} << (b - 0xCCU);
      if (rem < sz) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated uint");
      std::uint64_t uv = 0ULL;
      if (sz == 1U) uv = input[pos];
      else if (sz == 2U) uv = detail::load_be16(input + pos);
      else if (sz == 4U) uv = detail::load_be32(input + pos);
      else uv = detail::load_be64(input + pos);
      pos += sz;
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Unsigned);
      rep.pool.nodes[scalar_idx].unsigned_val = uv;
    } else if (b >= 0xD0U && b <= 0xD3U) {
      const std::size_t sz = std::size_t{1U} << (b - 0xD0U);
      if (rem < sz) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated int");
      std::int64_t iv = 0;
      if (sz == 1U) iv = static_cast<std::int8_t>(input[pos]);
      else if (sz == 2U) iv = static_cast<std::int16_t>(detail::load_be16(input + pos));
      else if (sz == 4U) iv = static_cast<std::int32_t>(detail::load_be32(input + pos));
      else iv = static_cast<std::int64_t>(detail::load_be64(input + pos));
      pos += sz;
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Signed);
      rep.pool.nodes[scalar_idx].signed_val = iv;
    } else if (b >= 0xD4U && b <= 0xD8U) {
      const std::size_t elen = std::size_t{1U} << (b - 0xD4U);
      if (rem < 1U + elen) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated fixext");
      const std::int8_t etype = static_cast<std::int8_t>(input[pos++]);
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Ext);
      rep.pool.nodes[scalar_idx].ext_type = etype;
      rep.pool.nodes[scalar_idx].bin_val.assign(input + pos, input + pos + elen);
      pos += elen;
    } else if (b >= 0xD9U && b <= 0xDBU) {
      const std::size_t hdr = (b == 0xD9U) ? 1U : (b == 0xDAU ? 2U : 4U);
      if (rem < hdr) return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "truncated str header");
      const std::uint32_t slen = (hdr == 1U) ? input[pos]
                                             : (hdr == 2U ? detail::load_be16(input + pos) : detail::load_be32(input + pos));
      pos += hdr;
      if (static_cast<std::uint64_t>(slen) > static_cast<std::uint64_t>(len - pos)) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED, "MSGPACK_TRUNCATED", "str length exceeds remaining bytes");
      }
      if (!detail::validate_strict_utf8(input + pos, slen)) {
        return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR, "MSGPACK_SYNTAX_ERROR", "invalid UTF-8 in str");
      }
      scalar_idx = rep.pool.alloc_node(detail::MpKind::Str);
      if (slen > 0U) rep.pool.nodes[scalar_idx].str_val.assign(reinterpret_cast<const char*>(input + pos), slen);
      pos += slen;
    } else {
      return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR, "MSGPACK_SYNTAX_ERROR", "unknown MessagePack tag");
    }

    const ofsn_status_t ast = attach(scalar_idx);
    if (ast != OFSN_OK) return fail(ast, "MSGPACK_SYNTAX_ERROR", "invalid or duplicate map key");
    if (stack.empty() && rep.pool.root_idx != UINT32_MAX) break;
  }

  rep.consumed_bytes = static_cast<std::uint64_t>(pos);
  if (pos != len) {
    return fail(OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR, "MSGPACK_SYNTAX_ERROR", "trailing bytes after MessagePack root");
  }
  return rep;
}

ofsn_status_t copy_bytes_out(
    const void* const data,
    const std::size_t len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

}  // namespace

ofsn_status_t decode(
    const std::uint8_t* const input,
    const std::uint64_t input_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && input_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;

  detail::DecodeConfig cfg{};
  const ofsn_status_t opt_st = decode_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;
  if (input_len > cfg.max_bytes) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto rep = decode_msgpack_bytes(input, static_cast<std::size_t>(input_len), cfg);
    if (rep.status != OFSN_OK) {
      inner_st = rep.status;
      return;
    }
    TextStorage json_out;
    if (!detail::serialize_mp_to_json(rep.pool, rep.pool.root_idx, cfg.max_bytes, json_out)) {
      inner_st = OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(json_out.data(), json_out.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t encode(
    const char* const json_input,
    const std::uint64_t json_input_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (json_input == nullptr && json_input_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (json_input_len > detail::kHardMaxBytes) return OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    ByteStorage encoded;
    const ofsn_status_t est = detail::encode_json_to_msgpack(
        json_input, static_cast<std::size_t>(json_input_len), encoded);
    if (est != OFSN_OK) {
      inner_st = est;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t validate(
    const std::uint8_t* const input,
    const std::uint64_t input_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && input_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;

  detail::DecodeConfig cfg{};
  const ofsn_status_t opt_st = decode_options(options, options_len, &cfg);
  if (opt_st != OFSN_OK) return opt_st;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    detail::MpDecodeReport rep{};
    if (input_len > cfg.max_bytes) {
      rep.status = OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED;
      rep.error_code = "MSGPACK_SIZE_LIMIT_EXCEEDED";
      rep.error_message = "input exceeds maxBytes";
    } else {
      rep = decode_msgpack_bytes(input, static_cast<std::size_t>(input_len), cfg);
    }

    const bool ok = rep.status == OFSN_OK;
    const TextStorage consumed_str = u64_to_decimal(rep.consumed_bytes);
    CanonicalJsonValue res = CanonicalJsonValue::emptyObject();
    // 注意：uint64 字段在 OFSL Canonical JSON 线协议中严格编码为十进制字符串。
    res.setMember("consumedBytes", CanonicalJsonValue::text(consumed_str.data(), consumed_str.size()));
    res.setMember("errorCode", ok || rep.error_code == nullptr
                                   ? CanonicalJsonValue{}
                                   : CanonicalJsonValue::text(rep.error_code));
    res.setMember("errorMessage", ok || rep.error_message == nullptr
                                      ? CanonicalJsonValue{}
                                      : CanonicalJsonValue::text(rep.error_message));
    res.setMember("maxDepthObserved", CanonicalJsonValue::unsignedInteger(rep.max_depth_observed));
    res.setMember("nodeCount", CanonicalJsonValue::unsignedInteger(rep.node_count));
    res.setMember("valid", CanonicalJsonValue::boolean(ok));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(res, encoded)) {
      inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

}  // namespace ofsl::format_msgpack

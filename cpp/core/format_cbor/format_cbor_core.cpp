// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_cbor 公开入口与硬件证明 CBOR/COSE/WebAuthn/AppAttest 信封隔离提取实现（零未授权 STL、零异常）。

#include "format_cbor_core.h"
#include "format_cbor_internal.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <utility>

namespace ofsl::format_cbor {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;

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
  if (const auto* f = obj.findMember("allowIndefiniteLength"); f != nullptr) {
    if (f->kind != CanonicalJsonValue::Kind::boolean) return OFSN_ERR_INVALID_ARG;
    out_cfg->allow_indefinite = f->booleanValue;
  }
  return OFSN_OK;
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

std::uint32_t find_cbor_map_text_key(
    const detail::CborPool& pool,
    const std::uint32_t map_idx,
    const char* const key) noexcept {
  if (map_idx >= pool.nodes.size() || pool.nodes[map_idx].kind != detail::CborKind::Map) {
    return UINT32_MAX;
  }
  const std::size_t klen = std::strlen(key);
  for (const auto& e : pool.nodes[map_idx].entries) {
    const auto& kn = pool.nodes[e.key_idx];
    if (kn.kind == detail::CborKind::Text && kn.text_val.size() == klen &&
        std::memcmp(kn.text_val.data(), key, klen) == 0) {
      return e.val_idx;
    }
  }
  return UINT32_MAX;
}

// 尝试从 WebAuthn authenticatorData 提取 attestedCredentialData 中的 COSE 公钥原始字节。
bool extract_cose_pubkey_from_auth_data(const ByteStorage& auth_data, TextStorage& out_hex) {
  // WebAuthn authData: rpIdHash(32) + flags(1) + signCount(4) = 37 字节；AT 标志为 0x40。
  if (auth_data.size() < 55U) return false;
  if ((auth_data[32] & 0x40U) == 0U) return false;
  const std::uint16_t cred_id_len = detail::load_be16(auth_data.data() + 53U);
  const std::size_t pubkey_off = 55U + static_cast<std::size_t>(cred_id_len);
  if (pubkey_off >= auth_data.size()) return false;

  // 解析单条 CBOR 项验证 COSE Key 合法并获取精确字节长度（忽略可能存在的扩展字段）。
  detail::DecodeConfig cfg{};
  cfg.max_depth = 8U;
  cfg.max_nodes = 128U;
  cfg.max_bytes = static_cast<std::uint64_t>(auth_data.size() - pubkey_off);
  const auto sub = detail::decode_cbor_bytes(auth_data.data() + pubkey_off, auth_data.size() - pubkey_off, cfg);
  std::size_t key_bytes_len = 0U;
  if (sub.status == OFSN_OK && sub.pool.root_idx < sub.pool.nodes.size() &&
      sub.pool.nodes[sub.pool.root_idx].kind == detail::CborKind::Map) {
    key_bytes_len = static_cast<std::size_t>(sub.consumed_bytes);
  } else if (sub.status == OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR && sub.consumed_bytes > 0ULL &&
             sub.pool.root_idx < sub.pool.nodes.size() &&
             sub.pool.nodes[sub.pool.root_idx].kind == detail::CborKind::Map) {
    // 若 authData 尾部还附带 extensions CBOR，则 consumed_bytes 为精确 COSE Key 长度。
    key_bytes_len = static_cast<std::size_t>(sub.consumed_bytes);
  }
  if (key_bytes_len == 0U || pubkey_off + key_bytes_len > auth_data.size()) return false;
  out_hex = detail::encode_hex_lower(auth_data.data() + pubkey_off, key_bytes_len);
  return true;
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
  if (input_len > cfg.max_bytes) return OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto rep = detail::decode_cbor_bytes(input, static_cast<std::size_t>(input_len), cfg);
    if (rep.status != OFSN_OK) {
      inner_st = rep.status;
      return;
    }
    TextStorage json_out;
    if (!detail::serialize_cbor_node_to_json(rep.pool, rep.pool.root_idx, cfg.max_bytes, json_out)) {
      inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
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
  if (json_input_len > detail::kHardMaxBytes) return OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    ByteStorage encoded;
    const ofsn_status_t est = detail::encode_json_to_cbor(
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
    detail::CborDecodeReport rep{};
    if (input_len > cfg.max_bytes) {
      rep.status = OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
      rep.error_code = "CBOR_SIZE_LIMIT_EXCEEDED";
      rep.error_message = "input exceeds maxBytes";
    } else {
      rep = detail::decode_cbor_bytes(input, static_cast<std::size_t>(input_len), cfg);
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

ofsn_status_t extractAttestationEnvelope(
    const std::uint8_t* const cbor_bytes,
    const std::uint64_t cbor_bytes_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (cbor_bytes == nullptr && cbor_bytes_len != 0ULL) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (cbor_bytes_len > detail::kHardMaxBytes) return OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    detail::DecodeConfig cfg{};
    cfg.allow_indefinite = false;
    auto rep = detail::decode_cbor_bytes(cbor_bytes, static_cast<std::size_t>(cbor_bytes_len), cfg);
    if (rep.status != OFSN_OK) {
      inner_st = rep.status;
      return;
    }
    if (rep.pool.root_idx >= rep.pool.nodes.size() ||
        rep.pool.nodes[rep.pool.root_idx].kind != detail::CborKind::Map) {
      inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
      return;
    }

    // 兼容外层 { "attestationObject": <bstr> } 单层信封包装。
    const std::uint32_t wrapped_idx = find_cbor_map_text_key(rep.pool, rep.pool.root_idx, "attestationObject");
    if (wrapped_idx != UINT32_MAX &&
        find_cbor_map_text_key(rep.pool, rep.pool.root_idx, "fmt") == UINT32_MAX) {
      if (rep.pool.nodes[wrapped_idx].kind != detail::CborKind::Bytes) {
        inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
        return;
      }
      const ByteStorage inner_raw = rep.pool.nodes[wrapped_idx].bytes_val;
      rep = detail::decode_cbor_bytes(inner_raw.data(), inner_raw.size(), cfg);
      if (rep.status != OFSN_OK) {
        inner_st = rep.status;
        return;
      }
      if (rep.pool.root_idx >= rep.pool.nodes.size() ||
          rep.pool.nodes[rep.pool.root_idx].kind != detail::CborKind::Map) {
        inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
        return;
      }
    }

    const std::uint32_t root = rep.pool.root_idx;
    const std::uint32_t fmt_idx = find_cbor_map_text_key(rep.pool, root, "fmt");
    const std::uint32_t auth_idx = find_cbor_map_text_key(rep.pool, root, "authData");
    const std::uint32_t stmt_idx = find_cbor_map_text_key(rep.pool, root, "attStmt");
    if (fmt_idx == UINT32_MAX || auth_idx == UINT32_MAX || stmt_idx == UINT32_MAX) {
      inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
      return;
    }
    const auto& fmt_node = rep.pool.nodes[fmt_idx];
    const auto& auth_node = rep.pool.nodes[auth_idx];
    const auto& stmt_node = rep.pool.nodes[stmt_idx];
    if (fmt_node.kind != detail::CborKind::Text || fmt_node.text_val.empty() ||
        auth_node.kind != detail::CborKind::Bytes || auth_node.bytes_val.empty() ||
        stmt_node.kind != detail::CborKind::Map) {
      inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
      return;
    }

    TextStorage format_name = fmt_node.text_val;
    const std::uint32_t top_format_idx = find_cbor_map_text_key(rep.pool, root, "format");
    if (top_format_idx != UINT32_MAX && rep.pool.nodes[top_format_idx].kind == detail::CborKind::Text &&
        !rep.pool.nodes[top_format_idx].text_val.empty()) {
      format_name = rep.pool.nodes[top_format_idx].text_val;
    }

    const TextStorage auth_hex = detail::encode_hex_lower(auth_node.bytes_val.data(), auth_node.bytes_val.size());

    TextStorage att_stmt_json;
    if (!detail::serialize_cbor_node_to_json(rep.pool, stmt_idx, detail::kHardMaxBytes, att_stmt_json)) {
      inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
      return;
    }

    // 提取 attStmt.x5c 证书链 DER 列表（转标准 Base64）。
    CanonicalJsonValue x5c_arr = CanonicalJsonValue::emptyArray();
    const std::uint32_t x5c_idx = find_cbor_map_text_key(rep.pool, stmt_idx, "x5c");
    if (x5c_idx != UINT32_MAX) {
      const auto& x5c_node = rep.pool.nodes[x5c_idx];
      if (x5c_node.kind != detail::CborKind::Array || x5c_node.elements.size() > 32U) {
        inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
        return;
      }
      for (const std::uint32_t cert_idx : x5c_node.elements) {
        const auto& cn = rep.pool.nodes[cert_idx];
        if (cn.kind != detail::CborKind::Bytes || cn.bytes_val.empty()) {
          inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
          return;
        }
        const TextStorage b64 = detail::encode_base64_std(cn.bytes_val.data(), cn.bytes_val.size());
        x5c_arr.pushElement(CanonicalJsonValue::text(b64.data(), b64.size()));
      }
    }

    // 提取 attStmt.sig（可选）。
    CanonicalJsonValue sig_val{};
    const std::uint32_t sig_idx = find_cbor_map_text_key(rep.pool, stmt_idx, "sig");
    if (sig_idx != UINT32_MAX) {
      const auto& sn = rep.pool.nodes[sig_idx];
      if (sn.kind != detail::CborKind::Bytes) {
        inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
        return;
      }
      const TextStorage shex = detail::encode_hex_lower(sn.bytes_val.data(), sn.bytes_val.size());
      sig_val = CanonicalJsonValue::text(shex.data(), shex.size());
    }

    // 提取 attStmt.alg（可选 int32，如 -7 ES256、-257 RS256）。
    CanonicalJsonValue alg_val{};
    const std::uint32_t alg_idx = find_cbor_map_text_key(rep.pool, stmt_idx, "alg");
    if (alg_idx != UINT32_MAX) {
      const auto& an = rep.pool.nodes[alg_idx];
      std::int64_t signed_alg = 0;
      if (an.kind == detail::CborKind::Unsigned &&
          an.uint_val <= static_cast<std::uint64_t>(std::numeric_limits<std::int32_t>::max())) {
        signed_alg = static_cast<std::int64_t>(an.uint_val);
      } else if (an.kind == detail::CborKind::Negative &&
                 an.uint_val <= static_cast<std::uint64_t>(std::numeric_limits<std::int32_t>::max())) {
        signed_alg = -1LL - static_cast<std::int64_t>(an.uint_val);
      } else {
        inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
        return;
      }
      alg_val = CanonicalJsonValue::signedInteger(signed_alg);
    }

    // 提取可选 credentialPublicKeyHex（优先显式字段，其次解析 authData 内嵌 COSE Key）。
    CanonicalJsonValue pubkey_val{};
    std::uint32_t pk_idx = find_cbor_map_text_key(rep.pool, root, "credentialPublicKey");
    if (pk_idx == UINT32_MAX) pk_idx = find_cbor_map_text_key(rep.pool, stmt_idx, "credentialPublicKey");
    if (pk_idx == UINT32_MAX) pk_idx = find_cbor_map_text_key(rep.pool, stmt_idx, "pubArea");
    if (pk_idx != UINT32_MAX) {
      const auto& pkn = rep.pool.nodes[pk_idx];
      if (pkn.kind != detail::CborKind::Bytes) {
        inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE;
        return;
      }
      const TextStorage phex = detail::encode_hex_lower(pkn.bytes_val.data(), pkn.bytes_val.size());
      pubkey_val = CanonicalJsonValue::text(phex.data(), phex.size());
    } else {
      TextStorage auth_pk_hex;
      if (extract_cose_pubkey_from_auth_data(auth_node.bytes_val, auth_pk_hex)) {
        pubkey_val = CanonicalJsonValue::text(auth_pk_hex.data(), auth_pk_hex.size());
      }
    }

    CanonicalJsonValue envelope = CanonicalJsonValue::emptyObject();
    envelope.setMember("alg", std::move(alg_val));
    envelope.setMember("attStmtJson", CanonicalJsonValue::text(att_stmt_json.data(), att_stmt_json.size()));
    envelope.setMember("authDataHex", CanonicalJsonValue::text(auth_hex.data(), auth_hex.size()));
    envelope.setMember("credentialPublicKeyHex", std::move(pubkey_val));
    envelope.setMember("fmt", CanonicalJsonValue::text(fmt_node.text_val.data(), fmt_node.text_val.size()));
    envelope.setMember("format", CanonicalJsonValue::text(format_name.data(), format_name.size()));
    envelope.setMember("signatureHex", std::move(sig_val));
    envelope.setMember("x5cDerBase64List", std::move(x5c_arr));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(
            envelope, encoded, JsonBudget{detail::kHardMaxBytes + 4096ULL, detail::kHardMaxBytes + 4096ULL, 16U, 4096U})) {
      inner_st = OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

}  // namespace ofsl::format_cbor

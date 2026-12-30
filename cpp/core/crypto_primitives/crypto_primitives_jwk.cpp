// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 扩展核心实现（part 3）：JWK (RFC 7517/7518/8037) 编解码。

#include "crypto_primitives_internal.h"
#include "crypto_primitives.hpp"

#include "ofsn_exception_status.h"
#include "../ofstd/ofstd_utf8.h"

#include <botan/asn1_obj.h>
#include <botan/base64.h>
#include <botan/bigint.h>
#include <botan/data_src.h>
#include <botan/ec_group.h>
#include <botan/ecdsa.h>
#include <botan/ed25519.h>
#include <botan/pkcs8.h>
#include <botan/rsa.h>
#include <botan/x25519.h>
#include <botan/x509_key.h>

#include <cstring>

namespace ofsl::crypto_primitives {
namespace {

const char* jwkCurveFromBotanName(const ofsl::ofstd::TextStorage& name, std::size_t& outCoordLen) {
  if (name == "secp256r1") { outCoordLen = 32U; return "P-256"; }
  if (name == "secp384r1") { outCoordLen = 48U; return "P-384"; }
  if (name == "secp521r1") { outCoordLen = 66U; return "P-521"; }
  if (name == "secp256k1") { outCoordLen = 32U; return "secp256k1"; }
  return nullptr;
}

const char* botanCurveFromJwkName(const ofsl::ofstd::TextStorage& crv, std::size_t& outCoordLen) {
  if (crv == "P-256") { outCoordLen = 32U; return "secp256r1"; }
  if (crv == "P-384") { outCoordLen = 48U; return "secp384r1"; }
  if (crv == "P-521") { outCoordLen = 66U; return "secp521r1"; }
  if (crv == "secp256k1") { outCoordLen = 32U; return "secp256k1"; }
  return nullptr;
}

ofsl::ofstd::TextStorage b64UrlEncodeBytes(const std::uint8_t* data, std::size_t len) {
  return ofsl::crypto::primitives::b64UrlEncodeBytes(data, len);
}

bool b64UrlDecodeBytes(const ofsl::ofstd::TextStorage& input, Botan::secure_vector<std::uint8_t>& out) {
  return ofsl::crypto::primitives::b64UrlDecodeBytesStrict(input.data(), input.size(), false, out);
}

void appendJsonField(ofsl::ofstd::TextStorage& json, const char* key, const char* value, bool& first) {
  if (!first) json.push_back(',');
  first = false;
  json.push_back('"');
  json += key;
  json += "\":\"";
  json += value;
  json.push_back('"');
}

void appendJsonField(ofsl::ofstd::TextStorage& json, const char* key, const ofsl::ofstd::TextStorage& value, bool& first) {
  appendJsonField(json, key, value.c_str(), first);
}

struct JwkFieldEntry {
  ofsl::ofstd::TextStorage key;
  ofsl::ofstd::TextStorage value;
};

constexpr std::size_t kMaxJwkNestingDepth = 8U;

bool isHexDigit(unsigned char ch) {
  return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

bool isJsonWs(unsigned char ch) {
  return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n';
}

bool isCoreJwkFieldName(const ofsl::ofstd::TextStorage& key) {
  return key == "kty" || key == "crv" || key == "n" || key == "e" || key == "d"
      || key == "p" || key == "q" || key == "dp" || key == "dq" || key == "qi"
      || key == "x" || key == "y";
}

bool parseJwkJsonString(const std::uint8_t* data, std::size_t len, std::size_t& pos,
                        ofsl::ofstd::TextStorage& out) {
  if (pos >= len || data[pos] != '"') return false;
  ++pos;
  out.clear();
  while (pos < len) {
    const unsigned char byte = data[pos++];
    if (byte == '"') return true;
    if (byte < 0x20U) return false;
    if (byte != '\\') {
      out.push_back(static_cast<char>(byte));
      continue;
    }
    if (pos >= len) return false;
    const char esc = static_cast<char>(data[pos++]);
    if (esc == '"' || esc == '\\' || esc == '/') out.push_back(esc);
    else return false;
  }
  return false;
}

bool skipSafeJsonString(const std::uint8_t* data, std::size_t len, std::size_t& pos) {
  if (pos >= len || data[pos] != '"') return false;
  ++pos;
  while (pos < len) {
    const unsigned char byte = data[pos++];
    if (byte == '"') return true;
    if (byte < 0x20U) return false;
    if (byte != '\\') continue;
    if (pos >= len) return false;
    const char esc = static_cast<char>(data[pos++]);
    if (esc == '"' || esc == '\\' || esc == '/' || esc == 'b' || esc == 'f'
        || esc == 'n' || esc == 'r' || esc == 't') {
      continue;
    }
    if (esc == 'u') {
      if (len - pos < 4U) return false;
      for (std::size_t i = 0U; i < 4U; ++i) {
        if (!isHexDigit(data[pos++])) return false;
      }
      continue;
    }
    return false;
  }
  return false;
}

bool skipSafeJsonValue(const std::uint8_t* data, std::size_t len, std::size_t& pos, std::size_t depth) {
  if (depth > kMaxJwkNestingDepth || pos >= len) return false;
  const unsigned char ch = data[pos];
  if (ch == '"') return skipSafeJsonString(data, len, pos);
  if (ch == 't') {
    if (len - pos < 4U || std::memcmp(data + pos, "true", 4U) != 0) return false;
    pos += 4U;
    return true;
  }
  if (ch == 'f') {
    if (len - pos < 5U || std::memcmp(data + pos, "false", 5U) != 0) return false;
    pos += 5U;
    return true;
  }
  if (ch == 'n') {
    if (len - pos < 4U || std::memcmp(data + pos, "null", 4U) != 0) return false;
    pos += 4U;
    return true;
  }
  if (ch == '-' || (ch >= '0' && ch <= '9')) {
    if (data[pos] == '-') {
      ++pos;
      if (pos >= len) return false;
    }
    if (data[pos] == '0') {
      ++pos;
    } else if (data[pos] >= '1' && data[pos] <= '9') {
      while (pos < len && data[pos] >= '0' && data[pos] <= '9') ++pos;
    } else {
      return false;
    }
    if (pos < len && data[pos] == '.') {
      ++pos;
      if (pos >= len || data[pos] < '0' || data[pos] > '9') return false;
      while (pos < len && data[pos] >= '0' && data[pos] <= '9') ++pos;
    }
    if (pos < len && (data[pos] == 'e' || data[pos] == 'E')) {
      ++pos;
      if (pos < len && (data[pos] == '+' || data[pos] == '-')) ++pos;
      if (pos >= len || data[pos] < '0' || data[pos] > '9') return false;
      while (pos < len && data[pos] >= '0' && data[pos] <= '9') ++pos;
    }
    return true;
  }
  const auto skipWs = [&]() {
    while (pos < len && isJsonWs(data[pos])) ++pos;
  };
  if (ch == '[') {
    ++pos;
    skipWs();
    if (pos < len && data[pos] == ']') {
      ++pos;
      return true;
    }
    std::size_t elemCount = 0U;
    while (true) {
      skipWs();
      if (++elemCount > 64U || !skipSafeJsonValue(data, len, pos, depth + 1U)) return false;
      skipWs();
      if (pos >= len) return false;
      if (data[pos] == ']') {
        ++pos;
        return true;
      }
      if (data[pos] != ',') return false;
      ++pos;
    }
  }
  if (ch == '{') {
    ++pos;
    skipWs();
    if (pos < len && data[pos] == '}') {
      ++pos;
      return true;
    }
    std::size_t memberCount = 0U;
    while (true) {
      skipWs();
      if (++memberCount > 32U || !skipSafeJsonString(data, len, pos)) return false;
      skipWs();
      if (pos >= len || data[pos] != ':') return false;
      ++pos;
      skipWs();
      if (!skipSafeJsonValue(data, len, pos, depth + 1U)) return false;
      skipWs();
      if (pos >= len) return false;
      if (data[pos] == '}') {
        ++pos;
        return true;
      }
      if (data[pos] != ',') return false;
      ++pos;
    }
  }
  return false;
}

bool parseFlatJwkObject(const std::uint8_t* data, std::size_t len,
                        ofsl::ofstd::ValueStorage<JwkFieldEntry>& fields) {
  if (data == nullptr || len == 0U || len > webcrypto::kMaxPayloadBytes) return false;
  for (std::size_t i = 0U; i < len; ++i) {
    if (data[i] == 0U) return false;
  }
  std::size_t pos = 0U;
  const auto skipWs = [&]() {
    while (pos < len && isJsonWs(data[pos])) ++pos;
  };
  skipWs();
  if (pos >= len || data[pos] != '{') return false;
  ++pos;
  skipWs();
  if (pos < len && data[pos] == '}') return false;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> seenKeys;
  while (true) {
    skipWs();
    ofsl::ofstd::TextStorage key;
    if (!parseJwkJsonString(data, len, pos, key) || key.empty()) return false;
    for (const auto& existingKey : seenKeys) {
      if (existingKey == key) return false;
    }
    seenKeys.push_back(key);
    if (seenKeys.size() > 32U) return false;
    skipWs();
    if (pos >= len || data[pos] != ':') return false;
    ++pos;
    skipWs();
    if (pos >= len) return false;
    if (data[pos] == '"') {
      ofsl::ofstd::TextStorage val;
      if (!parseJwkJsonString(data, len, pos, val)) return false;
      fields.push_back(JwkFieldEntry{key, val});
    } else {
      if (isCoreJwkFieldName(key) || !skipSafeJsonValue(data, len, pos, 1U)) return false;
    }
    skipWs();
    if (pos >= len) return false;
    if (data[pos] == '}') {
      ++pos;
      break;
    }
    if (data[pos] != ',') return false;
    ++pos;
  }
  skipWs();
  return pos == len;
}

const ofsl::ofstd::TextStorage* findJwkField(const ofsl::ofstd::ValueStorage<JwkFieldEntry>& fields,
                                             const char* key) {
  for (const auto& entry : fields) {
    if (entry.key == key) return &entry.value;
  }
  return nullptr;
}

bool encodePublicKeyToJwk(const Botan::Public_Key& key, ofsl::ofstd::TextStorage& outJson) {
  const ofsl::ofstd::TextStorage algo(key.algo_name());
  outJson = "{";
  bool first = true;
  if (algo == "RSA") {
    const auto* rsa = dynamic_cast<const Botan::RSA_PublicKey*>(&key);
    if (rsa == nullptr) return false;
    const auto nBytes = rsa->get_n().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto eBytes = rsa->get_e().serialize<Botan::secure_vector<std::uint8_t>>();
    appendJsonField(outJson, "e", b64UrlEncodeBytes(eBytes.data(), eBytes.size()), first);
    appendJsonField(outJson, "kty", "RSA", first);
    appendJsonField(outJson, "n", b64UrlEncodeBytes(nBytes.data(), nBytes.size()), first);
  } else if (algo == "ECDSA" || algo == "ECDH") {
    const auto* ec = dynamic_cast<const Botan::EC_PublicKey*>(&key);
    if (ec == nullptr) return false;
    std::size_t coordLen = 0U;
    const char* crv = jwkCurveFromBotanName(
        ofsl::ofstd::TextStorage(ec->domain().get_curve_oid().human_name_or_empty()), coordLen);
    if (crv == nullptr) return false;
    const auto xBytes = ec->_public_ec_point().x_bytes();
    const auto yBytes = ec->_public_ec_point().y_bytes();
    appendJsonField(outJson, "crv", crv, first);
    appendJsonField(outJson, "kty", "EC", first);
    appendJsonField(outJson, "x", b64UrlEncodeBytes(xBytes.data(), xBytes.size()), first);
    appendJsonField(outJson, "y", b64UrlEncodeBytes(yBytes.data(), yBytes.size()), first);
  } else if (algo == "Ed25519" || algo == "X25519") {
    const auto pub = key.raw_public_key_bits();
    if (pub.size() != 32U) return false;
    appendJsonField(outJson, "crv", algo, first);
    appendJsonField(outJson, "kty", "OKP", first);
    appendJsonField(outJson, "x", b64UrlEncodeBytes(pub.data(), pub.size()), first);
  } else {
    return false;
  }
  outJson.push_back('}');
  return true;
}

bool encodePrivateKeyToJwk(const Botan::Private_Key& key, ofsl::ofstd::TextStorage& outJson) {
  const ofsl::ofstd::TextStorage algo(key.algo_name());
  outJson = "{";
  bool first = true;
  if (algo == "RSA") {
    const auto* rsa = dynamic_cast<const Botan::RSA_PrivateKey*>(&key);
    if (rsa == nullptr) return false;
    const auto d = rsa->get_d().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto dp = rsa->get_d1().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto dq = rsa->get_d2().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto e = rsa->get_e().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto n = rsa->get_n().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto p = rsa->get_p().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto q = rsa->get_q().serialize<Botan::secure_vector<std::uint8_t>>();
    const auto qi = rsa->get_c().serialize<Botan::secure_vector<std::uint8_t>>();
    appendJsonField(outJson, "d", b64UrlEncodeBytes(d.data(), d.size()), first);
    appendJsonField(outJson, "dp", b64UrlEncodeBytes(dp.data(), dp.size()), first);
    appendJsonField(outJson, "dq", b64UrlEncodeBytes(dq.data(), dq.size()), first);
    appendJsonField(outJson, "e", b64UrlEncodeBytes(e.data(), e.size()), first);
    appendJsonField(outJson, "kty", "RSA", first);
    appendJsonField(outJson, "n", b64UrlEncodeBytes(n.data(), n.size()), first);
    appendJsonField(outJson, "p", b64UrlEncodeBytes(p.data(), p.size()), first);
    appendJsonField(outJson, "q", b64UrlEncodeBytes(q.data(), q.size()), first);
    appendJsonField(outJson, "qi", b64UrlEncodeBytes(qi.data(), qi.size()), first);
  } else if (algo == "ECDSA" || algo == "ECDH") {
    const auto* ec = dynamic_cast<const Botan::EC_PrivateKey*>(&key);
    if (ec == nullptr) return false;
    std::size_t coordLen = 0U;
    const char* crv = jwkCurveFromBotanName(
        ofsl::ofstd::TextStorage(ec->domain().get_curve_oid().human_name_or_empty()), coordLen);
    if (crv == nullptr) return false;
    const auto d = ec->raw_private_key_bits();
    const auto x = ec->_public_ec_point().x_bytes();
    const auto y = ec->_public_ec_point().y_bytes();
    appendJsonField(outJson, "crv", crv, first);
    appendJsonField(outJson, "d", b64UrlEncodeBytes(d.data(), d.size()), first);
    appendJsonField(outJson, "kty", "EC", first);
    appendJsonField(outJson, "x", b64UrlEncodeBytes(x.data(), x.size()), first);
    appendJsonField(outJson, "y", b64UrlEncodeBytes(y.data(), y.size()), first);
  } else if (algo == "Ed25519" || algo == "X25519") {
    const auto pub = key.raw_public_key_bits();
    const auto priv = key.raw_private_key_bits();
    if (pub.size() != 32U || priv.size() < 32U) return false;
    appendJsonField(outJson, "crv", algo, first);
    appendJsonField(outJson, "d", b64UrlEncodeBytes(priv.data(), 32U), first);
    appendJsonField(outJson, "kty", "OKP", first);
    appendJsonField(outJson, "x", b64UrlEncodeBytes(pub.data(), pub.size()), first);
  } else {
    return false;
  }
  outJson.push_back('}');
  return true;
}

}  // namespace

ofsn_status_t jwkEncode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                        std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  if (payload_len > webcrypto::kMaxPayloadBytes) return OFSN_ERR_INVALID_ARG;
  if (payload_len == 0U) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto size = static_cast<std::size_t>(payload_len);
    Botan::secure_vector<std::uint8_t> pemDer;
    const std::uint8_t* der = payload;
    std::size_t derLen = size;
    bool hasPemLabel = false;
    bool pemIsPrivate = false;

    std::size_t ws = 0U;
    while (ws < size && (payload[ws] == ' ' || payload[ws] == '\t' || payload[ws] == '\r' || payload[ws] == '\n')) ++ws;
    if (size - ws >= 11U && std::memcmp(payload + ws, "-----BEGIN ", 11U) == 0) {
      ofsl::ofstd::TextStorage label;
      if (!webcrypto::parsePemBlockStrict(payload, size, label, pemDer)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      if (label == "PUBLIC KEY") pemIsPrivate = false;
      else if (label == "PRIVATE KEY") pemIsPrivate = true;
      else {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      hasPemLabel = true;
      der = pemDer.data();
      derLen = pemDer.size();
    }

    bool isPrivate = false;
    if (!webcrypto::decodeSpkiOrPkcs8Kind(der, derLen, isPrivate) || (hasPemLabel && isPrivate != pemIsPrivate)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }

    ofsl::ofstd::TextStorage jwkJson;
    if (!isPrivate) {
      if (!webcrypto::validateSpkiDer(der, derLen)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::DataSource_Memory pubDs(der, derLen);
      const auto pub = Botan::X509::load_key(pubDs);
      if (!pub || !encodePublicKeyToJwk(*pub, jwkJson)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
    } else {
      if (!webcrypto::validatePkcs8PrivateInfoDer(der, derLen)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::DataSource_Memory privDs(der, derLen);
      const auto priv = Botan::PKCS8::load_key(privDs);
      if (!priv || !encodePrivateKeyToJwk(*priv, jwkJson)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
    }
    innerStatus = webcrypto::writeTwoPhaseBytes(
        reinterpret_cast<const std::uint8_t*>(jwkJson.data()), jwkJson.size(), out_buf, out_cap, out_len);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t jwkDecode(const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payload_len,
                        std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept {
  const auto argStatus = webcrypto::validateCarrierArgs(payload, payload_len, out_buf, out_cap, out_len);
  if (argStatus != OFSN_OK) return argStatus;
  if (payload_len > webcrypto::kMaxPayloadBytes) return OFSN_ERR_INVALID_ARG;
  if (payload_len == 0U) return OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    const auto size = static_cast<std::size_t>(payload_len);
    ofsl::ofstd::ValueStorage<std::uint8_t> utf8Check(payload, payload + size);
    ofsl::ofstd::validateUtf8(utf8Check, true);

    ofsl::ofstd::ValueStorage<JwkFieldEntry> fields;
    if (!parseFlatJwkObject(payload, size, fields)) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }
    const auto* kty = findJwkField(fields, "kty");
    if (kty == nullptr) {
      innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
      return;
    }

    if (*kty == "RSA") {
      const auto* nStr = findJwkField(fields, "n");
      const auto* eStr = findJwkField(fields, "e");
      if (nStr == nullptr || eStr == nullptr) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::secure_vector<std::uint8_t> nBytes, eBytes;
      if (!b64UrlDecodeBytes(*nStr, nBytes) || !b64UrlDecodeBytes(*eStr, eBytes)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      const Botan::BigInt n = Botan::BigInt::from_bytes(nBytes);
      const Botan::BigInt e = Botan::BigInt::from_bytes(eBytes);
      if (n.is_negative() || n.is_even() || n.bits() < 5U || e < Botan::BigInt::from_u64(3U) || e.is_even()) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      const auto* dStr = findJwkField(fields, "d");
      if (dStr == nullptr) {
        if (findJwkField(fields, "p") != nullptr || findJwkField(fields, "q") != nullptr
            || findJwkField(fields, "dp") != nullptr || findJwkField(fields, "dq") != nullptr
            || findJwkField(fields, "qi") != nullptr) {
          innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
          return;
        }
        Botan::RSA_PublicKey pub(n, e);
        const auto der = Botan::X509::BER_encode(pub);
        innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
        return;
      }
      const auto* pStr = findJwkField(fields, "p");
      const auto* qStr = findJwkField(fields, "q");
      const auto* dpStr = findJwkField(fields, "dp");
      const auto* dqStr = findJwkField(fields, "dq");
      const auto* qiStr = findJwkField(fields, "qi");
      if (pStr == nullptr || qStr == nullptr || dpStr == nullptr || dqStr == nullptr || qiStr == nullptr) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::secure_vector<std::uint8_t> dB, pB, qB, dpB, dqB, qiB;
      if (!b64UrlDecodeBytes(*dStr, dB) || !b64UrlDecodeBytes(*pStr, pB) || !b64UrlDecodeBytes(*qStr, qB)
          || !b64UrlDecodeBytes(*dpStr, dpB) || !b64UrlDecodeBytes(*dqStr, dqB) || !b64UrlDecodeBytes(*qiStr, qiB)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      const Botan::BigInt d = Botan::BigInt::from_bytes(dB);
      const Botan::BigInt p = Botan::BigInt::from_bytes(pB);
      const Botan::BigInt q = Botan::BigInt::from_bytes(qB);
      const Botan::BigInt dp = Botan::BigInt::from_bytes(dpB);
      const Botan::BigInt dq = Botan::BigInt::from_bytes(dqB);
      const Botan::BigInt qi = Botan::BigInt::from_bytes(qiB);
      if (!webcrypto::validateRsaPrivateParams(n, e, d, p, q, dp, dq, qi)) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::RSA_PrivateKey priv(p, q, e, d, n);
      const auto der = Botan::PKCS8::BER_encode(priv);
      innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
      return;
    }

    if (*kty == "EC") {
      const auto* crvStr = findJwkField(fields, "crv");
      const auto* xStr = findJwkField(fields, "x");
      const auto* yStr = findJwkField(fields, "y");
      if (crvStr == nullptr || xStr == nullptr || yStr == nullptr) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      std::size_t coordLen = 0U;
      const char* botanCurve = botanCurveFromJwkName(*crvStr, coordLen);
      if (botanCurve == nullptr) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::secure_vector<std::uint8_t> xB, yB;
      if (!b64UrlDecodeBytes(*xStr, xB) || !b64UrlDecodeBytes(*yStr, yB)
          || xB.size() != coordLen || yB.size() != coordLen) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      const auto group = Botan::EC_Group::from_name(botanCurve);
      const auto pt = Botan::EC_AffinePoint::from_bigint_xy(
          group, Botan::BigInt::from_bytes(xB), Botan::BigInt::from_bytes(yB));
      if (!pt.has_value()) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      const auto* dStr = findJwkField(fields, "d");
      if (dStr == nullptr) {
        Botan::ECDSA_PublicKey pub(group, *pt);
        const auto der = Botan::X509::BER_encode(pub);
        innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
        return;
      }
      Botan::secure_vector<std::uint8_t> dB;
      if (!b64UrlDecodeBytes(*dStr, dB) || dB.size() != coordLen) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      bool allZero = true;
      for (const auto byte : dB) {
        if (byte != 0U) allZero = false;
      }
      const auto scalar = Botan::EC_Scalar::deserialize(group, dB);
      if (allZero || !scalar.has_value()) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::ECDSA_PrivateKey priv(group, *scalar);
      if (priv._public_ec_point() != *pt) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      const auto der = Botan::PKCS8::BER_encode(priv);
      innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
      return;
    }

    if (*kty == "OKP") {
      const auto* crvStr = findJwkField(fields, "crv");
      const auto* xStr = findJwkField(fields, "x");
      if (crvStr == nullptr || xStr == nullptr || (*crvStr != "Ed25519" && *crvStr != "X25519")) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      Botan::secure_vector<std::uint8_t> xB;
      if (!b64UrlDecodeBytes(*xStr, xB) || xB.size() != 32U) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      const auto* dStr = findJwkField(fields, "d");
      if (dStr == nullptr) {
        if (*crvStr == "Ed25519") {
          Botan::Ed25519_PublicKey pub(xB.data(), xB.size());
          const auto der = Botan::X509::BER_encode(pub);
          innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
        } else {
          Botan::X25519_PublicKey pub(xB);
          const auto der = Botan::X509::BER_encode(pub);
          innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
        }
        return;
      }
      Botan::secure_vector<std::uint8_t> dB;
      if (!b64UrlDecodeBytes(*dStr, dB) || dB.size() != 32U) {
        innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
        return;
      }
      if (*crvStr == "Ed25519") {
        Botan::Ed25519_PrivateKey priv(dB);
        const auto pubBits = priv.raw_public_key_bits();
        if (pubBits.size() != 32U || std::memcmp(pubBits.data(), xB.data(), 32U) != 0) {
          innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
          return;
        }
        const auto der = Botan::PKCS8::BER_encode(priv);
        innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
      } else {
        Botan::X25519_PrivateKey priv(dB);
        const auto pubBits = priv.raw_public_key_bits();
        if (pubBits.size() != 32U || std::memcmp(pubBits.data(), xB.data(), 32U) != 0) {
          innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
          return;
        }
        const auto der = Botan::PKCS8::BER_encode(priv);
        innerStatus = webcrypto::writeTwoPhaseBytes(der.data(), der.size(), out_buf, out_cap, out_len);
      }
      return;
    }

    innerStatus = OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY;
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::crypto_primitives

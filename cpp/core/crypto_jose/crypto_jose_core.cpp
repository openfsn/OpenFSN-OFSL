// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// crypto_jose 核心实现（RFC 7515 / RFC 7519）：
// - 永久拒绝 alg="none"（任意大小写）及 header 中 jku/x5u/jwk/x5c 远程/内联密钥注入；
// - 强制显式非空算法白名单与严格算法-密钥类型绑定（严防公钥当 HMAC 密钥混淆攻击）；
// - ECDSA 严格采用 IEEE P1363 定长 R||S（ES256 64B / ES384 96B）；
// - 常时间 MAC 比对、严格无递归 JSON 解析与全路径密钥安全清零。

#include "crypto_jose_core.h"

#include "../crypto_primitives/crypto_primitives.hpp"
#include "../json/collections_json.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_random.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <botan/chacha_rng.h>
#include <botan/data_src.h>
#include <botan/ec_group.h>
#include <botan/ecdsa.h>
#include <botan/ed25519.h>
#include <botan/mac.h>
#include <botan/mem_ops.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/rsa.h>
#include <botan/secmem.h>
#include <botan/x509_key.h>

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <utility>

namespace ofsl::crypto_jose {

ofsn_status_t generatedCanonicalDecodeJwsVerifyCompactAllowedAlgorithms(
    const std::uint8_t*, std::uint64_t,
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>*) noexcept;
ofsn_status_t generatedCanonicalEncodeJwsVerifyResult(
    const JwsVerifyResult&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;
ofsn_status_t generatedCanonicalDecodeJwtVerifyOptions(
    const std::uint8_t*, std::uint64_t, JwtVerifyOptions*) noexcept;
ofsn_status_t generatedCanonicalEncodeJwtVerifyResult(
    const JwtVerifyResult&,
    std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace {

constexpr std::uint64_t kMaxTokenBytes = 1024ULL * 1024ULL;
constexpr std::uint64_t kMaxKeyMaterialBytes = 64ULL * 1024ULL;
constexpr std::uint32_t kMaxJsonDepth = 64U;
constexpr std::uint64_t kMaxJsonNodes = 4096ULL;
constexpr std::size_t kMinRsaBits = 2048U;

enum class JoseAlgId : std::uint8_t {
  Invalid = 0,
  HS256, HS384, HS512,
  RS256, RS384, RS512,
  PS256, PS384, PS512,
  ES256, ES384,
  EdDSA,
};

struct AlgInfo final {
  JoseAlgId id = JoseAlgId::Invalid;
  const char* name = nullptr;
  bool isHmac = false;
  bool isRsa = false;
  bool isEcdsa = false;
  bool isEd25519 = false;
  const char* botanSpec = nullptr;
  const char* requiredCurve = nullptr;
  std::size_t exactSigBytes = 0U;  // 0 表示 RSA 依模长而定。
};

bool resolveAlgInfo(const char* alg, std::size_t len, AlgInfo& out) noexcept {
  out = AlgInfo{};
  if (alg == nullptr || len == 0U || len > 16U) return false;
  const auto eq = [&](const char* lit) noexcept {
    const std::size_t n = std::strlen(lit);
    return len == n && std::memcmp(alg, lit, n) == 0;
  };
  if (eq("HS256")) { out = {JoseAlgId::HS256, "HS256", true, false, false, false, "HMAC(SHA-256)", nullptr, 32U}; return true; }
  if (eq("HS384")) { out = {JoseAlgId::HS384, "HS384", true, false, false, false, "HMAC(SHA-384)", nullptr, 48U}; return true; }
  if (eq("HS512")) { out = {JoseAlgId::HS512, "HS512", true, false, false, false, "HMAC(SHA-512)", nullptr, 64U}; return true; }
  if (eq("RS256")) { out = {JoseAlgId::RS256, "RS256", false, true, false, false, "PKCS1v15(SHA-256)", nullptr, 0U}; return true; }
  if (eq("RS384")) { out = {JoseAlgId::RS384, "RS384", false, true, false, false, "PKCS1v15(SHA-384)", nullptr, 0U}; return true; }
  if (eq("RS512")) { out = {JoseAlgId::RS512, "RS512", false, true, false, false, "PKCS1v15(SHA-512)", nullptr, 0U}; return true; }
  if (eq("PS256")) { out = {JoseAlgId::PS256, "PS256", false, true, false, false, "PSS(SHA-256,MGF1,32)", nullptr, 0U}; return true; }
  if (eq("PS384")) { out = {JoseAlgId::PS384, "PS384", false, true, false, false, "PSS(SHA-384,MGF1,48)", nullptr, 0U}; return true; }
  if (eq("PS512")) { out = {JoseAlgId::PS512, "PS512", false, true, false, false, "PSS(SHA-512,MGF1,64)", nullptr, 0U}; return true; }
  if (eq("ES256")) { out = {JoseAlgId::ES256, "ES256", false, false, true, false, "SHA-256", "secp256r1", 64U}; return true; }
  if (eq("ES384")) { out = {JoseAlgId::ES384, "ES384", false, false, true, false, "SHA-384", "secp384r1", 96U}; return true; }
  if (eq("EdDSA")) { out = {JoseAlgId::EdDSA, "EdDSA", false, false, false, true, "Pure", nullptr, 64U}; return true; }
  return false;
}

struct SecureVecGuard final {
  Botan::secure_vector<std::uint8_t>& buf;
  explicit SecureVecGuard(Botan::secure_vector<std::uint8_t>& b) noexcept : buf(b) {}
  SecureVecGuard(const SecureVecGuard&) = delete;
  SecureVecGuard& operator=(const SecureVecGuard&) = delete;
  ~SecureVecGuard() noexcept {
    if (!buf.empty()) {
      Botan::secure_scrub_memory(buf.data(), buf.size());
      ofsl::runtime::l0::secure_zero(buf.data(), buf.size());
      buf.clear();
    }
  }
};

struct ChaChaRngGuard final {
  Botan::ChaCha_RNG& rng;
  explicit ChaChaRngGuard(Botan::ChaCha_RNG& r) noexcept : rng(r) {}
  ChaChaRngGuard(const ChaChaRngGuard&) = delete;
  ChaChaRngGuard& operator=(const ChaChaRngGuard&) = delete;
  ~ChaChaRngGuard() noexcept { rng.clear(); }
};

bool hasForbiddenHeaderFields(const ofsl::ofstd::CanonicalJsonValue& headerObj) noexcept {
  if (headerObj.findMember("jku") != nullptr
      || headerObj.findMember("x5u") != nullptr
      || headerObj.findMember("jwk") != nullptr
      || headerObj.findMember("x5c") != nullptr
      || headerObj.findMember("crit") != nullptr) {
    return true;
  }
  // 显式拒绝 RFC 7797 未编码载荷（b64=false 或非布尔值），防止绕过标准 Base64URL 签名边界。
  if (const auto* b64 = headerObj.findMember("b64"); b64 != nullptr) {
    if (b64->kind != ofsl::ofstd::CanonicalJsonValue::Kind::boolean || !b64->booleanValue) {
      return true;
    }
  }
  return false;
}

bool containsPemHeader(const std::uint8_t* data, std::size_t len) noexcept {
  static constexpr char kMarker[] = "-----BEGIN ";
  constexpr std::size_t kMarkerLen = sizeof(kMarker) - 1U;
  if (data == nullptr || len < kMarkerLen) return false;
  for (std::size_t i = 0U; i + kMarkerLen <= len; ++i) {
    if (std::memcmp(data + i, kMarker, kMarkerLen) == 0) return true;
  }
  return false;
}

// 严防密钥混淆攻击：绝不允许 PEM/DER 公钥或私钥被误当作 HMAC 对称密钥。
bool isHmacKeySafe(const std::uint8_t* key, std::size_t keyLen) noexcept {
  if (key == nullptr || keyLen == 0U || keyLen > 4096U) return false;
  if (containsPemHeader(key, keyLen)) return false;
  bool parsedAsAsymmetric = false;
  static_cast<void>(ofsl::runtime::invokeWithExceptionStatus([&] {
    Botan::DataSource_Memory ds(key, keyLen);
    const auto pub = Botan::X509::load_key(ds);
    if (pub) parsedAsAsymmetric = true;
  }));
  if (parsedAsAsymmetric) return false;
  static_cast<void>(ofsl::runtime::invokeWithExceptionStatus([&] {
    Botan::DataSource_Memory ds(key, keyLen);
    const auto priv = Botan::PKCS8::load_key(ds);
    if (priv) parsedAsAsymmetric = true;
  }));
  return !parsedAsAsymmetric;
}

bool checkPrivateKeyBinding(const Botan::Private_Key& key, const AlgInfo& info) noexcept {
  const ofsl::ofstd::TextStorage algo(key.algo_name());
  if (info.isRsa) {
    const auto* rsa = dynamic_cast<const Botan::RSA_PrivateKey*>(&key);
    return algo == "RSA" && rsa != nullptr && rsa->get_n().bits() >= kMinRsaBits;
  }
  if (info.isEcdsa) {
    const auto* ec = dynamic_cast<const Botan::EC_PrivateKey*>(&key);
    if (ec == nullptr || (algo != "ECDSA" && algo != "ECDH")) return false;
    const ofsl::ofstd::TextStorage curve(ec->domain().get_curve_oid().human_name_or_empty());
    return info.requiredCurve != nullptr && curve == info.requiredCurve;
  }
  if (info.isEd25519) {
    return algo == "Ed25519" && dynamic_cast<const Botan::Ed25519_PrivateKey*>(&key) != nullptr;
  }
  return false;
}

bool checkPublicKeyBinding(const Botan::Public_Key& key, const AlgInfo& info) noexcept {
  const ofsl::ofstd::TextStorage algo(key.algo_name());
  if (info.isRsa) {
    const auto* rsa = dynamic_cast<const Botan::RSA_PublicKey*>(&key);
    return algo == "RSA" && rsa != nullptr && rsa->get_n().bits() >= kMinRsaBits;
  }
  if (info.isEcdsa) {
    const auto* ec = dynamic_cast<const Botan::EC_PublicKey*>(&key);
    if (ec == nullptr || (algo != "ECDSA" && algo != "ECDH")) return false;
    const ofsl::ofstd::TextStorage curve(ec->domain().get_curve_oid().human_name_or_empty());
    return info.requiredCurve != nullptr && curve == info.requiredCurve;
  }
  if (info.isEd25519) {
    return algo == "Ed25519" && dynamic_cast<const Botan::Ed25519_PublicKey*>(&key) != nullptr;
  }
  return false;
}

bool splitCompactJws(
    const char* text, std::size_t len,
    const char*& p0, std::size_t& l0,
    const char*& p1, std::size_t& l1,
    const char*& p2, std::size_t& l2) noexcept {
  if (text == nullptr || len == 0U || len > kMaxTokenBytes) return false;
  std::size_t dot1 = len;
  std::size_t dot2 = len;
  for (std::size_t i = 0U; i < len; ++i) {
    if (text[i] == '.') {
      if (dot1 == len) dot1 = i;
      else if (dot2 == len) dot2 = i;
      else return false;  // 禁止超过 2 个分隔点。
    }
  }
  if (dot1 == len || dot2 == len) return false;
  p0 = text;
  l0 = dot1;
  p1 = text + dot1 + 1U;
  l1 = dot2 - dot1 - 1U;
  p2 = text + dot2 + 1U;
  l2 = len - dot2 - 1U;
  return l0 > 0U && l2 > 0U;
}

ofsn_status_t validateAllowedAlgorithmsList(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& allowed) noexcept {
  if (allowed.empty()) return OFSN_CRYPTO_JOSE_ERR_ALGORITHM_NOT_ALLOWED;
  for (const auto& item : allowed) {
    AlgInfo info{};
    if (!resolveAlgInfo(item.data(), item.size(), info)) {
      return OFSN_CRYPTO_JOSE_ERR_ALGORITHM_NOT_ALLOWED;
    }
  }
  return OFSN_OK;
}

bool isAlgorithmInWhitelist(
    const ofsl::ofstd::TextStorage& alg,
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& allowed) noexcept {
  for (const auto& item : allowed) {
    if (item == alg) return true;
  }
  return false;
}

// 公共 JWS 验签核心（供 jwsVerifyCompact 与 jwtVerifyCompact 唯一复用）。
ofsn_status_t verifyJwsInternal(
    const char* compactJws, std::uint64_t compactJwsLength,
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& allowedAlgs,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    JwsVerifyResult& outResult,
    Botan::secure_vector<std::uint8_t>& outPayloadBytes) {
  outResult = JwsVerifyResult{};
  outPayloadBytes.clear();

  const ofsn_status_t allowSt = validateAllowedAlgorithmsList(allowedAlgs);
  if (allowSt != OFSN_OK) return allowSt;
  if (compactJws == nullptr || compactJwsLength == 0U || compactJwsLength > kMaxTokenBytes) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }
  if (keyMaterial == nullptr || keyMaterialLength == 0U || keyMaterialLength > kMaxKeyMaterialBytes) {
    return OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY;
  }

  const char* p0 = nullptr;
  const char* p1 = nullptr;
  const char* p2 = nullptr;
  std::size_t l0 = 0U;
  std::size_t l1 = 0U;
  std::size_t l2 = 0U;
  if (!splitCompactJws(compactJws, static_cast<std::size_t>(compactJwsLength),
                       p0, l0, p1, l1, p2, l2)) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }

  Botan::secure_vector<std::uint8_t> headerBytes;
  Botan::secure_vector<std::uint8_t> sigBytes;
  if (!ofsl::crypto::primitives::b64UrlDecodeBytesStrict(p0, l0, false, headerBytes)
      || !ofsl::crypto::primitives::b64UrlDecodeBytesStrict(p1, l1, true, outPayloadBytes)
      || !ofsl::crypto::primitives::b64UrlDecodeBytesStrict(p2, l2, false, sigBytes)) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }
  if (!ofsl::runtime::is_valid_utf8(headerBytes.data(), static_cast<std::uint64_t>(headerBytes.size()))) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }

  // 使用严格无递归 RFC 8259 解析器解析 Header（拒绝重复键、非法转义、深层嵌套 > 64 与尾随字节）。
  const auto headerOutcome = ofsl::json::json_detail::parseRfc8259JsonView(
      headerBytes.data(), static_cast<std::uint64_t>(headerBytes.size()),
      kMaxJsonDepth, kMaxJsonNodes, kMaxTokenBytes);
  if (headerOutcome.error != ofsl::json::json_detail::JsonErrorKind::none
      || headerOutcome.guard.value.kind != ofsl::ofstd::CanonicalJsonValue::Kind::object) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }

  if (hasForbiddenHeaderFields(headerOutcome.guard.value)) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }

  const auto* algMember = headerOutcome.guard.value.findMember("alg");
  if (algMember == nullptr || algMember->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }

  AlgInfo info{};
  if (!resolveAlgInfo(algMember->stringValue.data(), algMember->stringValue.size(), info)
      || !isAlgorithmInWhitelist(algMember->stringValue, allowedAlgs)) {
    return OFSN_CRYPTO_JOSE_ERR_ALGORITHM_NOT_ALLOWED;
  }

  const std::uint8_t* signingInput = reinterpret_cast<const std::uint8_t*>(compactJws);
  const std::size_t signingInputLen = l0 + 1U + l1;
  const std::size_t keyLen = static_cast<std::size_t>(keyMaterialLength);

  if (info.isHmac) {
    if (!isHmacKeySafe(keyMaterial, keyLen)) {
      return OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY;
    }
    Botan::secure_vector<std::uint8_t> keyCopy(keyMaterial, keyMaterial + keyLen);
    SecureVecGuard keyGuard(keyCopy);

    auto mac = Botan::MessageAuthenticationCode::create_or_throw(info.botanSpec);
    mac->set_key(keyCopy.data(), keyCopy.size());
    mac->update(signingInput, signingInputLen);
    Botan::secure_vector<std::uint8_t> expectedTag = mac->final();
    SecureVecGuard tagGuard(expectedTag);

    if (sigBytes.size() != info.exactSigBytes || expectedTag.size() != info.exactSigBytes) {
      return OFSN_CRYPTO_JOSE_ERR_SIGNATURE_INVALID;
    }
    if (!ofsl::runtime::l0::ct_equal(expectedTag.data(), sigBytes.data(), info.exactSigBytes)) {
      return OFSN_CRYPTO_JOSE_ERR_SIGNATURE_INVALID;
    }
  } else {
    // 非对称算法：严格仅加载公钥（SPKI PEM/DER）并核验算法与曲线绑定。
    std::unique_ptr<Botan::Public_Key> pubKey;
    const auto loadSt = ofsl::runtime::invokeWithExceptionStatus([&] {
      Botan::DataSource_Memory ds(keyMaterial, keyLen);
      pubKey = Botan::X509::load_key(ds);
    });
    if (loadSt == OFSN_ERR_RESOURCE_EXHAUSTED) return loadSt;
    if (loadSt != OFSN_OK || !pubKey || !checkPublicKeyBinding(*pubKey, info)) {
      return OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY;
    }

    if (info.exactSigBytes != 0U && sigBytes.size() != info.exactSigBytes) {
      return OFSN_CRYPTO_JOSE_ERR_SIGNATURE_INVALID;
    }

    bool sigOk = false;
    const auto verifySt = ofsl::runtime::invokeWithExceptionStatus([&] {
      if (info.isEcdsa) {
        const auto* ec = dynamic_cast<const Botan::EC_PublicKey*>(pubKey.get());
        Botan::ECDSA_PublicKey ecdsaPub(ec->domain(), ec->_public_ec_point());
        // RFC 7515 要求 ECDSA 签名采用 IEEE P1363 定长 R || S（Botan Signature_Format::Standard）。
        Botan::PK_Verifier verifier(ecdsaPub, info.botanSpec, Botan::Signature_Format::Standard);
        sigOk = verifier.verify_message(signingInput, signingInputLen, sigBytes.data(), sigBytes.size());
      } else {
        Botan::PK_Verifier verifier(*pubKey, info.botanSpec, Botan::Signature_Format::Standard);
        sigOk = verifier.verify_message(signingInput, signingInputLen, sigBytes.data(), sigBytes.size());
      }
    });
    if (verifySt == OFSN_ERR_RESOURCE_EXHAUSTED) return verifySt;
    if (verifySt != OFSN_OK || !sigOk) {
      return OFSN_CRYPTO_JOSE_ERR_SIGNATURE_INVALID;
    }
  }

  outResult.valid = true;
  outResult.algorithm = info.name;
  outResult.headerJson.assign(reinterpret_cast<const char*>(headerBytes.data()), headerBytes.size());
  outResult.payloadBase64Url.assign(p1, l1);
  outResult.errorReason.clear();
  return OFSN_OK;
}

bool extractNumericDate(const ofsl::ofstd::CanonicalJsonValue& val, std::int64_t* outSec) noexcept {
  if (val.kind == ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer) {
    *outSec = val.signedValue;
    return true;
  }
  if (val.kind == ofsl::ofstd::CanonicalJsonValue::Kind::unsigned_integer) {
    if (val.unsignedValue > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
      return false;
    }
    *outSec = static_cast<std::int64_t>(val.unsignedValue);
    return true;
  }
  if (val.kind == ofsl::ofstd::CanonicalJsonValue::Kind::number) {
    if (!std::isfinite(val.numberValue)) return false;
    const double floored = std::floor(val.numberValue);
    if (floored < -9.0e18 || floored > 9.0e18) return false;
    *outSec = static_cast<std::int64_t>(floored);
    return true;
  }
  return false;
}

ofsn_status_t writeTwoPhaseText(
    const ofsl::ofstd::TextStorage& text,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  const std::uint64_t len = static_cast<std::uint64_t>(text.size());
  *requiredLength = len;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < len) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len != 0U) std::memcpy(output, text.data(), text.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t jwsSignCompactCore(
    const char* algorithm, std::uint64_t algorithmLength,
    const char* headerJson, std::uint64_t headerJsonLength,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if ((algorithmLength > 0U && algorithm == nullptr)
      || (headerJsonLength > 0U && headerJson == nullptr)
      || (payloadLength > 0U && payload == nullptr)
      || (keyMaterialLength > 0U && keyMaterial == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }

  AlgInfo info{};
  if (!resolveAlgInfo(algorithm, static_cast<std::size_t>(algorithmLength), info)) {
    return OFSN_CRYPTO_JOSE_ERR_ALGORITHM_NOT_ALLOWED;
  }
  if (payloadLength > kMaxTokenBytes || headerJsonLength > kMaxTokenBytes) {
    return OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
  }
  if (keyMaterial == nullptr || keyMaterialLength == 0U || keyMaterialLength > kMaxKeyMaterialBytes) {
    return OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::TextStorage normalizedHeader;
    if (headerJsonLength == 0U) {
      normalizedHeader = "{\"alg\":\"";
      normalizedHeader += info.name;
      normalizedHeader += "\"}";
    } else {
      const auto outcome = ofsl::json::json_detail::parseRfc8259JsonView(
          reinterpret_cast<const std::uint8_t*>(headerJson), headerJsonLength,
          kMaxJsonDepth, kMaxJsonNodes, kMaxTokenBytes);
      if (outcome.error != ofsl::json::json_detail::JsonErrorKind::none
          || outcome.guard.value.kind != ofsl::ofstd::CanonicalJsonValue::Kind::object) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
        return;
      }
      if (hasForbiddenHeaderFields(outcome.guard.value)) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
        return;
      }
      ofsl::json::json_detail::IterativeValueGuard mutableHeader;
      mutableHeader.value = outcome.guard.value;
      const auto* existingAlg = mutableHeader.value.findMember("alg");
      if (existingAlg != nullptr) {
        if (existingAlg->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string
            || existingAlg->stringValue != info.name) {
          innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
          return;
        }
      } else {
        mutableHeader.value.setMember("alg", ofsl::ofstd::CanonicalJsonValue::text(info.name));
      }
      if (!ofsl::json::json_detail::renderFormattedValue(
              mutableHeader.value, 0U, kMaxTokenBytes, normalizedHeader)) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
        return;
      }
    }

    const ofsl::ofstd::TextStorage encHeader = ofsl::crypto::primitives::b64UrlEncodeBytes(
        reinterpret_cast<const std::uint8_t*>(normalizedHeader.data()), normalizedHeader.size());
    const ofsl::ofstd::TextStorage encPayload = ofsl::crypto::primitives::b64UrlEncodeBytes(
        payload, static_cast<std::size_t>(payloadLength));

    ofsl::ofstd::TextStorage signingInput;
    signingInput.reserve(encHeader.size() + 1U + encPayload.size());
    signingInput += encHeader;
    signingInput.push_back('.');
    signingInput += encPayload;

    const std::size_t keyLen = static_cast<std::size_t>(keyMaterialLength);
    Botan::secure_vector<std::uint8_t> signature;
    SecureVecGuard sigGuard(signature);

    if (info.isHmac) {
      if (!isHmacKeySafe(keyMaterial, keyLen)) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY;
        return;
      }
      Botan::secure_vector<std::uint8_t> keyCopy(keyMaterial, keyMaterial + keyLen);
      SecureVecGuard keyGuard(keyCopy);

      auto mac = Botan::MessageAuthenticationCode::create_or_throw(info.botanSpec);
      mac->set_key(keyCopy.data(), keyCopy.size());
      mac->update(reinterpret_cast<const std::uint8_t*>(signingInput.data()), signingInput.size());
      signature = mac->final();
    } else {
      Botan::secure_vector<std::uint8_t> keyCopy(keyMaterial, keyMaterial + keyLen);
      SecureVecGuard keyGuard(keyCopy);

      std::unique_ptr<Botan::Private_Key> privKey;
      const auto loadSt = ofsl::runtime::invokeWithExceptionStatus([&] {
        Botan::DataSource_Memory ds(keyCopy.data(), keyCopy.size());
        privKey = Botan::PKCS8::load_key(ds);
      });
      if (loadSt == OFSN_ERR_RESOURCE_EXHAUSTED) {
        innerStatus = loadSt;
        return;
      }
      if (loadSt != OFSN_OK || !privKey || !checkPrivateKeyBinding(*privKey, info)) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY;
        return;
      }

      // 从 OFSL 宿主 CSPRNG 播种 Botan ChaCha_RNG，零平台 OS RNG 依赖且用后立即清零。
      Botan::secure_vector<std::uint8_t> rngSeed(32U);
      SecureVecGuard seedGuard(rngSeed);
      if (ofsn_random_fill(rngSeed.data(), 32ULL) != OFSN_OK) {
        innerStatus = OFSN_ERR_INTERNAL;
        return;
      }
      Botan::ChaCha_RNG rng(rngSeed);
      ChaChaRngGuard rngGuard(rng);

      ofsl::ofstd::ValueStorage<std::uint8_t> rawSig;
      const auto signSt = ofsl::runtime::invokeWithExceptionStatus([&] {
        if (info.isEcdsa) {
          const auto* ec = dynamic_cast<const Botan::EC_PrivateKey*>(privKey.get());
          Botan::ECDSA_PrivateKey ecdsaPriv(
              ec->domain(), Botan::EC_Scalar::from_bigint(ec->domain(), ec->private_value()));
          Botan::PK_Signer signer(ecdsaPriv, rng, info.botanSpec, Botan::Signature_Format::Standard);
          rawSig = signer.sign_message(
              reinterpret_cast<const std::uint8_t*>(signingInput.data()), signingInput.size(), rng);
        } else {
          Botan::PK_Signer signer(*privKey, rng, info.botanSpec, Botan::Signature_Format::Standard);
          rawSig = signer.sign_message(
              reinterpret_cast<const std::uint8_t*>(signingInput.data()), signingInput.size(), rng);
        }
      });
      if (signSt != OFSN_OK) {
        innerStatus = signSt == OFSN_ERR_RESOURCE_EXHAUSTED ? signSt : OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY;
        return;
      }
      if (info.exactSigBytes != 0U && rawSig.size() != info.exactSigBytes) {
        innerStatus = OFSN_ERR_INTERNAL;
        return;
      }
      signature.assign(rawSig.begin(), rawSig.end());
      if (!rawSig.empty()) ofsl::runtime::l0::secure_zero(rawSig.data(), rawSig.size());
    }

    const ofsl::ofstd::TextStorage encSig =
        ofsl::crypto::primitives::b64UrlEncodeBytes(signature.data(), signature.size());
    ofsl::ofstd::TextStorage compact;
    compact.reserve(signingInput.size() + 1U + encSig.size());
    compact += signingInput;
    compact.push_back('.');
    compact += encSig;

    innerStatus = writeTwoPhaseText(compact, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t jwsVerifyCompactCore(
    const char* compactJws, std::uint64_t compactJwsLength,
    const std::uint8_t* allowedAlgorithms, std::uint64_t allowedAlgorithmsLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if ((compactJwsLength > 0U && compactJws == nullptr)
      || (allowedAlgorithmsLength > 0U && allowedAlgorithms == nullptr)
      || (keyMaterialLength > 0U && keyMaterial == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> allowedList;
    const auto decSt = generatedCanonicalDecodeJwsVerifyCompactAllowedAlgorithms(
        allowedAlgorithms, allowedAlgorithmsLength, &allowedList);
    if (decSt != OFSN_OK) {
      innerStatus = decSt;
      return;
    }

    JwsVerifyResult result{};
    Botan::secure_vector<std::uint8_t> payloadBytes;
    SecureVecGuard payloadGuard(payloadBytes);
    const auto verifySt = verifyJwsInternal(
        compactJws, compactJwsLength, allowedList, keyMaterial, keyMaterialLength,
        result, payloadBytes);
    if (verifySt != OFSN_OK) {
      innerStatus = verifySt;
      return;
    }
    innerStatus = generatedCanonicalEncodeJwsVerifyResult(result, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

ofsn_status_t jwtVerifyCompactCore(
    const char* compactJwt, std::uint64_t compactJwtLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    const std::uint8_t* options, std::uint64_t optionsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if ((compactJwtLength > 0U && compactJwt == nullptr)
      || (keyMaterialLength > 0U && keyMaterial == nullptr)
      || (optionsLength > 0U && options == nullptr)) {
    return OFSN_ERR_NULL_PTR;
  }

  ofsn_status_t innerStatus = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    JwtVerifyOptions opts{};
    const auto decSt = generatedCanonicalDecodeJwtVerifyOptions(options, optionsLength, &opts);
    if (decSt != OFSN_OK) {
      innerStatus = decSt;
      return;
    }

    JwsVerifyResult jwsRes{};
    Botan::secure_vector<std::uint8_t> payloadBytes;
    SecureVecGuard payloadGuard(payloadBytes);
    const auto verifySt = verifyJwsInternal(
        compactJwt, compactJwtLength, opts.allowedAlgorithms, keyMaterial, keyMaterialLength,
        jwsRes, payloadBytes);
    if (verifySt != OFSN_OK) {
      innerStatus = verifySt;
      return;
    }

    if (payloadBytes.empty()
        || !ofsl::runtime::is_valid_utf8(
            payloadBytes.data(), static_cast<std::uint64_t>(payloadBytes.size()))) {
      innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
      return;
    }

    const auto claimsOutcome = ofsl::json::json_detail::parseRfc8259JsonView(
        payloadBytes.data(), static_cast<std::uint64_t>(payloadBytes.size()),
        kMaxJsonDepth, kMaxJsonNodes, kMaxTokenBytes);
    if (claimsOutcome.error != ofsl::json::json_detail::JsonErrorKind::none
        || claimsOutcome.guard.value.kind != ofsl::ofstd::CanonicalJsonValue::Kind::object) {
      innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
      return;
    }
    const auto& claims = claimsOutcome.guard.value;

    // 显式时间窗核验（exp / nbf / iat 相对 nowUnixSec 与 clockSkewSec，无符号防回绕）。
    const std::uint64_t now = opts.nowUnixSec;
    const std::uint64_t skew = static_cast<std::uint64_t>(opts.clockSkewSec);

    if (const auto* expVal = claims.findMember("exp"); expVal != nullptr) {
      std::int64_t expSec = 0;
      if (!extractNumericDate(*expVal, &expSec)) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
        return;
      }
      if (expSec < 0) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_TOKEN_EXPIRED;
        return;
      }
      const std::uint64_t uExp = static_cast<std::uint64_t>(expSec);
      const bool expired = (skew == 0ULL) ? (now >= uExp) : (now > uExp && (now - uExp) > skew);
      if (expired) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_TOKEN_EXPIRED;
        return;
      }
    }

    if (const auto* nbfVal = claims.findMember("nbf"); nbfVal != nullptr) {
      std::int64_t nbfSec = 0;
      if (!extractNumericDate(*nbfVal, &nbfSec)) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
        return;
      }
      if (nbfSec > 0) {
        const std::uint64_t uNbf = static_cast<std::uint64_t>(nbfSec);
        if (uNbf > now && (uNbf - now) > skew) {
          innerStatus = OFSN_CRYPTO_JOSE_ERR_TOKEN_NOT_YET_VALID;
          return;
        }
      }
    }

    if (const auto* iatVal = claims.findMember("iat"); iatVal != nullptr) {
      std::int64_t iatSec = 0;
      if (!extractNumericDate(*iatVal, &iatSec)) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN;
        return;
      }
      if (iatSec > 0) {
        const std::uint64_t uIat = static_cast<std::uint64_t>(iatSec);
        if (uIat > now && (uIat - now) > skew) {
          innerStatus = OFSN_CRYPTO_JOSE_ERR_TOKEN_NOT_YET_VALID;
          return;
        }
      }
    }

    if (!opts.expectedIssuer.empty()) {
      const auto* iss = claims.findMember("iss");
      if (iss == nullptr || iss->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string
          || iss->stringValue != opts.expectedIssuer) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_CLAIM_MISMATCH;
        return;
      }
    }

    if (!opts.expectedSubject.empty()) {
      const auto* sub = claims.findMember("sub");
      if (sub == nullptr || sub->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string
          || sub->stringValue != opts.expectedSubject) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_CLAIM_MISMATCH;
        return;
      }
    }

    if (!opts.expectedAudience.empty()) {
      const auto* aud = claims.findMember("aud");
      bool audMatched = false;
      if (aud != nullptr && aud->kind == ofsl::ofstd::CanonicalJsonValue::Kind::string) {
        audMatched = (aud->stringValue == opts.expectedAudience);
      } else if (aud != nullptr && aud->kind == ofsl::ofstd::CanonicalJsonValue::Kind::array) {
        for (const auto& elem : aud->elements) {
          if (elem.kind == ofsl::ofstd::CanonicalJsonValue::Kind::string
              && elem.stringValue == opts.expectedAudience) {
            audMatched = true;
            break;
          }
        }
      }
      if (!audMatched) {
        innerStatus = OFSN_CRYPTO_JOSE_ERR_CLAIM_MISMATCH;
        return;
      }
    }

    JwtVerifyResult jwtRes{};
    jwtRes.valid = true;
    jwtRes.algorithm = std::move(jwsRes.algorithm);
    jwtRes.headerJson = std::move(jwsRes.headerJson);
    jwtRes.claimsJson.assign(reinterpret_cast<const char*>(payloadBytes.data()), payloadBytes.size());
    jwtRes.errorReason.clear();
    innerStatus = generatedCanonicalEncodeJwtVerifyResult(jwtRes, output, capacity, requiredLength);
  });
  return exStatus != OFSN_OK ? exStatus : innerStatus;
}

}  // namespace ofsl::crypto_jose

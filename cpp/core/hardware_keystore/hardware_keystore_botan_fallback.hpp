// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore Botan 密码学辅助头：封装会话降级密钥生成/签名与全端一致的纯值离线验签
// （零未授权 STL、零裸异常关键字，严格遵循 ofstd-usage 门禁）。
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_BOTAN_FALLBACK_HPP_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_BOTAN_FALLBACK_HPP_

#include "hardware_keystore_codec.hpp"
#include "hardware_keystore_core.h"

#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_random.h"

#include <botan/base64.h>
#include <botan/chacha_rng.h>
#include <botan/data_src.h>
#include <botan/ec_group.h>
#include <botan/ecdsa.h>
#include <botan/ed25519.h>
#include <botan/mem_ops.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/secmem.h>
#include <botan/x509_key.h>

#include <cstddef>
#include <cstdint>
#include <memory>

namespace ofsl::hardware_keystore::botan_detail {

struct SecureVecScrubGuard final {
  Botan::secure_vector<std::uint8_t>& buf;
  explicit SecureVecScrubGuard(Botan::secure_vector<std::uint8_t>& b) noexcept : buf(b) {}
  SecureVecScrubGuard(const SecureVecScrubGuard&) = delete;
  SecureVecScrubGuard& operator=(const SecureVecScrubGuard&) = delete;
  ~SecureVecScrubGuard() noexcept {
    if (!buf.empty()) {
      Botan::secure_scrub_memory(buf.data(), buf.size());
      ofsl::runtime::l0::secure_zero(buf.data(), buf.size());
      buf.clear();
    }
  }
};

struct ChaChaRngScrubGuard final {
  Botan::ChaCha_RNG& rng;
  explicit ChaChaRngScrubGuard(Botan::ChaCha_RNG& r) noexcept : rng(r) {}
  ChaChaRngScrubGuard(const ChaChaRngScrubGuard&) = delete;
  ChaChaRngScrubGuard& operator=(const ChaChaRngScrubGuard&) = delete;
  ~ChaChaRngScrubGuard() noexcept { rng.clear(); }
};

// 会话级降级密钥对生成（仅当宿主 PAL 返回 OFSN_ERR_NOT_SUPPORTED 时调用）。
inline ofsn_status_t generateSessionKeyMaterial(
    const HardwareKeyAlgorithm alg,
    ofsl::ofstd::ValueStorage<std::uint8_t>* const outPrivatePkcs8,
    ofsl::ofstd::TextStorage* const outPublicSpkiBase64) noexcept {
  if (outPrivatePkcs8 == nullptr || outPublicSpkiBase64 == nullptr) return OFSN_ERR_NULL_PTR;
  outPrivatePkcs8->clear();
  outPublicSpkiBase64->clear();

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    Botan::secure_vector<std::uint8_t> seed(32U);
    SecureVecScrubGuard seedGuard(seed);
    if (ofsn_random_fill(seed.data(), 32ULL) != OFSN_OK) {
      innerStatus = OFSN_ERR_INTERNAL;
      return;
    }
    Botan::ChaCha_RNG rng(seed);
    ChaChaRngScrubGuard rngGuard(rng);

    if (alg == HardwareKeyAlgorithm::ECDSA_P256) {
      Botan::ECDSA_PrivateKey priv(rng, Botan::EC_Group::from_name("secp256r1"));
      const auto pub = priv.public_key();
      const auto spkiDer = Botan::X509::BER_encode(*pub);
      const auto b64 = Botan::base64_encode(spkiDer.data(), spkiDer.size());
      outPublicSpkiBase64->assign(b64.data(), b64.size());
      Botan::secure_vector<std::uint8_t> tmpDer = Botan::PKCS8::BER_encode(priv);
      SecureVecScrubGuard derGuard(tmpDer);
      outPrivatePkcs8->assign(tmpDer.begin(), tmpDer.end());
      return;
    }
    if (alg == HardwareKeyAlgorithm::ED25519) {
      Botan::Ed25519_PrivateKey priv(rng);
      const auto pub = priv.public_key();
      const auto spkiDer = Botan::X509::BER_encode(*pub);
      const auto b64 = Botan::base64_encode(spkiDer.data(), spkiDer.size());
      outPublicSpkiBase64->assign(b64.data(), b64.size());
      Botan::secure_vector<std::uint8_t> tmpDer = Botan::PKCS8::BER_encode(priv);
      SecureVecScrubGuard derGuard(tmpDer);
      outPrivatePkcs8->assign(tmpDer.begin(), tmpDer.end());
      return;
    }
    innerStatus = OFSN_HARDWARE_KEYSTORE_ERR_UNSUPPORTED_ALGORITHM;
  });
  return exSt != OFSN_OK ? exSt : innerStatus;
}

// 会话级降级密钥签名。
inline ofsn_status_t signWithSessionKeyMaterial(
    const HardwareKeyAlgorithm alg,
    const ofsl::ofstd::ValueStorage<std::uint8_t>& privatePkcs8,
    const std::uint8_t* const payload,
    const std::size_t payloadLen,
    ofsl::ofstd::ValueStorage<std::uint8_t>* const outSig) noexcept {
  if (outSig == nullptr) return OFSN_ERR_NULL_PTR;
  outSig->clear();
  if (privatePkcs8.empty()) return OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;

  ofsn_status_t innerStatus = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    Botan::secure_vector<std::uint8_t> seed(32U);
    SecureVecScrubGuard seedGuard(seed);
    if (ofsn_random_fill(seed.data(), 32ULL) != OFSN_OK) {
      innerStatus = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
      return;
    }
    Botan::ChaCha_RNG rng(seed);
    ChaChaRngScrubGuard rngGuard(rng);

    Botan::DataSource_Memory ds(privatePkcs8.data(), privatePkcs8.size());
    const std::unique_ptr<Botan::Private_Key> priv = Botan::PKCS8::load_key(ds);
    if (!priv) {
      innerStatus = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
      return;
    }
    static constexpr std::uint8_t kEmptyDummy = 0U;
    const std::uint8_t* const msgPtr = (payload != nullptr && payloadLen > 0U) ? payload : &kEmptyDummy;

    if (alg == HardwareKeyAlgorithm::ECDSA_P256) {
      Botan::PK_Signer signer(*priv, rng, "SHA-256", Botan::Signature_Format::DerSequence);
      const auto sig = signer.sign_message(msgPtr, payloadLen, rng);
      outSig->assign(sig.begin(), sig.end());
      return;
    }
    if (alg == HardwareKeyAlgorithm::ED25519) {
      Botan::PK_Signer signer(*priv, rng, "Pure", Botan::Signature_Format::Standard);
      const auto sig = signer.sign_message(msgPtr, payloadLen, rng);
      outSig->assign(sig.begin(), sig.end());
      return;
    }
    innerStatus = OFSN_HARDWARE_KEYSTORE_ERR_UNSUPPORTED_ALGORITHM;
  });
  return exSt != OFSN_OK ? OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED : innerStatus;
}

// 纯值离线验签（全端一致支持 ECDSA_P256 DER/P1363 与 ED25519 Pure）。
inline ofsn_status_t verifySignatureOffline(
    const char* const public_key_spki_base64,
    const std::uint64_t public_key_spki_base64_len,
    const std::int32_t algorithm,
    const std::uint8_t* const payload,
    const std::uint64_t payload_len,
    const char* const signature_hex,
    const std::uint64_t signature_hex_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (public_key_spki_base64_len == 0U || public_key_spki_base64_len > detail::kMaxSpkiBase64Bytes) {
    return detail::encodeVerifyResultJson(algorithm, false, "PUBLIC_KEY_INVALID", out_buf, out_cap, out_len);
  }
  if (signature_hex_len == 0U || signature_hex_len > detail::kMaxSignatureHexBytes) {
    return detail::encodeVerifyResultJson(algorithm, false, "INVALID_SIGNATURE_HEX", out_buf, out_cap, out_len);
  }

  bool verified = false;
  const char* reason = "SIGNATURE_INVALID";
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    ofsl::ofstd::ValueStorage<std::uint8_t> sigBytes;
    if (!detail::decodeHexStrict(signature_hex, static_cast<std::size_t>(signature_hex_len), sigBytes)) {
      reason = "INVALID_SIGNATURE_HEX";
      return;
    }
    Botan::secure_vector<std::uint8_t> spkiDer;
    const ofsn_status_t b64St = ofsl::runtime::invokeWithExceptionStatus([&]() {
      spkiDer = Botan::base64_decode(
          public_key_spki_base64, static_cast<std::size_t>(public_key_spki_base64_len), true);
    });
    if (b64St != OFSN_OK || spkiDer.empty()) {
      reason = "PUBLIC_KEY_INVALID";
      return;
    }
    std::unique_ptr<Botan::Public_Key> pubKey;
    const ofsn_status_t loadSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
      Botan::DataSource_Memory ds(spkiDer.data(), spkiDer.size());
      pubKey = Botan::X509::load_key(ds);
    });
    if (loadSt != OFSN_OK || !pubKey) {
      reason = "PUBLIC_KEY_INVALID";
      return;
    }

    static constexpr std::uint8_t kEmptyDummy = 0U;
    const std::uint8_t* const msgPtr = (payload != nullptr && payload_len > 0U) ? payload : &kEmptyDummy;
    const std::size_t msgLen = static_cast<std::size_t>(payload_len);

    if (algorithm == OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256) {
      if (pubKey->algo_name() != "ECDSA" || pubKey->key_length() != 256U) {
        reason = "ALGORITHM_MISMATCH";
        return;
      }
      if (sigBytes.size() >= 8U && sigBytes[0] == 0x30U) {
        Botan::PK_Verifier derV(*pubKey, "SHA-256", Botan::Signature_Format::DerSequence);
        if (derV.verify_message(msgPtr, msgLen, sigBytes.data(), sigBytes.size())) {
          verified = true;
          reason = nullptr;
          return;
        }
      }
      if (sigBytes.size() == 64U) {
        Botan::PK_Verifier stdV(*pubKey, "SHA-256", Botan::Signature_Format::Standard);
        if (stdV.verify_message(msgPtr, msgLen, sigBytes.data(), sigBytes.size())) {
          verified = true;
          reason = nullptr;
          return;
        }
      }
      reason = "SIGNATURE_INVALID";
      return;
    }

    if (pubKey->algo_name() != "Ed25519") {
      reason = "ALGORITHM_MISMATCH";
      return;
    }
    if (sigBytes.size() != 64U) {
      reason = "SIGNATURE_INVALID";
      return;
    }
    Botan::PK_Verifier edV(*pubKey, "Pure", Botan::Signature_Format::Standard);
    if (edV.verify_message(msgPtr, msgLen, sigBytes.data(), sigBytes.size())) {
      verified = true;
      reason = nullptr;
    } else {
      reason = "SIGNATURE_INVALID";
    }
  });
  if (exSt != OFSN_OK) {
    return detail::encodeVerifyResultJson(algorithm, false, "SIGNATURE_INVALID", out_buf, out_cap, out_len);
  }
  return detail::encodeVerifyResultJson(algorithm, verified, reason, out_buf, out_cap, out_len);
}

}  // namespace ofsl::hardware_keystore::botan_detail

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_KEYSTORE_HARDWARE_KEYSTORE_BOTAN_FALLBACK_HPP_

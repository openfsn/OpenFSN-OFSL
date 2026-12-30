// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_gm 国密 SM3 / SM4 / SM2 Botan 3.7.1 封装实现。

#include "crypto_gm_core.h"

#include "../ofstd/ofstd_canonical_json.h"
#include "ofsn_random.h"
#include "ofsn_utf8.h"

#include <botan/aead.h>
#include <botan/cipher_mode.h>
#include <botan/ec_group.h>
#include <botan/exceptn.h>
#include <botan/hash.h>
#include <botan/mem_ops.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/rng.h>
#include <botan/secmem.h>
#include <botan/sm2.h>
#include <botan/stream_cipher.h>
#include <botan/x509_key.h>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>

namespace ofsl::crypto_gm {

// 前向声明 Generator 在 crypto_gm_c_api.cpp 生成的 Canonical JSON 编码器。
ofsn_status_t generatedCanonicalEncodeKeyPairBytes(
    const KeyPairBytes& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace {

constexpr std::uint64_t kDefaultJsonOutputBudgetBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint32_t kMaxJsonDepth = 64U;
constexpr std::uint64_t kMaxJsonNodes = 65536ULL;

class OfslGmRng final : public Botan::RandomNumberGenerator {
public:
  bool accepts_input() const override { return false; }
  std::string name() const override { return "OFSL-GM-RNG"; }
  void clear() override {}
  bool is_seeded() const override { return true; }

protected:
  void fill_bytes_with_input(std::span<std::uint8_t> output,
                             std::span<const std::uint8_t>) override {
    if (!output.empty() &&
        ofsn_random_fill(output.data(), static_cast<std::uint64_t>(output.size())) != OFSN_OK) {
      throw std::runtime_error("csprng unavailable");
    }
  }
};

OfslGmRng& threadRng() noexcept {
  thread_local OfslGmRng rng;
  return rng;
}

bool fitsSizeT(std::uint64_t len) noexcept {
  return len <= static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());
}

ofsn_status_t checkInputSpan(const std::uint8_t* ptr,
                             std::uint64_t len,
                             std::span<const std::uint8_t>* outSpan) noexcept {
  if (outSpan == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outSpan = std::span<const std::uint8_t>(ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkUtf8Arg(const char* ptr,
                           std::uint64_t len,
                           std::string_view* outView) noexcept {
  if (outView == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(ptr), len)) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outView = std::string_view(ptr == nullptr ? "" : ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkOutputArgs(const std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

ofsn_status_t writeBytesOutput(std::span<const std::uint8_t> bytes,
                               std::uint8_t* outBuf,
                               std::uint64_t outCap,
                               std::uint64_t* outLen) noexcept {
  if (const auto status = checkOutputArgs(outBuf, outCap, outLen); status != OFSN_OK) {
    return status;
  }
  *outLen = static_cast<std::uint64_t>(bytes.size());
  if (outBuf == nullptr && outCap == 0ULL) return OFSN_OK;
  if (outCap < bytes.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!bytes.empty()) std::memcpy(outBuf, bytes.data(), bytes.size());
  return OFSN_OK;
}

ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept {
  if (dynamic_cast<const Botan::Invalid_Authentication_Tag*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Integrity_Failure*>(&ex) != nullptr) {
    return OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT;
  }
  if (dynamic_cast<const Botan::Lookup_Error*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Not_Implemented*>(&ex) != nullptr) {
    return OFSN_CRYPTO_GM_ERR_UNSUPPORTED_ALGORITHM;
  }
  if (dynamic_cast<const Botan::Invalid_Key_Length*>(&ex) != nullptr) {
    return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
  }
  if (dynamic_cast<const Botan::Invalid_IV_Length*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Invalid_Argument*>(&ex) != nullptr ||
      dynamic_cast<const std::invalid_argument*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Decoding_Error*>(&ex) != nullptr) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_ERR_INTERNAL;
}

template <typename Fn>
ofsn_status_t runNoexcept(Fn&& fn) noexcept {
  try {
    return fn();
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::exception& ex) {
    return mapExceptionToStatus(ex);
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t encodeKeyPairResult(KeyPairBytes* pair,
                                  std::uint8_t* outBuf,
                                  std::uint64_t outCap,
                                  std::uint64_t* outLen) noexcept {
  if (pair == nullptr) return OFSN_ERR_NULL_PTR;
  const ofsl::ofstd::JsonBudget budget{
      kDefaultJsonOutputBudgetBytes, kDefaultJsonOutputBudgetBytes, kMaxJsonDepth, kMaxJsonNodes};
  const auto status = generatedCanonicalEncodeKeyPairBytes(*pair, outBuf, outCap, outLen, budget);
  if (!pair->privateKey.empty()) {
    Botan::secure_scrub_memory(pair->privateKey.data(), pair->privateKey.size());
  }
  pair->privateKey.clear();
  pair->publicKey.clear();
  return status;
}

ofsn_status_t loadSm2PrivateKey(std::span<const std::uint8_t> der,
                                std::unique_ptr<Botan::SM2_PrivateKey>* outKey) {
  if (der.empty()) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
  try {
    auto base = Botan::PKCS8::load_key(der);
    auto* sm2 = dynamic_cast<Botan::SM2_PrivateKey*>(base.get());
    if (sm2 == nullptr) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
    if (sm2->domain() != Botan::EC_Group::from_name("sm2p256v1")) {
      return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
    }
    if (!sm2->check_key(threadRng(), false)) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
    base.release();
    outKey->reset(sm2);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
  }
}

ofsn_status_t loadSm2PublicKey(std::span<const std::uint8_t> der,
                               std::unique_ptr<Botan::SM2_PublicKey>* outKey) {
  if (der.empty()) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
  try {
    auto base = Botan::X509::load_key(der);
    auto* sm2 = dynamic_cast<Botan::SM2_PublicKey*>(base.get());
    if (sm2 == nullptr) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
    if (sm2->domain() != Botan::EC_Group::from_name("sm2p256v1")) {
      return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
    }
    if (!sm2->check_key(threadRng(), false)) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
    base.release();
    outKey->reset(sm2);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_GM_ERR_INVALID_KEY;
  }
}

ofsn_status_t resolveSm2UserId(std::string_view userId, std::string* outParams) {
  if (userId.find(',') != std::string_view::npos) {
    // 禁止逗号注入，防止 Botan parse_sm2_param_string 篡改哈希算法参数。
    return OFSN_ERR_INVALID_ARG;
  }
  const std::string_view effective = userId.empty() ? std::string_view("1234567812345678") : userId;
  *outParams = std::string(effective) + ",SM3";
  return OFSN_OK;
}

}  // namespace

ofsn_status_t sm3Digest(
    const ofsn_context_t*,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> dataSpan;
    if (const auto s = checkInputSpan(data, data_len, &dataSpan); s != OFSN_OK) return s;
    auto hash = Botan::HashFunction::create_or_throw("SM3");
    if (!dataSpan.empty()) hash->update(dataSpan);
    const auto digest = hash->final_stdvec();
    return writeBytesOutput(digest, out_buf, out_cap, out_len);
  });
}

ofsn_status_t sm4Encrypt(
    const ofsn_context_t*,
    const char* mode,
    std::uint64_t mode_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce_or_iv,
    std::uint64_t nonce_or_iv_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    const std::uint8_t* plaintext,
    std::uint64_t plaintext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view modeView;
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> ivSpan;
    std::span<const std::uint8_t> aadSpan;
    std::span<const std::uint8_t> ptSpan;
    if (const auto s = checkUtf8Arg(mode, mode_len, &modeView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(nonce_or_iv, nonce_or_iv_len, &ivSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(aad, aad_len, &aadSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(plaintext, plaintext_len, &ptSpan); s != OFSN_OK) return s;

    if (modeView != "SM4-GCM" && modeView != "SM4-CBC" && modeView != "SM4-CTR") {
      return OFSN_CRYPTO_GM_ERR_UNSUPPORTED_ALGORITHM;
    }
    if (keySpan.size() != 16U) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;

    Botan::secure_vector<std::uint8_t> secKey(keySpan.begin(), keySpan.end());
    if (modeView == "SM4-GCM") {
      if (ivSpan.size() != 12U) return OFSN_ERR_INVALID_ARG;
      auto aead = Botan::AEAD_Mode::create_or_throw("SM4/GCM", Botan::Cipher_Dir::Encryption);
      aead->set_key(secKey);
      aead->set_associated_data(aadSpan);
      aead->start(ivSpan);
      Botan::secure_vector<std::uint8_t> buf(ptSpan.begin(), ptSpan.end());
      aead->finish(buf);
      return writeBytesOutput(buf, out_buf, out_cap, out_len);
    }

    if (!aadSpan.empty() || ivSpan.size() != 16U) return OFSN_ERR_INVALID_ARG;
    if (modeView == "SM4-CBC") {
      auto cipher = Botan::Cipher_Mode::create_or_throw("SM4/CBC/PKCS7", Botan::Cipher_Dir::Encryption);
      cipher->set_key(secKey);
      cipher->start(ivSpan);
      Botan::secure_vector<std::uint8_t> buf(ptSpan.begin(), ptSpan.end());
      cipher->finish(buf);
      return writeBytesOutput(buf, out_buf, out_cap, out_len);
    }

    auto stream = Botan::StreamCipher::create_or_throw("CTR(SM4)");
    stream->set_key(secKey);
    stream->set_iv(ivSpan);
    Botan::secure_vector<std::uint8_t> buf(ptSpan.size());
    if (!ptSpan.empty()) stream->cipher(ptSpan.data(), buf.data(), ptSpan.size());
    return writeBytesOutput(buf, out_buf, out_cap, out_len);
  });
}

ofsn_status_t sm4Decrypt(
    const ofsn_context_t*,
    const char* mode,
    std::uint64_t mode_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce_or_iv,
    std::uint64_t nonce_or_iv_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    const std::uint8_t* ciphertext,
    std::uint64_t ciphertext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view modeView;
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> ivSpan;
    std::span<const std::uint8_t> aadSpan;
    std::span<const std::uint8_t> ctSpan;
    if (const auto s = checkUtf8Arg(mode, mode_len, &modeView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(nonce_or_iv, nonce_or_iv_len, &ivSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(aad, aad_len, &aadSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(ciphertext, ciphertext_len, &ctSpan); s != OFSN_OK) return s;

    if (modeView != "SM4-GCM" && modeView != "SM4-CBC" && modeView != "SM4-CTR") {
      return OFSN_CRYPTO_GM_ERR_UNSUPPORTED_ALGORITHM;
    }
    if (keySpan.size() != 16U) return OFSN_CRYPTO_GM_ERR_INVALID_KEY;

    Botan::secure_vector<std::uint8_t> secKey(keySpan.begin(), keySpan.end());
    if (modeView == "SM4-GCM") {
      if (ivSpan.size() != 12U) return OFSN_ERR_INVALID_ARG;
      if (ctSpan.size() < 16U) return OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT;
      auto aead = Botan::AEAD_Mode::create_or_throw("SM4/GCM", Botan::Cipher_Dir::Decryption);
      aead->set_key(secKey);
      aead->set_associated_data(aadSpan);
      aead->start(ivSpan);
      Botan::secure_vector<std::uint8_t> buf(ctSpan.begin(), ctSpan.end());
      try {
        aead->finish(buf);
      } catch (const Botan::Exception&) {
        return OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT;
      }
      return writeBytesOutput(buf, out_buf, out_cap, out_len);
    }

    if (!aadSpan.empty() || ivSpan.size() != 16U) return OFSN_ERR_INVALID_ARG;
    if (modeView == "SM4-CBC") {
      if (ctSpan.empty() || (ctSpan.size() % 16U) != 0U) {
        return OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT;
      }
      auto cipher = Botan::Cipher_Mode::create_or_throw("SM4/CBC/PKCS7", Botan::Cipher_Dir::Decryption);
      cipher->set_key(secKey);
      cipher->start(ivSpan);
      Botan::secure_vector<std::uint8_t> buf(ctSpan.begin(), ctSpan.end());
      try {
        cipher->finish(buf);
      } catch (const Botan::Exception&) {
        return OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT;
      }
      return writeBytesOutput(buf, out_buf, out_cap, out_len);
    }

    auto stream = Botan::StreamCipher::create_or_throw("CTR(SM4)");
    stream->set_key(secKey);
    stream->set_iv(ivSpan);
    Botan::secure_vector<std::uint8_t> buf(ctSpan.size());
    if (!ctSpan.empty()) stream->cipher(ctSpan.data(), buf.data(), ctSpan.size());
    return writeBytesOutput(buf, out_buf, out_cap, out_len);
  });
}

ofsn_status_t sm2GenerateKeyPair(
    const ofsn_context_t*,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    Botan::SM2_PrivateKey key(threadRng(), Botan::EC_Group::from_name("sm2p256v1"));
    KeyPairBytes pair{};
    pair.publicKey = Botan::X509::BER_encode(key);
    const auto priv = Botan::PKCS8::BER_encode(key);
    pair.privateKey.assign(priv.begin(), priv.end());
    return encodeKeyPairResult(&pair, out_buf, out_cap, out_len);
  });
}

ofsn_status_t sm2Sign(
    const ofsn_context_t*,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const char* user_id,
    std::uint64_t user_id_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::string_view userIdView;
    std::span<const std::uint8_t> msgSpan;
    if (const auto s = checkInputSpan(private_key_der, private_key_der_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkUtf8Arg(user_id, user_id_len, &userIdView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;

    std::string sm2Params;
    if (const auto s = resolveSm2UserId(userIdView, &sm2Params); s != OFSN_OK) return s;

    std::unique_ptr<Botan::SM2_PrivateKey> privKey;
    if (const auto s = loadSm2PrivateKey(keySpan, &privKey); s != OFSN_OK) return s;

    Botan::PK_Signer signer(*privKey, threadRng(), sm2Params);
    const auto sig = signer.sign_message(msgSpan.data(), msgSpan.size(), threadRng());
    return writeBytesOutput(sig, out_buf, out_cap, out_len);
  });
}

ofsn_status_t sm2Verify(
    const ofsn_context_t*,
    const std::uint8_t* public_key_der,
    std::uint64_t public_key_der_len,
    const char* user_id,
    std::uint64_t user_id_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::string_view userIdView;
    std::span<const std::uint8_t> msgSpan;
    std::span<const std::uint8_t> sigSpan;
    if (const auto s = checkInputSpan(public_key_der, public_key_der_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkUtf8Arg(user_id, user_id_len, &userIdView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(signature, signature_len, &sigSpan); s != OFSN_OK) return s;

    std::string sm2Params;
    if (const auto s = resolveSm2UserId(userIdView, &sm2Params); s != OFSN_OK) return s;

    std::unique_ptr<Botan::SM2_PublicKey> pubKey;
    if (const auto s = loadSm2PublicKey(keySpan, &pubKey); s != OFSN_OK) return s;

    if (sigSpan.empty()) {
      *out_value = 0;
      return OFSN_OK;
    }
    try {
      Botan::PK_Verifier verifier(*pubKey, sm2Params);
      const bool ok = verifier.verify_message(msgSpan.data(), msgSpan.size(), sigSpan.data(), sigSpan.size());
      *out_value = ok ? 1 : 0;
      return OFSN_OK;
    } catch (const Botan::Decoding_Error&) {
      *out_value = 0;
      return OFSN_OK;
    }
  });
}

ofsn_status_t sm2Encrypt(
    const ofsn_context_t*,
    const std::uint8_t* public_key_der,
    std::uint64_t public_key_der_len,
    const std::uint8_t* plaintext,
    std::uint64_t plaintext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> ptSpan;
    if (const auto s = checkInputSpan(public_key_der, public_key_der_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(plaintext, plaintext_len, &ptSpan); s != OFSN_OK) return s;

    std::unique_ptr<Botan::SM2_PublicKey> pubKey;
    if (const auto s = loadSm2PublicKey(keySpan, &pubKey); s != OFSN_OK) return s;

    Botan::PK_Encryptor_EME enc(*pubKey, threadRng(), "SM3");
    if (out_buf == nullptr && out_cap == 0ULL) {
      // 探测阶段返回 SM2 ASN.1 DER 密文理论上限，避免随机 k 导致两阶段长度波动触发 BUFFER_TOO_SMALL。
      *out_len = static_cast<std::uint64_t>(enc.ciphertext_length(ptSpan.size()));
      return OFSN_OK;
    }
    const auto ct = enc.encrypt(ptSpan, threadRng());
    return writeBytesOutput(ct, out_buf, out_cap, out_len);
  });
}

ofsn_status_t sm2Decrypt(
    const ofsn_context_t*,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const std::uint8_t* ciphertext,
    std::uint64_t ciphertext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> ctSpan;
    if (const auto s = checkInputSpan(private_key_der, private_key_der_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(ciphertext, ciphertext_len, &ctSpan); s != OFSN_OK) return s;

    std::unique_ptr<Botan::SM2_PrivateKey> privKey;
    if (const auto s = loadSm2PrivateKey(keySpan, &privKey); s != OFSN_OK) return s;
    if (ctSpan.empty()) return OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT;

    Botan::PK_Decryptor_EME dec(*privKey, threadRng(), "SM3");
    try {
      const auto pt = dec.decrypt(ctSpan);
      return writeBytesOutput(pt, out_buf, out_cap, out_len);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT;
    }
  });
}

}  // namespace ofsl::crypto_gm

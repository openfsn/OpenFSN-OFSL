// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_pqc 后量子密码（FIPS 203 ML-KEM / FIPS 204 ML-DSA / FIPS 205 SLH-DSA）Botan 3.7.1 封装。

#include "crypto_pqc_core.h"

#include "../ofstd/ofstd_canonical_json.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "ofsn_random.h"
#include "ofsn_utf8.h"

#include <botan/exceptn.h>
#include <botan/mem_ops.h>
#include <botan/ml_dsa.h>
#include <botan/ml_kem.h>
#include <botan/pubkey.h>
#include <botan/rng.h>
#include <botan/slh_dsa.h>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>

namespace ofsl::crypto_pqc {

// 前向声明 Generator 在 crypto_pqc_c_api.cpp 生成的 Canonical JSON 编码器。
ofsn_status_t generatedCanonicalEncodeKeyPairBytes(
    const KeyPairBytes& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalEncodeKemEncapsulateResult(
    const KemEncapsulateResult& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace {

constexpr std::uint64_t kDefaultJsonOutputBudgetBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint32_t kMaxJsonDepth = 64U;
constexpr std::uint64_t kMaxJsonNodes = 65536ULL;

// RAII 安全清零守卫：确保作用域正常或异常退出时强制擦除临时私钥与共享密钥缓冲区。
template <typename Container>
struct SecureZeroGuard final {
  Container& buf;
  explicit SecureZeroGuard(Container& target) noexcept : buf(target) {}
  ~SecureZeroGuard() noexcept {
    if (!buf.empty()) {
      ofsl::runtime::l0::secure_zero(buf.data(), buf.size());
    }
  }
  SecureZeroGuard(const SecureZeroGuard&) = delete;
  SecureZeroGuard& operator=(const SecureZeroGuard&) = delete;
};

class OfslPqcRng final : public Botan::RandomNumberGenerator {
public:
  bool accepts_input() const override { return false; }
  std::string name() const override { return "OFSL-PQC-RNG"; }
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

OfslPqcRng& threadRng() noexcept {
  thread_local OfslPqcRng rng;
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
    return OFSN_CRYPTO_PQC_ERR_INVALID_CIPHERTEXT;
  }
  if (dynamic_cast<const Botan::Lookup_Error*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Not_Implemented*>(&ex) != nullptr) {
    return OFSN_CRYPTO_PQC_ERR_UNSUPPORTED_ALGORITHM;
  }
  if (dynamic_cast<const Botan::Invalid_Key_Length*>(&ex) != nullptr) {
    return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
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
    ofsl::runtime::l0::secure_zero(pair->privateKey.data(), pair->privateKey.size());
  }
  pair->privateKey.clear();
  pair->publicKey.clear();
  return status;
}

ofsn_status_t encodeKemResult(KemEncapsulateResult* result,
                              std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              std::uint64_t* outLen) noexcept {
  if (result == nullptr) return OFSN_ERR_NULL_PTR;
  const ofsl::ofstd::JsonBudget budget{
      kDefaultJsonOutputBudgetBytes, kDefaultJsonOutputBudgetBytes, kMaxJsonDepth, kMaxJsonNodes};
  const auto status = generatedCanonicalEncodeKemEncapsulateResult(
      *result, outBuf, outCap, outLen, budget);
  if (!result->sharedSecret.empty()) {
    ofsl::runtime::l0::secure_zero(result->sharedSecret.data(), result->sharedSecret.size());
  }
  result->sharedSecret.clear();
  result->ciphertext.clear();
  return status;
}

ofsn_status_t resolveMlKemMode(std::string_view variant, Botan::ML_KEM_Mode* outMode) noexcept {
  if (variant == "ML-KEM-512") *outMode = Botan::ML_KEM_Mode::ML_KEM_512;
  else if (variant == "ML-KEM-768") *outMode = Botan::ML_KEM_Mode::ML_KEM_768;
  else if (variant == "ML-KEM-1024") *outMode = Botan::ML_KEM_Mode::ML_KEM_1024;
  else return OFSN_CRYPTO_PQC_ERR_UNSUPPORTED_ALGORITHM;
  return OFSN_OK;
}

ofsn_status_t resolveMlDsaMode(std::string_view variant, Botan::ML_DSA_Mode* outMode) noexcept {
  // Botan 3.7.1 内部枚举将 FIPS 204 ML-DSA-44/65/87 命名为 ML_DSA_4x4/6x5/8x7。
  if (variant == "ML-DSA-44") *outMode = Botan::ML_DSA_Mode::ML_DSA_4x4;
  else if (variant == "ML-DSA-65") *outMode = Botan::ML_DSA_Mode::ML_DSA_6x5;
  else if (variant == "ML-DSA-87") *outMode = Botan::ML_DSA_Mode::ML_DSA_8x7;
  else return OFSN_CRYPTO_PQC_ERR_UNSUPPORTED_ALGORITHM;
  return OFSN_OK;
}

ofsn_status_t resolveSlhDsaParams(std::string_view variant, Botan::SLH_DSA_Parameters* outParams) {
  if (!variant.starts_with("SLH-DSA-SHA2-") && !variant.starts_with("SLH-DSA-SHAKE-")) {
    return OFSN_CRYPTO_PQC_ERR_UNSUPPORTED_ALGORITHM;
  }
  try {
    const auto params = Botan::SLH_DSA_Parameters::create(variant);
    if (!params.is_slh_dsa() || !params.is_available()) {
      return OFSN_CRYPTO_PQC_ERR_UNSUPPORTED_ALGORITHM;
    }
    *outParams = params;
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_PQC_ERR_UNSUPPORTED_ALGORITHM;
  }
}

}  // namespace

ofsn_status_t mlKemGenerateKeyPair(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    Botan::ML_KEM_Mode mode(Botan::ML_KEM_Mode::ML_KEM_768);
    if (const auto s = resolveMlKemMode(variantView, &mode); s != OFSN_OK) return s;

    Botan::ML_KEM_PrivateKey key(threadRng(), mode);
    KeyPairBytes pair{};
    SecureZeroGuard<std::vector<std::uint8_t>> privGuard(pair.privateKey);
    pair.publicKey = key.raw_public_key_bits();
    auto priv = key.raw_private_key_bits();
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> rawPrivGuard(priv);
    pair.privateKey.assign(priv.begin(), priv.end());
    return encodeKeyPairResult(&pair, out_buf, out_cap, out_len);
  });
}

ofsn_status_t mlKemEncapsulate(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* public_key,
    std::uint64_t public_key_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> pubSpan;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(public_key, public_key_len, &pubSpan); s != OFSN_OK) return s;

    Botan::ML_KEM_Mode mode(Botan::ML_KEM_Mode::ML_KEM_768);
    if (const auto s = resolveMlKemMode(variantView, &mode); s != OFSN_OK) return s;
    if (pubSpan.empty()) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;

    try {
      Botan::ML_KEM_PublicKey pub(pubSpan, mode);
      if (!pub.check_key(threadRng(), false)) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
      Botan::PK_KEM_Encryptor enc(pub, "Raw");
      const auto encap = enc.encrypt(threadRng(), 32U);
      KemEncapsulateResult res{};
      SecureZeroGuard<std::vector<std::uint8_t>> ssGuard(res.sharedSecret);
      res.ciphertext = encap.encapsulated_shared_key();
      res.sharedSecret.assign(encap.shared_key().begin(), encap.shared_key().end());
      return encodeKemResult(&res, out_buf, out_cap, out_len);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    }
  });
}

ofsn_status_t mlKemDecapsulate(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* private_key,
    std::uint64_t private_key_len,
    const std::uint8_t* ciphertext,
    std::uint64_t ciphertext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> privSpan;
    std::span<const std::uint8_t> ctSpan;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(private_key, private_key_len, &privSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(ciphertext, ciphertext_len, &ctSpan); s != OFSN_OK) return s;

    Botan::ML_KEM_Mode mode(Botan::ML_KEM_Mode::ML_KEM_768);
    if (const auto s = resolveMlKemMode(variantView, &mode); s != OFSN_OK) return s;
    if (privSpan.empty()) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;

    std::unique_ptr<Botan::ML_KEM_PrivateKey> priv;
    try {
      priv = std::make_unique<Botan::ML_KEM_PrivateKey>(privSpan, mode);
      if (!priv->check_key(threadRng(), false)) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    }

    try {
      Botan::PK_KEM_Decryptor dec(*priv, threadRng(), "Raw");
      if (ctSpan.size() != dec.encapsulated_key_length()) {
        return OFSN_CRYPTO_PQC_ERR_INVALID_CIPHERTEXT;
      }
      auto ss = dec.decrypt(ctSpan, 32U);
      SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ssGuard(ss);
      return writeBytesOutput(ss, out_buf, out_cap, out_len);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_PQC_ERR_INVALID_CIPHERTEXT;
    }
  });
}

ofsn_status_t mlDsaGenerateKeyPair(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    Botan::ML_DSA_Mode mode(Botan::ML_DSA_Mode::ML_DSA_6x5);
    if (const auto s = resolveMlDsaMode(variantView, &mode); s != OFSN_OK) return s;

    Botan::ML_DSA_PrivateKey key(threadRng(), mode);
    KeyPairBytes pair{};
    SecureZeroGuard<std::vector<std::uint8_t>> privGuard(pair.privateKey);
    pair.publicKey = key.raw_public_key_bits();
    auto priv = key.raw_private_key_bits();
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> rawPrivGuard(priv);
    pair.privateKey.assign(priv.begin(), priv.end());
    return encodeKeyPairResult(&pair, out_buf, out_cap, out_len);
  });
}

ofsn_status_t mlDsaSign(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* private_key,
    std::uint64_t private_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> privSpan;
    std::span<const std::uint8_t> msgSpan;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(private_key, private_key_len, &privSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;

    Botan::ML_DSA_Mode mode(Botan::ML_DSA_Mode::ML_DSA_6x5);
    if (const auto s = resolveMlDsaMode(variantView, &mode); s != OFSN_OK) return s;
    if (privSpan.empty()) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;

    std::unique_ptr<Botan::ML_DSA_PrivateKey> priv;
    try {
      priv = std::make_unique<Botan::ML_DSA_PrivateKey>(privSpan, mode);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    }

    Botan::PK_Signer signer(*priv, threadRng(), "Randomized");
    const auto sig = signer.sign_message(msgSpan.data(), msgSpan.size(), threadRng());
    return writeBytesOutput(sig, out_buf, out_cap, out_len);
  });
}

ofsn_status_t mlDsaVerify(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* public_key,
    std::uint64_t public_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> pubSpan;
    std::span<const std::uint8_t> msgSpan;
    std::span<const std::uint8_t> sigSpan;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(public_key, public_key_len, &pubSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(signature, signature_len, &sigSpan); s != OFSN_OK) return s;

    Botan::ML_DSA_Mode mode(Botan::ML_DSA_Mode::ML_DSA_6x5);
    if (const auto s = resolveMlDsaMode(variantView, &mode); s != OFSN_OK) return s;
    if (pubSpan.empty()) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;

    std::unique_ptr<Botan::ML_DSA_PublicKey> pub;
    try {
      pub = std::make_unique<Botan::ML_DSA_PublicKey>(pubSpan, mode);
      if (!pub->check_key(threadRng(), false)) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    }

    if (sigSpan.empty()) {
      *out_value = 0;
      return OFSN_OK;
    }
    try {
      Botan::PK_Verifier verifier(*pub, "");
      const bool ok = verifier.verify_message(msgSpan.data(), msgSpan.size(), sigSpan.data(), sigSpan.size());
      *out_value = ok ? 1 : 0;
      return OFSN_OK;
    } catch (const Botan::Decoding_Error&) {
      *out_value = 0;
      return OFSN_OK;
    }
  });
}

ofsn_status_t slhDsaGenerateKeyPair(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    auto params = Botan::SLH_DSA_Parameters::create(
        Botan::SLH_DSA_Parameter_Set::SLHDSA128Small, Botan::SLH_DSA_Hash_Type::Sha256);
    if (const auto s = resolveSlhDsaParams(variantView, &params); s != OFSN_OK) return s;

    Botan::SLH_DSA_PrivateKey key(threadRng(), params);
    KeyPairBytes pair{};
    SecureZeroGuard<std::vector<std::uint8_t>> privGuard(pair.privateKey);
    pair.publicKey = key.raw_public_key_bits();
    auto priv = key.raw_private_key_bits();
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> rawPrivGuard(priv);
    pair.privateKey.assign(priv.begin(), priv.end());
    return encodeKeyPairResult(&pair, out_buf, out_cap, out_len);
  });
}

ofsn_status_t slhDsaSign(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* private_key,
    std::uint64_t private_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> privSpan;
    std::span<const std::uint8_t> msgSpan;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(private_key, private_key_len, &privSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;

    auto params = Botan::SLH_DSA_Parameters::create(
        Botan::SLH_DSA_Parameter_Set::SLHDSA128Small, Botan::SLH_DSA_Hash_Type::Sha256);
    if (const auto s = resolveSlhDsaParams(variantView, &params); s != OFSN_OK) return s;
    if (privSpan.empty()) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;

    std::unique_ptr<Botan::SLH_DSA_PrivateKey> priv;
    try {
      priv = std::make_unique<Botan::SLH_DSA_PrivateKey>(privSpan, params);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    }

    Botan::PK_Signer signer(*priv, threadRng(), "Randomized");
    const auto sig = signer.sign_message(msgSpan.data(), msgSpan.size(), threadRng());
    return writeBytesOutput(sig, out_buf, out_cap, out_len);
  });
}

ofsn_status_t slhDsaVerify(
    const ofsn_context_t*,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* public_key,
    std::uint64_t public_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view variantView;
    std::span<const std::uint8_t> pubSpan;
    std::span<const std::uint8_t> msgSpan;
    std::span<const std::uint8_t> sigSpan;
    if (const auto s = checkUtf8Arg(variant, variant_len, &variantView); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(public_key, public_key_len, &pubSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(signature, signature_len, &sigSpan); s != OFSN_OK) return s;

    auto params = Botan::SLH_DSA_Parameters::create(
        Botan::SLH_DSA_Parameter_Set::SLHDSA128Small, Botan::SLH_DSA_Hash_Type::Sha256);
    if (const auto s = resolveSlhDsaParams(variantView, &params); s != OFSN_OK) return s;
    if (pubSpan.empty()) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;

    std::unique_ptr<Botan::SLH_DSA_PublicKey> pub;
    try {
      pub = std::make_unique<Botan::SLH_DSA_PublicKey>(pubSpan, params);
      if (!pub->check_key(threadRng(), false)) return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_PQC_ERR_INVALID_KEY;
    }

    if (sigSpan.empty()) {
      *out_value = 0;
      return OFSN_OK;
    }
    try {
      Botan::PK_Verifier verifier(*pub, "");
      const bool ok = verifier.verify_message(msgSpan.data(), msgSpan.size(), sigSpan.data(), sigSpan.size());
      *out_value = ok ? 1 : 0;
      return OFSN_OK;
    } catch (const Botan::Decoding_Error&) {
      *out_value = 0;
      return OFSN_OK;
    }
  });
}

}  // namespace ofsl::crypto_pqc

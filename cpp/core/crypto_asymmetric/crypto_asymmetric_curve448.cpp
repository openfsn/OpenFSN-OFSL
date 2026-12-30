// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_asymmetric Curve448（Ed448 / X448）Botan 3.7.1 实现。

#include "crypto_asymmetric_core.h"
#include "../ofstd/ofstd_canonical_json.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include "ofsn_random.h"

#include <botan/ed448.h>
#include <botan/exceptn.h>
#include <botan/mem_ops.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/rng.h>
#include <botan/secmem.h>
#include <botan/x448.h>
#include <botan/x509_key.h>

#include <array>
#include <cstdint>
#include <cstring>
#include <exception>
#include <limits>
#include <memory>
#include <new>
#include <span>
#include <stdexcept>
#include <string>

// 引用 Botan 静态库内置的 RFC 8032 Ed448ctx 内部签名/验签例程（不修改 third_party/botan 源码）。
namespace Botan {
std::array<std::uint8_t, 114> sign_message(std::span<const std::uint8_t, 57> sk,
                                           std::span<const std::uint8_t, 57> pk,
                                           bool f,
                                           std::span<const std::uint8_t> context,
                                           std::span<const std::uint8_t> msg);

bool verify_signature(std::span<const std::uint8_t, 57> pk,
                      bool phflag,
                      std::span<const std::uint8_t> context,
                      std::span<const std::uint8_t> sig,
                      std::span<const std::uint8_t> msg);
}  // namespace Botan

namespace ofsl::crypto_asymmetric {

ofsn_status_t generatedCanonicalEncodeKeyPairBytes(
    const KeyPairBytes& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace {

inline constexpr std::size_t kMaxEd448ContextBytes = 255U;
constexpr std::uint64_t kDefaultJsonOutputBudgetBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint32_t kMaxJsonDepth = 64U;
constexpr std::uint64_t kMaxJsonNodes = 65536ULL;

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

class OfslCurve448Rng final : public Botan::RandomNumberGenerator {
public:
  bool accepts_input() const override { return false; }
  std::string name() const override { return "OFSL-Curve448-RNG"; }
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

OfslCurve448Rng& threadRng() noexcept {
  thread_local OfslCurve448Rng rng;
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
  if (outBuf == nullptr && outCap == 0ULL) {
    return OFSN_OK;
  }
  if (outCap < bytes.size()) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!bytes.empty()) {
    std::memcpy(outBuf, bytes.data(), bytes.size());
  }
  return OFSN_OK;
}

ofsn_status_t encodeKeyPairResult(KeyPairBytes* pair,
                                  std::uint8_t* outBuf,
                                  std::uint64_t outCap,
                                  std::uint64_t* outLen) noexcept {
  if (pair == nullptr) return OFSN_ERR_NULL_PTR;
  const ofsl::ofstd::JsonBudget budget{
      kDefaultJsonOutputBudgetBytes, kDefaultJsonOutputBudgetBytes, kMaxJsonDepth, kMaxJsonNodes};
  const auto status = generatedCanonicalEncodeKeyPairBytes(
      *pair, outBuf, outCap, outLen, budget);
  if (!pair->privateKey.empty()) {
    Botan::secure_scrub_memory(pair->privateKey.data(), pair->privateKey.size());
  }
  pair->privateKey.clear();
  pair->publicKey.clear();
  return status;
}

ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept {
  if (dynamic_cast<const Botan::Lookup_Error*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Not_Implemented*>(&ex) != nullptr) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  if (dynamic_cast<const Botan::Invalid_Key_Length*>(&ex) != nullptr) {
    return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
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

ofsn_status_t loadEd448PrivateKey(std::span<const std::uint8_t> der,
                                  std::unique_ptr<Botan::Ed448_PrivateKey>* outKey) {
  if (der.empty()) return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  try {
    auto base = Botan::PKCS8::load_key(der);
    auto* ed = dynamic_cast<Botan::Ed448_PrivateKey*>(base.get());
    if (ed == nullptr || !ed->check_key(threadRng(), false)) {
      return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
    }
    base.release();
    outKey->reset(ed);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  }
}

ofsn_status_t loadEd448PublicKey(std::span<const std::uint8_t> der,
                                 std::unique_ptr<Botan::Ed448_PublicKey>* outKey) {
  if (der.empty()) return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  try {
    auto base = Botan::X509::load_key(der);
    auto* ed = dynamic_cast<Botan::Ed448_PublicKey*>(base.get());
    if (ed == nullptr || !ed->check_key(threadRng(), false)) {
      return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
    }
    base.release();
    outKey->reset(ed);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  }
}

ofsn_status_t loadX448PrivateKey(std::span<const std::uint8_t> der,
                                 std::unique_ptr<Botan::X448_PrivateKey>* outKey) {
  if (der.empty()) return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  try {
    auto base = Botan::PKCS8::load_key(der);
    auto* xk = dynamic_cast<Botan::X448_PrivateKey*>(base.get());
    if (xk == nullptr || !xk->check_key(threadRng(), false)) {
      return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
    }
    base.release();
    outKey->reset(xk);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  }
}

ofsn_status_t loadX448PublicKey(std::span<const std::uint8_t> der,
                                std::unique_ptr<Botan::X448_PublicKey>* outKey) {
  if (der.empty()) return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  try {
    auto base = Botan::X509::load_key(der);
    auto* xk = dynamic_cast<Botan::X448_PublicKey*>(base.get());
    if (xk == nullptr || !xk->check_key(threadRng(), false)) {
      return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
    }
    base.release();
    outKey->reset(xk);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
  }
}

}  // namespace

ofsn_status_t ed448GenerateKeyPair(
    const ofsn_context_t*,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    Botan::Ed448_PrivateKey key(threadRng());
    KeyPairBytes pair{};
    SecureZeroGuard<std::vector<std::uint8_t>> privGuard(pair.privateKey);
    pair.publicKey = Botan::X509::BER_encode(key);
    auto priv = Botan::PKCS8::BER_encode(key);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> privVecGuard(priv);
    pair.privateKey.assign(priv.begin(), priv.end());
    return encodeKeyPairResult(&pair, out_buf, out_cap, out_len);
  });
}

ofsn_status_t ed448Sign(
    const ofsn_context_t*,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const std::uint8_t* ed448_context,
    std::uint64_t ed448_context_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> ctxSpan;
    std::span<const std::uint8_t> msgSpan;
    if (const auto s = checkInputSpan(private_key_der, private_key_der_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(ed448_context, ed448_context_len, &ctxSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;
    if (ctxSpan.size() > kMaxEd448ContextBytes) return OFSN_ERR_INVALID_ARG;

    std::unique_ptr<Botan::Ed448_PrivateKey> priv;
    if (const auto s = loadEd448PrivateKey(keySpan, &priv); s != OFSN_OK) return s;

    if (ctxSpan.empty()) {
      Botan::PK_Signer signer(*priv, threadRng(), "Pure");
      const auto sig = signer.sign_message(msgSpan.data(), msgSpan.size(), threadRng());
      return writeBytesOutput(sig, out_buf, out_cap, out_len);
    }

    auto skRaw = priv->raw_private_key_bits();
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> skGuard(skRaw);
    const auto pkRaw = priv->raw_public_key_bits();
    if (skRaw.size() != 57U || pkRaw.size() != 57U) return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
    const auto sig = Botan::sign_message(
        std::span<const std::uint8_t, 57>(skRaw.data(), 57U),
        std::span<const std::uint8_t, 57>(pkRaw.data(), 57U),
        false,
        ctxSpan,
        msgSpan);
    return writeBytesOutput(sig, out_buf, out_cap, out_len);
  });
}

ofsn_status_t ed448Verify(
    const ofsn_context_t*,
    const std::uint8_t* public_key_der,
    std::uint64_t public_key_der_len,
    const std::uint8_t* ed448_context,
    std::uint64_t ed448_context_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> ctxSpan;
    std::span<const std::uint8_t> msgSpan;
    std::span<const std::uint8_t> sigSpan;
    if (const auto s = checkInputSpan(public_key_der, public_key_der_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(ed448_context, ed448_context_len, &ctxSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(message, message_len, &msgSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(signature, signature_len, &sigSpan); s != OFSN_OK) return s;
    if (ctxSpan.size() > kMaxEd448ContextBytes) return OFSN_ERR_INVALID_ARG;

    std::unique_ptr<Botan::Ed448_PublicKey> pub;
    if (const auto s = loadEd448PublicKey(keySpan, &pub); s != OFSN_OK) return s;

    if (sigSpan.size() != 114U) {
      *out_value = 0;
      return OFSN_OK;
    }

    try {
      bool ok = false;
      if (ctxSpan.empty()) {
        Botan::PK_Verifier verifier(*pub, "Pure");
        ok = verifier.verify_message(msgSpan.data(), msgSpan.size(), sigSpan.data(), sigSpan.size());
      } else {
        const auto pkRaw = pub->raw_public_key_bits();
        if (pkRaw.size() != 57U) return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
        ok = Botan::verify_signature(
            std::span<const std::uint8_t, 57>(pkRaw.data(), 57U),
            false,
            ctxSpan,
            sigSpan,
            msgSpan);
      }
      *out_value = ok ? 1 : 0;
      return OFSN_OK;
    } catch (const Botan::Decoding_Error&) {
      *out_value = 0;
      return OFSN_OK;
    }
  });
}

ofsn_status_t x448GenerateKeyPair(
    const ofsn_context_t*,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    Botan::X448_PrivateKey key(threadRng());
    KeyPairBytes pair{};
    SecureZeroGuard<std::vector<std::uint8_t>> privGuard(pair.privateKey);
    pair.publicKey = Botan::X509::BER_encode(key);
    auto priv = Botan::PKCS8::BER_encode(key);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> privVecGuard(priv);
    pair.privateKey.assign(priv.begin(), priv.end());
    return encodeKeyPairResult(&pair, out_buf, out_cap, out_len);
  });
}

ofsn_status_t x448DeriveSharedSecret(
    const ofsn_context_t*,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const std::uint8_t* peer_public_key_der,
    std::uint64_t peer_public_key_der_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> privSpan;
    std::span<const std::uint8_t> peerSpan;
    if (const auto s = checkInputSpan(private_key_der, private_key_der_len, &privSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(peer_public_key_der, peer_public_key_der_len, &peerSpan); s != OFSN_OK) {
      return s;
    }

    std::unique_ptr<Botan::X448_PrivateKey> priv;
    std::unique_ptr<Botan::X448_PublicKey> peer;
    if (const auto s = loadX448PrivateKey(privSpan, &priv); s != OFSN_OK) return s;
    if (const auto s = loadX448PublicKey(peerSpan, &peer); s != OFSN_OK) return s;

    try {
      Botan::PK_Key_Agreement ka(*priv, threadRng(), "Raw");
      auto secret = ka.derive_key(0U, peer->raw_public_key_bits());
      auto bits = secret.bits_of();
      SecureZeroGuard<Botan::secure_vector<std::uint8_t>> secretGuard(bits);
      if (bits.size() != 56U) return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
      return writeBytesOutput(bits, out_buf, out_cap, out_len);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY;
    }
  });
}

}  // namespace ofsl::crypto_asymmetric

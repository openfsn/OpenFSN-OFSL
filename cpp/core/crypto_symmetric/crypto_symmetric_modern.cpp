// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_symmetric 现代扩展能力（XChaCha20-Poly1305、AES-SIV 与 AES-KW）Botan 3.7.1 实现。

#include "crypto_symmetric_core.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <botan/aead.h>
#include <botan/block_cipher.h>
#include <botan/exceptn.h>
#include <botan/nist_keywrap.h>
#include <botan/secmem.h>

#include <cstdint>
#include <cstring>
#include <exception>
#include <limits>
#include <new>
#include <span>
#include <stdexcept>
#include <string>

namespace ofsl::crypto_symmetric {
namespace {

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

Botan::secure_vector<std::uint8_t> copyToSecure(std::span<const std::uint8_t> bytes) {
  return Botan::secure_vector<std::uint8_t>(bytes.begin(), bytes.end());
}

// RAII 安全清零守卫：确保作用域退出时（含异常提前返回）强制清零敏感键值缓冲区。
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

ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept {
  if (dynamic_cast<const Botan::Invalid_Authentication_Tag*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Integrity_Failure*>(&ex) != nullptr) {
    return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;
  }
  if (dynamic_cast<const Botan::Lookup_Error*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Not_Implemented*>(&ex) != nullptr) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  if (dynamic_cast<const Botan::Invalid_Key_Length*>(&ex) != nullptr) {
    return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY;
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

ofsn_status_t resolveAesSivAlgo(std::size_t keyLen, std::string* outName) noexcept {
  if (keyLen == 32U) *outName = "AES-128/SIV";
  else if (keyLen == 48U) *outName = "AES-192/SIV";
  else if (keyLen == 64U) *outName = "AES-256/SIV";
  else return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY;
  return OFSN_OK;
}

ofsn_status_t resolveAesKwCipherName(std::size_t kekLen, std::string* outName) noexcept {
  if (kekLen == 16U) *outName = "AES-128";
  else if (kekLen == 24U) *outName = "AES-192";
  else if (kekLen == 32U) *outName = "AES-256";
  else return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t xchacha20Poly1305Encrypt(
    const ofsn_context_t*,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce24,
    std::uint64_t nonce24_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    const std::uint8_t* plaintext,
    std::uint64_t plaintext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> nonceSpan;
    std::span<const std::uint8_t> aadSpan;
    std::span<const std::uint8_t> ptSpan;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(nonce24, nonce24_len, &nonceSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(aad, aad_len, &aadSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(plaintext, plaintext_len, &ptSpan); s != OFSN_OK) return s;

    if (keySpan.size() != 32U) return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY;
    if (nonceSpan.size() != 24U) return OFSN_ERR_INVALID_ARG;

    auto aead = Botan::AEAD_Mode::create_or_throw("ChaCha20Poly1305", Botan::Cipher_Dir::Encryption);
    auto secKey = copyToSecure(keySpan);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> keyGuard(secKey);
    aead->set_key(secKey);
    aead->set_associated_data(aadSpan);
    aead->start(nonceSpan);
    Botan::secure_vector<std::uint8_t> buf(ptSpan.begin(), ptSpan.end());
    aead->finish(buf);
    return writeBytesOutput(buf, out_buf, out_cap, out_len);
  });
}

ofsn_status_t xchacha20Poly1305Decrypt(
    const ofsn_context_t*,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce24,
    std::uint64_t nonce24_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    const std::uint8_t* ciphertext,
    std::uint64_t ciphertext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> nonceSpan;
    std::span<const std::uint8_t> aadSpan;
    std::span<const std::uint8_t> ctSpan;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(nonce24, nonce24_len, &nonceSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(aad, aad_len, &aadSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(ciphertext, ciphertext_len, &ctSpan); s != OFSN_OK) return s;

    if (keySpan.size() != 32U) return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY;
    if (nonceSpan.size() != 24U) return OFSN_ERR_INVALID_ARG;
    if (ctSpan.size() < 16U) return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;

    auto aead = Botan::AEAD_Mode::create_or_throw("ChaCha20Poly1305", Botan::Cipher_Dir::Decryption);
    auto secKey = copyToSecure(keySpan);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> keyGuard(secKey);
    aead->set_key(secKey);
    aead->set_associated_data(aadSpan);
    aead->start(nonceSpan);
    Botan::secure_vector<std::uint8_t> buf(ctSpan.begin(), ctSpan.end());
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ptGuard(buf);
    try {
      aead->finish(buf);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;
    }
    return writeBytesOutput(buf, out_buf, out_cap, out_len);
  });
}

ofsn_status_t aesSivEncrypt(
    const ofsn_context_t*,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce,
    std::uint64_t nonce_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    const std::uint8_t* plaintext,
    std::uint64_t plaintext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> nonceSpan;
    std::span<const std::uint8_t> aadSpan;
    std::span<const std::uint8_t> ptSpan;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(nonce, nonce_len, &nonceSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(aad, aad_len, &aadSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(plaintext, plaintext_len, &ptSpan); s != OFSN_OK) return s;

    std::string algo;
    if (const auto s = resolveAesSivAlgo(keySpan.size(), &algo); s != OFSN_OK) return s;

    auto aead = Botan::AEAD_Mode::create_or_throw(algo, Botan::Cipher_Dir::Encryption);
    auto secKey = copyToSecure(keySpan);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> keyGuard(secKey);
    aead->set_key(secKey);
    if (!aadSpan.empty()) aead->set_associated_data(aadSpan);
    aead->start(nonceSpan);
    Botan::secure_vector<std::uint8_t> buf(ptSpan.begin(), ptSpan.end());
    aead->finish(buf);
    return writeBytesOutput(buf, out_buf, out_cap, out_len);
  });
}

ofsn_status_t aesSivDecrypt(
    const ofsn_context_t*,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce,
    std::uint64_t nonce_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    const std::uint8_t* ciphertext,
    std::uint64_t ciphertext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> nonceSpan;
    std::span<const std::uint8_t> aadSpan;
    std::span<const std::uint8_t> ctSpan;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(nonce, nonce_len, &nonceSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(aad, aad_len, &aadSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(ciphertext, ciphertext_len, &ctSpan); s != OFSN_OK) return s;

    std::string algo;
    if (const auto s = resolveAesSivAlgo(keySpan.size(), &algo); s != OFSN_OK) return s;
    if (ctSpan.size() < 16U) return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;

    auto aead = Botan::AEAD_Mode::create_or_throw(algo, Botan::Cipher_Dir::Decryption);
    auto secKey = copyToSecure(keySpan);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> keyGuard(secKey);
    aead->set_key(secKey);
    if (!aadSpan.empty()) aead->set_associated_data(aadSpan);
    aead->start(nonceSpan);
    Botan::secure_vector<std::uint8_t> buf(ctSpan.begin(), ctSpan.end());
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ptGuard(buf);
    try {
      aead->finish(buf);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;
    }
    return writeBytesOutput(buf, out_buf, out_cap, out_len);
  });
}

ofsn_status_t aesKwWrap(
    const ofsn_context_t*,
    const std::uint8_t* kek,
    std::uint64_t kek_len,
    const std::uint8_t* plaintext_key,
    std::uint64_t plaintext_key_len,
    std::int32_t padded,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> kekSpan;
    std::span<const std::uint8_t> ptSpan;
    if (const auto s = checkInputSpan(kek, kek_len, &kekSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(plaintext_key, plaintext_key_len, &ptSpan); s != OFSN_OK) return s;

    std::string cipherName;
    if (const auto s = resolveAesKwCipherName(kekSpan.size(), &cipherName); s != OFSN_OK) return s;
    if (padded == 0) {
      if (ptSpan.size() < 16U || (ptSpan.size() % 8U) != 0U) return OFSN_ERR_INVALID_ARG;
    } else if (ptSpan.empty()) {
      return OFSN_ERR_INVALID_ARG;
    }

    auto bc = Botan::BlockCipher::create_or_throw(cipherName);
    auto secKek = copyToSecure(kekSpan);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> kekGuard(secKek);
    bc->set_key(secKek);
    const auto wrapped = (padded != 0)
        ? Botan::nist_key_wrap_padded(ptSpan.data(), ptSpan.size(), *bc)
        : Botan::nist_key_wrap(ptSpan.data(), ptSpan.size(), *bc);
    return writeBytesOutput(wrapped, out_buf, out_cap, out_len);
  });
}

ofsn_status_t aesKwUnwrap(
    const ofsn_context_t*,
    const std::uint8_t* kek,
    std::uint64_t kek_len,
    const std::uint8_t* wrapped_key,
    std::uint64_t wrapped_key_len,
    std::int32_t padded,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> kekSpan;
    std::span<const std::uint8_t> ctSpan;
    if (const auto s = checkInputSpan(kek, kek_len, &kekSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(wrapped_key, wrapped_key_len, &ctSpan); s != OFSN_OK) return s;

    std::string cipherName;
    if (const auto s = resolveAesKwCipherName(kekSpan.size(), &cipherName); s != OFSN_OK) return s;
    if (ctSpan.size() < 16U || (ctSpan.size() % 8U) != 0U) {
      return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;
    }

    auto bc = Botan::BlockCipher::create_or_throw(cipherName);
    auto secKek = copyToSecure(kekSpan);
    SecureZeroGuard<Botan::secure_vector<std::uint8_t>> kekGuard(secKek);
    bc->set_key(secKek);
    try {
      auto pt = (padded != 0)
          ? Botan::nist_key_unwrap_padded(ctSpan.data(), ctSpan.size(), *bc)
          : Botan::nist_key_unwrap(ctSpan.data(), ctSpan.size(), *bc);
      SecureZeroGuard<Botan::secure_vector<std::uint8_t>> ptGuard(pt);
      return writeBytesOutput(pt, out_buf, out_cap, out_len);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;
    }
  });
}

}  // namespace ofsl::crypto_symmetric

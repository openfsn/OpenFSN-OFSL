// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_symmetric 核心实现（AES-GCM/CBC/CTR/CCM 与 ChaCha20/ChaCha20-Poly1305）及 C ABI 锚点。

#include "crypto_symmetric_core.h"

#include "../crypto_primitives/crypto_primitives.hpp"
#include "../ofstd/ofstd_binary.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "ofsn_exception_status.h"
#include "ofsn_random.h"

#include <botan/cipher_mode.h>
#include <botan/exceptn.h>
#include <botan/stream_cipher.h>

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <limits>
#include <new>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::crypto_symmetric {
namespace {

inline constexpr std::size_t kKeyLen = 32;
inline constexpr std::size_t kKeyLen192 = 24;
inline constexpr std::size_t kKeyLen128 = 16;
inline constexpr std::size_t kIvGcm = 12;
inline constexpr std::size_t kTagGcm = 16;
inline constexpr std::size_t kIvCbc = 16;
inline constexpr std::size_t kIvCtr = 16;
inline constexpr std::size_t kNonceChaCha20 = 12;
inline constexpr std::size_t kTagAead = 16;
inline constexpr std::size_t kBlock = 16;

struct LenField {
  const std::uint8_t* data;
  std::size_t len;
  std::size_t next;
};

// RAII 安全清零守卫：确保作用域正常或异常退出时强制擦除临时密钥与 nonce 缓冲。
template <typename Container>
struct SecureZeroGuard final {
  Container& buf;
  bool active = true;
  explicit SecureZeroGuard(Container& target) noexcept : buf(target) {}
  ~SecureZeroGuard() noexcept {
    if (active && !buf.empty()) {
      ofsl::runtime::l0::secure_zero(buf.data(), buf.size());
    }
  }
  void dismiss() noexcept { active = false; }
  SecureZeroGuard(const SecureZeroGuard&) = delete;
  SecureZeroGuard& operator=(const SecureZeroGuard&) = delete;
};

struct AeadEncryptParts {
  const std::uint8_t* key;
  LenField nonce;
  LenField ad;
  const std::uint8_t* plaintext;
  std::size_t plaintextLen;
};

struct AeadDecryptParts {
  const std::uint8_t* key;
  LenField nonce;
  LenField ad;
  LenField tag;
  const std::uint8_t* ciphertext;
  std::size_t ciphertextLen;
};

LenField readLenField(const std::vector<std::uint8_t>& payload, std::size_t pos) {
  if (pos + 4 > payload.size()) {
    throw std::invalid_argument("payload truncated length prefix");
  }
  const std::uint32_t fieldLen = ofsl::ofstd::readU32Be(payload.data() + pos);
  pos += 4;
  if (pos + fieldLen > payload.size()) {
    throw std::invalid_argument("payload field length out of range");
  }
  return {payload.data() + pos, fieldLen, pos + fieldLen};
}

std::vector<std::uint8_t> randomBytesInternal(std::size_t n) {
  std::vector<std::uint8_t> buf(n);
  if (n > 0 && ofsn_random_fill(buf.data(), static_cast<std::uint64_t>(n)) != OFSN_OK) {
    throw std::runtime_error("csprng unavailable");
  }
  return buf;
}

void requireNonceLen(std::size_t nonceLen, std::size_t expected) {
  if (nonceLen != expected) {
    throw std::invalid_argument("invalid nonce length");
  }
}

void requireCcmNonceLen(std::size_t nonceLen) {
  if (nonceLen < 7 || nonceLen > 13) {
    throw std::invalid_argument("invalid ccm nonce length");
  }
}

void requireTagLen(std::size_t tagLen) {
  if (tagLen != kTagAead) {
    throw std::invalid_argument("invalid tag length");
  }
}

AeadEncryptParts parseAeadEncryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  const auto nonce = readLenField(payload, keyLen);
  const auto ad = readLenField(payload, nonce.next);
  return {payload.data(), nonce, ad, payload.data() + ad.next, payload.size() - ad.next};
}

AeadDecryptParts parseAeadDecryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  const auto nonce = readLenField(payload, keyLen);
  const auto ad = readLenField(payload, nonce.next);
  const auto tag = readLenField(payload, ad.next);
  return {payload.data(), nonce, ad, tag, payload.data() + tag.next, payload.size() - tag.next};
}

std::string aesName(std::size_t keyLen, std::string_view mode) {
  if (keyLen == kKeyLen128) return "AES-128/" + std::string(mode);
  if (keyLen == kKeyLen192) return "AES-192/" + std::string(mode);
  if (keyLen == kKeyLen) return "AES-256/" + std::string(mode);
  throw std::invalid_argument("unsupported aes key length");
}

std::vector<std::uint8_t> aeadEncrypt(std::string_view algorithm,
                                      const std::uint8_t* key, std::size_t keyLen,
                                      const std::uint8_t* iv, std::size_t ivLen,
                                      const std::uint8_t* ad, std::size_t adLen,
                                      const std::uint8_t* pt, std::size_t ptLen,
                                      std::uint8_t* tagOut) {
  return ofsl::crypto::primitives::aeadEncrypt(
      algorithm, key, keyLen, iv, ivLen, ad, adLen, pt, ptLen, tagOut);
}

std::vector<std::uint8_t> aeadDecrypt(std::string_view algorithm,
                                      const std::uint8_t* key, std::size_t keyLen,
                                      const std::uint8_t* iv, std::size_t ivLen,
                                      const std::uint8_t* ad, std::size_t adLen,
                                      const std::uint8_t* ct, std::size_t ctLen,
                                      const std::uint8_t* tag) {
  std::vector<std::uint8_t> opened;
  if (!ofsl::crypto::primitives::aeadDecrypt(
          algorithm, key, keyLen, iv, ivLen, ad, adLen, ct, ctLen, tag, opened)) {
    throw InvalidCiphertext();
  }
  return opened;
}

std::vector<std::uint8_t> packAeadOutput(const LenField& nonce,
                                         const std::array<std::uint8_t, kTagAead>& tag,
                                         const std::vector<std::uint8_t>& ciphertext) {
  std::vector<std::uint8_t> out;
  out.reserve(4 + nonce.len + 4 + tag.size() + ciphertext.size());
  ofsl::ofstd::appendU32Be(out, static_cast<std::uint32_t>(nonce.len));
  out.insert(out.end(), nonce.data, nonce.data + nonce.len);
  ofsl::ofstd::appendU32Be(out, static_cast<std::uint32_t>(tag.size()));
  out.insert(out.end(), tag.begin(), tag.end());
  out.insert(out.end(), ciphertext.begin(), ciphertext.end());
  return out;
}

std::vector<std::uint8_t> gcmEncrypt(const std::uint8_t* key, std::size_t keyLen,
                                     const std::uint8_t* iv,
                                     const std::uint8_t* ad, std::size_t adLen,
                                     const std::uint8_t* pt, std::size_t ptLen,
                                     std::uint8_t* tagOut) {
  return aeadEncrypt(aesName(keyLen, "GCM"), key, keyLen, iv, kIvGcm, ad, adLen, pt, ptLen, tagOut);
}

std::vector<std::uint8_t> gcmDecrypt(const std::uint8_t* key, std::size_t keyLen,
                                     const std::uint8_t* iv,
                                     const std::uint8_t* ad, std::size_t adLen,
                                     const std::uint8_t* ct, std::size_t ctLen,
                                     const std::uint8_t* tag) {
  return aeadDecrypt(aesName(keyLen, "GCM"), key, keyLen, iv, kIvGcm, ad, adLen, ct, ctLen, tag);
}

std::vector<std::uint8_t> cbcEncrypt(const std::uint8_t* key, std::size_t keyLen,
                                     const std::uint8_t* iv,
                                     const std::uint8_t* pt, std::size_t ptLen) {
  auto cipher = Botan::Cipher_Mode::create_or_throw(aesName(keyLen, "CBC/PKCS7"), Botan::Cipher_Dir::Encryption);
  cipher->set_key(key, keyLen);
  cipher->start(iv, kIvCbc);
  std::vector<std::uint8_t> ct(pt, pt + ptLen);
  cipher->finish(ct);
  return ct;
}

std::vector<std::uint8_t> cbcDecrypt(const std::uint8_t* key, std::size_t keyLen,
                                     const std::uint8_t* iv,
                                     const std::uint8_t* ct, std::size_t ctLen) {
  auto cipher = Botan::Cipher_Mode::create_or_throw(aesName(keyLen, "CBC/PKCS7"), Botan::Cipher_Dir::Decryption);
  cipher->set_key(key, keyLen);
  cipher->start(iv, kIvCbc);
  std::vector<std::uint8_t> pt(ct, ct + ctLen);
  try {
    cipher->finish(pt);
  } catch (const Botan::Exception&) {
    throw InvalidCiphertext();
  }
  return pt;
}

std::vector<std::uint8_t> gcmEncryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  const std::uint8_t* key = payload.data();
  const std::uint8_t* pt = payload.data() + keyLen;
  const std::size_t ptLen = payload.size() - keyLen;
  auto iv = randomBytesInternal(kIvGcm);
  SecureZeroGuard<std::vector<std::uint8_t>> ivGuard(iv);
  std::array<std::uint8_t, kTagGcm> tag{};
  const auto ct = gcmEncrypt(key, keyLen, iv.data(), nullptr, 0, pt, ptLen, tag.data());
  std::vector<std::uint8_t> out;
  out.reserve(kIvGcm + ct.size() + kTagGcm);
  out.insert(out.end(), iv.begin(), iv.end());
  out.insert(out.end(), ct.begin(), ct.end());
  out.insert(out.end(), tag.begin(), tag.end());
  return out;
}

std::vector<std::uint8_t> gcmDecryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  if (payload.size() < keyLen + kIvGcm + kTagGcm) {
    throw InvalidCiphertext();
  }
  const std::uint8_t* key = payload.data();
  const std::uint8_t* iv = payload.data() + keyLen;
  const std::size_t ctLen = payload.size() - keyLen - kIvGcm - kTagGcm;
  const std::uint8_t* ct = payload.data() + keyLen + kIvGcm;
  const std::uint8_t* tag = ct + ctLen;
  return gcmDecrypt(key, keyLen, iv, nullptr, 0, ct, ctLen, tag);
}

std::vector<std::uint8_t> cbcEncryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  const std::uint8_t* key = payload.data();
  const std::uint8_t* pt = payload.data() + keyLen;
  const std::size_t ptLen = payload.size() - keyLen;
  auto iv = randomBytesInternal(kIvCbc);
  SecureZeroGuard<std::vector<std::uint8_t>> ivGuard(iv);
  const auto ct = cbcEncrypt(key, keyLen, iv.data(), pt, ptLen);
  std::vector<std::uint8_t> out;
  out.reserve(kIvCbc + ct.size());
  out.insert(out.end(), iv.begin(), iv.end());
  out.insert(out.end(), ct.begin(), ct.end());
  return out;
}

std::vector<std::uint8_t> cbcDecryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  if (payload.size() < keyLen + kIvCbc + kBlock) {
    throw InvalidCiphertext();
  }
  const std::size_t ctLen = payload.size() - keyLen - kIvCbc;
  if (ctLen == 0 || ctLen % kBlock != 0) {
    throw InvalidCiphertext();
  }
  const std::uint8_t* key = payload.data();
  const std::uint8_t* iv = payload.data() + keyLen;
  const std::uint8_t* ct = payload.data() + keyLen + kIvCbc;
  return cbcDecrypt(key, keyLen, iv, ct, ctLen);
}

std::vector<std::uint8_t> prefixedGcmEncryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  const auto parts = parseAeadEncryptPayload(payload, keyLen);
  requireNonceLen(parts.nonce.len, kIvGcm);
  std::array<std::uint8_t, kTagAead> tag{};
  const auto ct = gcmEncrypt(parts.key, keyLen, parts.nonce.data, parts.ad.data, parts.ad.len,
                             parts.plaintext, parts.plaintextLen, tag.data());
  return packAeadOutput(parts.nonce, tag, ct);
}

std::vector<std::uint8_t> prefixedGcmDecryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  const auto parts = parseAeadDecryptPayload(payload, keyLen);
  requireNonceLen(parts.nonce.len, kIvGcm);
  requireTagLen(parts.tag.len);
  return gcmDecrypt(parts.key, keyLen, parts.nonce.data, parts.ad.data, parts.ad.len,
                    parts.ciphertext, parts.ciphertextLen, parts.tag.data);
}

std::vector<std::uint8_t> ctrCryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  if (payload.size() < keyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  const auto iv = readLenField(payload, keyLen);
  if (iv.len != kIvCtr) {
    throw std::invalid_argument("invalid ctr iv length");
  }
  const std::uint8_t* input = payload.data() + iv.next;
  const std::size_t inputLen = payload.size() - iv.next;
  std::vector<std::uint8_t> out(inputLen);
  auto cipher = Botan::StreamCipher::create_or_throw("CTR-BE(" + aesName(keyLen, "").substr(0, 7) + ")");
  cipher->set_key(payload.data(), keyLen);
  cipher->set_iv(iv.data, iv.len);
  cipher->cipher(input, out.data(), inputLen);
  return out;
}

std::vector<std::uint8_t> ccmEncryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  const auto parts = parseAeadEncryptPayload(payload, keyLen);
  requireCcmNonceLen(parts.nonce.len);
  if (parts.ad.len >= 0xff00U) {
    throw std::invalid_argument("ccm ad too long");
  }
  std::array<std::uint8_t, kTagAead> tag{};
  const auto ct = aeadEncrypt(aesName(keyLen, "CCM"), parts.key, keyLen, parts.nonce.data, parts.nonce.len,
                              parts.ad.data, parts.ad.len, parts.plaintext, parts.plaintextLen, tag.data());
  return packAeadOutput(parts.nonce, tag, ct);
}

std::vector<std::uint8_t> ccmDecryptPayload(const std::vector<std::uint8_t>& payload, std::size_t keyLen) {
  const auto parts = parseAeadDecryptPayload(payload, keyLen);
  requireCcmNonceLen(parts.nonce.len);
  requireTagLen(parts.tag.len);
  if (parts.ad.len >= 0xff00U) {
    throw std::invalid_argument("ccm ad too long");
  }
  return aeadDecrypt(aesName(keyLen, "CCM"), parts.key, keyLen, parts.nonce.data, parts.nonce.len,
                     parts.ad.data, parts.ad.len, parts.ciphertext, parts.ciphertextLen, parts.tag.data);
}

std::vector<std::uint8_t> chacha20CryptPayload(const std::vector<std::uint8_t>& payload) {
  if (payload.size() < kKeyLen) {
    throw std::invalid_argument("payload shorter than key length");
  }
  const auto nonce = readLenField(payload, kKeyLen);
  requireNonceLen(nonce.len, kNonceChaCha20);
  if (nonce.next + 4 > payload.size()) {
    throw std::invalid_argument("payload truncated counter");
  }
  const std::uint32_t counter = ofsl::ofstd::readU32Be(payload.data() + nonce.next);
  const std::size_t dataPos = nonce.next + 4;
  const std::uint8_t* input = payload.data() + dataPos;
  const std::size_t inputLen = payload.size() - dataPos;
  std::vector<std::uint8_t> out(inputLen);
  auto cipher = Botan::StreamCipher::create_or_throw("ChaCha(20)");
  cipher->set_key(payload.data(), kKeyLen);
  cipher->set_iv(nonce.data, nonce.len);
  cipher->seek(static_cast<std::uint64_t>(counter) * 64U);
  cipher->cipher(input, out.data(), inputLen);
  return out;
}

std::vector<std::uint8_t> chacha20Poly1305EncryptPayload(const std::vector<std::uint8_t>& payload) {
  const auto parts = parseAeadEncryptPayload(payload, kKeyLen);
  requireNonceLen(parts.nonce.len, kNonceChaCha20);
  std::array<std::uint8_t, kTagAead> tag{};
  const auto ct = aeadEncrypt("ChaCha20Poly1305", parts.key, kKeyLen, parts.nonce.data, parts.nonce.len,
                              parts.ad.data, parts.ad.len, parts.plaintext, parts.plaintextLen, tag.data());
  return packAeadOutput(parts.nonce, tag, ct);
}

std::vector<std::uint8_t> chacha20Poly1305DecryptPayload(const std::vector<std::uint8_t>& payload) {
  const auto parts = parseAeadDecryptPayload(payload, kKeyLen);
  requireNonceLen(parts.nonce.len, kNonceChaCha20);
  requireTagLen(parts.tag.len);
  return aeadDecrypt("ChaCha20Poly1305", parts.key, kKeyLen, parts.nonce.data, parts.nonce.len,
                     parts.ad.data, parts.ad.len, parts.ciphertext, parts.ciphertextLen, parts.tag.data);
}

using CoreMethod = std::vector<std::uint8_t> (CryptoSymmetricCore::*)(
    const std::vector<std::uint8_t>&) const;

CryptoSymmetricCore& generatedCore() noexcept {
  static CryptoSymmetricCore core;
  return core;
}

std::vector<std::uint8_t> readCarrier(const std::uint8_t* input, std::uint64_t inputLength) {
  if (inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    throw std::bad_alloc();
  }
  std::vector<std::uint8_t> carrier;
  if (inputLength != 0) {
    carrier.assign(input, input + static_cast<std::size_t>(inputLength));
  }
  return carrier;
}

ofsn_status_t writeCarrier(
    const std::vector<std::uint8_t>& carrier,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  const auto required = static_cast<std::uint64_t>(carrier.size());
  if (output == nullptr && capacity == 0) {
    *requiredLength = required;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < required) {
    *requiredLength = required;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!carrier.empty()) std::memcpy(output, carrier.data(), carrier.size());
  *requiredLength = required;
  return OFSN_OK;
}

ofsn_status_t statusFromCurrentException() noexcept {
  try {
    throw;
  } catch (const InvalidCiphertext&) {
    return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT;
  } catch (const InvalidKey&) {
    return OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

template <CoreMethod Method>
ofsn_status_t invokeCore(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLength != 0) return OFSN_ERR_NULL_PTR;
  try {
    auto carrier = readCarrier(input, inputLength);
    SecureZeroGuard<std::vector<std::uint8_t>> carrierGuard(carrier);
    const auto result = (generatedCore().*Method)(carrier);
    return writeCarrier(result, output, capacity, requiredLength);
  } catch (...) {
    return statusFromCurrentException();
  }
}

}  // namespace

std::vector<std::uint8_t> CryptoSymmetricCore::aes256GcmEncrypt(const std::vector<std::uint8_t>& payload) const {
  return gcmEncryptPayload(payload, kKeyLen);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes256GcmDecrypt(const std::vector<std::uint8_t>& payload) const {
  return gcmDecryptPayload(payload, kKeyLen);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes256CbcEncrypt(const std::vector<std::uint8_t>& payload) const {
  return cbcEncryptPayload(payload, kKeyLen);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes256CbcDecrypt(const std::vector<std::uint8_t>& payload) const {
  return cbcDecryptPayload(payload, kKeyLen);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes128GcmEncrypt(const std::vector<std::uint8_t>& payload) const {
  return gcmEncryptPayload(payload, kKeyLen128);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes128GcmDecrypt(const std::vector<std::uint8_t>& payload) const {
  return gcmDecryptPayload(payload, kKeyLen128);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes128CbcEncrypt(const std::vector<std::uint8_t>& payload) const {
  return cbcEncryptPayload(payload, kKeyLen128);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes128CbcDecrypt(const std::vector<std::uint8_t>& payload) const {
  return cbcDecryptPayload(payload, kKeyLen128);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes192GcmEncrypt(const std::vector<std::uint8_t>& payload) const {
  return prefixedGcmEncryptPayload(payload, kKeyLen192);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes192GcmDecrypt(const std::vector<std::uint8_t>& payload) const {
  return prefixedGcmDecryptPayload(payload, kKeyLen192);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes192CbcEncrypt(const std::vector<std::uint8_t>& payload) const {
  return cbcEncryptPayload(payload, kKeyLen192);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes192CbcDecrypt(const std::vector<std::uint8_t>& payload) const {
  return cbcDecryptPayload(payload, kKeyLen192);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes128CtrCrypt(const std::vector<std::uint8_t>& payload) const {
  return ctrCryptPayload(payload, kKeyLen128);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes256CtrCrypt(const std::vector<std::uint8_t>& payload) const {
  return ctrCryptPayload(payload, kKeyLen);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes128CcmEncrypt(const std::vector<std::uint8_t>& payload) const {
  return ccmEncryptPayload(payload, kKeyLen128);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes128CcmDecrypt(const std::vector<std::uint8_t>& payload) const {
  return ccmDecryptPayload(payload, kKeyLen128);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes256CcmEncrypt(const std::vector<std::uint8_t>& payload) const {
  return ccmEncryptPayload(payload, kKeyLen);
}

std::vector<std::uint8_t> CryptoSymmetricCore::aes256CcmDecrypt(const std::vector<std::uint8_t>& payload) const {
  return ccmDecryptPayload(payload, kKeyLen);
}

std::vector<std::uint8_t> CryptoSymmetricCore::chacha20Crypt(const std::vector<std::uint8_t>& payload) const {
  return chacha20CryptPayload(payload);
}

std::vector<std::uint8_t> CryptoSymmetricCore::chacha20Poly1305Encrypt(const std::vector<std::uint8_t>& payload) const {
  return chacha20Poly1305EncryptPayload(payload);
}

std::vector<std::uint8_t> CryptoSymmetricCore::chacha20Poly1305Decrypt(const std::vector<std::uint8_t>& payload) const {
  return chacha20Poly1305DecryptPayload(payload);
}

ofsn_status_t aes256GcmEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes256GcmEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes256GcmDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes256GcmDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes256CbcEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes256CbcEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes256CbcDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes256CbcDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes128GcmEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes128GcmEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes128GcmDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes128GcmDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes128CbcEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes128CbcEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes128CbcDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes128CbcDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes192GcmEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes192GcmEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes192GcmDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes192GcmDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes192CbcEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes192CbcEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes192CbcDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes192CbcDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes128CtrCrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes128CtrCrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes256CtrCrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes256CtrCrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes128CcmEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes128CcmEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes128CcmDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes128CcmDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes256CcmEncrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes256CcmEncrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t aes256CcmDecrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::aes256CcmDecrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t chacha20Crypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::chacha20Crypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t chacha20Poly1305Encrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::chacha20Poly1305Encrypt>(payload, payloadLength, output, capacity, requiredLength);
}

ofsn_status_t chacha20Poly1305Decrypt(
    const ofsn_context_t*, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return invokeCore<&CryptoSymmetricCore::chacha20Poly1305Decrypt>(payload, payloadLength, output, capacity, requiredLength);
}

}  // namespace ofsl::crypto_symmetric

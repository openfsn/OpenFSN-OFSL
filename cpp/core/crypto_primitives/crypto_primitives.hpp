// crypto_primitives 与白名单高层模块共享的 Botan 3 底层密码学原语（唯一真源，零重复封装）。
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OFSL_CRYPTO_PRIMITIVES_HPP
#define OFSL_CRYPTO_PRIMITIVES_HPP

#include "ofsn_random.h"

#include <botan/aead.h>
#include <botan/exceptn.h>
#include <botan/mem_ops.h>
#include <botan/pwdhash.h>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::crypto::primitives {

inline constexpr std::size_t kAes256KeyBytes = 32;
inline constexpr std::size_t kGcmNonceBytes = 12;
inline constexpr std::size_t kAeadTagBytes = 16;

// WHY：密钥与明文缓冲在析构或异常退出时须强制清零，避免滞留进程/线性内存。
inline void secureScrub(void* data, std::size_t len) noexcept {
  if (data != nullptr && len > 0) {
    Botan::secure_scrub_memory(data, len);
  }
}

template <class Container>
class ScrubGuard final {
public:
  explicit ScrubGuard(Container& target) noexcept : target_(&target) {}
  ScrubGuard(const ScrubGuard&) = delete;
  ScrubGuard& operator=(const ScrubGuard&) = delete;
  ~ScrubGuard() noexcept {
    if (target_ != nullptr && !target_->empty()) {
      secureScrub(target_->data(), target_->size());
      target_->clear();
    }
  }

private:
  Container* target_;
};

inline bool fillRandomBytes(std::uint8_t* out, std::size_t len) noexcept {
  if (len == 0) return true;
  if (out == nullptr) return false;
  return ofsn_random_fill(out, static_cast<std::uint64_t>(len)) == OFSN_OK;
}

inline std::vector<std::uint8_t> pbkdf2Derive(
    std::string_view hashAlgorithm,
    const std::uint8_t* password,
    std::size_t passwordLen,
    const std::uint8_t* salt,
    std::size_t saltLen,
    std::uint32_t iterations,
    std::size_t outLen) {
  if (iterations == 0 || outLen == 0) {
    throw std::invalid_argument("pbkdf2 iterations/outLen must be positive");
  }
  std::vector<std::uint8_t> derived(outLen);
  const auto family = Botan::PasswordHashFamily::create_or_throw(
      "PBKDF2(" + std::string(hashAlgorithm) + ")");
  const auto pbkdf = family->from_iterations(iterations);
  pbkdf->hash(
      derived,
      std::string_view(reinterpret_cast<const char*>(password), passwordLen),
      std::span<const std::uint8_t>{salt, saltLen});
  return derived;
}

inline std::vector<std::uint8_t> aeadEncrypt(
    std::string_view algorithm,
    const std::uint8_t* key,
    std::size_t keyLen,
    const std::uint8_t* nonce,
    std::size_t nonceLen,
    const std::uint8_t* ad,
    std::size_t adLen,
    const std::uint8_t* plaintext,
    std::size_t plaintextLen,
    std::uint8_t* tagOut) {
  auto cipher = Botan::AEAD_Mode::create_or_throw(algorithm, Botan::Cipher_Dir::Encryption);
  cipher->set_key(key, keyLen);
  cipher->set_associated_data(ad, adLen);
  cipher->start(nonce, nonceLen);
  std::vector<std::uint8_t> sealed(plaintext, plaintext + plaintextLen);
  try {
    cipher->finish(sealed);
  } catch (...) {
    secureScrub(sealed.data(), sealed.size());
    throw;
  }
  if (sealed.size() < kAeadTagBytes) {
    secureScrub(sealed.data(), sealed.size());
    throw std::runtime_error("botan aead encrypt produced truncated output");
  }
  const std::size_t ciphertextLen = sealed.size() - kAeadTagBytes;
  std::memcpy(tagOut, sealed.data() + ciphertextLen, kAeadTagBytes);
  sealed.resize(ciphertextLen);
  return sealed;
}

inline bool aeadDecrypt(
    std::string_view algorithm,
    const std::uint8_t* key,
    std::size_t keyLen,
    const std::uint8_t* nonce,
    std::size_t nonceLen,
    const std::uint8_t* ad,
    std::size_t adLen,
    const std::uint8_t* ciphertext,
    std::size_t ciphertextLen,
    const std::uint8_t* tag,
    std::vector<std::uint8_t>& plaintextOut) {
  auto cipher = Botan::AEAD_Mode::create_or_throw(algorithm, Botan::Cipher_Dir::Decryption);
  cipher->set_key(key, keyLen);
  cipher->set_associated_data(ad, adLen);
  cipher->start(nonce, nonceLen);
  std::vector<std::uint8_t> buffer(ciphertext, ciphertext + ciphertextLen);
  buffer.insert(buffer.end(), tag, tag + kAeadTagBytes);
  try {
    cipher->finish(buffer);
  } catch (const Botan::Invalid_Authentication_Tag&) {
    secureScrub(buffer.data(), buffer.size());
    return false;
  }
  plaintextOut = std::move(buffer);
  return true;
}

}  // namespace ofsl::crypto::primitives

#include "../ofstd/ofstd_storage.h"
#include <botan/base64.h>
#include <botan/secmem.h>

namespace ofsl::crypto::primitives {

// 严格 RFC 4648 Base64url（无 '=' 填充）编解码，供同 binaryUnit 的 JWK 与 JOSE 共享唯一实现。
inline ofsl::ofstd::TextStorage b64UrlEncodeBytes(const std::uint8_t* data, std::size_t len) {
  if (len == 0U || data == nullptr) return {};
  const auto b64 = Botan::base64_encode(data, len);
  ofsl::ofstd::TextStorage out;
  out.reserve(b64.size());
  for (const char ch : b64) {
    if (ch == '+') out.push_back('-');
    else if (ch == '/') out.push_back('_');
    else if (ch == '=') break;
    else out.push_back(ch);
  }
  return out;
}

inline bool b64UrlDecodeBytesStrict(
    const char* data,
    std::size_t len,
    bool allowEmpty,
    Botan::secure_vector<std::uint8_t>& out) {
  out.clear();
  if (len == 0U) return allowEmpty;
  if (data == nullptr || (len % 4U) == 1U) return false;
  ofsl::ofstd::TextStorage padded;
  padded.reserve(len + 2U);
  int lastVal = 0;
  for (std::size_t i = 0U; i < len; ++i) {
    const char ch = data[i];
    if (ch >= 'A' && ch <= 'Z') { lastVal = ch - 'A'; padded.push_back(ch); }
    else if (ch >= 'a' && ch <= 'z') { lastVal = 26 + (ch - 'a'); padded.push_back(ch); }
    else if (ch >= '0' && ch <= '9') { lastVal = 52 + (ch - '0'); padded.push_back(ch); }
    else if (ch == '-') { lastVal = 62; padded.push_back('+'); }
    else if (ch == '_') { lastVal = 63; padded.push_back('/'); }
    else return false;
  }
  const std::size_t rem = padded.size() % 4U;
  if (rem == 2U) {
    if ((lastVal & 0x0F) != 0) return false;
    padded += "==";
  } else if (rem == 3U) {
    if ((lastVal & 0x03) != 0) return false;
    padded.push_back('=');
  }
  out = Botan::base64_decode(padded.data(), padded.size(), false);
  return !out.empty();
}

}  // namespace ofsl::crypto::primitives

#endif  // OFSL_CRYPTO_PRIMITIVES_HPP

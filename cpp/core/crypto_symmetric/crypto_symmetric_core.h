// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_SYMMETRIC_CRYPTO_SYMMETRIC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_SYMMETRIC_CRYPTO_SYMMETRIC_CORE_H_

// crypto_symmetric Core 对外异常、算法对象与 27 个生成 C ABI 锚点声明；三端共用 Botan 3.7.1，零公开第三方符号。

#include "ofsn_crypto_symmetric.h"

#include <cstdint>
#include <stdexcept>
#include <vector>

namespace ofsl::crypto_symmetric {

// 密文非法异常：认证标签校验或填充检查失败时抛出，在锚点层转为 OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT。
class InvalidCiphertext final : public std::runtime_error {
public:
  InvalidCiphertext() : std::runtime_error("invalid ciphertext") {}
};

// 密钥长度或格式非法时抛出，在锚点层转为 OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY。
class InvalidKey final : public std::runtime_error {
public:
  InvalidKey() : std::runtime_error("invalid key") {}
};

// 对称密码核心算法对象（raw carrier 21 项）：跨语言行为以本实现为基准（P5）。
class CryptoSymmetricCore final {
public:
  std::vector<std::uint8_t> aes256GcmEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes256GcmDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes256CbcEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes256CbcDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes128GcmEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes128GcmDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes128CbcEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes128CbcDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes192GcmEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes192GcmDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes192CbcEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes192CbcDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes128CtrCrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes256CtrCrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes128CcmEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes128CcmDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes256CcmEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> aes256CcmDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> chacha20Crypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> chacha20Poly1305Encrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> chacha20Poly1305Decrypt(const std::vector<std::uint8_t>& payload) const;
};

// ===== 生成 C ABI 锚点（27 项，严禁抛出 C++ 异常） =====
ofsn_status_t aes256GcmEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes256GcmDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes256CbcEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes256CbcDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes128GcmEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes128GcmDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes128CbcEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes128CbcDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes192GcmEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes192GcmDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes192CbcEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes192CbcDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes128CtrCrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes256CtrCrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes128CcmEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes128CcmDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes256CcmEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t aes256CcmDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t chacha20Crypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t chacha20Poly1305Encrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t chacha20Poly1305Decrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t xchacha20Poly1305Encrypt(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t xchacha20Poly1305Decrypt(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t aesSivEncrypt(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t aesSivDecrypt(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t aesKwWrap(
    const ofsn_context_t* context,
    const std::uint8_t* kek,
    std::uint64_t kek_len,
    const std::uint8_t* plaintext_key,
    std::uint64_t plaintext_key_len,
    std::int32_t padded,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t aesKwUnwrap(
    const ofsn_context_t* context,
    const std::uint8_t* kek,
    std::uint64_t kek_len,
    const std::uint8_t* wrapped_key,
    std::uint64_t wrapped_key_len,
    std::int32_t padded,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::crypto_symmetric

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_SYMMETRIC_CRYPTO_SYMMETRIC_CORE_H_

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_GM_CRYPTO_GM_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_GM_CRYPTO_GM_CORE_H_

// crypto_gm Core 对外值类型与生成 C ABI 锚点声明；三端共用 Botan 3.7.1，零公开第三方符号。

#include "ofsn_crypto_gm.h"

#include <cstdint>
#include <vector>

namespace ofsl::crypto_gm {

// 国密 SM2 密钥对字节表示（DER 编码）。
struct KeyPairBytes final {
  std::vector<std::uint8_t> publicKey;
  std::vector<std::uint8_t> privateKey;
};

ofsn_status_t sm3Digest(
    const ofsn_context_t* context,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sm4Encrypt(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t sm4Decrypt(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t sm2GenerateKeyPair(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sm2Sign(
    const ofsn_context_t* context,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const char* user_id,
    std::uint64_t user_id_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sm2Verify(
    const ofsn_context_t* context,
    const std::uint8_t* public_key_der,
    std::uint64_t public_key_der_len,
    const char* user_id,
    std::uint64_t user_id_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t sm2Encrypt(
    const ofsn_context_t* context,
    const std::uint8_t* public_key_der,
    std::uint64_t public_key_der_len,
    const std::uint8_t* plaintext,
    std::uint64_t plaintext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t sm2Decrypt(
    const ofsn_context_t* context,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const std::uint8_t* ciphertext,
    std::uint64_t ciphertext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::crypto_gm

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_GM_CRYPTO_GM_CORE_H_

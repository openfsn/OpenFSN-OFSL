// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_PQC_CRYPTO_PQC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_PQC_CRYPTO_PQC_CORE_H_

// crypto_pqc Core 对外值类型与生成 C ABI 锚点声明；三端共用 Botan 3.7.1，零公开第三方符号。

#include "ofsn_crypto_pqc.h"

#include <cstdint>
#include <vector>

namespace ofsl::crypto_pqc {

// 后量子密钥对字节表示。
struct KeyPairBytes final {
  std::vector<std::uint8_t> publicKey;
  std::vector<std::uint8_t> privateKey;
};

// KEM 封装输出（密文与共享密钥）。
struct KemEncapsulateResult final {
  std::vector<std::uint8_t> ciphertext;
  std::vector<std::uint8_t> sharedSecret;
};

ofsn_status_t mlKemGenerateKeyPair(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t mlKemEncapsulate(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* public_key,
    std::uint64_t public_key_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t mlKemDecapsulate(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* private_key,
    std::uint64_t private_key_len,
    const std::uint8_t* ciphertext,
    std::uint64_t ciphertext_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t mlDsaGenerateKeyPair(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t mlDsaSign(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* private_key,
    std::uint64_t private_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t mlDsaVerify(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* public_key,
    std::uint64_t public_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t slhDsaGenerateKeyPair(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t slhDsaSign(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* private_key,
    std::uint64_t private_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t slhDsaVerify(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* public_key,
    std::uint64_t public_key_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept;

}  // namespace ofsl::crypto_pqc

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_PQC_CRYPTO_PQC_CORE_H_

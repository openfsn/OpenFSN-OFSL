// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_ASYMMETRIC_CRYPTO_ASYMMETRIC_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_ASYMMETRIC_CRYPTO_ASYMMETRIC_CORE_H_

// crypto_asymmetric Core 对外值类型、异常、算法对象与 26 个生成 C ABI 锚点声明；三端共用 Botan 3.7.1，零公开第三方符号。

#include "ofsn_crypto_asymmetric.h"

#include <cstdint>
#include <optional>
#include <stdexcept>
#include <vector>

namespace ofsl::crypto_asymmetric {

// Ed448 / X448 非对称密钥对字节表示（DER 编码）。
struct KeyPairBytes final {
  std::vector<std::uint8_t> publicKey;
  std::vector<std::uint8_t> privateKey;
};

// 密文非法异常：RSA/ECIES 解密认证失败时抛出，映射为 OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_CIPHERTEXT。
class InvalidCiphertext final : public std::runtime_error {
public:
  InvalidCiphertext() : std::runtime_error("invalid ciphertext") {}
};

// 密钥 DER 解析失败或参数不匹配时抛出，映射为 OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY。
class InvalidKey final : public std::runtime_error {
public:
  InvalidKey() : std::runtime_error("invalid key") {}
};

// curveId 不在允许集或 Botan 未启用该曲线时抛出，映射为 OFSN_CRYPTO_ASYMMETRIC_ERR_UNSUPPORTED_CURVE。
class UnsupportedCurve final : public std::runtime_error {
public:
  UnsupportedCurve() : std::runtime_error("unsupported curve") {}
};

// 非对称密码核心算法对象（raw carrier 21 项）：跨语言行为以本实现为基准（P5）。
class CryptoAsymmetricCore final {
public:
  std::vector<std::uint8_t> rsaGenerateKeyPair(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaOaepEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaOaepDecrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaPkcs1v15Encrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaPkcs1v15Decrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaPkcs1v15Decrypt(
      const std::vector<std::uint8_t>& payload,
      std::optional<std::uint32_t> expectedPlaintextBytes) const;
  std::vector<std::uint8_t> rsaPkcs1v15Sign(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaPkcs1v15Verify(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaPssSign(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> rsaPssVerify(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ecGenerateKeyPair(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ecdsaSign(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ecdsaVerify(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ecdhDeriveSharedSecret(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ed25519GenerateKeyPair(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ed25519PublicFromPrivate(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ed25519Sign(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> ed25519Verify(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> x25519GenerateKeyPair(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> x25519DeriveSharedSecret(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> eciesEncrypt(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> eciesDecrypt(const std::vector<std::uint8_t>& payload) const;
};

// ===== 生成 C ABI 锚点（26 项，严禁抛出 C++ 异常） =====
ofsn_status_t rsaGenerateKeyPair(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaOaepEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaOaepDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaPkcs1v15Encrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaPkcs1v15Decrypt(
    const ofsn_context_t* context,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* expected_plaintext_bytes, std::uint64_t expected_plaintext_bytes_len,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaPkcs1v15Sign(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaPkcs1v15Verify(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaPssSign(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t rsaPssVerify(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ecGenerateKeyPair(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ecdsaSign(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ecdsaVerify(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ecdhDeriveSharedSecret(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ed25519GenerateKeyPair(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ed25519PublicFromPrivate(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ed25519Sign(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ed25519Verify(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t x25519GenerateKeyPair(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t x25519DeriveSharedSecret(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t eciesEncrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t eciesDecrypt(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t ed448GenerateKeyPair(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t ed448Sign(
    const ofsn_context_t* context,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const std::uint8_t* ed448_context,
    std::uint64_t ed448_context_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t ed448Verify(
    const ofsn_context_t* context,
    const std::uint8_t* public_key_der,
    std::uint64_t public_key_der_len,
    const std::uint8_t* ed448_context,
    std::uint64_t ed448_context_len,
    const std::uint8_t* message,
    std::uint64_t message_len,
    const std::uint8_t* signature,
    std::uint64_t signature_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t x448GenerateKeyPair(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t x448DeriveSharedSecret(
    const ofsn_context_t* context,
    const std::uint8_t* private_key_der,
    std::uint64_t private_key_der_len,
    const std::uint8_t* peer_public_key_der,
    std::uint64_t peer_public_key_der_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::crypto_asymmetric

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_ASYMMETRIC_CRYPTO_ASYMMETRIC_CORE_H_

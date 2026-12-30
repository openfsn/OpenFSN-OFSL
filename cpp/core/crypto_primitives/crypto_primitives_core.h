// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_PRIMITIVES_CRYPTO_PRIMITIVES_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_PRIMITIVES_CRYPTO_PRIMITIVES_CORE_H_

// crypto_primitives Core 对外异常、算法对象与 44 个生成 C ABI 锚点声明；三端共用 Botan 3.7.1，零公开第三方符号。

#include "ofsn_crypto_primitives.h"

#include <cstdint>
#include <stdexcept>
#include <vector>

namespace ofsl::crypto_primitives {

// 密文或认证标签非法时抛出，映射为 OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT。
class InvalidCiphertext final : public std::runtime_error {
public:
  InvalidCiphertext() : std::runtime_error("invalid ciphertext") {}
};

// 密钥解析失败或长度非法时抛出，映射为 OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY。
class InvalidKey final : public std::runtime_error {
public:
  InvalidKey() : std::runtime_error("invalid key") {}
};

// 基础原语核心算法对象（raw carrier 23 项）：跨语言行为以本实现为基准（P5）。
class CryptoPrimitivesCore final {
public:
  std::vector<std::uint8_t> sha256(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> sha1Legacy(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> sha224(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> sha384(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> sha512(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> md5Legacy(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> ripemd160Legacy(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> fipsSha3224(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> fipsSha3256(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> fipsSha3384(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> fipsSha3512(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> keccak256(const std::vector<std::uint8_t>& data) const;
  std::vector<std::uint8_t> hmacSha256(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> hmacSha512(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> cmacAes128(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> cmacAes256(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> poly1305Mac(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> hkdfSha256(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> hkdfSha512(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> pbkdf2Sha256(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> pbkdf2Sha512(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> argon2idDerive(const std::vector<std::uint8_t>& payload) const;
  std::vector<std::uint8_t> constantTimeEqual(const std::vector<std::uint8_t>& payload) const;
};

// ===== 生成 C ABI 锚点（44 项，严禁抛出 C++ 异常） =====
ofsn_status_t sha256(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t sha1Legacy(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t sha224(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t sha384(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t sha512(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t md5Legacy(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t ripemd160Legacy(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t fipsSha3224(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t fipsSha3256(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t fipsSha3384(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t fipsSha3512(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t keccak256(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t dataLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t blake2b256(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t data_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t blake2b512(
    const ofsn_context_t* context, const std::uint8_t* data, std::uint64_t data_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t hmacSha256(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t hmacSha512(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t cmacAes128(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t cmacAes256(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t poly1305Mac(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t hkdfSha256(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t hkdfSha512(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t pbkdf2Sha256(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t pbkdf2Sha512(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t argon2idDerive(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t scryptDerive(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t constantTimeEqual(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payloadLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t randomInt(
    std::int64_t min_inclusive, std::int64_t max_exclusive, std::int64_t* out_value) noexcept;
ofsn_status_t randomFloat(double* out_value) noexcept;
ofsn_status_t uuidV4(std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t pkcs8EncryptedEncode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t pkcs8EncryptedDecode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t pemEncode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t pemDecode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t derEncode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t derDecode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t jwkEncode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t jwkDecode(
    const ofsn_context_t* context, const std::uint8_t* payload, std::uint64_t payload_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t randomBytes(
    std::uint32_t length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t hmacCompute(
    const ofsn_context_t* context,
    const char* algorithm,
    std::uint64_t algorithm_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t shakeDerive(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* data,
    std::uint64_t data_len,
    std::uint32_t output_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t kmacCompute(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* data,
    std::uint64_t data_len,
    const std::uint8_t* customization,
    std::uint64_t customization_len,
    std::uint32_t output_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t argon2Derive(
    const ofsn_context_t* context,
    const char* variant,
    std::uint64_t variant_len,
    const std::uint8_t* password,
    std::uint64_t password_len,
    const std::uint8_t* salt,
    std::uint64_t salt_len,
    std::uint32_t memory_ki_b,
    std::uint32_t iterations,
    std::uint32_t parallelism,
    std::uint32_t output_length,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t bcryptHash(
    const ofsn_context_t* context,
    const char* password,
    std::uint64_t password_len,
    std::uint32_t work_factor,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t bcryptVerify(
    const ofsn_context_t* context,
    const char* password,
    std::uint64_t password_len,
    const char* hash,
    std::uint64_t hash_len,
    std::int32_t* out_value) noexcept;

}  // namespace ofsl::crypto_primitives

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_PRIMITIVES_CRYPTO_PRIMITIVES_CORE_H_

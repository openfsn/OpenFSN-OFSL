/* 由 OFSL Generator 自动生成的 crypto_primitives 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_primitives. */
#ifndef OFSN_CRYPTO_PRIMITIVES_H
#define OFSN_CRYPTO_PRIMITIVES_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_CIPHERTEXT (-1001)

#define OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_KEY (-1002)

#define OFSN_CRYPTO_PRIMITIVES_ERR_UNSUPPORTED_ALGORITHM (-1003)

#define OFSN_CRYPTO_PRIMITIVES_ERR_INVALID_STATE (-1004)



ofsn_status_t ofsn_sha256(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha1_legacy(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha224(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha384(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha512(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_md5_legacy(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ripemd160_legacy(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha3_224(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha3_256(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha3_384(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sha3_512(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_keccak256(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_blake2b_256_derive(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_blake2b_512_derive(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hmac_sha256(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hmac_sha512(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_cmac_aes128(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_cmac_aes256(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_poly1305_mac(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hkdf_sha256(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hkdf_sha512(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_pbkdf2_sha256(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_pbkdf2_sha512(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_argon2id_derive(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_scrypt_derive(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_constant_time_equal(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_csprng_int_generate(int64_t min_inclusive, int64_t max_exclusive, int64_t* out_value);

ofsn_status_t ofsn_csprng_float_generate(double* out_value);

ofsn_status_t ofsn_csprng_uuid_v4_generate(uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_pkcs8_encrypted_encode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_pkcs8_encrypted_decode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_pem_encode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_pem_decode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_der_encode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_der_decode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_jwk_encode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_jwk_decode(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_csprng_generate(uint32_t length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hmac_mac(const ofsn_context_t* context, const char* algorithm, uint64_t algorithm_len, const uint8_t* key, uint64_t key_len, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_shake_derive(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* data, uint64_t data_len, uint32_t output_length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_kmac_mac(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* key, uint64_t key_len, const uint8_t* data, uint64_t data_len, const uint8_t* customization, uint64_t customization_len, uint32_t output_length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_argon2_derive(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* password, uint64_t password_len, const uint8_t* salt, uint64_t salt_len, uint32_t memory_ki_b, uint32_t iterations, uint32_t parallelism, uint32_t output_length, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bcrypt_generate(const ofsn_context_t* context, const char* password, uint64_t password_len, uint32_t work_factor, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_bcrypt_verify(const ofsn_context_t* context, const char* password, uint64_t password_len, const char* hash, uint64_t hash_len, int32_t* out_value);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_PRIMITIVES_H */

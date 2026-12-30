/* 由 OFSL Generator 自动生成的 crypto_asymmetric 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_asymmetric. */
#ifndef OFSN_CRYPTO_ASYMMETRIC_H
#define OFSN_CRYPTO_ASYMMETRIC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_CIPHERTEXT (-29001)

#define OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_KEY (-29002)

#define OFSN_CRYPTO_ASYMMETRIC_ERR_INVALID_SIGNATURE (-29003)

#define OFSN_CRYPTO_ASYMMETRIC_ERR_UNSUPPORTED_CURVE (-29004)



ofsn_status_t ofsn_rsa_key_generate(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_oaep_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_oaep_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_pkcs1v15_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_pkcs1v15_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, const uint8_t* expected_plaintext_bytes, uint64_t expected_plaintext_bytes_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_pkcs1v15_sign(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_pkcs1v15_verify(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_pss_sign(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_rsa_pss_verify(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ec_key_generate(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ecdsa_sign(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ecdsa_verify(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ecdh_derive(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ed25519_key_generate(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ed25519_public_derive(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ed25519_sign(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ed25519_verify(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x25519_key_generate(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x25519_derive(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ecies_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ecies_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ed448_key_generate(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ed448_sign(const ofsn_context_t* context, const uint8_t* private_key_der, uint64_t private_key_der_len, const uint8_t* ed448_context, uint64_t ed448_context_len, const uint8_t* message, uint64_t message_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ed448_verify(const ofsn_context_t* context, const uint8_t* public_key_der, uint64_t public_key_der_len, const uint8_t* ed448_context, uint64_t ed448_context_len, const uint8_t* message, uint64_t message_len, const uint8_t* signature, uint64_t signature_len, int32_t* out_value);

ofsn_status_t ofsn_x448_key_generate(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x448_derive(const ofsn_context_t* context, const uint8_t* private_key_der, uint64_t private_key_der_len, const uint8_t* peer_public_key_der, uint64_t peer_public_key_der_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_ASYMMETRIC_H */

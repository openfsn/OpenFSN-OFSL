/* 由 OFSL Generator 自动生成的 crypto_pqc 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_pqc. */
#ifndef OFSN_CRYPTO_PQC_H
#define OFSN_CRYPTO_PQC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_CRYPTO_PQC_ERR_INVALID_CIPHERTEXT (-32001)

#define OFSN_CRYPTO_PQC_ERR_INVALID_KEY (-32002)

#define OFSN_CRYPTO_PQC_ERR_INVALID_SIGNATURE (-32003)

#define OFSN_CRYPTO_PQC_ERR_UNSUPPORTED_ALGORITHM (-32004)



ofsn_status_t ofsn_ml_kem_key_generate(const ofsn_context_t* context, const char* variant, uint64_t variant_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ml_kem_encrypt(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* public_key, uint64_t public_key_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ml_kem_decrypt(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* private_key, uint64_t private_key_len, const uint8_t* ciphertext, uint64_t ciphertext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ml_dsa_key_generate(const ofsn_context_t* context, const char* variant, uint64_t variant_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ml_dsa_sign(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* private_key, uint64_t private_key_len, const uint8_t* message, uint64_t message_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_ml_dsa_verify(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* public_key, uint64_t public_key_len, const uint8_t* message, uint64_t message_len, const uint8_t* signature, uint64_t signature_len, int32_t* out_value);

ofsn_status_t ofsn_slh_dsa_key_generate(const ofsn_context_t* context, const char* variant, uint64_t variant_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_slh_dsa_sign(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* private_key, uint64_t private_key_len, const uint8_t* message, uint64_t message_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_slh_dsa_verify(const ofsn_context_t* context, const char* variant, uint64_t variant_len, const uint8_t* public_key, uint64_t public_key_len, const uint8_t* message, uint64_t message_len, const uint8_t* signature, uint64_t signature_len, int32_t* out_value);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_PQC_H */

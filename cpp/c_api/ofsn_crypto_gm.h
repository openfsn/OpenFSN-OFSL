/* 由 OFSL Generator 自动生成的 crypto_gm 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_gm. */
#ifndef OFSN_CRYPTO_GM_H
#define OFSN_CRYPTO_GM_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_CRYPTO_GM_ERR_INVALID_CIPHERTEXT (-31001)

#define OFSN_CRYPTO_GM_ERR_INVALID_KEY (-31002)

#define OFSN_CRYPTO_GM_ERR_INVALID_SIGNATURE (-31003)

#define OFSN_CRYPTO_GM_ERR_UNSUPPORTED_ALGORITHM (-31004)



ofsn_status_t ofsn_sm3_derive(const ofsn_context_t* context, const uint8_t* data, uint64_t data_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sm4_encrypt(const ofsn_context_t* context, const char* mode, uint64_t mode_len, const uint8_t* key, uint64_t key_len, const uint8_t* nonce_or_iv, uint64_t nonce_or_iv_len, const uint8_t* aad, uint64_t aad_len, const uint8_t* plaintext, uint64_t plaintext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sm4_decrypt(const ofsn_context_t* context, const char* mode, uint64_t mode_len, const uint8_t* key, uint64_t key_len, const uint8_t* nonce_or_iv, uint64_t nonce_or_iv_len, const uint8_t* aad, uint64_t aad_len, const uint8_t* ciphertext, uint64_t ciphertext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sm2_key_generate(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sm2_sign(const ofsn_context_t* context, const uint8_t* private_key_der, uint64_t private_key_der_len, const char* user_id, uint64_t user_id_len, const uint8_t* message, uint64_t message_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sm2_verify(const ofsn_context_t* context, const uint8_t* public_key_der, uint64_t public_key_der_len, const char* user_id, uint64_t user_id_len, const uint8_t* message, uint64_t message_len, const uint8_t* signature, uint64_t signature_len, int32_t* out_value);

ofsn_status_t ofsn_sm2_encrypt(const ofsn_context_t* context, const uint8_t* public_key_der, uint64_t public_key_der_len, const uint8_t* plaintext, uint64_t plaintext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_sm2_decrypt(const ofsn_context_t* context, const uint8_t* private_key_der, uint64_t private_key_der_len, const uint8_t* ciphertext, uint64_t ciphertext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_GM_H */

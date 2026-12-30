/* 由 OFSL Generator 自动生成的 crypto_symmetric 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_symmetric. */
#ifndef OFSN_CRYPTO_SYMMETRIC_H
#define OFSN_CRYPTO_SYMMETRIC_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_CIPHERTEXT (-28001)

#define OFSN_CRYPTO_SYMMETRIC_ERR_INVALID_KEY (-28002)



ofsn_status_t ofsn_aes256gcm_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes256gcm_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes256cbc_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes256cbc_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes128gcm_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes128gcm_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes128cbc_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes128cbc_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes192gcm_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes192gcm_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes192cbc_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes192cbc_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes128ctr(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes256ctr(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes128ccm_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes128ccm_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes256ccm_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes256ccm_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_chacha20_crypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_chacha20_poly1305_encrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_chacha20_poly1305_decrypt(const ofsn_context_t* context, const uint8_t* payload, uint64_t payload_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_xchacha20_poly1305_encrypt(const ofsn_context_t* context, const uint8_t* key, uint64_t key_len, const uint8_t* nonce24, uint64_t nonce24_len, const uint8_t* aad, uint64_t aad_len, const uint8_t* plaintext, uint64_t plaintext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_xchacha20_poly1305_decrypt(const ofsn_context_t* context, const uint8_t* key, uint64_t key_len, const uint8_t* nonce24, uint64_t nonce24_len, const uint8_t* aad, uint64_t aad_len, const uint8_t* ciphertext, uint64_t ciphertext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes_siv_encrypt(const ofsn_context_t* context, const uint8_t* key, uint64_t key_len, const uint8_t* nonce, uint64_t nonce_len, const uint8_t* aad, uint64_t aad_len, const uint8_t* plaintext, uint64_t plaintext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes_siv_decrypt(const ofsn_context_t* context, const uint8_t* key, uint64_t key_len, const uint8_t* nonce, uint64_t nonce_len, const uint8_t* aad, uint64_t aad_len, const uint8_t* ciphertext, uint64_t ciphertext_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes_kw_encrypt(const ofsn_context_t* context, const uint8_t* kek, uint64_t kek_len, const uint8_t* plaintext_key, uint64_t plaintext_key_len, int32_t padded, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aes_kw_decrypt(const ofsn_context_t* context, const uint8_t* kek, uint64_t kek_len, const uint8_t* wrapped_key, uint64_t wrapped_key_len, int32_t padded, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_SYMMETRIC_H */

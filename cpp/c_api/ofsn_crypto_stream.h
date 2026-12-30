/* 由 OFSL Generator 自动生成的 crypto_stream 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_stream. */
#ifndef OFSN_CRYPTO_STREAM_H
#define OFSN_CRYPTO_STREAM_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_aead_stream ofsn_aead_stream_t;
typedef struct ofsn_hash_stream ofsn_hash_stream_t;
typedef struct ofsn_hmac_stream ofsn_hmac_stream_t;



#define OFSN_CRYPTO_STREAM_ERR_INVALID_CIPHERTEXT (-30001)

#define OFSN_CRYPTO_STREAM_ERR_INVALID_KEY (-30002)

#define OFSN_CRYPTO_STREAM_ERR_UNSUPPORTED_ALGORITHM (-30003)

#define OFSN_CRYPTO_STREAM_ERR_INVALID_STATE (-30004)



ofsn_status_t ofsn_crypto_stream_owner_cleanup(void);

ofsn_status_t ofsn_hash_stream_create(const ofsn_context_t* context, const char* algorithm, uint64_t algorithm_len, uint32_t output_length, ofsn_hash_stream_t** out_handle);

ofsn_status_t ofsn_hash_stream_update(const ofsn_context_t* context, ofsn_hash_stream_t* stream, const uint8_t* data, uint64_t data_len);

ofsn_status_t ofsn_hash_stream_complete(const ofsn_context_t* context, ofsn_hash_stream_t* stream, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hash_stream_destroy(ofsn_hash_stream_t* stream);

ofsn_status_t ofsn_hmac_stream_create(const ofsn_context_t* context, const char* algorithm, uint64_t algorithm_len, const uint8_t* key, uint64_t key_len, const uint8_t* customization, uint64_t customization_len, uint32_t output_length, ofsn_hmac_stream_t** out_handle);

ofsn_status_t ofsn_hmac_stream_update(const ofsn_context_t* context, ofsn_hmac_stream_t* stream, const uint8_t* data, uint64_t data_len);

ofsn_status_t ofsn_hmac_stream_mac(const ofsn_context_t* context, ofsn_hmac_stream_t* stream, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hmac_stream_destroy(ofsn_hmac_stream_t* stream);

ofsn_status_t ofsn_aead_stream_create(const ofsn_context_t* context, const char* algorithm, uint64_t algorithm_len, int32_t encrypt_mode, const uint8_t* key, uint64_t key_len, const uint8_t* nonce, uint64_t nonce_len, const uint8_t* aad, uint64_t aad_len, ofsn_aead_stream_t** out_handle);

ofsn_status_t ofsn_aead_stream_update(const ofsn_context_t* context, ofsn_aead_stream_t* stream, const uint8_t* chunk, uint64_t chunk_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aead_stream_complete(const ofsn_context_t* context, ofsn_aead_stream_t* stream, const uint8_t* final_chunk, uint64_t final_chunk_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_aead_stream_destroy(ofsn_aead_stream_t* stream);

ofsn_status_t ofsn_aead_stream_bounded_create(const ofsn_context_t* context, const char* algorithm, uint64_t algorithm_len, int32_t encrypt_mode, const uint8_t* key, uint64_t key_len, const uint8_t* nonce, uint64_t nonce_len, const uint8_t* aad, uint64_t aad_len, uint64_t max_buffered_bytes, const uint8_t* cancel_id, uint64_t cancel_id_len, ofsn_aead_stream_t** out_handle);

ofsn_status_t ofsn_hash_stream_cancel_bind(const ofsn_context_t* context, ofsn_hash_stream_t* stream, uint64_t cancel_id);

ofsn_status_t ofsn_hmac_stream_cancel_bind(const ofsn_context_t* context, ofsn_hmac_stream_t* stream, uint64_t cancel_id);

ofsn_status_t ofsn_aead_stream_cancel_bind(const ofsn_context_t* context, ofsn_aead_stream_t* stream, uint64_t cancel_id);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_STREAM_H */

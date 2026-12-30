/* 由 OFSL Generator 自动生成的 crypto_jose 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_jose. */
#ifndef OFSN_CRYPTO_JOSE_H
#define OFSN_CRYPTO_JOSE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_CRYPTO_JOSE_ERR_INVALID_TOKEN (-52001)

#define OFSN_CRYPTO_JOSE_ERR_ALGORITHM_NOT_ALLOWED (-52002)

#define OFSN_CRYPTO_JOSE_ERR_SIGNATURE_INVALID (-52003)

#define OFSN_CRYPTO_JOSE_ERR_TOKEN_EXPIRED (-52004)

#define OFSN_CRYPTO_JOSE_ERR_TOKEN_NOT_YET_VALID (-52005)

#define OFSN_CRYPTO_JOSE_ERR_CLAIM_MISMATCH (-52006)

#define OFSN_CRYPTO_JOSE_ERR_UNSUPPORTED_KEY (-52007)



ofsn_status_t ofsn_crypto_jws_sign(const char* algorithm, uint64_t algorithm_len, const char* header_json, uint64_t header_json_len, const uint8_t* payload, uint64_t payload_len, const uint8_t* key_material, uint64_t key_material_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_crypto_jws_verify(const char* compact_jws, uint64_t compact_jws_len, const uint8_t* allowed_algorithms, uint64_t allowed_algorithms_len, const uint8_t* key_material, uint64_t key_material_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_crypto_jwt_verify(const char* compact_jwt, uint64_t compact_jwt_len, const uint8_t* key_material, uint64_t key_material_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_JOSE_H */

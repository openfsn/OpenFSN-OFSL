/* 由 OFSL Generator 自动生成的 hardware_keystore 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for hardware_keystore. */
#ifndef OFSN_HARDWARE_KEYSTORE_H
#define OFSN_HARDWARE_KEYSTORE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_hardware_key ofsn_hardware_key_t;


typedef int32_t ofsn_hardware_keystore_hardware_key_algorithm_t;
#define OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256 (1)
#define OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ED25519 (2)


typedef int32_t ofsn_hardware_keystore_hardware_key_protection_level_t;
#define OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_SOFTWARE_ISOLATED (1)
#define OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_OS_KEYSTORE (2)
#define OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_TPM_OR_TEE (3)
#define OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_SECURE_ENCLAVE_OR_STRONGBOX (4)



#define OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE (-69001)

#define OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND (-69002)

#define OFSN_HARDWARE_KEYSTORE_ERR_KEY_ALREADY_EXISTS (-69003)

#define OFSN_HARDWARE_KEYSTORE_ERR_INVALID_ALIAS (-69004)

#define OFSN_HARDWARE_KEYSTORE_ERR_UNSUPPORTED_ALGORITHM (-69005)

#define OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED (-69006)

#define OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH (-69007)

#define OFSN_HARDWARE_KEYSTORE_ERR_BIOMETRIC_REQUIRED (-69008)

#define OFSN_HARDWARE_KEYSTORE_ERR_PAYLOAD_TOO_LARGE (-69009)



ofsn_status_t ofsn_hardware_key_generate(const ofsn_context_t* context, const uint8_t* options, uint64_t options_len, ofsn_hardware_key_t** out_handle);

ofsn_status_t ofsn_hardware_key_open(const ofsn_context_t* context, const char* alias, uint64_t alias_len, const char* principal_id, uint64_t principal_id_len, ofsn_hardware_key_t** out_handle);

ofsn_status_t ofsn_hardware_key_public_get(const ofsn_context_t* context, ofsn_hardware_key_t* key, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hardware_key_sign(const ofsn_context_t* context, ofsn_hardware_key_t* key, const uint8_t* payload, uint64_t payload_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hardware_key_signature_verify(const char* public_key_spki_base64, uint64_t public_key_spki_base64_len, ofsn_hardware_keystore_hardware_key_algorithm_t algorithm, const uint8_t* payload, uint64_t payload_len, const char* signature_hex, uint64_t signature_hex_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_hardware_key_remove(const ofsn_context_t* context, const char* alias, uint64_t alias_len, const char* principal_id, uint64_t principal_id_len, int32_t* out_value);

ofsn_status_t ofsn_hardware_key_close(ofsn_hardware_key_t* key);

ofsn_status_t ofsn_hardware_keystore_owner_cleanup(void);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_HARDWARE_KEYSTORE_H */

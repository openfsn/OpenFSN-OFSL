/* 由 OFSL Generator 自动生成的 crypto_x509 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for crypto_x509. */
#ifndef OFSN_CRYPTO_X509_H
#define OFSN_CRYPTO_X509_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_CRYPTO_X509_ERR_INVALID_KEY (-33001)

#define OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE (-33002)

#define OFSN_CRYPTO_X509_ERR_CERTIFICATE_VERIFY_FAILED (-33003)



ofsn_status_t ofsn_x509_cert_parse(const ofsn_context_t* context, const uint8_t* cert_input, uint64_t cert_input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x509_spki_derive(const ofsn_context_t* context, const uint8_t* cert_input, uint64_t cert_input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x509_key_compare(const ofsn_context_t* context, const uint8_t* cert_input, uint64_t cert_input_len, const uint8_t* private_key_input, uint64_t private_key_input_len, int32_t* out_value);

ofsn_status_t ofsn_x509_chain_verify(const ofsn_context_t* context, const uint8_t* leaf_input, uint64_t leaf_input_len, const uint8_t* intermediates, uint64_t intermediates_len, const uint8_t* trust_anchors, uint64_t trust_anchors_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x509_csr_generate(const ofsn_context_t* context, const uint8_t* private_key_input, uint64_t private_key_input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x509_cert_sign(const ofsn_context_t* context, const uint8_t* subject_public_key_or_csr, uint64_t subject_public_key_or_csr_len, const uint8_t* issuer_cert_input, uint64_t issuer_cert_input_len, const uint8_t* issuer_private_key_input, uint64_t issuer_private_key_input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x509_pem_decode(const ofsn_context_t* context, const char* pem, uint64_t pem_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_x509_pem_encode(const ofsn_context_t* context, const uint8_t* der, uint64_t der_len, const char* label, uint64_t label_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_CRYPTO_X509_H */

/* 由 OFSL Generator 自动生成的 format_cbor 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for format_cbor. */
#ifndef OFSN_FORMAT_CBOR_H
#define OFSN_FORMAT_CBOR_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR (-60001)

#define OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED (-60002)

#define OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED (-60003)

#define OFSN_FORMAT_CBOR_ERR_CBOR_NODE_LIMIT_EXCEEDED (-60004)

#define OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED (-60005)

#define OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE (-60006)



ofsn_status_t ofsn_format_cbor_decode(const uint8_t* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_cbor_encode(const char* json_input, uint64_t json_input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_cbor_validate(const uint8_t* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_cbor_attestation_decode(const uint8_t* cbor_bytes, uint64_t cbor_bytes_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FORMAT_CBOR_H */

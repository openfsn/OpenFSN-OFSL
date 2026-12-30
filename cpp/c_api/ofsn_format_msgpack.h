/* 由 OFSL Generator 自动生成的 format_msgpack 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for format_msgpack. */
#ifndef OFSN_FORMAT_MSGPACK_H
#define OFSN_FORMAT_MSGPACK_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SYNTAX_ERROR (-61001)

#define OFSN_FORMAT_MSGPACK_ERR_MSGPACK_TRUNCATED (-61002)

#define OFSN_FORMAT_MSGPACK_ERR_MSGPACK_DEPTH_EXCEEDED (-61003)

#define OFSN_FORMAT_MSGPACK_ERR_MSGPACK_NODE_LIMIT_EXCEEDED (-61004)

#define OFSN_FORMAT_MSGPACK_ERR_MSGPACK_SIZE_LIMIT_EXCEEDED (-61005)



ofsn_status_t ofsn_format_msgpack_decode(const uint8_t* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_msgpack_encode(const char* json_input, uint64_t json_input_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_format_msgpack_validate(const uint8_t* input, uint64_t input_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_FORMAT_MSGPACK_H */

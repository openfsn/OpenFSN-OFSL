/* 由 OFSL Generator 自动生成的 terminal 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for terminal. */
#ifndef OFSN_TERMINAL_H
#define OFSN_TERMINAL_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif





#define OFSN_TERMINAL_ERR_NOT_A_TTY (-55001)

#define OFSN_TERMINAL_ERR_UNSAFE_ESCAPE_SEQUENCE (-55002)

#define OFSN_TERMINAL_ERR_IO_ERROR (-55003)

#define OFSN_TERMINAL_ERR_LIMIT_EXCEEDED (-55004)



ofsn_status_t ofsn_terminal_tty_query(uint32_t stream_kind, int32_t* out_value);

ofsn_status_t ofsn_terminal_size_get(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_terminal_raw_mode_set(const ofsn_context_t* context, int32_t enabled, int32_t* out_value);

ofsn_status_t ofsn_terminal_output_normalize(const char* text, uint64_t text_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_terminal_output_write(const ofsn_context_t* context, const char* text, uint64_t text_len, uint64_t* out_value);

ofsn_status_t ofsn_terminal_secret_read(const ofsn_context_t* context, uint32_t max_bytes, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_TERMINAL_H */

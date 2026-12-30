/* 由 OFSL Generator 自动生成的 language 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for language. */
#ifndef OFSN_LANGUAGE_H
#define OFSN_LANGUAGE_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif


typedef struct ofsn_language ofsn_language_t;



#define OFSN_LANGUAGE_ERR_KEY_NOT_FOUND (-6001)

#define OFSN_LANGUAGE_ERR_INVALID_DATA (-6002)

#define OFSN_LANGUAGE_ERR_INVALID_OPTIONS (-6003)

#define OFSN_LANGUAGE_ERR_LIMIT_EXCEEDED (-6004)

#define OFSN_LANGUAGE_ERR_CALLBACK_PROTOCOL_ERROR (-6005)



ofsn_status_t ofsn_language_create(ofsn_language_t** out_handle);

ofsn_status_t ofsn_language_configure(ofsn_language_t* language, const uint8_t* config, uint64_t config_len);

ofsn_status_t ofsn_language_trans(ofsn_language_t* language, const uint8_t* value, uint64_t value_len, const uint8_t* options, uint64_t options_len, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_language_destroy(ofsn_language_t* language);



typedef struct ofsn_language_trans_operation_t ofsn_language_trans_operation_t;
#ifndef OFSN_CALLBACK_SCOPE_T_DEFINED
#define OFSN_CALLBACK_SCOPE_T_DEFINED
typedef struct { uint64_t owner_token; uint64_t generation; uint64_t request_token; uint64_t causal_token; } ofsn_callback_scope_t;
#endif
typedef enum ofsn_language_trans_operation_t_state { OFSN_LANGUAGE_DEFERRED_OPERATION_PENDING = 0, OFSN_LANGUAGE_DEFERRED_OPERATION_READY = 1, OFSN_LANGUAGE_DEFERRED_OPERATION_FAILED = 2, OFSN_LANGUAGE_DEFERRED_OPERATION_CANCELLED = 3, OFSN_LANGUAGE_DEFERRED_OPERATION_CONSUMED = 4 } ofsn_language_trans_operation_t_state;
ofsn_status_t ofsn_language_trans_operation_start(uint64_t scope_owner_token, uint64_t scope_generation, uint64_t scope_request_token, uint64_t scope_causal_token, ofsn_language_t* language, const uint8_t* value, uint64_t value_len, const uint8_t* options, uint64_t options_len, ofsn_language_trans_operation_t** out_operation);
ofsn_status_t ofsn_language_trans_operation_request_take(ofsn_language_trans_operation_t* operation, uint8_t* out_request, uint64_t request_capacity, uint64_t* out_request_length, uint64_t* out_owner_token, uint64_t* out_generation, uint64_t* out_request_token, uint64_t* out_causal_token);
ofsn_status_t ofsn_language_trans_operation_complete(ofsn_language_trans_operation_t* operation, uint64_t owner_token, uint64_t generation, uint64_t request_token, uint64_t causal_token, const uint8_t* output, uint64_t output_length, ofsn_status_t completion_status);
ofsn_status_t ofsn_language_trans_operation_poll(ofsn_language_trans_operation_t* operation, ofsn_language_trans_operation_t_state* out_state);
ofsn_status_t ofsn_language_trans_operation_take(ofsn_language_trans_operation_t* operation, uint8_t* output, uint64_t output_capacity, uint64_t* output_length);
ofsn_status_t ofsn_language_trans_operation_cancel(ofsn_language_trans_operation_t* operation);
ofsn_status_t ofsn_language_trans_operation_destroy(ofsn_language_trans_operation_t* operation);

#ifdef __cplusplus
}
#endif

#endif /* OFSN_LANGUAGE_H */

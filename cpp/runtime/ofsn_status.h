// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/foundation-intake
// 由 Foundation DSL/IDL 生成；错误类型、编号、名称与消息不得手填。
#ifndef OFSN_STATUS_H
#define OFSN_STATUS_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef int32_t ofsn_status_t;

#define OFSN_OK 0

#define OFSN_ERR_NULL_PTR -1

#define OFSN_ERR_INVALID_ARG -2

#define OFSN_ERR_BUFFER_TOO_SMALL -3

#define OFSN_ERR_NOT_INITIALIZED -4

#define OFSN_ERR_NOT_SUPPORTED -5

#define OFSN_ERR_RESOURCE_EXHAUSTED -6

#define OFSN_ERR_BUSY -7

#define OFSN_ERR_TIMEOUT -8

#define OFSN_ERR_PERMISSION_DENIED -9

#define OFSN_ERR_INTERNAL -999


const char* ofsn_status_message_get(ofsn_status_t status);

const char* ofsn_status_name_get(ofsn_status_t status);

#ifdef __cplusplus
}
#endif
#endif /* OFSN_STATUS_H */

// @aiep ofsl-tooling-main-pipeline-implementation-hardening-plan#feature/core-runtime-risk-closure
// 由 Foundation DSL/IDL 生成；平台熵源语义仅由 Runtime 实现。
#ifndef OFSN_RANDOM_H
#define OFSN_RANDOM_H
#include <stdint.h>
#include "ofsn_status.h"
#ifdef __cplusplus
extern "C" {
#endif

ofsn_status_t ofsn_random_fill(uint8_t* out, uint64_t out_len);

#ifdef __cplusplus
}
#endif
#endif /* OFSN_RANDOM_H */

#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_CLOCK_PROVIDER_H_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_CLOCK_PROVIDER_H_

// OFSL-owned Clock PAL 内部接缝；不是公开 C ABI，也不允许消费者替换。

// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/clock-provider
// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/secure-random-reuse

#include <stdint.h>

#include "ofsn_status.h"

#ifdef __cplusplus
extern "C" {
#endif

ofsn_status_t ofsn_pal_clock_get_info(
    int32_t kind,
    int32_t* supported,
    int64_t* resolution_seconds,
    int32_t* resolution_nanoseconds);

ofsn_status_t ofsn_pal_clock_get_time(
    int32_t kind,
    int64_t* seconds,
    int32_t* nanoseconds);

#ifdef __cplusplus
}
#endif

#endif

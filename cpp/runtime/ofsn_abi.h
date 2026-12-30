// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/abi-capability
// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/generator-sdk-extension
// 由 Foundation DSL/IDL descriptor 与仓库统一版本生成；请勿手改。
#ifndef OFSN_ABI_H
#define OFSN_ABI_H

#include <stdint.h>
#include "ofsn_status.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef uint64_t ofsn_version_t;
typedef uint32_t ofsn_capability_t;

#define OFSN_VERSION_ENCODE(major, minor, patch) \
  ((((uint64_t)(major) & UINT64_C(0xffff)) << 48) | \
   (((uint64_t)(minor) & UINT64_C(0xffff)) << 32) | \
   ((uint64_t)(patch) & UINT64_C(0xffffffff)))

#define OFSN_ABI_VERSION_MAJOR 1
#define OFSN_ABI_VERSION_MINOR 0
#define OFSN_ABI_VERSION_PATCH 0
#define OFSN_ABI_VERSION OFSN_VERSION_ENCODE(OFSN_ABI_VERSION_MAJOR, OFSN_ABI_VERSION_MINOR, OFSN_ABI_VERSION_PATCH)

#define OFSN_OFSTD_VERSION_MAJOR 2
#define OFSN_OFSTD_VERSION_MINOR 25
#define OFSN_OFSTD_VERSION_PATCH 1
#define OFSN_OFSTD_VERSION OFSN_VERSION_ENCODE(OFSN_OFSTD_VERSION_MAJOR, OFSN_OFSTD_VERSION_MINOR, OFSN_OFSTD_VERSION_PATCH)


#define OFSN_CAPABILITY_FOUNDATION UINT32_C(1)

#define OFSN_CAPABILITY_MEMORY UINT32_C(2)

#define OFSN_CAPABILITY_STATUS UINT32_C(3)

#define OFSN_CAPABILITY_RANDOM UINT32_C(4)

#define OFSN_CAPABILITY_TIME UINT32_C(5)

#define OFSN_CAPABILITY_DETERMINISTIC_RANDOM UINT32_C(6)

#define OFSN_CAPABILITY_ATOMIC UINT32_C(7)

#define OFSN_CAPABILITY_SYNCHRONIZATION UINT32_C(8)

#define OFSN_CAPABILITY_BLOCKING_WAIT UINT32_C(9)

#define OFSN_CAPABILITY_EXECUTION UINT32_C(10)

#define OFSN_CAPABILITY_HOST_CALLBACKS UINT32_C(11)

#define OFSN_CAPABILITY_PARALLEL_THREADS UINT32_C(12)



ofsn_status_t ofsn_version_get(ofsn_version_t* out_version);

ofsn_status_t ofsn_capability_query(ofsn_capability_t capability, ofsn_version_t* out_version, int32_t* out_supported);


#ifdef __cplusplus
}
#endif

#endif /* OFSN_ABI_H */

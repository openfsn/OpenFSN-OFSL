// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/foundation-intake
// 由 Foundation DSL/IDL 生成；跨边界分配语义仅由 Runtime 实现。
#ifndef OFSN_ALLOC_H
#define OFSN_ALLOC_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

void* ofsn_alloc(uint64_t size);

void ofsn_free(void* ptr);

void* ofsn_malloc(uint64_t size);

void* ofsn_calloc(uint64_t count, uint64_t size);

void* ofsn_realloc(void* ptr, uint64_t size);
#ifdef __cplusplus
}
#endif
#endif /* OFSN_ALLOC_H */

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// collections_concurrent 模块 C++ Core 头文件：线程安全并发容器 ConcurrentList/ConcurrentMap/ConcurrentSet。
#ifndef OPENFSN_OFSL_CPP_CORE_COLLECTIONS_CONCURRENT_COLLECTIONS_CONCURRENT_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_COLLECTIONS_CONCURRENT_COLLECTIONS_CONCURRENT_CORE_H_

#include "../../c_api/ofsn_collections_concurrent.h"

#include <cstdint>
#include <vector>

namespace ofsl::collections_concurrent {

// 宿主值采用拥有型字段，避免跨 ABI 保留宿主对象引用或借用内存。
struct Value final {
  std::int32_t kind = 1;
  std::uint64_t scalarPayload = 0;
  std::vector<std::uint8_t> bytesPayload;
};

ofsn_status_t concurrentListCreate(ofsn_collections_concurrent_list_t** out_handle) noexcept;
ofsn_status_t concurrentListDestroy(ofsn_collections_concurrent_list_t* list) noexcept;
ofsn_status_t concurrentListSize(ofsn_collections_concurrent_list_t* list, std::uint64_t* out_value) noexcept;
ofsn_status_t concurrentListClear(ofsn_collections_concurrent_list_t* list) noexcept;
ofsn_status_t concurrentListPush(ofsn_collections_concurrent_list_t* list, const std::uint8_t* value, std::uint64_t value_len, std::uint64_t* out_value) noexcept;
ofsn_status_t concurrentListPop(ofsn_collections_concurrent_list_t* list, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t concurrentListGet(ofsn_collections_concurrent_list_t* list, std::uint64_t index, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t concurrentListSet(ofsn_collections_concurrent_list_t* list, std::uint64_t index, const std::uint8_t* value, std::uint64_t value_len) noexcept;
ofsn_status_t concurrentListSnapshot(ofsn_collections_concurrent_list_t* list, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t concurrentMapCreate(ofsn_collections_concurrent_map_t** out_handle) noexcept;
ofsn_status_t concurrentMapDestroy(ofsn_collections_concurrent_map_t* map) noexcept;
ofsn_status_t concurrentMapSize(ofsn_collections_concurrent_map_t* map, std::uint64_t* out_value) noexcept;
ofsn_status_t concurrentMapClear(ofsn_collections_concurrent_map_t* map) noexcept;
ofsn_status_t concurrentMapSet(ofsn_collections_concurrent_map_t* map, const char* key, std::uint64_t key_len, const std::uint8_t* value, std::uint64_t value_len) noexcept;
ofsn_status_t concurrentMapGet(ofsn_collections_concurrent_map_t* map, const char* key, std::uint64_t key_len, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;
ofsn_status_t concurrentMapHas(ofsn_collections_concurrent_map_t* map, const char* key, std::uint64_t key_len, std::int32_t* out_value) noexcept;
ofsn_status_t concurrentMapRemove(ofsn_collections_concurrent_map_t* map, const char* key, std::uint64_t key_len, std::int32_t* out_value) noexcept;
ofsn_status_t concurrentMapKeys(ofsn_collections_concurrent_map_t* map, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t concurrentSetCreate(ofsn_collections_concurrent_set_t** out_handle) noexcept;
ofsn_status_t concurrentSetDestroy(ofsn_collections_concurrent_set_t* set) noexcept;
ofsn_status_t concurrentSetSize(ofsn_collections_concurrent_set_t* set, std::uint64_t* out_value) noexcept;
ofsn_status_t concurrentSetClear(ofsn_collections_concurrent_set_t* set) noexcept;
ofsn_status_t concurrentSetAdd(ofsn_collections_concurrent_set_t* set, const std::uint8_t* value, std::uint64_t value_len, std::int32_t* out_value) noexcept;
ofsn_status_t concurrentSetHas(ofsn_collections_concurrent_set_t* set, const std::uint8_t* value, std::uint64_t value_len, std::int32_t* out_value) noexcept;
ofsn_status_t concurrentSetRemove(ofsn_collections_concurrent_set_t* set, const std::uint8_t* value, std::uint64_t value_len, std::int32_t* out_value) noexcept;
ofsn_status_t concurrentSetValues(ofsn_collections_concurrent_set_t* set, std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::collections_concurrent

#endif

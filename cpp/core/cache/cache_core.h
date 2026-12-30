// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// cache 模块公开契约结构体与 C ABI 锚点声明（租户隔离、O(1) LRU/TTL、安全内存清零、零未授权 STL）。
#ifndef OPENFSN_OFSL_CPP_CORE_CACHE_CACHE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CACHE_CACHE_CORE_H_

#include "../../c_api/ofsn_cache.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::cache {

// 打开租户隔离内存缓存实例的配置选项。
struct CacheOpenOptions final {
  ofsl::ofstd::TextStorage namespaceId;
  ofsl::ofstd::TextStorage principalId;
  ofsl::ofstd::TextStorage runtimeId;
  ofsl::ofstd::Optional<std::uint32_t> maxEntries;
  ofsl::ofstd::Optional<std::uint64_t> maxBytes;
  ofsl::ofstd::Optional<std::uint64_t> defaultTtlMs;
};

// 缓存读取结果结构体（命中返回 Base64 编码值与剩余 TTL）。
struct CacheGetResult final {
  bool found = false;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> valueBase64;
  std::uint64_t sizeBytes = 0U;
  ofsl::ofstd::Optional<std::uint64_t> remainingTtlMs;
};

// 缓存实例容量与命中/驱逐统计快照。
struct CacheStats final {
  std::uint64_t entries = 0U;
  std::uint64_t usedBytes = 0U;
  std::uint64_t maxEntries = 0U;
  std::uint64_t maxBytes = 0U;
  std::uint64_t hits = 0U;
  std::uint64_t misses = 0U;
  std::uint64_t evictions = 0U;
  std::uint64_t expiredEvictions = 0U;
};

ofsn_status_t open(
    const ofsn_context_t* context,
    const std::uint8_t* options,
    std::uint64_t options_len,
    ofsn_cache_t** out_handle) noexcept;

ofsn_status_t set(
    const ofsn_context_t* context,
    ofsn_cache_t* cache,
    const char* key,
    std::uint64_t key_len,
    const std::uint8_t* value,
    std::uint64_t value_len,
    const std::uint8_t* ttl_ms,
    std::uint64_t ttl_ms_len) noexcept;

ofsn_status_t get(
    const ofsn_context_t* context,
    ofsn_cache_t* cache,
    const char* key,
    std::uint64_t key_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t has(
    const ofsn_context_t* context,
    ofsn_cache_t* cache,
    const char* key,
    std::uint64_t key_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t remove(
    const ofsn_context_t* context,
    ofsn_cache_t* cache,
    const char* key,
    std::uint64_t key_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t clear(
    const ofsn_context_t* context,
    ofsn_cache_t* cache) noexcept;

ofsn_status_t stats(
    const ofsn_context_t* context,
    ofsn_cache_t* cache,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t close(
    const ofsn_context_t* context,
    ofsn_cache_t* cache) noexcept;

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::cache

#endif  // OPENFSN_OFSL_CPP_CORE_CACHE_CACHE_CORE_H_

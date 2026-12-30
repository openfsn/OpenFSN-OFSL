// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// cache Core 完整实现：独立 14 位代际句柄表、全局表锁与实例执行锁分离、强租户隔离、O(1) LRU/TTL 驱逐与 L0 secure_zero。
#include "cache_core.h"
#include "cache_internal.hpp"

#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <utility>

namespace ofsl::cache {
namespace {

inline constexpr std::size_t kHandleSlotBits = 14U;

// 单个租户隔离内存缓存实例：全部读写与驱逐操作仅在实例 opMutex 保护下执行。
struct CacheInstance final {
  std::mutex opMutex;
  std::atomic<bool> closed{false};
  std::uint64_t handleId = 0U;

  char namespaceId[detail::kMaxTenantSegmentBytes + 1U]{};
  std::size_t namespaceIdLen = 0U;
  char principalId[detail::kMaxTenantSegmentBytes + 1U]{};
  std::size_t principalIdLen = 0U;
  char runtimeId[detail::kMaxTenantSegmentBytes + 1U]{};
  std::size_t runtimeIdLen = 0U;

  // 记录创建时的鉴权路由，严格禁止 managed_r1 与 legacy_literal 跨路由接管同一句柄。
  bool createdWithManagedRoute = false;

  std::uint64_t maxEntries = OFSN_LIMIT_CACHE_MAX_ENTRIES_DEFAULT;
  std::uint64_t maxBytes = OFSN_LIMIT_CACHE_MAX_BYTES_DEFAULT;
  bool hasDefaultTtlMs = false;
  std::uint64_t defaultTtlMs = 0U;

  detail::CacheLruTable table;
  std::uint64_t hits = 0U;
  std::uint64_t misses = 0U;
  std::uint64_t evictions = 0U;
  std::uint64_t expiredEvictions = 0U;

  CacheInstance() = default;
  CacheInstance(const CacheInstance&) = delete;
  CacheInstance& operator=(const CacheInstance&) = delete;

  void scrubAndCloseLocked() noexcept {
    closed.store(true, std::memory_order_release);
    static_cast<void>(table.clearAll());
  }

  ~CacheInstance() noexcept {
    closed.store(true, std::memory_order_release);
    static_cast<void>(table.clearAll());
    ofsl::runtime::l0::secure_zero(namespaceId, sizeof(namespaceId));
    ofsl::runtime::l0::secure_zero(principalId, sizeof(principalId));
    ofsl::runtime::l0::secure_zero(runtimeId, sizeof(runtimeId));
  }
};

using CacheHandleTable = ofsl::runtime::l0::GenerationalHandleTable<std::shared_ptr<CacheInstance>, kHandleSlotBits>;

struct CacheRegistry final {
  std::mutex mutex;
  CacheHandleTable handleTable{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoDefault),
      CacheHandleTable::maxPlatformPointerGeneration()};
  // 固定槽位登记活跃 handleId，供 ownerCleanup 无 STL 全量回收。
  std::uint64_t activeHandles[OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT]{};
  std::size_t activeHandleCount = 0U;
};

CacheRegistry& registry() noexcept {
  static CacheRegistry* const instance = new CacheRegistry();
  return *instance;
}

ofsn_cache_t* encodeHandle(const std::uint64_t id) noexcept {
  return reinterpret_cast<ofsn_cache_t*>(static_cast<std::uintptr_t>(id));
}

std::uint64_t decodeHandle(const ofsn_cache_t* const handle) noexcept {
  if (handle == nullptr) return 0U;
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

void trackHandleLocked(CacheRegistry& reg, const std::uint64_t handleId) noexcept {
  if (reg.activeHandleCount < OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT) {
    reg.activeHandles[reg.activeHandleCount++] = handleId;
  }
}

void untrackHandleLocked(CacheRegistry& reg, const std::uint64_t handleId) noexcept {
  for (std::size_t i = 0U; i < reg.activeHandleCount; ++i) {
    if (reg.activeHandles[i] == handleId) {
      reg.activeHandles[i] = reg.activeHandles[reg.activeHandleCount - 1U];
      reg.activeHandles[reg.activeHandleCount - 1U] = 0U;
      --reg.activeHandleCount;
      return;
    }
  }
}

// 纵深防御 P14 权限核验：同时支持 managed_r1 与 legacy_literal 双路由。
ofsn_status_t checkContextCachePermission(
    const ofsn_context_t* const context,
    bool* const outIsManagedRoute) noexcept {
  if (outIsManagedRoute != nullptr) *outIsManagedRoute = false;
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;

  bool isManaged = false;
  if (ofsn_context_check_authorization_route_v1(context, OFSN_AUTHORIZATION_ROUTE_MANAGED_R1) == OFSN_OK) {
    isManaged = true;
  } else {
    const ofsn_status_t routeSt = ofsn_context_check_authorization_route_v1(
        context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
    if (routeSt != OFSN_OK) return routeSt;
  }

  std::int32_t allowed = 0;
  const ofsn_status_t permSt = ofsn_context_has_permission(context, "cache.access", 12U, &allowed);
  if (permSt != OFSN_OK) return permSt;
  if (allowed == 0) return OFSN_ERR_PERMISSION_DENIED;
  if (outIsManagedRoute != nullptr) *outIsManagedRoute = isManaged;
  return OFSN_OK;
}

bool hasLegacyPrefixedScope(
    const ofsn_context_t* const context,
    const char* const prefix,
    const std::size_t prefixLen,
    const char* const segment,
    const std::size_t segmentLen,
    ofsn_status_t* const outStatus) noexcept {
  if (outStatus != nullptr) *outStatus = OFSN_OK;
  char scopeBuf[320]{};
  if (prefixLen + segmentLen >= sizeof(scopeBuf)) {
    if (outStatus != nullptr) *outStatus = OFSN_ERR_PERMISSION_DENIED;
    return false;
  }
  std::memcpy(scopeBuf, prefix, prefixLen);
  std::memcpy(scopeBuf + prefixLen, segment, segmentLen);
  std::int32_t matched = 0;
  const ofsn_status_t st = ofsn_context_has_permission(
      context, scopeBuf, static_cast<std::uint64_t>(prefixLen + segmentLen), &matched);
  ofsl::runtime::l0::secure_zero(scopeBuf, sizeof(scopeBuf));
  if (outStatus != nullptr) *outStatus = st;
  return st == OFSN_OK && matched != 0;
}

// 强制主体与运行时租户隔离（fail-closed）：
// - managed_r1：强校验 verified.subjectId == principalId 且非空 verified.applicationId == runtimeId；
// - legacy_literal：强制同时持有 cache.access（已前置校验）+ cache.tenant.<principalId> + cache.runtime.<runtimeId>，无一可缺。
ofsn_status_t checkTenantScopeBinding(
    const ofsn_context_t* const context,
    const bool isManagedRoute,
    const char* const principalId,
    const std::size_t principalLen,
    const char* const runtimeId,
    const std::size_t runtimeLen) noexcept {
  if (context == nullptr || principalId == nullptr || principalLen == 0U
      || runtimeId == nullptr || runtimeLen == 0U) {
    return OFSN_ERR_PERMISSION_DENIED;
  }

  if (isManagedRoute) {
    ofsl::runtime::VerifiedPrincipalIdentityView verified{};
    if (ofsl::runtime::borrowVerifiedPrincipalIdentity(context, &verified) != OFSN_OK) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (verified.subjectId == nullptr || verified.subjectIdLen == 0U
        || verified.subjectIdLen != principalLen
        || !ofsl::runtime::l0::ct_equal(verified.subjectId, principalId, principalLen)) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (verified.applicationId == nullptr || verified.applicationIdLen == 0U
        || verified.applicationIdLen != runtimeLen
        || !ofsl::runtime::l0::ct_equal(verified.applicationId, runtimeId, runtimeLen)) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    return OFSN_OK;
  }

  ofsn_status_t tenantSt = OFSN_OK;
  if (!hasLegacyPrefixedScope(context, "cache.tenant.", 13U, principalId, principalLen, &tenantSt)) {
    return tenantSt != OFSN_OK ? tenantSt : OFSN_ERR_PERMISSION_DENIED;
  }

  ofsn_status_t runtimeSt = OFSN_OK;
  if (!hasLegacyPrefixedScope(context, "cache.runtime.", 14U, runtimeId, runtimeLen, &runtimeSt)) {
    return runtimeSt != OFSN_OK ? runtimeSt : OFSN_ERR_PERMISSION_DENIED;
  }
  return OFSN_OK;
}

ofsn_status_t checkTenantInstanceAccess(
    const ofsn_context_t* const context,
    const bool isManagedRoute,
    const CacheInstance& inst) noexcept {
  // 首行封堵跨路由接管：实例必须与创建时的鉴权路由完全一致。
  if (inst.createdWithManagedRoute != isManagedRoute) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  return checkTenantScopeBinding(
      context, isManagedRoute,
      inst.principalId, inst.principalIdLen,
      inst.runtimeId, inst.runtimeIdLen);
}

std::shared_ptr<CacheInstance> borrowInstance(const ofsn_cache_t* const handle) noexcept {
  const std::uint64_t handleId = decodeHandle(handle);
  if (handleId == 0U) return nullptr;
  CacheRegistry& reg = registry();
  std::lock_guard lock(reg.mutex);
  auto* const slot = reg.handleTable.borrow(handleId);
  if (slot == nullptr) return nullptr;
  return *slot;
}

bool isExpiredEntry(const detail::CacheEntry& entry, const std::uint64_t nowMs) noexcept {
  return entry.hasExpiry && nowMs >= entry.expireAtMs;
}

// 从 LRU 尾部优先淘汰已过期条目，再淘汰最久未用条目并安全清零，直至满足容量预算。
void evictToBudgetLocked(
    CacheInstance& inst,
    const std::uint64_t maxAllowedEntries,
    const std::uint64_t maxAllowedBytes,
    const std::uint64_t nowMs) noexcept {
  while (inst.table.count() > maxAllowedEntries || inst.table.usedBytes() > maxAllowedBytes) {
    detail::CacheEntry* const victim = inst.table.lruTail();
    if (victim == nullptr) break;
    const bool expired = isExpiredEntry(*victim, nowMs);
    if (!inst.table.eraseAndScrub(victim)) break;
    if (expired) ++inst.expiredEvictions;
    else ++inst.evictions;
  }
}

}  // namespace

ofsn_status_t open(
    const ofsn_context_t* const context,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    ofsn_cache_t** const out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }

  detail::ParsedCacheOpenOptions parsed{};
  if (const ofsn_status_t parseSt = detail::parseCacheOpenOptionsJson(options, options_len, &parsed);
      parseSt != OFSN_OK) {
    return parseSt;
  }

  if (!detail::isValidTenantSegment(parsed.namespaceId, parsed.namespaceIdLen)
      || !detail::isValidTenantSegment(parsed.principalId, parsed.principalIdLen)
      || !detail::isValidTenantSegment(parsed.runtimeId, parsed.runtimeIdLen)) {
    return OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID;
  }

  // 校验全局硬上限（10,000 条 / 64 MiB）：超限返回 OFSN_ERR_RESOURCE_EXHAUSTED，0 返回选项非法。
  if (parsed.hasMaxEntries) {
    if (parsed.maxEntries == 0U) return OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID;
    if (static_cast<std::uint64_t>(parsed.maxEntries) > OFSN_LIMIT_CACHE_MAX_ENTRIES_HARD_MAX) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  if (parsed.hasMaxBytes) {
    if (parsed.maxBytes == 0U) return OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID;
    if (parsed.maxBytes > OFSN_LIMIT_CACHE_MAX_BYTES_HARD_MAX) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }

  if (const ofsn_status_t bindSt = checkTenantScopeBinding(
          context, isManagedRoute,
          parsed.principalId, parsed.principalIdLen,
          parsed.runtimeId, parsed.runtimeIdLen);
      bindSt != OFSN_OK) {
    return bindSt;
  }

  std::shared_ptr<CacheInstance> instance;
  const ofsn_status_t allocSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    instance = std::make_shared<CacheInstance>();
  });
  if (allocSt != OFSN_OK || !instance) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::memcpy(instance->namespaceId, parsed.namespaceId, parsed.namespaceIdLen);
  instance->namespaceId[parsed.namespaceIdLen] = '\0';
  instance->namespaceIdLen = parsed.namespaceIdLen;
  std::memcpy(instance->principalId, parsed.principalId, parsed.principalIdLen);
  instance->principalId[parsed.principalIdLen] = '\0';
  instance->principalIdLen = parsed.principalIdLen;
  std::memcpy(instance->runtimeId, parsed.runtimeId, parsed.runtimeIdLen);
  instance->runtimeId[parsed.runtimeIdLen] = '\0';
  instance->runtimeIdLen = parsed.runtimeIdLen;
  instance->createdWithManagedRoute = isManagedRoute;
  instance->maxEntries = parsed.hasMaxEntries
      ? static_cast<std::uint64_t>(parsed.maxEntries)
      : OFSN_LIMIT_CACHE_MAX_ENTRIES_DEFAULT;
  instance->maxBytes = parsed.hasMaxBytes ? parsed.maxBytes : OFSN_LIMIT_CACHE_MAX_BYTES_DEFAULT;
  instance->hasDefaultTtlMs = parsed.hasDefaultTtlMs && parsed.defaultTtlMs > 0U;
  instance->defaultTtlMs = instance->hasDefaultTtlMs ? parsed.defaultTtlMs : 0U;

  std::uint64_t handleId = 0U;
  {
    CacheRegistry& reg = registry();
    std::lock_guard lock(reg.mutex);
    handleId = reg.handleTable.allocate(instance);
    if (handleId == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    instance->handleId = handleId;
    trackHandleLocked(reg, handleId);
  }

  *out_handle = encodeHandle(handleId);
  return OFSN_OK;
}

ofsn_status_t set(
    const ofsn_context_t* const context,
    ofsn_cache_t* const cache,
    const char* const key,
    const std::uint64_t key_len,
    const std::uint8_t* const value,
    const std::uint64_t value_len,
    const std::uint8_t* const ttl_ms,
    const std::uint64_t ttl_ms_len) noexcept {
  if (cache == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (key == nullptr && key_len != 0U) return OFSN_ERR_NULL_PTR;
  if (value == nullptr && value_len != 0U) return OFSN_ERR_NULL_PTR;
  if (ttl_ms == nullptr && ttl_ms_len != 0U) return OFSN_ERR_NULL_PTR;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }
  if (key_len == 0U || key_len > detail::kMaxCacheKeyBytes
      || !detail::isValidCacheKey(key, static_cast<std::size_t>(key_len))) {
    return OFSN_CACHE_ERR_CACHE_KEY_INVALID;
  }

  bool hasTtlOverride = false;
  std::uint64_t ttlOverrideMs = 0U;
  if (const ofsn_status_t ttlSt = detail::parseOptionalTtlMsJson(
          ttl_ms, ttl_ms_len, &hasTtlOverride, &ttlOverrideMs);
      ttlSt != OFSN_OK) {
    return ttlSt;
  }

  const auto inst = borrowInstance(cache);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  std::lock_guard opLock(inst->opMutex);
  if (inst->closed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
  if (const ofsn_status_t tenantSt = checkTenantInstanceAccess(context, isManagedRoute, *inst);
      tenantSt != OFSN_OK) {
    return tenantSt;
  }

  // 先以 uint64_t 计入 keyLen + valueLen 并做上界校验（防 WASM32 截断与 0 值长键绕过 maxBytes）。
  std::uint64_t entryBytes = 0U;
  if (!ofsl::runtime::l0::checked_add_u64(key_len, value_len, &entryBytes)
      || entryBytes > inst->maxBytes
      || entryBytes > OFSN_LIMIT_CACHE_MAX_BYTES_HARD_MAX) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  const std::size_t kLen = static_cast<std::size_t>(key_len);
  const std::size_t vLen = static_cast<std::size_t>(value_len);
  const std::uint64_t nowMs = detail::monotonicNowMs();

  bool hasExpiry = false;
  std::uint64_t effectiveTtl = 0U;
  if (hasTtlOverride) {
    hasExpiry = (ttlOverrideMs > 0U);
    effectiveTtl = ttlOverrideMs;
  } else if (inst->hasDefaultTtlMs) {
    hasExpiry = true;
    effectiveTtl = inst->defaultTtlMs;
  }
  std::uint64_t expireAtMs = 0U;
  if (hasExpiry) {
    if (!ofsl::runtime::l0::checked_add_u64(nowMs, effectiveTtl, &expireAtMs)) {
      expireAtMs = (std::numeric_limits<std::uint64_t>::max)();
    }
  }

  const std::uint64_t hash = detail::fnv1aHash64(key, kLen);
  detail::CacheEntry* const existing = inst->table.find(key, kLen, hash);
  if (existing != nullptr) {
    // 分配新值缓冲并清零旧值缓冲后再更新字节账本与预算驱逐。
    std::uint8_t* nextVal = nullptr;
    if (vLen > 0U) {
      nextVal = new (std::nothrow) std::uint8_t[vLen];
      if (nextVal == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      std::memcpy(nextVal, value, vLen);
    }
    const std::size_t oldLen = existing->valueLen;
    existing->scrubAndReleaseValue();
    existing->value = nextVal;
    existing->valueLen = vLen;
    existing->hasExpiry = hasExpiry;
    existing->expireAtMs = expireAtMs;
    inst->table.updateUsedBytes(oldLen, vLen);
    inst->table.touchMru(existing);
    evictToBudgetLocked(*inst, inst->maxEntries, inst->maxBytes, nowMs);
    return OFSN_OK;
  }

  // 强异常安全：先完成新节点与哈希表桶扩容分配，确认无 OOM 后再执行旧条目 LRU 驱逐并插入。
  auto* const entry = new (std::nothrow) detail::CacheEntry();
  if (entry == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  entry->key = new (std::nothrow) char[kLen];
  if (entry->key == nullptr) {
    delete entry;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  std::memcpy(entry->key, key, kLen);
  entry->keyLen = kLen;
  entry->hash = hash;
  if (vLen > 0U) {
    entry->value = new (std::nothrow) std::uint8_t[vLen];
    if (entry->value == nullptr) {
      delete entry;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    std::memcpy(entry->value, value, vLen);
    entry->valueLen = vLen;
  }
  entry->hasExpiry = hasExpiry;
  entry->expireAtMs = expireAtMs;

  if (!inst->table.reserveForInsert()) {
    delete entry;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  const std::uint64_t targetEntries = inst->maxEntries > 0U ? (inst->maxEntries - 1U) : 0U;
  const std::uint64_t targetBytes = inst->maxBytes - entryBytes;
  evictToBudgetLocked(*inst, targetEntries, targetBytes, nowMs);

  if (!inst->table.insertNew(entry)) {
    delete entry;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

ofsn_status_t get(
    const ofsn_context_t* const context,
    ofsn_cache_t* const cache,
    const char* const key,
    const std::uint64_t key_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (cache == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (key == nullptr && key_len != 0U) return OFSN_ERR_NULL_PTR;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }
  if (key_len == 0U || key_len > detail::kMaxCacheKeyBytes
      || !detail::isValidCacheKey(key, static_cast<std::size_t>(key_len))) {
    return OFSN_CACHE_ERR_CACHE_KEY_INVALID;
  }

  const auto inst = borrowInstance(cache);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  const bool sizeProbeOnly = (out_buf == nullptr && out_cap == 0U);
  std::lock_guard opLock(inst->opMutex);
  if (inst->closed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
  if (const ofsn_status_t tenantSt = checkTenantInstanceAccess(context, isManagedRoute, *inst);
      tenantSt != OFSN_OK) {
    return tenantSt;
  }

  const std::size_t kLen = static_cast<std::size_t>(key_len);
  const std::uint64_t nowMs = detail::monotonicNowMs();
  detail::CacheEntry* const entry = inst->table.find(key, kLen, detail::fnv1aHash64(key, kLen));

  const bool expired = (entry != nullptr && isExpiredEntry(*entry, nowMs));
  const bool hit = (entry != nullptr && !expired);

  const std::uint8_t* const valPtr = hit ? entry->value : nullptr;
  const std::size_t valLen = hit ? entry->valueLen : 0U;
  const bool hasRem = hit && entry->hasExpiry;
  const std::uint64_t remMs = hasRem ? (entry->expireAtMs - nowMs) : 0U;

  // 先编码并校验输出缓冲容量；两阶段探长或缓冲区不足时严格零副作用（不改统计与 LRU 序）。
  const ofsn_status_t encodeSt = detail::encodeCacheGetResultJson(
      hit, valPtr, valLen, hasRem, remMs, out_buf, out_cap, out_len);
  if (sizeProbeOnly || encodeSt != OFSN_OK) {
    return encodeSt;
  }

  if (hit) {
    inst->table.touchMru(entry);
    ++inst->hits;
  } else {
    if (expired) {
      if (inst->table.eraseAndScrub(entry)) {
        ++inst->expiredEvictions;
      }
    }
    ++inst->misses;
  }
  return OFSN_OK;
}

ofsn_status_t has(
    const ofsn_context_t* const context,
    ofsn_cache_t* const cache,
    const char* const key,
    const std::uint64_t key_len,
    std::int32_t* const out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0;
  if (cache == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (key == nullptr && key_len != 0U) return OFSN_ERR_NULL_PTR;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }
  if (key_len == 0U || key_len > detail::kMaxCacheKeyBytes
      || !detail::isValidCacheKey(key, static_cast<std::size_t>(key_len))) {
    return OFSN_CACHE_ERR_CACHE_KEY_INVALID;
  }

  const auto inst = borrowInstance(cache);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  std::lock_guard opLock(inst->opMutex);
  if (inst->closed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
  if (const ofsn_status_t tenantSt = checkTenantInstanceAccess(context, isManagedRoute, *inst);
      tenantSt != OFSN_OK) {
    return tenantSt;
  }

  const std::size_t kLen = static_cast<std::size_t>(key_len);
  const std::uint64_t nowMs = detail::monotonicNowMs();
  detail::CacheEntry* const entry = inst->table.find(key, kLen, detail::fnv1aHash64(key, kLen));
  if (entry == nullptr) {
    *out_value = 0;
    return OFSN_OK;
  }
  if (isExpiredEntry(*entry, nowMs)) {
    if (inst->table.eraseAndScrub(entry)) {
      ++inst->expiredEvictions;
    }
    *out_value = 0;
    return OFSN_OK;
  }
  *out_value = 1;
  return OFSN_OK;
}

ofsn_status_t remove(
    const ofsn_context_t* const context,
    ofsn_cache_t* const cache,
    const char* const key,
    const std::uint64_t key_len,
    std::int32_t* const out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0;
  if (cache == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (key == nullptr && key_len != 0U) return OFSN_ERR_NULL_PTR;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }
  if (key_len == 0U || key_len > detail::kMaxCacheKeyBytes
      || !detail::isValidCacheKey(key, static_cast<std::size_t>(key_len))) {
    return OFSN_CACHE_ERR_CACHE_KEY_INVALID;
  }

  const auto inst = borrowInstance(cache);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  std::lock_guard opLock(inst->opMutex);
  if (inst->closed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
  if (const ofsn_status_t tenantSt = checkTenantInstanceAccess(context, isManagedRoute, *inst);
      tenantSt != OFSN_OK) {
    return tenantSt;
  }

  const std::size_t kLen = static_cast<std::size_t>(key_len);
  const std::uint64_t nowMs = detail::monotonicNowMs();
  detail::CacheEntry* const entry = inst->table.find(key, kLen, detail::fnv1aHash64(key, kLen));
  if (entry == nullptr) {
    *out_value = 0;
    return OFSN_OK;
  }
  if (isExpiredEntry(*entry, nowMs)) {
    if (inst->table.eraseAndScrub(entry)) {
      ++inst->expiredEvictions;
    }
    *out_value = 0;
    return OFSN_OK;
  }
  const bool removed = inst->table.eraseAndScrub(entry);
  *out_value = removed ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t clear(
    const ofsn_context_t* const context,
    ofsn_cache_t* const cache) noexcept {
  if (cache == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }

  const auto inst = borrowInstance(cache);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  std::lock_guard opLock(inst->opMutex);
  if (inst->closed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
  if (const ofsn_status_t tenantSt = checkTenantInstanceAccess(context, isManagedRoute, *inst);
      tenantSt != OFSN_OK) {
    return tenantSt;
  }

  static_cast<void>(inst->table.clearAll());
  return OFSN_OK;
}

ofsn_status_t stats(
    const ofsn_context_t* const context,
    ofsn_cache_t* const cache,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (cache == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }

  const auto inst = borrowInstance(cache);
  if (!inst) return OFSN_ERR_NOT_INITIALIZED;

  CacheStats snapshot{};
  {
    std::lock_guard opLock(inst->opMutex);
    if (inst->closed.load(std::memory_order_acquire)) return OFSN_ERR_NOT_INITIALIZED;
    if (const ofsn_status_t tenantSt = checkTenantInstanceAccess(context, isManagedRoute, *inst);
        tenantSt != OFSN_OK) {
      return tenantSt;
    }
    snapshot.entries = static_cast<std::uint64_t>(inst->table.count());
    snapshot.usedBytes = inst->table.usedBytes();
    snapshot.maxEntries = inst->maxEntries;
    snapshot.maxBytes = inst->maxBytes;
    snapshot.hits = inst->hits;
    snapshot.misses = inst->misses;
    snapshot.evictions = inst->evictions;
    snapshot.expiredEvictions = inst->expiredEvictions;
  }

  return detail::encodeCacheStatsJson(snapshot, out_buf, out_cap, out_len);
}

ofsn_status_t close(const ofsn_context_t* const context, ofsn_cache_t* const cache) noexcept {
  if (cache == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextCachePermission(context, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }

  const std::uint64_t handleId = decodeHandle(cache);
  if (handleId == 0U) return OFSN_ERR_NOT_INITIALIZED;

  std::shared_ptr<CacheInstance> target;
  {
    CacheRegistry& reg = registry();
    std::lock_guard lock(reg.mutex);
    auto* const slot = reg.handleTable.borrow(handleId);
    if (slot == nullptr) {
      return OFSN_OK;
    }
    target = *slot;
  }

  // 先在实例锁下核验租户与路由归属；越权必拒 OFSN_ERR_PERMISSION_DENIED 且绝不摘除/修改原句柄。
  {
    std::lock_guard opLock(target->opMutex);
    if (target->closed.load(std::memory_order_acquire)) {
      return OFSN_OK;
    }
    if (const ofsn_status_t tenantSt = checkTenantInstanceAccess(context, isManagedRoute, *target);
        tenantSt != OFSN_OK) {
      return tenantSt;
    }
  }

  std::shared_ptr<CacheInstance> removed;
  {
    CacheRegistry& reg = registry();
    std::lock_guard lock(reg.mutex);
    auto* const slot = reg.handleTable.borrow(handleId);
    if (slot == nullptr || slot->get() != target.get()) {
      return OFSN_OK;
    }
    if (!reg.handleTable.release(handleId, &removed)) {
      return OFSN_OK;
    }
    untrackHandleLocked(reg, handleId);
  }
  if (removed) {
    {
      std::lock_guard opLock(removed->opMutex);
      removed->scrubAndCloseLocked();
    }
    removed.reset();
  }
  return OFSN_OK;
}

ofsn_status_t ownerCleanup() noexcept {
  // 锁分离分批小数组回收（64 槽避免 WASM 栈压力）：内层作用域先解锁 opMutex，再 reset() 释放，彻底杜绝锁内析构 UAF。
  constexpr std::size_t kDrainBatchSize = 64U;
  while (true) {
    std::shared_ptr<CacheInstance> drained[kDrainBatchSize]{};
    std::size_t drainedCount = 0U;
    {
      CacheRegistry& reg = registry();
      std::lock_guard lock(reg.mutex);
      while (reg.activeHandleCount > 0U && drainedCount < kDrainBatchSize) {
        const std::uint64_t h = reg.activeHandles[reg.activeHandleCount - 1U];
        reg.activeHandles[reg.activeHandleCount - 1U] = 0U;
        --reg.activeHandleCount;
        std::shared_ptr<CacheInstance> inst;
        if (h != 0U && reg.handleTable.release(h, &inst) && inst) {
          drained[drainedCount++] = std::move(inst);
        }
      }
    }
    if (drainedCount == 0U) break;
    for (std::size_t i = 0U; i < drainedCount; ++i) {
      {
        std::lock_guard opLock(drained[i]->opMutex);
        drained[i]->scrubAndCloseLocked();
      }
      drained[i].reset();
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::cache

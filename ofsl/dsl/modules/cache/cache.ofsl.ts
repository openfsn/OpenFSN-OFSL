// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
/**
 * 租户隔离受限容量 LRU/TTL 内存缓存契约单元（六端全支持，驱逐/清理全程执行安全内存清零）。
 * @ofsl.file.module ofsl.cache
 * @ofsl.file.idlModule cache
 * @ofsl.file.generated_core_anchor_namespace ofsl::cache
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"cache.access","kind":"assignable_action"}
 * @ofsl.error CACHE_KEY_INVALID 1
 * @ofsl.error CACHE_OPTIONS_INVALID 2
 */

/**
 * 打开缓存实例的配置选项（强制绑定 namespaceId / principalId / runtimeId 复合租户标识与硬上限预算）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner cache.CacheOpenOptions
 */
export interface CacheOpenOptions {
  namespaceId: string;
  principalId: string;
  runtimeId: string;
  maxEntries: uint32 | null;
  maxBytes: uint64 | null;
  defaultTtlMs: uint64 | null;
}

/**
 * 缓存读取结果（命中返回 Base64 编码值与剩余 TTL，未命中返回 found=false）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner cache.CacheGetResult
 */
export interface CacheGetResult {
  found: boolean;
  valueBase64: string | null;
  sizeBytes: uint64;
  remainingTtlMs: uint64 | null;
}

/**
 * 缓存实例统计快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner cache.CacheStats
 */
export interface CacheStats {
  entries: uint64;
  usedBytes: uint64;
  maxEntries: uint64;
  maxBytes: uint64;
  hits: uint64;
  misses: uint64;
  evictions: uint64;
  expiredEvictions: uint64;
}

/**
 * 租户隔离内存缓存线性化句柄（独立 14 位代际句柄表，关闭/销毁自动安全清零全部缓存值缓冲）。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=open destroy=close ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner cache.CacheRef
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface CacheRef {}

/**
 * 零宿主依赖、六端同源的租户隔离内存缓存服务（支持 O(1) LRU、TTL 惰性驱逐与安全清零）。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
 */
export default abstract class Cache {
  /**
   * 打开一个绑定租户主体与运行时的独立缓存实例（强制校验主体归属与 10,000 条 / 64 MiB 全局硬限）。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_cache_open
   * @ofsl.public_method open
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CACHE_OPTIONS_INVALID
   */
  abstract open(options: CacheOpenOptions): CacheRef;

  /**
   * 写入或覆盖缓存条目（超容按 O(1) LRU 驱逐并清零旧值，单条超限返回资源耗尽）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_cache_set
   * @ofsl.public_method set
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CACHE_KEY_INVALID
   */
  abstract set(cache: CacheRef, key: string, value: bytes, ttlMs: uint64 | null): void;

  /**
   * 读取缓存条目（过期条目自动惰性驱逐并清零；命中更新 LRU 活跃度，两阶段长度探测零副作用）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_cache_get
   * @ofsl.public_method get
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CACHE_KEY_INVALID
   */
  abstract get(cache: CacheRef, key: string): CacheGetResult;

  /**
   * 检查缓存键是否存在且未过期（不改变命中计数，发现过期自动驱逐并清零）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_cache_exists
   * @ofsl.public_method has
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CACHE_KEY_INVALID
   */
  abstract has(cache: CacheRef, key: string): boolean;

  /**
   * 移除指定缓存条目并对值缓冲执行安全内存清零（条目存在且未过期并删除返回 true）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_cache_remove
   * @ofsl.public_method remove
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CACHE_KEY_INVALID
   */
  abstract remove(cache: CacheRef, key: string): boolean;

  /**
   * 清空缓存实例中的全部条目并逐一安全清零值缓冲。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_cache_clear
   * @ofsl.public_method clear
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   */
  abstract clear(cache: CacheRef): void;

  /**
   * 查询缓存实例当前容量、字节使用量与命中/驱逐统计。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb stat
   * @ofsl.c_symbol ofsn_cache_stat
   * @ofsl.public_method stats
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   */
  abstract stats(cache: CacheRef): CacheStats;

  /**
   * 校验租户与运行时归属后关闭缓存句柄并安全清零全部缓存内容（同主体重复关闭幂等，越权关闭返回 PERMISSION_DENIED）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_cache_close
   * @ofsl.public_method close
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires cache.access
   * @ofsl.authorization_route legacy_literal
   */
  abstract close(cache: CacheRef): void;

  /**
   * 宿主实例退出时统一清理全部残留 CacheRef 句柄并安全清零全部缓存值内存。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner cache.CacheRef
   * @ofsl.public_subject cache_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_cache_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}

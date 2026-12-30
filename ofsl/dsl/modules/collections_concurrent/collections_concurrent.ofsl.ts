// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
/**
 * @ofsl.file.module ofsl.collections_concurrent
 * @ofsl.file.idlModule collections_concurrent
 * @ofsl.file.generated_core_anchor_namespace ofsl::collections_concurrent
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.kind enum
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections_concurrent.ValueKind
 */
export const enum ValueKind {
  NULL = 1,
  BOOLEAN = 2,
  INT8 = 3,
  UINT8 = 4,
  INT16 = 5,
  UINT16 = 6,
  INT32 = 7,
  UINT32 = 8,
  INT64 = 9,
  UINT64 = 10,
  FLOAT32 = 11,
  FLOAT64 = 12,
  CODE_POINT = 13,
  STRING = 14,
  BYTES = 15,
  LIST = 16,
  DEQUE = 17,
  MAP = 18,
  SET = 19,
}

/**
 * @ofsl.kind struct
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections_concurrent.Value
 */
export interface Value {
  kind: ValueKind;
  scalarPayload: uint64;
  bytesPayload: bytes;
}

/**
 * 线程安全并发列表句柄（容量硬上限 65536 项 / 4 MiB）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=concurrentListCreate destroy=concurrentListDestroy ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections_concurrent.ConcurrentList
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface ConcurrentList {}

/**
 * 线程安全并发键值映射句柄（容量硬上限 65536 项 / 4 MiB）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=concurrentMapCreate destroy=concurrentMapDestroy ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections_concurrent.ConcurrentMap
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface ConcurrentMap {}

/**
 * 线程安全并发集合句柄（容量硬上限 65536 项 / 4 MiB）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=concurrentSetCreate destroy=concurrentSetDestroy ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections_concurrent.ConcurrentSet
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface ConcurrentSet {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CollectionsConcurrent {
  /**
   * 创建线程安全并发列表句柄。
   *
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_collections_concurrent_list_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListCreate
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListCreate(): ConcurrentList;

  /**
   * 释放线程安全并发列表句柄。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_collections_concurrent_list_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListDestroy
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListDestroy(list: ConcurrentList): void;

  /**
   * 获取并发列表元素数量。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb count
   * @ofsl.c_symbol ofsn_collections_concurrent_list_count
   * @ofsl.public_method size
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListSize
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListSize(list: ConcurrentList): uint64;

  /**
   * 清空并发列表全部元素。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_collections_concurrent_list_clear
   * @ofsl.public_method clear
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListClear
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListClear(list: ConcurrentList): void;

  /**
   * 向并发列表尾部追加元素并返回新长度。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb push
   * @ofsl.c_symbol ofsn_collections_concurrent_list_push
   * @ofsl.public_method push
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListPush
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListPush(list: ConcurrentList, value: Value): uint64;

  /**
   * 弹出并返回并发列表尾部元素。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb pop
   * @ofsl.c_symbol ofsn_collections_concurrent_list_pop
   * @ofsl.public_method pop
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListPop
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListPop(list: ConcurrentList): Value;

  /**
   * 按下标读取并发列表元素。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_concurrent_list_get
   * @ofsl.public_method get
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListGet
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListGet(list: ConcurrentList, index: uint64): Value;

  /**
   * 按下标覆写并发列表元素。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_collections_concurrent_list_set
   * @ofsl.public_method set
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListSet
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListSet(list: ConcurrentList, index: uint64, value: Value): void;

  /**
   * 获取并发列表当前元素的不可变快照。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_list
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_collections_concurrent_list_list
   * @ofsl.public_method snapshot
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentListSnapshot
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentListSnapshot(list: ConcurrentList): Value[];

  /**
   * 创建线程安全并发映射句柄。
   *
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_collections_concurrent_map_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapCreate
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapCreate(): ConcurrentMap;

  /**
   * 释放线程安全并发映射句柄。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_collections_concurrent_map_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapDestroy
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapDestroy(map: ConcurrentMap): void;

  /**
   * 获取并发映射条目数量。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb count
   * @ofsl.c_symbol ofsn_collections_concurrent_map_count
   * @ofsl.public_method size
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapSize
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapSize(map: ConcurrentMap): uint64;

  /**
   * 清空并发映射全部条目。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_collections_concurrent_map_clear
   * @ofsl.public_method clear
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapClear
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapClear(map: ConcurrentMap): void;

  /**
   * 设置并发映射指定键的值。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_collections_concurrent_map_set
   * @ofsl.public_method set
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapSet
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapSet(map: ConcurrentMap, key: string, value: Value): void;

  /**
   * 读取并发映射指定键的值。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_concurrent_map_get
   * @ofsl.public_method get
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapGet
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapGet(map: ConcurrentMap, key: string): Value;

  /**
   * 判断并发映射是否包含指定键。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_collections_concurrent_map_exists
   * @ofsl.public_method has
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapHas
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapHas(map: ConcurrentMap, key: string): boolean;

  /**
   * 删除并发映射指定键并返回是否命中删除。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_collections_concurrent_map_remove
   * @ofsl.public_method remove
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapRemove
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapRemove(map: ConcurrentMap, key: string): boolean;

  /**
   * 按确定性升序返回并发映射当前全部键快照。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentMap
   * @ofsl.public_subject collections_concurrent_map
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_collections_concurrent_map_list
   * @ofsl.public_method keys
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentMapKeys
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentMapKeys(map: ConcurrentMap): string[];

  /**
   * 创建线程安全并发集合句柄。
   *
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_collections_concurrent_set_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetCreate
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetCreate(): ConcurrentSet;

  /**
   * 释放线程安全并发集合句柄。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_collections_concurrent_set_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetDestroy
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetDestroy(set: ConcurrentSet): void;

  /**
   * 获取并发集合成员数量。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb count
   * @ofsl.c_symbol ofsn_collections_concurrent_set_count
   * @ofsl.public_method size
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetSize
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetSize(set: ConcurrentSet): uint64;

  /**
   * 清空并发集合全部成员。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_collections_concurrent_set_clear
   * @ofsl.public_method clear
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetClear
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetClear(set: ConcurrentSet): void;

  /**
   * 向并发集合加入成员，返回是否为新增成员。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_collections_concurrent_set_add
   * @ofsl.public_method add
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetAdd
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetAdd(set: ConcurrentSet, value: Value): boolean;

  /**
   * 判断并发集合是否包含指定成员。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_collections_concurrent_set_exists
   * @ofsl.public_method has
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetHas
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetHas(set: ConcurrentSet, value: Value): boolean;

  /**
   * 从并发集合移除指定成员，返回是否命中移除。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_collections_concurrent_set_remove
   * @ofsl.public_method remove
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetRemove
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetRemove(set: ConcurrentSet, value: Value): boolean;

  /**
   * 按确定性升序返回并发集合当前成员快照。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections_concurrent.ConcurrentSet
   * @ofsl.public_subject collections_concurrent_set
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_collections_concurrent_set_list
   * @ofsl.public_method values
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::concurrentSetValues
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract concurrentSetValues(set: ConcurrentSet): Value[];

  /**
   * 清理本实例持有的全部并发容器句柄（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner collections_concurrent.ConcurrentList
   * @ofsl.public_subject collections_concurrent_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_collections_concurrent_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::collections_concurrent::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}

// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/value-contract
// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/generator-sdk
/**
 * @ofsl.file.module ofsl.collections
 * @ofsl.file.idlModule collections
 * @ofsl.file.generated_core_anchor_namespace ofsl::collections
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.kind enum
 * @ofsl.registry value-kind


 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.ValueKind
 */
export const enum ValueKind {}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.DequeEnd
 */
export const enum DequeEnd {
  FRONT = 1,
  BACK = 2,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.SortOrder
 */
export const enum SortOrder {
  ASCENDING = 1,
  DESCENDING = 2,
}

/**
 * @ofsl.kind struct


 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.Value
 */
export interface Value {
  kind: ValueKind;
  scalarPayload: uint64;
  bytesPayload: bytes;
}

/**
 * @ofsl.kind struct


 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.List
 */
export interface List {
  values: Value[];
}

/**
 * 有序键值映射条目（按键 UTF-8 字典序升序维护，值使用规范 JSON 文本表示）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.OrderedMapEntry
 */
export interface OrderedMapEntry {
  key: string;
  valueJson: string;
}

/**
 * 确定性最小堆优先队列条目（按 priority 升序，相同 priority 按 sequence 升序保持 FIFO 稳定）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.PriorityQueueItem
 */
export interface PriorityQueueItem {
  priority: int64;
  sequence: uint64;
  payloadJson: string;
}

/**
 * 优先队列弹出操作结果（包含弹出的队首条目与剩余有序队列）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner collections.PriorityQueuePopResult
 */
export interface PriorityQueuePopResult {
  popped: PriorityQueueItem | null;
  remaining: PriorityQueueItem[];
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=dequeCreate destroy=dequeDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections.Deque
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface Deque {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Collections {
/** @ofsl.resource_result independent

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections.Deque
 * @ofsl.public_subject collections_deque
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_collections_deque_create
 * @ofsl.public_method create
 * @ofsl.thread_safe false
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract dequeCreate(elementKind: ValueKind, maxEntries: uint64, maxPayloadBytes: uint64): Deque;

/**

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections.Value
 * @ofsl.public_subject collections_value
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_collections_value_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueCreate(kind: ValueKind, scalarPayload: uint64, bytesPayload: bytes): Value;

/**

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections.Value
 * @ofsl.public_subject collections_value
 * @ofsl.public_verb copy
 * @ofsl.c_symbol ofsn_collections_value_copy
 * @ofsl.public_method clone
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueClone(value: Value): Value;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Value
   * @ofsl.public_subject collections_value_kind
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_value_kind_get
   * @ofsl.public_method kind
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract valueGetKind(value: Value): ValueKind;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Value
   * @ofsl.public_subject collections_value_scalar
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_value_scalar_get
   * @ofsl.public_method scalar
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract valueGetScalar(value: Value): uint64;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Value
   * @ofsl.public_subject collections_value_bytes
   * @ofsl.public_verb copy
   * @ofsl.c_symbol ofsn_collections_value_bytes_copy
   * @ofsl.public_method copyBytes
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract valueCopyBytes(value: Value): bytes;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Deque
   * @ofsl.public_subject collections_deque
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_collections_deque_destroy
   * @ofsl.public_method dispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dequeDestroy(deque: Deque): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Deque
   * @ofsl.public_subject collections_deque_size
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_deque_size_get
   * @ofsl.public_method size
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dequeGetSize(deque: Deque): uint64;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Deque
   * @ofsl.public_subject collections_deque
   * @ofsl.public_verb clear
   * @ofsl.c_symbol ofsn_collections_deque_clear
   * @ofsl.public_method clear
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dequeClear(deque: Deque): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Deque
   * @ofsl.public_subject collections_deque
   * @ofsl.public_verb push
   * @ofsl.c_symbol ofsn_collections_deque_push
   * @ofsl.public_method push
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dequePush(deque: Deque, end: DequeEnd, value: Value): void;
/**

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections.Deque
 * @ofsl.public_subject collections_deque
 * @ofsl.public_verb peek
 * @ofsl.c_symbol ofsn_collections_deque_peek
 * @ofsl.public_method peek
 * @ofsl.thread_safe false
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract dequePeek(deque: Deque, end: DequeEnd): Value | null;
/**

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections.Deque
 * @ofsl.public_subject collections_deque
 * @ofsl.public_verb pop
 * @ofsl.c_symbol ofsn_collections_deque_pop
 * @ofsl.public_method pop
 * @ofsl.thread_safe false
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract dequePop(deque: Deque, end: DequeEnd): Value | null;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.List
   * @ofsl.public_subject collections_list
   * @ofsl.public_verb sort
   * @ofsl.c_symbol ofsn_collections_list_sort
   * @ofsl.public_method sort
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract listSort(list: List, order: SortOrder, offset: uint64, count: uint64): List;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.List
   * @ofsl.public_subject collections_list_binary_search
   * @ofsl.public_verb find
   * @ofsl.c_symbol ofsn_collections_list_binary_search_find
   * @ofsl.public_method binarySearch
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract listBinarySearch(list: List, value: Value, order: SortOrder, offset: uint64, count: uint64): uint64 | null;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.List
   * @ofsl.public_subject collections_list
   * @ofsl.public_verb reverse
   * @ofsl.c_symbol ofsn_collections_list_reverse
   * @ofsl.public_method reverse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract listReverse(list: List, offset: uint64, count: uint64): List;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.List
   * @ofsl.public_subject collections_list
   * @ofsl.public_verb rotate
   * @ofsl.c_symbol ofsn_collections_list_rotate
   * @ofsl.public_method rotate
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract listRotate(list: List, offset: uint64, count: uint64, distance: int64): List;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.List
   * @ofsl.public_subject collections_list
   * @ofsl.public_verb equal
   * @ofsl.c_symbol ofsn_collections_list_equal
   * @ofsl.public_method equals
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract listEqual(left: List, right: List): boolean;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.Value
   * @ofsl.public_subject collections_value_canonical_json
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_collections_value_canonical_json_encode
   * @ofsl.public_method toCanonicalJson
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract valueEncodeCanonicalJson(value: Value): bytes;
/**

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner collections.Value
 * @ofsl.public_subject collections_value_canonical_json
 * @ofsl.public_verb decode
 * @ofsl.c_symbol ofsn_collections_value_canonical_json_decode
 * @ofsl.public_method fromCanonicalJson
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueDecodeCanonicalJson(expectedKind: ValueKind, payload: bytes, maxDepth: uint32, maxNodes: uint64, maxBytes: uint64): Value;

  /**
   * 清理本实例持有的全部 Deque 句柄。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner collections.Deque
   * @ofsl.public_subject collections_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_collections_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::collections::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 分配指定位容量的全零紧凑纯值位图（BitSet，小端位索引）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.BitSet
   * @ofsl.public_subject collections_bitset
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_collections_bitset_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::collections::bitSetCreate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitSetCreate(bitCapacity: uint32): Uint8Array;

  /**
   * 设置纯值位图指定比特位并返回新位图。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.BitSet
   * @ofsl.public_subject collections_bitset
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_collections_bitset_set
   * @ofsl.public_method set
   * @ofsl.generated_core_anchor ofsl::collections::bitSetSet
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitSetSet(bits: Uint8Array, bitIndex: uint32, value: boolean): Uint8Array;

  /**
   * 读取纯值位图指定比特位的值。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.BitSet
   * @ofsl.public_subject collections_bitset
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_bitset_get
   * @ofsl.public_method get
   * @ofsl.generated_core_anchor ofsl::collections::bitSetGet
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitSetGet(bits: Uint8Array, bitIndex: uint32): boolean;

  /**
   * 统计纯值位图中置位（popcount）的总比特数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.BitSet
   * @ofsl.public_subject collections_bitset
   * @ofsl.public_verb count
   * @ofsl.c_symbol ofsn_collections_bitset_count
   * @ofsl.public_method count
   * @ofsl.generated_core_anchor ofsl::collections::bitSetCount
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitSetCount(bits: Uint8Array): uint32;

  /**
   * 对两个等长纯值位图执行按位与并返回新位图。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.BitSet
   * @ofsl.public_subject collections_bitset_and
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_collections_bitset_and_execute
   * @ofsl.public_method and
   * @ofsl.generated_core_anchor ofsl::collections::bitSetAnd
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitSetAnd(left: Uint8Array, right: Uint8Array): Uint8Array;

  /**
   * 对两个等长纯值位图执行按位或并返回新位图。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.BitSet
   * @ofsl.public_subject collections_bitset_or
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_collections_bitset_or_execute
   * @ofsl.public_method or
   * @ofsl.generated_core_anchor ofsl::collections::bitSetOr
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitSetOr(left: Uint8Array, right: Uint8Array): Uint8Array;

  /**
   * 对两个等长纯值位图执行按位异或并返回新位图。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.BitSet
   * @ofsl.public_subject collections_bitset_xor
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_collections_bitset_xor_execute
   * @ofsl.public_method xor
   * @ofsl.generated_core_anchor ofsl::collections::bitSetXor
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitSetXor(left: Uint8Array, right: Uint8Array): Uint8Array;

  /**
   * 在有序键值映射中插入或覆盖指定键并保持键严格升序。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedMap
   * @ofsl.public_subject collections_ordered_map
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_collections_ordered_map_set
   * @ofsl.public_method set
   * @ofsl.generated_core_anchor ofsl::collections::orderedMapSet
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedMapSet(
    entries: OrderedMapEntry[],
    key: string,
    valueJson: string,
  ): OrderedMapEntry[];

  /**
   * 在有序键值映射中二分查找指定键的规范 JSON 值（缺失返回 null）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedMap
   * @ofsl.public_subject collections_ordered_map
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_collections_ordered_map_get
   * @ofsl.public_method get
   * @ofsl.generated_core_anchor ofsl::collections::orderedMapGet
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedMapGet(entries: OrderedMapEntry[], key: string): string | null;

  /**
   * 从有序键值映射中删除指定键并返回更新后的有序条目列表。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedMap
   * @ofsl.public_subject collections_ordered_map
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_collections_ordered_map_remove
   * @ofsl.public_method remove
   * @ofsl.generated_core_anchor ofsl::collections::orderedMapDelete
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedMapDelete(entries: OrderedMapEntry[], key: string): OrderedMapEntry[];

  /**
   * 按闭区间 [minKey, maxKey] 返回有序键值映射的子范围视图。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedMap
   * @ofsl.public_subject collections_ordered_map_range
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_collections_ordered_map_range_query
   * @ofsl.public_method range
   * @ofsl.generated_core_anchor ofsl::collections::orderedMapRange
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedMapRange(
    entries: OrderedMapEntry[],
    minKey: string,
    maxKey: string,
  ): OrderedMapEntry[];

  /**
   * 向有序去重集合插入元素并保持字典序升序。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedSet
   * @ofsl.public_subject collections_ordered_set
   * @ofsl.public_verb insert
   * @ofsl.c_symbol ofsn_collections_ordered_set_insert
   * @ofsl.public_method insert
   * @ofsl.generated_core_anchor ofsl::collections::orderedSetInsert
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedSetInsert(items: string[], value: string): string[];

  /**
   * 从有序集合中移除指定元素并返回更新后的集合。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedSet
   * @ofsl.public_subject collections_ordered_set
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_collections_ordered_set_remove
   * @ofsl.public_method remove
   * @ofsl.generated_core_anchor ofsl::collections::orderedSetDelete
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedSetDelete(items: string[], value: string): string[];

  /**
   * 二分判定指定元素是否存在于有序集合中。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedSet
   * @ofsl.public_subject collections_ordered_set
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_collections_ordered_set_exists
   * @ofsl.public_method has
   * @ofsl.generated_core_anchor ofsl::collections::orderedSetHas
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedSetHas(items: string[], value: string): boolean;

  /**
   * 按闭区间 [minValue, maxValue] 提取有序集合中的升序子集。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.OrderedSet
   * @ofsl.public_subject collections_ordered_set_range
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_collections_ordered_set_range_query
   * @ofsl.public_method range
   * @ofsl.generated_core_anchor ofsl::collections::orderedSetRange
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract orderedSetRange(items: string[], minValue: string, maxValue: string): string[];

  /**
   * 向确定性最小优先队列压入新元素（自动分配递增 sequence 保证同优先级稳定顺序）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.PriorityQueue
   * @ofsl.public_subject collections_priority_queue
   * @ofsl.public_verb push
   * @ofsl.c_symbol ofsn_collections_priority_queue_push
   * @ofsl.public_method push
   * @ofsl.generated_core_anchor ofsl::collections::priorityQueuePush
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract priorityQueuePush(
    items: PriorityQueueItem[],
    priority: int64,
    payloadJson: string,
  ): PriorityQueueItem[];

  /**
   * 查看确定性最小优先队列队首元素（空队列返回 null）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.PriorityQueue
   * @ofsl.public_subject collections_priority_queue
   * @ofsl.public_verb peek
   * @ofsl.c_symbol ofsn_collections_priority_queue_peek
   * @ofsl.public_method peek
   * @ofsl.generated_core_anchor ofsl::collections::priorityQueuePeek
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract priorityQueuePeek(items: PriorityQueueItem[]): PriorityQueueItem | null;

  /**
   * 弹出确定性最小优先队列队首元素并返回剩余队列。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner collections.PriorityQueue
   * @ofsl.public_subject collections_priority_queue
   * @ofsl.public_verb pop
   * @ofsl.c_symbol ofsn_collections_priority_queue_pop
   * @ofsl.public_method pop
   * @ofsl.generated_core_anchor ofsl::collections::priorityQueuePop
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract priorityQueuePop(items: PriorityQueueItem[]): PriorityQueuePopResult;
}

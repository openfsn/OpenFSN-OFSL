// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/atomic
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/generator-sdk
/**
 * @ofsl.file.module ofsl.atomic
 * @ofsl.file.idlModule atomic
 * @ofsl.file.generated_core_anchor_namespace ofsl::atomic
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner atomic.AtomicType
 */
export const enum Type {
  BOOLEAN = 1,
  INT32 = 2,
  UINT32 = 3,
  INT64 = 4,
  UINT64 = 5,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner atomic.MemoryOrder
 */
export const enum MemoryOrder {
  RELAXED = 1,
  ACQUIRE = 2,
  RELEASE = 3,
  ACQUIRE_RELEASE = 4,
  SEQUENTIALLY_CONSISTENT = 5,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner atomic.FetchOperation
 */
export const enum FetchOperation {
  ADD = 1,
  SUBTRACT = 2,
  BITWISE_AND = 3,
  BITWISE_OR = 4,
  BITWISE_XOR = 5,
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=valueCreate destroy=valueDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Value {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端以单线程或受限共享内存语义执行原子操作" android=supported ios=supported
 */
export default abstract class Atomic {
/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.public_subject atomic_value
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_atomic_value_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueCreate(type: Type, initialValue: uint64): Value;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.public_subject atomic_value
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_atomic_value_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueDestroy(value: Value): void;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.public_subject atomic_value
 * @ofsl.public_verb load
 * @ofsl.c_symbol ofsn_atomic_value_load
 * @ofsl.public_method load
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueLoad(value: Value, order: MemoryOrder): uint64;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.public_subject atomic_value
 * @ofsl.public_verb store
 * @ofsl.c_symbol ofsn_atomic_value_store
 * @ofsl.public_method store
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueStore(value: Value, newValue: uint64, order: MemoryOrder): void;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.public_subject atomic_value_exchange
 * @ofsl.public_verb execute
 * @ofsl.c_symbol ofsn_atomic_value_exchange_execute
 * @ofsl.public_method exchange
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueExchange(value: Value, newValue: uint64, order: MemoryOrder): uint64;

/**
   * @ofsl.out observed, exchanged


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.public_subject atomic_value_compare_exchange
 * @ofsl.public_verb execute
 * @ofsl.c_symbol ofsn_atomic_value_compare_exchange_execute
 * @ofsl.public_method compareExchange
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueCompareExchange(value: Value, expected: uint64, desired: uint64, successOrder: MemoryOrder, failureOrder: MemoryOrder, observed: uint64, exchanged: boolean): void;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner atomic.AtomicValue
 * @ofsl.public_subject atomic_value_fetch_operation
 * @ofsl.public_verb execute
 * @ofsl.c_symbol ofsn_atomic_value_fetch_operation_execute
 * @ofsl.public_method fetch
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract valueFetchCalculate(value: Value, operation: FetchOperation, operand: uint64, order: MemoryOrder): uint64;

  /**
   * 清理本实例持有的全部原子值句柄（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner atomic.AtomicValue
   * @ofsl.public_subject atomic_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_atomic_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::atomic::ownerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}

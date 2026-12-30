// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/locks
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/signaling
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/once
// @aiep ofsl-ofstd-v0-6-0-atomic-synchronization-plan#feature/bounded-queue
/**
 * @ofsl.file.module ofsl.synchronization
 * @ofsl.file.idlModule synchronization
 * @ofsl.file.generated_core_anchor_namespace ofsl::synchronization
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner synchronization.LockMode
 */
export const enum LockMode {
  READ = 1,
  WRITE = 2,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner synchronization.NotifyMode
 */
export const enum NotifyMode {
  ONE = 1,
  ALL = 2,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner synchronization.EventResetMode
 */
export const enum EventResetMode {
  AUTOMATIC = 1,
  MANUAL = 2,
}

/**
 * @ofsl.kind enum
 * @ofsl.registry value-kind


 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner synchronization.QueueValueKind
 */
export const enum QueueValueKind {}

/**

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner synchronization.QueueTakeResult
 */
export interface QueueTakeResult {
  scalarPayload: uint64;
  bytesPayload: Uint8Array;
  present: boolean;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=mutexCreate destroy=mutexDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Mutex
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Mutex {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=readWriteLockCreate destroy=readWriteLockDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.ReadWriteLock
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface ReadWriteLock {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=conditionCreate destroy=conditionDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Condition
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Condition {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=semaphoreCreate destroy=semaphoreDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Semaphore
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Semaphore {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=eventCreate destroy=eventDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Event
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Event {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=onceCreate destroy=onceDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Once
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Once {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=boundedQueueCreate destroy=boundedQueueDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface BoundedQueue {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端无独立 OS 线程阻塞，同步原语按单线程非阻塞退化语义运行" android=supported ios=supported
 */
export default abstract class Synchronization {
/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Mutex
 * @ofsl.public_subject mutex
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_mutex_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract mutexCreate(): Mutex;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Mutex
 * @ofsl.public_subject mutex
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_mutex_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract mutexDestroy(mutex: Mutex): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Mutex
 * @ofsl.public_subject mutex
 * @ofsl.public_verb lock
 * @ofsl.c_symbol ofsn_mutex_lock
 * @ofsl.public_method lock
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract mutexLock(mutex: Mutex): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Mutex
 * @ofsl.public_subject mutex
 * @ofsl.public_verb try_lock
 * @ofsl.c_symbol ofsn_mutex_try_lock
 * @ofsl.public_method tryLock
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract mutexTryLock(mutex: Mutex, timeoutSeconds: int64, timeoutNanoseconds: int32): boolean;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Mutex
 * @ofsl.public_subject mutex
 * @ofsl.public_verb unlock
 * @ofsl.c_symbol ofsn_mutex_unlock
 * @ofsl.public_method unlock
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract mutexUnlock(mutex: Mutex): void;

/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.ReadWriteLock
 * @ofsl.public_subject read_write_lock
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_read_write_lock_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract readWriteLockCreate(): ReadWriteLock;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.ReadWriteLock
 * @ofsl.public_subject read_write_lock
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_read_write_lock_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract readWriteLockDestroy(lock: ReadWriteLock): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.ReadWriteLock
 * @ofsl.public_subject read_write_lock
 * @ofsl.public_verb lock
 * @ofsl.c_symbol ofsn_read_write_lock_lock
 * @ofsl.public_method lock
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract readWriteLockLock(lock: ReadWriteLock, mode: LockMode): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.ReadWriteLock
 * @ofsl.public_subject read_write_lock
 * @ofsl.public_verb try_lock
 * @ofsl.c_symbol ofsn_read_write_lock_try_lock
 * @ofsl.public_method tryLock
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract readWriteLockTryLock(lock: ReadWriteLock, mode: LockMode, timeoutSeconds: int64, timeoutNanoseconds: int32): boolean;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.ReadWriteLock
 * @ofsl.public_subject read_write_lock
 * @ofsl.public_verb unlock
 * @ofsl.c_symbol ofsn_read_write_lock_unlock
 * @ofsl.public_method unlock
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract readWriteLockUnlock(lock: ReadWriteLock, mode: LockMode): void;

/**
   * @ofsl.resource_result dependent mutex


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Condition
 * @ofsl.public_subject condition
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_condition_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract conditionCreate(mutex: Mutex): Condition;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Condition
 * @ofsl.public_subject condition
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_condition_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract conditionDestroy(condition: Condition): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Condition
 * @ofsl.public_subject condition
 * @ofsl.public_verb wait
 * @ofsl.c_symbol ofsn_condition_wait
 * @ofsl.public_method wait
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract conditionWait(condition: Condition, mutex: Mutex, timeoutSeconds: int64, timeoutNanoseconds: int32): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Condition
 * @ofsl.public_subject condition
 * @ofsl.public_verb notify
 * @ofsl.c_symbol ofsn_condition_notify
 * @ofsl.public_method notify
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract conditionNotify(condition: Condition, mode: NotifyMode): void;

/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Semaphore
 * @ofsl.public_subject semaphore
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_semaphore_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract semaphoreCreate(initialCount: uint64, maximumCount: uint64): Semaphore;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Semaphore
 * @ofsl.public_subject semaphore
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_semaphore_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract semaphoreDestroy(semaphore: Semaphore): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Semaphore
 * @ofsl.public_subject semaphore
 * @ofsl.public_verb acquire
 * @ofsl.c_symbol ofsn_semaphore_acquire
 * @ofsl.public_method acquire
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract semaphoreAcquire(semaphore: Semaphore): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Semaphore
 * @ofsl.public_subject semaphore_try
 * @ofsl.public_verb acquire
 * @ofsl.c_symbol ofsn_semaphore_try_acquire
 * @ofsl.public_method tryAcquire
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract semaphoreTryAcquire(semaphore: Semaphore, timeoutSeconds: int64, timeoutNanoseconds: int32): boolean;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Semaphore
 * @ofsl.public_subject semaphore
 * @ofsl.public_verb post
 * @ofsl.c_symbol ofsn_semaphore_post
 * @ofsl.public_method release
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract semaphoreRelease(semaphore: Semaphore, count: uint64): void;

/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Event
 * @ofsl.public_subject event
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_event_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract eventCreate(resetMode: EventResetMode, initiallySignaled: boolean): Event;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Event
 * @ofsl.public_subject event
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_event_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract eventDestroy(event: Event): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Event
 * @ofsl.public_subject event
 * @ofsl.public_verb wait
 * @ofsl.c_symbol ofsn_event_wait
 * @ofsl.public_method wait
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract eventWait(event: Event, timeoutSeconds: int64, timeoutNanoseconds: int32): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Event
 * @ofsl.public_subject event
 * @ofsl.public_verb signal
 * @ofsl.c_symbol ofsn_event_signal
 * @ofsl.public_method signal
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract eventSignal(event: Event): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Event
 * @ofsl.public_subject event
 * @ofsl.public_verb reset
 * @ofsl.c_symbol ofsn_event_reset
 * @ofsl.public_method reset
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract eventReset(event: Event): void;

/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Once
 * @ofsl.public_subject once
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_once_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract onceCreate(): Once;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Once
 * @ofsl.public_subject once
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_once_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract onceDestroy(once: Once): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Once
 * @ofsl.public_subject once
 * @ofsl.public_verb begin
 * @ofsl.c_symbol ofsn_once_begin
 * @ofsl.public_method begin
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract onceBegin(once: Once): boolean;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Once
 * @ofsl.public_subject once
 * @ofsl.public_verb complete
 * @ofsl.c_symbol ofsn_once_complete
 * @ofsl.public_method complete
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract onceComplete(once: Once): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Once
 * @ofsl.public_subject once
 * @ofsl.public_verb fail
 * @ofsl.c_symbol ofsn_once_fail
 * @ofsl.public_method fail
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract onceFail(once: Once): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.Once
 * @ofsl.public_subject once
 * @ofsl.public_verb wait
 * @ofsl.c_symbol ofsn_once_wait
 * @ofsl.public_method wait
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract onceWait(once: Once, timeoutSeconds: int64, timeoutNanoseconds: int32): void;

/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.public_subject bounded_queue
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_bounded_queue_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract boundedQueueCreate(kind: QueueValueKind, capacity: uint64, maxPayloadBytes: uint64): BoundedQueue;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.public_subject bounded_queue
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_bounded_queue_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract boundedQueueDestroy(queue: BoundedQueue): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.public_subject bounded_queue
 * @ofsl.public_verb close
 * @ofsl.c_symbol ofsn_bounded_queue_close
 * @ofsl.public_method close
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract boundedQueueClose(queue: BoundedQueue): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.public_subject bounded_queue_size
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_bounded_queue_size_get
 * @ofsl.public_method size
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract boundedQueueGetSize(queue: BoundedQueue): uint64;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.public_subject bounded_queue_capacity
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_bounded_queue_capacity_get
 * @ofsl.public_method capacity
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract boundedQueueGetCapacity(queue: BoundedQueue): uint64;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.public_subject bounded_queue
 * @ofsl.public_verb push
 * @ofsl.c_symbol ofsn_bounded_queue_push
 * @ofsl.public_method push
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract boundedQueuePut(queue: BoundedQueue, scalarPayload: uint64, bytesPayload: bytes, timeoutSeconds: int64, timeoutNanoseconds: int32): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner synchronization.BoundedQueue
 * @ofsl.public_subject bounded_queue
 * @ofsl.public_verb pop
 * @ofsl.c_symbol ofsn_bounded_queue_pop
 * @ofsl.public_method pop
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract boundedQueueTake(queue: BoundedQueue, timeoutSeconds: int64, timeoutNanoseconds: int32): QueueTakeResult;

  /**
   * 清理本实例持有的全部同步原语与有界队列资源（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner synchronization.Mutex
   * @ofsl.public_subject synchronization_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_synchronization_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::synchronization::ownerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}

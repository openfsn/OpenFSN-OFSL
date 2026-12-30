// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/callback-runtime
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/task-cancellation
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/channel
// @aiep ofsl-ofstd-v0-7-0-task-thread-plan#feature/thread
/**
 * @ofsl.file.module ofsl.execution
 * @ofsl.file.idlModule execution
 * @ofsl.file.generated_core_anchor_namespace ofsl::execution
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner execution.TaskState
 */
export const enum TaskState {
  CREATED = 1,
  QUEUED = 2,
  RUNNING = 3,
  COMPLETED = 4,
  FAILED = 5,
  CANCELLED = 6,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner execution.ThreadState
 */
export const enum ThreadState {
  NEW = 1,
  RUNNING = 2,
  COMPLETED = 3,
  JOINED = 4,
  DETACHED = 5,
}

/**

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner execution.WorkResult
 */
export interface WorkResult {
  kind: int32;
  scalarPayload: uint64;
  bytesPayload: Uint8Array;
}

/**
 * 流式背压默认字节预算快照（Native 与 WASM 共用统一上限语义）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner execution.StreamBudgetInfo
 */
export interface StreamBudgetInfo {
  defaultChunkBytes: uint32;
  recommendedMaxChunkBytes: uint32;
  maxBufferedBytes: uint32;
  wasmHardMaxBufferedBytes: uint32;
  hardSingleChunkMaxBytes: uint32;
}

/** @ofsl.kind callback

 * @ofsl.action move
 * @ofsl.exposure bridge
 * @ofsl.public_owner execution.WorkCallback
 */
export type WorkCallback = (kind: int32, scalarPayload: uint64, bytesPayload: bytes) => WorkResult;

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=callbackRegister destroy=callbackUnregister ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Callback
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Callback {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=cancellationTokenCreate destroy=cancellationTokenDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.CancellationToken
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface CancellationToken {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=executorCreate destroy=executorDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Executor
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Executor {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=taskGetFuture destroy=futureDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Future
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Future {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=taskSubmit destroy=taskDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Task
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Task {}
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=threadCreate destroy=threadDestroy ownerCleanup=ownerCleanup


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Thread {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端为单线程事件循环语义，不支持原生多线程并行执行" android=supported ios=supported
 */
export default abstract class Execution {
/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Callback
 * @ofsl.public_subject callback
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_callback_create
 * @ofsl.public_method register
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract callbackRegister(callback: WorkCallback): Callback;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Callback
 * @ofsl.public_subject callback
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_callback_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract callbackUnregister(callback: Callback): void;

/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.CancellationToken
 * @ofsl.public_subject cancellation_token
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_cancellation_token_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract cancellationTokenCreate(): CancellationToken;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.CancellationToken
 * @ofsl.public_subject cancellation_token
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_cancellation_token_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract cancellationTokenDestroy(token: CancellationToken): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.CancellationToken
 * @ofsl.public_subject cancellation_token
 * @ofsl.public_verb cancel
 * @ofsl.c_symbol ofsn_cancellation_token_cancel
 * @ofsl.public_method requestCancellation
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract cancellationTokenRequest(token: CancellationToken): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.CancellationToken
 * @ofsl.public_subject cancellation_token_requested
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_cancellation_token_requested_get
 * @ofsl.public_method isRequested
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract cancellationTokenIsRequested(token: CancellationToken): boolean;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.CancellationToken
 * @ofsl.public_subject cancellation_token
 * @ofsl.public_verb wait
 * @ofsl.c_symbol ofsn_cancellation_token_wait
 * @ofsl.public_method wait
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract cancellationTokenWait(token: CancellationToken, timeoutSeconds: int64, timeoutNanoseconds: int32): void;

/**
   * @ofsl.resource_result independent


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Executor
 * @ofsl.public_subject executor
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_executor_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract executorCreate(capacity: uint64, workerCount: uint32): Executor;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Executor
 * @ofsl.public_subject executor
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_executor_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract executorDestroy(executor: Executor): void;
/**
   * @ofsl.resource_result dependent executor callback token


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Task
 * @ofsl.public_subject task
 * @ofsl.public_verb submit
 * @ofsl.c_symbol ofsn_task_submit
 * @ofsl.public_method submit
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract taskSubmit(executor: Executor, callback: Callback, token: CancellationToken, kind: int32, scalarPayload: uint64, bytesPayload: bytes): Task;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Executor
 * @ofsl.public_subject executor
 * @ofsl.public_verb run_one
 * @ofsl.c_symbol ofsn_executor_run_one
 * @ofsl.public_method runOne
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract executorRunOne(executor: Executor): boolean;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Executor
 * @ofsl.public_subject executor
 * @ofsl.public_verb close
 * @ofsl.c_symbol ofsn_executor_close
 * @ofsl.public_method close
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract executorShutdown(executor: Executor): void;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Task
 * @ofsl.public_subject task
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_task_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract taskDestroy(task: Task): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Task
 * @ofsl.public_subject task_state
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_task_state_get
 * @ofsl.public_method state
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract taskGetState(task: Task): TaskState;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Task
 * @ofsl.public_subject task
 * @ofsl.public_verb cancel
 * @ofsl.c_symbol ofsn_task_cancel
 * @ofsl.public_method requestCancellation
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract taskRequestCancellation(task: Task): void;
/**
   * @ofsl.resource_result dependent task


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Future
 * @ofsl.public_subject future
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_future_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract taskGetFuture(task: Task): Future;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Future
 * @ofsl.public_subject future
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_future_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract futureDestroy(future: Future): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Future
 * @ofsl.public_subject future
 * @ofsl.public_verb wait
 * @ofsl.c_symbol ofsn_future_wait
 * @ofsl.public_method wait
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract futureWait(future: Future, timeoutSeconds: int64, timeoutNanoseconds: int32): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Future
 * @ofsl.public_subject future_state
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_future_state_get
 * @ofsl.public_method state
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract futureGetState(future: Future): TaskState;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Future
 * @ofsl.public_subject future_result
 * @ofsl.public_verb read
 * @ofsl.c_symbol ofsn_future_result_read
 * @ofsl.public_method takeResult
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract futureTakeResult(future: Future): WorkResult;

/**
   * @ofsl.resource_result dependent callback


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_thread_create
 * @ofsl.public_method create
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract threadCreate(callback: Callback, kind: int32, scalarPayload: uint64, bytesPayload: bytes): Thread;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_thread_destroy
 * @ofsl.public_method dispose
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract threadDestroy(thread: Thread): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread
 * @ofsl.public_verb join
 * @ofsl.c_symbol ofsn_thread_join
 * @ofsl.public_method join
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract threadJoin(thread: Thread): WorkResult;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread
 * @ofsl.public_verb detach
 * @ofsl.c_symbol ofsn_thread_detach
 * @ofsl.public_method detach
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract threadDetach(thread: Thread): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread_state
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_thread_state_get
 * @ofsl.public_method state
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract threadGetState(thread: Thread): ThreadState;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread_identifier
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_thread_identifier_get
 * @ofsl.public_method identifier
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract threadGetIdentifier(thread: Thread): uint64;

/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject current_thread_identifier
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_current_thread_identifier_get
 * @ofsl.public_method currentIdentifier
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract getCurrentThreadIdentifier(): uint64;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread
 * @ofsl.public_verb yield
 * @ofsl.c_symbol ofsn_thread_yield
 * @ofsl.public_method yield
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract yieldThread(): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread
 * @ofsl.public_verb sleep
 * @ofsl.c_symbol ofsn_thread_sleep
 * @ofsl.public_method sleep
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract sleep(seconds: int64, nanoseconds: int32): void;
/**
 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.Thread
 * @ofsl.public_subject thread_hardware_concurrency
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_thread_hardware_concurrency_get
 * @ofsl.public_method hardwareConcurrency
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract getHardwareConcurrency(): uint32;
/**
   * @ofsl.out version, supported


 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution.ExecutionCapabilities
 * @ofsl.public_subject execution_capability
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_execution_capability_get
 * @ofsl.public_method get
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract capabilityQuery(capability: uint32, version: uint64, supported: boolean): void;

  /**
   * 清理本实例持有的全部执行器、任务、线程与回调资源（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner execution.Callback
   * @ofsl.public_subject execution_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_execution_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::execution::ownerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 分配跨契约单元纯值传递的无状态取消令牌 ID（零句柄跨实例传递）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution.CancellationId
   * @ofsl.public_subject execution_cancel_id
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_execution_cancel_id_create
   * @ofsl.public_method cancelIdCreate
   * @ofsl.generated_core_anchor ofsl::execution::cancelIdCreate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract cancelIdCreate(): uint64;

  /**
   * 触发指定取消令牌 ID 进入已取消态，返回是否由未取消首次转为已取消。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution.CancellationId
   * @ofsl.public_subject execution_cancel_id
   * @ofsl.public_verb cancel
   * @ofsl.c_symbol ofsn_execution_cancel_id_cancel
   * @ofsl.public_method cancelIdTrigger
   * @ofsl.generated_core_anchor ofsl::execution::cancelIdTrigger
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract cancelIdTrigger(tokenId: uint64): boolean;

  /**
   * 查询指定取消令牌 ID 当前是否已被触发取消。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution.CancellationId
   * @ofsl.public_subject execution_cancel_id
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_execution_cancel_id_query
   * @ofsl.public_method cancelIdIsTriggered
   * @ofsl.generated_core_anchor ofsl::execution::cancelIdIsTriggered
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract cancelIdIsTriggered(tokenId: uint64): boolean;

  /**
   * 显式回收不再使用的取消令牌 ID 槽位（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution.CancellationId
   * @ofsl.public_subject execution_cancel_id
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_execution_cancel_id_destroy
   * @ofsl.public_method cancelIdRelease
   * @ofsl.generated_core_anchor ofsl::execution::cancelIdRelease
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract cancelIdRelease(tokenId: uint64): void;

  /**
   * 查询当前平台（Native 或 WASM）统一的流式背压默认字节预算参数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner execution.StreamBudget
   * @ofsl.public_subject execution_stream_budget
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_execution_stream_budget_get
   * @ofsl.public_method streamDefaultBudget
   * @ofsl.generated_core_anchor ofsl::execution::streamDefaultBudget
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract streamDefaultBudget(isWasm: boolean): StreamBudgetInfo;
}

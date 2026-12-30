// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
/**
 * @ofsl.file.module ofsl.execution_timer
 * @ofsl.file.idlModule execution_timer
 * @ofsl.file.generated_core_anchor_namespace ofsl::execution_timer
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner execution_timer.TimerState
 */
export const enum TimerState {
  IDLE = 1,
  ARMED = 2,
  FIRED = 3,
  CANCELLED = 4,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner execution_timer.TimerSnapshot
 */
export interface TimerSnapshot {
  state: TimerState;
  firedCount: uint64;
  remainingMs: uint64;
  intervalMs: uint64;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=timerCreate destroy=timerDestroy ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_timer.Timer
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface Timer {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class ExecutionTimer {
/**
 * @ofsl.resource_result independent
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_timer.Timer
 * @ofsl.public_subject timer
 * @ofsl.public_verb create
 * @ofsl.c_symbol ofsn_timer_create
 * @ofsl.public_method create
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract timerCreate(): Timer;
/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_timer.Timer
 * @ofsl.public_subject timer
 * @ofsl.public_verb destroy
 * @ofsl.c_symbol ofsn_timer_destroy
 * @ofsl.public_method dispose
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract timerDestroy(timer: Timer): void;
/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_timer.Timer
 * @ofsl.public_subject timer
 * @ofsl.public_verb begin
 * @ofsl.c_symbol ofsn_timer_begin
 * @ofsl.public_method start
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract timerStart(timer: Timer, delayMs: uint64, intervalMs: uint64): void;
/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_timer.Timer
 * @ofsl.public_subject timer
 * @ofsl.public_verb cancel
 * @ofsl.c_symbol ofsn_timer_cancel
 * @ofsl.public_method cancel
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract timerCancel(timer: Timer): void;
/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_timer.Timer
 * @ofsl.public_subject timer
 * @ofsl.public_verb query
 * @ofsl.c_symbol ofsn_timer_query
 * @ofsl.public_method poll
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract timerPoll(timer: Timer): TimerSnapshot;
/**
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner execution_timer.Timer
 * @ofsl.public_subject timer_state
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_timer_state_get
 * @ofsl.public_method state
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract timerGetState(timer: Timer): TimerState;

  /**
   * 清理本实例持有的全部 Timer 定时器资源（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner execution_timer.Timer
   * @ofsl.public_subject execution_timer_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_execution_timer_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::execution_timer::ownerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}

// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-ofstd-debug-unit
/**
 * @ofsl.file.module ofsl.debug
 * @ofsl.file.idlModule debug
 * @ofsl.file.generated_core_anchor_namespace ofsl::debug
 * @ofsl.file.version 2.0.0
 * @ofsl.error TIMER_NOT_FOUND 1
 * @ofsl.error TIMER_CAPACITY_EXCEEDED 2
 * @ofsl.error TIMER_LABEL_TOO_LONG 3
 */

/**
 * 控制台输出级别枚举，严格从 1 起编（VIR-004）。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner debug.ConsoleLevel
 */
export const enum ConsoleLevel {
  DEBUG = 1,
  LOG = 2,
  INFO = 3,
  WARN = 4,
  ERROR = 5,
}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Debug {
  /**
   * 输出 DEBUG 级别调试控制台消息（仅走程序输出 Provider，不泄露至诊断总线）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_debug
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_console_debug_write
   * @ofsl.public_method debug
   * @ofsl.generated_core_anchor ofsl::debug::consoleDebug
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleDebug(message: string): void;

  /**
   * 输出 LOG 级别调试控制台消息。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_log
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_console_log_write
   * @ofsl.public_method log
   * @ofsl.generated_core_anchor ofsl::debug::consoleLog
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleLog(message: string): void;

  /**
   * 输出 INFO 级别调试控制台消息。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_info
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_console_info_write
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::debug::consoleInfo
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleInfo(message: string): void;

  /**
   * 输出 WARN 级别调试控制台消息。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_warn
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_console_warn_write
   * @ofsl.public_method warn
   * @ofsl.generated_core_anchor ofsl::debug::consoleWarn
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleWarn(message: string): void;

  /**
   * 输出 ERROR 级别调试控制台消息。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_error
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_console_error_write
   * @ofsl.public_method error
   * @ofsl.generated_core_anchor ofsl::debug::consoleError
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleError(message: string): void;

  /**
   * 启动或重置 256 槽 LRU 控制台计时器（标签不超过 128 字节，超长返回 -23003）。
   *
   * @ofsl.throws TIMER_CAPACITY_EXCEEDED,TIMER_LABEL_TOO_LONG
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_timer
   * @ofsl.public_verb begin
   * @ofsl.c_symbol ofsn_console_timer_begin
   * @ofsl.public_method time
   * @ofsl.generated_core_anchor ofsl::debug::consoleTime
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleTime(label: string): void;

  /**
   * 记录控制台计时器当前经过纳秒数并附带消息输出（标签不超过 128 字节）。
   *
   * @ofsl.throws TIMER_NOT_FOUND,TIMER_LABEL_TOO_LONG
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_timer
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_console_timer_write
   * @ofsl.public_method timeLog
   * @ofsl.generated_core_anchor ofsl::debug::consoleTimeLog
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleTimeLog(label: string, message: string): uint64;

  /**
   * 结束控制台计时器并返回总耗时纳秒数（标签不超过 128 字节）。
   *
   * @ofsl.throws TIMER_NOT_FOUND,TIMER_LABEL_TOO_LONG
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console_timer
   * @ofsl.public_verb complete
   * @ofsl.c_symbol ofsn_console_timer_complete
   * @ofsl.public_method timeEnd
   * @ofsl.generated_core_anchor ofsl::debug::consoleTimeEnd
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleTimeEnd(label: string): uint64;

  /**
   * 只读查询指定控制台输出级别是否启用。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner debug.Console
   * @ofsl.public_subject console
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_console_info
   * @ofsl.public_method isEnabled
   * @ofsl.generated_core_anchor ofsl::debug::consoleIsEnabled
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract consoleIsEnabled(level: ConsoleLevel): boolean;
}

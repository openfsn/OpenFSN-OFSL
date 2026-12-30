// @aiep ofsl-logger-plan-0002-diagnostic-and-log-kit#feature/logger0002-logger-v2-diagnostic
/**
 * @ofsl.file.module ofsl.logger
 * @ofsl.file.idlModule logger
 * @ofsl.file.generated_core_anchor_namespace ofsl::logger
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"logger.admin","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"logger.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"logger.write","kind":"assignable_action"}
 * @ofsl.error INVALID_LEVEL 1
 * @ofsl.error INVALID_SPAN 2
 * @ofsl.error SINK_PROFILE_UNAVAILABLE 3
 */

/**
 * 结构化诊断日志级别枚举（保留 0 起编契约，RFC-0046）。
 *
 * @ofsl.kind enum
 * @ofsl.enum_base 0
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner logger.LogLevel
 */
export const enum LogLevel {
  ERROR = 0,
  WARN = 1,
  INFO = 2,
  DEBUG = 3,
}

/**
 * 日志接收槽位类型枚举，禁止暴露 OS 文件路径。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner logger.SinkProfileKind
 */
export const enum SinkProfileKind {
  MEMORY_RING = 1,
  STDOUT = 2,
  ROTATING_SLOT = 3,
}

/**
 * 创建 LoggerSession 的初始化选项。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner logger.LoggerSessionOptions
 */
export interface LoggerSessionOptions {
  serviceName: string;
  minLevel: LogLevel;
  capacity: uint32;
}

/**
 * 结构化日志事件记录。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner logger.LogRecord
 */
export interface LogRecord {
  level: LogLevel;
  message: string;
  spanId: string | null;
  context: Record<string, string> | null;
}

/**
 * Flight Recorder 最近事件查询条目（4 KB 单条截断标记）。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner logger.LogEventEntry
 */
export interface LogEventEntry {
  seq: uint64;
  timestampNs: uint64;
  level: LogLevel;
  message: string;
  spanId: string | null;
  truncated: boolean;
}

/**
 * 宿主逻辑槽位配置（仅传逻辑 slotId 与容量预算，严禁传递 OS 路径）。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner logger.SinkProfileConfig
 */
export interface SinkProfileConfig {
  kind: SinkProfileKind;
  slotId: string;
  maxFileBytes: uint32;
  maxFiles: uint32;
}

/**
 * 实例独立结构化诊断日志会话句柄（512 槽 Flight Recorder、DiagnosticBundle <= 10 KB，接 RFC-0032 清理）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=sessionCreate destroy=sessionDestroy ownerCleanup=loggerOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner logger.LoggerSession
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface LoggerSession {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Logger {
  /**
   * 清理本实例持有的全部 LoggerSession 资源（RFC-0032 实例 teardown 专用内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_logger_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::logger::loggerOwnerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract loggerOwnerCleanup(): void;

  /**
   * 创建诊断日志会话实例（每实例独立 Flight Recorder 环）。
   *
   * @ofsl.resource_result independent
   * @ofsl.throws INVALID_LEVEL
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_session
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_logger_session_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::logger::sessionCreate
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionCreate(options: LoggerSessionOptions): LoggerSession;

  /**
   * 销毁诊断日志会话并冲刷挂起槽位（投影为 dispose 与 async [Symbol.asyncDispose]）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_session
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_logger_session_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::logger::sessionDestroy
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionDestroy(session: LoggerSession): void;

  /**
   * 冲刷诊断日志会话缓冲至已绑定接收槽位。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_session
   * @ofsl.public_verb flush
   * @ofsl.c_symbol ofsn_logger_session_flush
   * @ofsl.public_method flush
   * @ofsl.generated_core_anchor ofsl::logger::sessionFlush
   * @ofsl.thread_safe true
   * @ofsl.requires logger.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionFlush(session: LoggerSession): void;

  /**
   * 发射一条结构化诊断日志事件至 512 槽 Flight Recorder 与诊断总线（超 4 KB 截断标记）。
   *
   * @ofsl.throws INVALID_LEVEL
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_event
   * @ofsl.public_verb emit
   * @ofsl.c_symbol ofsn_logger_event_emit
   * @ofsl.public_method emit
   * @ofsl.generated_core_anchor ofsl::logger::sessionEmit
   * @ofsl.thread_safe true
   * @ofsl.requires logger.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionEmit(session: LoggerSession, record: LogRecord): void;

  /**
   * 开启一个诊断追踪 Span 并返回 spanId。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_span
   * @ofsl.public_verb begin
   * @ofsl.c_symbol ofsn_logger_span_begin
   * @ofsl.public_method beginSpan
   * @ofsl.generated_core_anchor ofsl::logger::sessionBeginSpan
   * @ofsl.thread_safe true
   * @ofsl.requires logger.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionBeginSpan(session: LoggerSession, name: string): string;

  /**
   * 结束指定的诊断追踪 Span 并记录成功或失败状态。
   *
   * @ofsl.throws INVALID_SPAN
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_span
   * @ofsl.public_verb complete
   * @ofsl.c_symbol ofsn_logger_span_complete
   * @ofsl.public_method endSpan
   * @ofsl.generated_core_anchor ofsl::logger::sessionEndSpan
   * @ofsl.thread_safe true
   * @ofsl.requires logger.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionEndSpan(session: LoggerSession, spanId: string, ok: boolean): void;

  /**
   * 导出不超过 10 KB 的结构化 DiagnosticBundle（含 Runtime 故障摘要与最近事件）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_diagnostics
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_logger_diagnostics_read
   * @ofsl.public_method dumpDiagnostics
   * @ofsl.generated_core_anchor ofsl::logger::sessionDumpDiagnostics
   * @ofsl.thread_safe true
   * @ofsl.requires logger.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionDumpDiagnostics(session: LoggerSession): string;

  /**
   * 从会话 Flight Recorder 查询最近不超过 limit 条的结构化日志事件。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_recent
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_logger_recent_query
   * @ofsl.public_method queryRecent
   * @ofsl.generated_core_anchor ofsl::logger::sessionQueryRecent
   * @ofsl.thread_safe true
   * @ofsl.requires logger.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionQueryRecent(session: LoggerSession, limit: uint32): LogEventEntry[];

  /**
   * 绑定宿主预注册异步轮转槽位（严禁传 OS 路径；Web 编译期报错 unsupported）。
   *
   * @ofsl.throws SINK_PROFILE_UNAVAILABLE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner logger.LoggerSession
   * @ofsl.public_subject logger_sink
   * @ofsl.public_verb bind
   * @ofsl.c_symbol ofsn_logger_sink_bind
   * @ofsl.public_method bindSinkProfile
   * @ofsl.generated_core_anchor ofsl::logger::sessionBindSinkProfile
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器端不支持宿主流式日志文件轮转槽位，请改用诊断总线或标准输出" android=supported ios=supported
   * @ofsl.requires logger.admin
   * @ofsl.authorization_route legacy_literal
   */
  abstract sessionBindSinkProfile(session: LoggerSession, config: SinkProfileConfig): void;
}

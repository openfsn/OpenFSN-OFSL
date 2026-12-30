// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
/**
 * 零宿主依赖可观测性契约单元（受限基数 Metrics、脱敏 Stacktrace 与 W3C Trace Context，六端全支持，零直接 stdout 输出）。
 * @ofsl.file.module ofsl.observability
 * @ofsl.file.idlModule observability
 * @ofsl.file.generated_core_anchor_namespace ofsl::observability
 * @ofsl.file.version 2.2.0
 * @ofsl.error OBSERVABILITY_INVALID_OPTIONS 1
 * @ofsl.error OBSERVABILITY_INVALID_METRIC_NAME 2
 * @ofsl.error OBSERVABILITY_INVALID_LABEL 3
 * @ofsl.error OBSERVABILITY_INVALID_VALUE 4
 * @ofsl.error OBSERVABILITY_INVALID_TRACE_HEADER 5
 */

/**
 * 指标注册表创建选项（严格约束最大标签基数 <= 1024 与最大序列数 <= 4096）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner observability.MetricsRegistryOptions
 */
export interface MetricsRegistryOptions {
  namespaceId: string | null;
  maxLabelCardinality: uint32 | null;
  maxSeries: uint32 | null;
}

/**
 * 单个指标标签键值对。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner observability.MetricLabel
 */
export interface MetricLabel {
  key: string;
  value: string;
}

/**
 * 堆栈脱敏与截断配置选项（帧数硬顶 64 帧，默认隐藏用户路径、ASLR 原始地址与凭据）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner observability.StacktraceSanitizeOptions
 */
export interface StacktraceSanitizeOptions {
  maxFrames: uint32 | null;
  redactAddresses: boolean | null;
  redactUserPaths: boolean | null;
  redactSecrets: boolean | null;
}

/**
 * 脱敏与截断后的规范堆栈结构。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner observability.SanitizedStacktrace
 */
export interface SanitizedStacktrace {
  frames: string[];
  totalFrames: uint32;
  droppedFrames: uint32;
  truncated: boolean;
  redactedAddressCount: uint32;
  redactedPathCount: uint32;
  redactedSecretCount: uint32;
}

/**
 * W3C Trace Context traceparent 解析结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner observability.TraceParentInfo
 */
export interface TraceParentInfo {
  version: string;
  traceId: string;
  parentId: string;
  traceFlags: string;
  sampled: boolean;
}

/**
 * W3C Trace Context tracestate 单个列表成员。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner observability.TraceStateEntry
 */
export interface TraceStateEntry {
  key: string;
  value: string;
}

/**
 * W3C Trace Context tracestate 校验与脱敏结果（限 <= 32 成员、<= 512 B）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner observability.SanitizedTraceState
 */
export interface SanitizedTraceState {
  header: string;
  entries: TraceStateEntry[];
  droppedCount: uint32;
}

/**
 * 指标注册表线性化句柄（独立 14 位代际句柄表，支持并发安全指标记录与规范文本导出）。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=createRegistry destroy=destroyRegistry ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner observability.MetricsRegistryRef
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface MetricsRegistryRef {}

/**
 * 六端同源纯本地可观测性服务（Metrics 聚合、Stacktrace 安全脱敏与 W3C Trace Context 编解码）。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
 */
export default abstract class Observability {
  /**
   * 创建独立的受限基数 Metrics 注册表实例。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.MetricsRegistryRef
   * @ofsl.public_subject observability_metrics_registry
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_observability_metrics_registry_create
   * @ofsl.public_method createRegistry
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_OPTIONS
   */
  abstract createRegistry(options: MetricsRegistryOptions | null): MetricsRegistryRef;

  /**
   * 累加非负有限单调计数器（超标签基数或序列硬顶返回资源耗尽）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.MetricsRegistryRef
   * @ofsl.public_subject observability_metrics_counter
   * @ofsl.public_verb add
   * @ofsl.c_symbol ofsn_observability_metrics_counter_add
   * @ofsl.public_method recordCounter
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_METRIC_NAME,OBSERVABILITY_INVALID_LABEL,OBSERVABILITY_INVALID_VALUE
   */
  abstract recordCounter(
    registry: MetricsRegistryRef,
    name: string,
    delta: float64,
    labels: MetricLabel[] | null,
  ): void;

  /**
   * 设置有限瞬时仪表值（拒绝 NaN/Inf，超基数返回资源耗尽）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.MetricsRegistryRef
   * @ofsl.public_subject observability_metrics_gauge
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_observability_metrics_gauge_set
   * @ofsl.public_method recordGauge
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_METRIC_NAME,OBSERVABILITY_INVALID_LABEL,OBSERVABILITY_INVALID_VALUE
   */
  abstract recordGauge(
    registry: MetricsRegistryRef,
    name: string,
    value: float64,
    labels: MetricLabel[] | null,
  ): void;

  /**
   * 记录直方图观测样本（拒绝 NaN/Inf，维护计数/总和/最小/最大与固定分桶）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.MetricsRegistryRef
   * @ofsl.public_subject observability_metrics_histogram
   * @ofsl.public_verb emit
   * @ofsl.c_symbol ofsn_observability_metrics_histogram_emit
   * @ofsl.public_method recordHistogram
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_METRIC_NAME,OBSERVABILITY_INVALID_LABEL,OBSERVABILITY_INVALID_VALUE
   */
  abstract recordHistogram(
    registry: MetricsRegistryRef,
    name: string,
    value: float64,
    labels: MetricLabel[] | null,
  ): void;

  /**
   * 以规范 Prometheus/OpenMetrics 文本格式导出指标（全程过滤 CRLF/ANSI 并脱敏敏感凭据，两阶段探长零副作用）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.MetricsRegistryRef
   * @ofsl.public_subject observability_metrics_registry
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_observability_metrics_registry_format
   * @ofsl.public_method exportMetrics
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract exportMetrics(registry: MetricsRegistryRef): string;

  /**
   * 销毁指标注册表句柄并释放全部序列内存（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.MetricsRegistryRef
   * @ofsl.public_subject observability_metrics_registry
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_observability_metrics_registry_destroy
   * @ofsl.public_method destroyRegistry
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract destroyRegistry(registry: MetricsRegistryRef): void;

  /**
   * 对原始堆栈文本执行帧数硬顶截断（<= 64 帧）、用户绝对路径脱敏、ASLR 原始指针地址隐藏与凭据/ANSI 过滤。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.Observability
   * @ofsl.public_subject observability_stacktrace
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_observability_stacktrace_normalize
   * @ofsl.public_method sanitizeStacktrace
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_OPTIONS
   */
  abstract sanitizeStacktrace(
    rawStacktrace: string,
    options: StacktraceSanitizeOptions | null,
  ): SanitizedStacktrace;

  /**
   * 严格按 W3C Trace Context Level 1 解析并校验 traceparent 头（版本 00、非全零 32 位 traceId / 16 位 parentId）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.Observability
   * @ofsl.public_subject observability_trace_parent
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_observability_trace_parent_parse
   * @ofsl.public_method parseTraceParent
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_TRACE_HEADER
   */
  abstract parseTraceParent(header: string): TraceParentInfo;

  /**
   * 按 W3C Trace Context Level 1 格式化规范小写 traceparent 字符串（校验非全零合法十六进制 ID）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.Observability
   * @ofsl.public_subject observability_trace_parent
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_observability_trace_parent_format
   * @ofsl.public_method formatTraceParent
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_TRACE_HEADER
   */
  abstract formatTraceParent(traceId: string, parentId: string, sampled: boolean): string;

  /**
   * 按 W3C Trace Context Level 1 校验与净化 tracestate 头（限 <= 32 成员、<= 512 B，剔除 CRLF/控制符与凭据）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner observability.Observability
   * @ofsl.public_subject observability_trace_state
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_observability_trace_state_normalize
   * @ofsl.public_method sanitizeTraceState
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws OBSERVABILITY_INVALID_TRACE_HEADER
   */
  abstract sanitizeTraceState(header: string): SanitizedTraceState;

  /**
   * 宿主实例退出时统一清理全部残留 MetricsRegistryRef 句柄并释放内存（幂等）。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner observability.MetricsRegistryRef
   * @ofsl.public_subject observability_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_observability_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}

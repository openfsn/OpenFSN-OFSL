// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
/**
 * 应用生命周期、内存压力与安全启动信息契约单元（纯非 UI 只读状态查询，严禁暴露全量 argv 或凭据）。
 * @ofsl.file.module ofsl.app_lifecycle
 * @ofsl.file.idlModule app_lifecycle
 * @ofsl.file.generated_core_anchor_namespace ofsl::app_lifecycle
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"app.lifecycle.read","kind":"assignable_action"}
 * @ofsl.error LIFECYCLE_UNAVAILABLE 1
 * @ofsl.error QUERY_FAILED 2
 */

/**
 * 应用当前所处的生命周期阶段枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_lifecycle.AppLifecyclePhase
 */
export const enum AppLifecyclePhase {
  ACTIVE = 1,
  INACTIVE = 2,
  BACKGROUND = 3,
  SUSPENDED = 4,
  TERMINATING = 5,
}

/**
 * 系统与进程内存压力分级枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_lifecycle.MemoryPressureLevel
 */
export const enum MemoryPressureLevel {
  NORMAL = 1,
  MODERATE = 2,
  CRITICAL = 3,
}

/**
 * 应用受控启动来源类别枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_lifecycle.AppLaunchKind
 */
export const enum AppLaunchKind {
  NORMAL = 1,
  DEEPLINK = 2,
  NOTIFICATION = 3,
  BACKGROUND_TASK = 4,
  RESTORE = 5,
  UNKNOWN = 6,
}

/**
 * 应用生命周期状态快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_lifecycle.AppLifecycleState
 */
export interface AppLifecycleState {
  phase: AppLifecyclePhase;
  foreground: boolean;
  transitionEpoch: uint64;
  uptimeMs: uint64;
}

/**
 * 当前进程与系统内存压力只读观测结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_lifecycle.MemoryPressureInfo
 */
export interface MemoryPressureInfo {
  level: MemoryPressureLevel;
  availableRatio: float64 | null;
  processResidentBytes: uint64 | null;
  systemAvailableBytes: uint64 | null;
}

/**
 * 应用安全启动元数据（脱敏入口名，严禁暴露全量 argv 或凭据）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner app_lifecycle.AppLaunchInfo
 */
export interface AppLaunchInfo {
  coldStart: boolean;
  launchKind: AppLaunchKind;
  sanitizedEntryName: string;
  startedAtUnixMs: uint64;
}

/**
 * 应用生命周期与内存压力只读查询服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅通过页面可见性与受限运行态近似反映前后台与内存压力，无法读取原生进程驻留内存"
 */
export default abstract class AppLifecycle {
  /**
   * 获取当前应用生命周期阶段、前台标记、状态切换代际与已运行时长。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_lifecycle.AppLifecycle
   * @ofsl.public_subject app_lifecycle_state
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_app_lifecycle_state_get
   * @ofsl.public_method getState
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端通过文档可见性近似推导前后台状态，不提供原生挂起/终止信号"
   * @ofsl.thread_safe true
   * @ofsl.requires app.lifecycle.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIFECYCLE_UNAVAILABLE,QUERY_FAILED
   */
  abstract getState(): AppLifecycleState;

  /**
   * 获取当前内存压力分级及可选可用内存比率。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_lifecycle.AppLifecycle
   * @ofsl.public_subject app_memory_pressure
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_app_memory_pressure_get
   * @ofsl.public_method getMemoryPressure
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器沙箱限制底层物理内存采集，可用比率字段按宿主能力返回空值或近似值"
   * @ofsl.thread_safe true
   * @ofsl.requires app.lifecycle.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIFECYCLE_UNAVAILABLE,QUERY_FAILED
   */
  abstract getMemoryPressure(): MemoryPressureInfo;

  /**
   * 获取脱敏后的应用启动信息（仅含冷启动标记、启动类别与脱敏入口名，绝不返回全量 argv）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner app_lifecycle.AppLifecycle
   * @ofsl.public_subject app_launch_info
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_app_launch_info_get
   * @ofsl.public_method getLaunchInfo
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端启动信息仅反映当前页面入口摘要，不暴露原生进程命令行"
   * @ofsl.thread_safe true
   * @ofsl.requires app.lifecycle.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIFECYCLE_UNAVAILABLE,QUERY_FAILED
   */
  abstract getLaunchInfo(): AppLaunchInfo;
}

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
/**
 * @ofsl.file.module ofsl.platform
 * @ofsl.file.idlModule platform
 * @ofsl.file.generated_core_anchor_namespace ofsl::platform
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"platform.capability.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"platform.directory.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"platform.environment.info.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"platform.environment.variable.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"platform.process.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"platform.runtime.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"platform.signal.watch","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"platform.system.read","kind":"assignable_action"}
 */

import type {
  Coverage,
  DeviceCategory,
  FieldIssue,
  IssueReason,
  IssueSeverity,
  ListOptions,
  PlatformQueryMeta,
  QueryOptions,
  Source,
  Visibility,
} from './platform.ofsl-types';

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.RuntimeInfo
 */
export interface RuntimeInfo {
  executionKind: string | null;
  processArchitecture: string | null;
  pointerBits: uint32 | null;
  byteOrder: string | null;
  runtimeName: string | null;
  runtimeVersion: string | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.RuntimeInfoResult
 */
export interface RuntimeInfoResult {
  meta: PlatformQueryMeta;
  data: RuntimeInfo;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.SystemInfo
 */
export interface SystemInfo {
  family: string | null;
  name: string | null;
  version: string | null;
  buildNumber: string | null;
  kernelName: string | null;
  kernelVersion: string | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.SystemInfoResult
 */
export interface SystemInfoResult {
  meta: PlatformQueryMeta;
  data: SystemInfo;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.CapabilityInfo
 */
export interface CapabilityInfo {
  category: DeviceCategory;
  name: string;
  available: boolean;
  source: Source;
  reason: string | null;
  version: string | null;
  requiresPermission: boolean | null;
  notes: string | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.CapabilityListResult
 */
export interface CapabilityListResult {
  meta: PlatformQueryMeta;
  items: CapabilityInfo[];
  truncated: boolean;
  totalCount: uint64 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.EnvironmentVariable
 */
export interface EnvironmentVariable {
  name: string;
  exists: boolean;
  value: string | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.EnvironmentVariableResult
 */
export interface EnvironmentVariableResult {
  meta: PlatformQueryMeta;
  data: EnvironmentVariable;
}

/**
 * 宿主机非敏感语言、区域、时区、时间格式与换行符环境摘要（P019，严禁包含全量 argv 或敏感环境变量）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.EnvironmentInfo
 */
export interface EnvironmentInfo {
  preferredLanguages: string[];
  region: string | null;
  timeZoneId: string | null;
  is24HourPreferred: boolean | null;
  lineEnding: string;
}

/**
 * Environment.info 的公开结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.EnvironmentInfoResult
 */
export interface EnvironmentInfoResult {
  meta: PlatformQueryMeta;
  data: EnvironmentInfo;
}

/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.AppDirectoryKind
 */
export const enum AppDirectoryKind {
  CONFIG = 1,
  DATA = 2,
  CACHE = 3,
  TEMP = 4,
  LOGS = 5,
  HOME = 6,
  DESKTOP = 7,
  DOCUMENTS = 8,
  DOWNLOADS = 9,
  PICTURES = 10,
  MUSIC = 11,
  VIDEOS = 12,
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.ProcessInfoData
 */
export interface ProcessInfoData {
  processId: uint64 | null;
  executableName: string | null;
  workingDirectoryName: string | null;
  whitelistedArguments: string[];
  uptimeMs: uint64 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.ProcessInfoResult
 */
export interface ProcessInfoResult {
  meta: PlatformQueryMeta;
  data: ProcessInfoData;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.AppDirectoryInfo
 */
export interface AppDirectoryInfo {
  kind: AppDirectoryKind;
  appId: string;
  path: string | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.AppDirectoryResult
 */
export interface AppDirectoryResult {
  meta: PlatformQueryMeta;
  data: AppDirectoryInfo;
}

/**
 * OS 运行态快照（经 libuv 采集）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner platform.OsRuntimeStats
 */
export interface OsRuntimeStats {
  uptimeSeconds: float64;
  loadAvg1: float64;
  loadAvg5: float64;
  loadAvg15: float64;
  hostname: string;
  totalMemoryBytes: uint64;
  freeMemoryBytes: uint64;
  cpuCount: uint32;
  processId: uint32;
  parentProcessId: uint32;
}

/**
 * 优雅停机信号监听句柄；掩码位 1=SIGINT、2=SIGTERM、4=SIGHUP、8=SIGBREAK（Windows 控制台）。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=signalWatchOpen destroy=signalWatchClose ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner platform.SignalWatch
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface SignalWatch {}

/**
 * 宿主机运行时、系统摘要、能力目录、环境变量、应用目录、进程信息与信号监听契约单元。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅提供受限运行时、系统空摘要与能力列表，不支持环境变量、应用目录、进程详情与 OS 停机信号" android=degraded android_reason="Android 端环境变量、应用目录、进程详情与 OS 停机信号需宿主 JNI 桥接，未接入时返回不支持" ios=degraded ios_reason="iOS 沙箱限制环境变量、应用目录、进程详情与 OS 停机信号监听，未接入桥接时返回不支持"
 */
export default abstract class Platform {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.Runtime
   * @ofsl.public_subject runtime
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_runtime_info
   * @ofsl.public_method info
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅提供 WASM 目标运行时只读摘要" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires platform.runtime.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract runtimeInfo(query: QueryOptions | null): RuntimeInfoResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.System
   * @ofsl.public_subject system
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_system_info
   * @ofsl.public_method info
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器沙箱无法采集宿主系统版本与内核信息，返回空摘要" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires platform.system.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract systemInfo(query: QueryOptions | null): SystemInfoResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.Capability
   * @ofsl.public_subject capability
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_capability_list
   * @ofsl.public_method list
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅枚举 Web 沙箱可见静态能力摘要" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires platform.capability.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract capabilityList(category: DeviceCategory | null, options: ListOptions | null): CapabilityListResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.Environment
   * @ofsl.public_subject environment_variable
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_environment_variable_read
   * @ofsl.public_method readVariable
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器无原生 OS 进程环境变量与命令行" android=unsupported android_reason="Android 移动沙箱未接入宿主桥接，不支持直接读取进程环境变量" ios=unsupported ios_reason="iOS 沙箱未接入宿主桥接，不支持直接读取进程环境变量"
   * @ofsl.thread_safe true
   * @ofsl.requires platform.environment.variable.read
   * @ofsl.authorization_route managed_r1
   */
  abstract environmentReadVariable(name: string, query: QueryOptions | null): EnvironmentVariableResult;

  /**
   * 采集宿主机首选语言、区域、IANA 时区、24 小时制偏好与平台换行符摘要（P019，不恢复全量 argv）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.Environment
   * @ofsl.public_subject environment
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_environment_info
   * @ofsl.public_method info
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅提供受限语言与时区摘要，不直接采集宿主原生区域偏好"
   * @ofsl.thread_safe true
   * @ofsl.requires platform.environment.info.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract environmentInfo(query: QueryOptions | null): EnvironmentInfoResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.AppDirectory
   * @ofsl.public_subject app_directory
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_app_directory_resolve
   * @ofsl.public_method resolve
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持解析操作系统标准应用目录" android=unsupported android_reason="Android 需宿主 JNI 桥接提供应用目录，未接入时返回不支持" ios=unsupported ios_reason="iOS 需宿主桥接提供沙箱容器目录，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires platform.directory.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract appDirectoryResolve(kind: AppDirectoryKind, appId: string, query: QueryOptions | null): AppDirectoryResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.ProcessInfo
   * @ofsl.public_subject process
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_process_info
   * @ofsl.public_method info
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器无原生 OS 进程环境变量与命令行" android=unsupported android_reason="Android 端进程详情需宿主 JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 沙箱限制进程路径与命令行采集，未接入宿主桥接时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires platform.process.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract processInfo(query: QueryOptions | null): ProcessInfoResult;

  /**
   * 清理当前实例 owner 持有的全部 SignalWatch 句柄并恢复原有信号处理。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner platform.SignalWatch
   * @ofsl.public_subject platform_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_platform_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持 OS 停机信号监听与句柄清理" android=unsupported android_reason="Android 未接入信号监听宿主桥接，无原生 SignalWatch 句柄" ios=unsupported ios_reason="iOS 沙箱不支持 OS 停机信号监听与句柄清理"
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 打开 OS 停机信号监听句柄；signalMask 必须非空且仅含当前平台支持的信号位。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.SignalWatch
   * @ofsl.public_subject platform_signal_watch
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_platform_signal_watch_create
   * @ofsl.public_method open
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持 OS 停机信号监听" android=unsupported android_reason="Android 沙箱受限且未接入信号桥接，不支持 OS 停机信号监听" ios=unsupported ios_reason="iOS 沙箱禁止安装进程级 OS 信号监听"
   * @ofsl.thread_safe false
   * @ofsl.requires platform.signal.watch
   * @ofsl.authorization_route legacy_literal
   */
  abstract signalWatchOpen(signalMask: uint32): SignalWatch;

  /**
   * 有界等待下一次信号（timeoutMs 不超过 60000）；返回信号位，超时返回 0。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.SignalWatch
   * @ofsl.public_subject platform_signal_watch
   * @ofsl.public_verb next
   * @ofsl.c_symbol ofsn_platform_signal_watch_next
   * @ofsl.public_method next
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持 OS 停机信号监听" android=unsupported android_reason="Android 沙箱受限且未接入信号桥接，不支持 OS 停机信号监听" ios=unsupported ios_reason="iOS 沙箱禁止安装进程级 OS 信号监听"
   * @ofsl.thread_safe false
   * @ofsl.requires platform.signal.watch
   * @ofsl.authorization_route legacy_literal
   */
  abstract signalWatchNext(handle: SignalWatch, timeoutMs: uint32): int32;

  /**
   * 关闭信号监听句柄并恢复原有信号处理（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.SignalWatch
   * @ofsl.public_subject platform_signal_watch
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_platform_signal_watch_destroy
   * @ofsl.public_method dispose
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持 OS 停机信号监听" android=unsupported android_reason="Android 沙箱受限且未接入信号桥接，不支持 OS 停机信号监听" ios=unsupported ios_reason="iOS 沙箱禁止安装进程级 OS 信号监听"
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract signalWatchClose(handle: SignalWatch): void;

  /**
   * 通过 libuv 采集当前 OS 运行态快照。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner platform.Runtime
   * @ofsl.public_subject os_runtime
   * @ofsl.public_verb stat
   * @ofsl.c_symbol ofsn_os_runtime_stat
   * @ofsl.public_method osStats
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持 OS 运行态统计与进程号采集" android=unsupported android_reason="Android 未接入 libuv 运行态桥接，不支持直接采集 OS 运行态统计" ios=unsupported ios_reason="iOS 沙箱不支持通过 libuv 采集宿主 OS 运行态统计与进程号"
   * @ofsl.thread_safe true
   * @ofsl.requires platform.runtime.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract osRuntimeStats(): OsRuntimeStats;
}

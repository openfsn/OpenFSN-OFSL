// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
/**
 * 受控子进程模块契约（RFC-0045）：白名单可执行文件、显式环境、有界输出、进程树收口与优雅停止。
 * @ofsl.file.module ofsl.process
 * @ofsl.file.idlModule process
 * @ofsl.file.generated_core_anchor_namespace ofsl::process
 * @ofsl.file.version 2.0.0
 * @ofsl.permission_definition {"id":"process.inspect","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"process.signal","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"process.spawn","kind":"assignable_action"}
 * @ofsl.error SPAWN_FAILED 1
 * @ofsl.error EXECUTABLE_DENIED 2
 * @ofsl.error NOT_RUNNING 3
 * @ofsl.error PROCESS_LIMIT 4
 * @ofsl.error CONTROL_FAILED 5
 */

/**
 * 子进程状态快照；startTimeMs 与 processId 共同构成防 PID 复用的双因子身份。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner process.ProcessStatus
 * @ofsl.reject_unknown_fields true
 */
export interface ProcessStatus {
  processId: uint32;
  startTimeMs: uint64;
  running: boolean;
  exitCode: int32 | null;
  terminatedByControl: boolean;
}

/**
 * 子进程标准输出/错误的有界取出结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner process.ProcessOutput
 * @ofsl.reject_unknown_fields true
 */
export interface ProcessOutput {
  standardOutput: Uint8Array;
  standardError: Uint8Array;
  standardOutputTruncated: boolean;
  standardErrorTruncated: boolean;
}

/**
 * 按 PID 探测进程是否存在及其启动时间（仅用于防 PID 复用核验）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner process.ProcessProbe
 * @ofsl.reject_unknown_fields true
 */
export interface ProcessProbe {
  exists: boolean;
  startTimeMs: uint64 | null;
}

/**
 * 受控子进程启动请求；executable 须为绝对路径，env 仅显式传入（绝不继承父环境）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner process.SpawnRequest
 * @ofsl.reject_unknown_fields true
 */
export interface SpawnRequest {
  executable: string;
  args: string[];
  env: Record<string, string>;
  workingDirectory: string | null;
  outputLimitBytes: uint32;
}

/**
 * 受控子进程句柄；释放时强制收口整个进程树。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=spawn destroy=dispose ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner process.ProcessHandle
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface ProcessHandle {}

/**
 * 受控子进程模块（仅 Native；Web 端为 unsupported，WASM 返回 -5）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器无法创建本地子进程" android=degraded android_reason="Android 应用沙箱受 SELinux 限制，仅允许受管允许目录内的非特权子进程" ios=unsupported ios_reason="iOS 沙箱严格禁止应用通过 fork/exec 启动任意子进程"
 */
export default abstract class Process {
  /**
   * 清理当前实例 owner 持有的全部子进程句柄并收口进程树。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject process_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_process_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::process::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 异步启动受控子进程：executable 须为绝对路径；env 绝不继承父环境；workingDirectory 为 null 或空串表示沿用宿主目录。
   * @ofsl.resource_result independent
   * @ofsl.throws SPAWN_FAILED,EXECUTABLE_DENIED,PROCESS_LIMIT
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject process
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_process_create
   * @ofsl.public_method spawn
   * @ofsl.generated_core_anchor ofsl::process::spawn
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 524288
   * @ofsl.thread_safe false
   * @ofsl.requires process.spawn
   * @ofsl.authorization_route legacy_literal
   */
  abstract spawn(request: SpawnRequest): ProcessHandle;

  /**
   * 读取子进程当前状态。
   * @ofsl.throws NOT_RUNNING
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject managed_process
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_managed_process_info
   * @ofsl.public_method status
   * @ofsl.generated_core_anchor ofsl::process::status
   * @ofsl.thread_safe false
   * @ofsl.requires process.inspect
   * @ofsl.authorization_route legacy_literal
   */
  abstract status(process: ProcessHandle): ProcessStatus;

  /**
   * 取出并清空已捕获的有界标准输出/错误。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject process_output
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_process_output_read
   * @ofsl.public_method readOutput
   * @ofsl.generated_core_anchor ofsl::process::readOutput
   * @ofsl.thread_safe false
   * @ofsl.requires process.inspect
   * @ofsl.authorization_route legacy_literal
   */
  abstract readOutput(process: ProcessHandle, maxBytes: uint32): ProcessOutput;

  /**
   * 有界等待子进程退出（timeoutMs 不超过 60000），返回最新状态。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject process
   * @ofsl.public_verb wait
   * @ofsl.c_symbol ofsn_process_wait
   * @ofsl.public_method wait
   * @ofsl.generated_core_anchor ofsl::process::wait
   * @ofsl.thread_safe false
   * @ofsl.requires process.inspect
   * @ofsl.authorization_route legacy_literal
   */
  abstract wait(process: ProcessHandle, timeoutMs: uint32): ProcessStatus;

  /**
   * 优雅停止：先发送终止信号，graceMs 后仍未退出则强杀整个进程树。
   * @ofsl.throws CONTROL_FAILED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject process
   * @ofsl.public_verb stop
   * @ofsl.c_symbol ofsn_process_stop
   * @ofsl.public_method stop
   * @ofsl.generated_core_anchor ofsl::process::stop
   * @ofsl.thread_safe false
   * @ofsl.requires process.signal
   * @ofsl.authorization_route legacy_literal
   */
  abstract stop(process: ProcessHandle, graceMs: uint32): ProcessStatus;

  /**
   * 立即强杀整个进程树。
   * @ofsl.throws CONTROL_FAILED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject process
   * @ofsl.public_verb kill
   * @ofsl.c_symbol ofsn_process_kill
   * @ofsl.public_method kill
   * @ofsl.generated_core_anchor ofsl::process::kill
   * @ofsl.thread_safe false
   * @ofsl.requires process.signal
   * @ofsl.authorization_route legacy_literal
   */
  abstract kill(process: ProcessHandle): ProcessStatus;

  /**
   * 释放子进程句柄并强制收口进程树（幂等）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessHandle
   * @ofsl.public_subject process
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_process_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::process::dispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(process: ProcessHandle): void;

  /**
   * 按 PID 探测进程是否存在及启动时间（防 PID 复用核验）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner process.ProcessProbe
   * @ofsl.public_subject process_probe
   * @ofsl.public_verb inspect
   * @ofsl.c_symbol ofsn_process_probe_inspect
   * @ofsl.public_method probe
   * @ofsl.generated_core_anchor ofsl::process::probe
   * @ofsl.thread_safe true
   * @ofsl.requires process.inspect
   * @ofsl.authorization_route legacy_literal
   */
  abstract probe(processId: uint32): ProcessProbe;
}

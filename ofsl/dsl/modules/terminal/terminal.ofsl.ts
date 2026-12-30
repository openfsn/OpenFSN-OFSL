// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
/**
 * 终端 TTY 控制与防逃逸转义净化契约单元（桌面三端全支持、移动双端降级、Web 仅纯值净化）。
 * @ofsl.file.module ofsl.terminal
 * @ofsl.file.idlModule terminal
 * @ofsl.file.generated_core_anchor_namespace ofsl::terminal
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"terminal.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"terminal.write","kind":"assignable_action"}
 * @ofsl.error NOT_A_TTY 1
 * @ofsl.error UNSAFE_ESCAPE_SEQUENCE 2
 * @ofsl.error IO_ERROR 3
 * @ofsl.error LIMIT_EXCEEDED 4
 */

/**
 * 终端窗口行列尺寸与 TTY 状态快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner terminal.TerminalSize
 */
export interface TerminalSize {
  columns: uint32;
  rows: uint32;
  isTty: boolean;
}

/**
 * 终端 TTY 探测、原始模式切换、无回显密码读取与 ANSI/OSC 逃逸净化服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无原生 TTY 终端设备" android=degraded android_reason="Android 应用沙箱默认无交互式控制台 TTY，仅非交互降级探测" ios=degraded ios_reason="iOS 应用沙箱无交互式控制台 TTY，仅非交互降级探测"
 */
export default abstract class Terminal {
  /**
   * 探测标准流（0=stdin、1=stdout、2=stderr）是否绑定交互式 TTY。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner terminal.Terminal
   * @ofsl.public_subject terminal_tty
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_terminal_tty_query
   * @ofsl.public_method isTty
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无标准流 TTY 句柄" android=degraded android_reason="Android 应用沙箱默认无交互式 TTY，通常返回 false" ios=degraded ios_reason="iOS 应用沙箱无交互式 TTY，通常返回 false"
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract isTty(streamKind: uint32): boolean;

  /**
   * 读取当前终端窗口的列数与行数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner terminal.Terminal
   * @ofsl.public_subject terminal_size
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_terminal_size_get
   * @ofsl.public_method getSize
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无原生 TTY 终端尺寸" android=degraded android_reason="Android 非交互环境无真实终端尺寸" ios=degraded ios_reason="iOS 非交互环境无真实终端尺寸"
   * @ofsl.thread_safe true
   * @ofsl.requires terminal.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_A_TTY,IO_ERROR
   */
  abstract getSize(): TerminalSize;

  /**
   * 切换或恢复终端原始输入模式（退出前自动恢复原始 termios/ConsoleMode）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner terminal.Terminal
   * @ofsl.public_subject terminal_raw_mode
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_terminal_raw_mode_set
   * @ofsl.public_method setRawMode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持切换 TTY 原始模式" android=degraded android_reason="Android 沙箱通常无可控交互式 TTY" ios=degraded ios_reason="iOS 沙箱不支持切换交互式 TTY 原始模式"
   * @ofsl.thread_safe true
   * @ofsl.requires terminal.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_A_TTY,IO_ERROR
   */
  abstract setRawMode(enabled: boolean): boolean;

  /**
   * 纯值净化终端输出文本，剥离或拒绝 OSC 52 剪贴板写入、OSC 8 伪造超链与危险控制序列。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner terminal.Terminal
   * @ofsl.public_subject terminal_output
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_terminal_output_normalize
   * @ofsl.public_method sanitizeOutput
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws UNSAFE_ESCAPE_SEQUENCE,LIMIT_EXCEEDED
   */
  abstract sanitizeOutput(text: string): string;

  /**
   * 净化后向当前终端标准输出写入安全文本并返回写入字节数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner terminal.Terminal
   * @ofsl.public_subject terminal_output
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_terminal_output_write
   * @ofsl.public_method writeSanitized
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无原生 TTY 标准输出设备" android=degraded android_reason="Android 沙箱标准输出可能被重定向至系统日志" ios=degraded ios_reason="iOS 沙箱无交互式标准输出终端"
   * @ofsl.thread_safe true
   * @ofsl.requires terminal.write
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws UNSAFE_ESCAPE_SEQUENCE,IO_ERROR,LIMIT_EXCEEDED
   */
  abstract writeSanitized(text: string): uint64;

  /**
   * 关闭终端回显并有界读取单行敏感口令字节，内部缓冲读取后立即安全清零。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner terminal.Terminal
   * @ofsl.public_subject terminal_secret
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_terminal_secret_read
   * @ofsl.public_method readSecretLine
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱无原生无回显 TTY 口令输入" android=degraded android_reason="Android 应用沙箱无交互式控制台 TTY 输入" ios=degraded ios_reason="iOS 应用沙箱无交互式控制台 TTY 输入"
   * @ofsl.thread_safe true
   * @ofsl.requires terminal.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws NOT_A_TTY,IO_ERROR,LIMIT_EXCEEDED
   */
  abstract readSecretLine(maxBytes: uint32): Uint8Array;
}

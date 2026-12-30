// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
/**
 * 文本工具契约单元：安全格式化模板、可取消行级 Diff、SemVer 2.0 解析/比较/范围匹配与结构化命令行参数解析。
 * @ofsl.file.module ofsl.text_utils
 * @ofsl.file.idlModule text_utils
 * @ofsl.file.generated_core_anchor_namespace ofsl::text_utils
 * @ofsl.file.version 2.2.0
 * @ofsl.error INVALID_FORMAT 1
 * @ofsl.error LIMIT_EXCEEDED 2
 * @ofsl.error CANCELLED 3
 * @ofsl.error INVALID_SEMVER 4
 * @ofsl.error INVALID_ARGS 5
 */

/**
 * 行级差异对比单条变更块（op 取 equal / insert / delete）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_utils.DiffHunk
 */
export interface DiffHunk {
  op: string;
  oldStart: uint32;
  newStart: uint32;
  line: string;
}

/**
 * 语义化版本 SemVer 2.0 解析结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_utils.SemVerInfo
 */
export interface SemVerInfo {
  major: uint32;
  minor: uint32;
  patch: uint32;
  prerelease: string;
  buildMetadata: string;
  valid: boolean;
}

/**
 * 结构化命令行参数解析结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_utils.ParsedArgsResult
 */
export interface ParsedArgsResult {
  flagsJson: string;
  positionals: string[];
  unknown: string[];
}

/**
 * 零敏感权限、六端全支持的文本格式化、行级 Diff、SemVer 与参数解析服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class TextUtils {
  /**
   * 按位置占位符与宽度限制执行安全字符串模板格式化（基于 vendored header-only fmt）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_utils.TextUtils
   * @ofsl.public_subject text_template
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_text_template_format
   * @ofsl.public_method formatTemplate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_FORMAT,LIMIT_EXCEEDED
   */
  abstract formatTemplate(pattern: string, args: string[], maxWidth: uint32): string;

  /**
   * 对两段文本执行有界 Myers 行级差异比对（支持传入 execution 取消令牌 ID）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_utils.TextUtils
   * @ofsl.public_subject text_diff
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_text_diff_compare
   * @ofsl.public_method diffLines
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws LIMIT_EXCEEDED,CANCELLED
   */
  abstract diffLines(beforeText: string, afterText: string, cancelTokenId: uint64): DiffHunk[];

  /**
   * 按 SemVer 2.0 规范解析版本字符串。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_utils.SemVer
   * @ofsl.public_subject text_semver
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_text_semver_parse
   * @ofsl.public_method semverParse
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_SEMVER
   */
  abstract semverParse(versionText: string): SemVerInfo;

  /**
   * 按 SemVer 2.0 优先级规则比较两个版本号，返回 -1、0 或 1。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_utils.SemVer
   * @ofsl.public_subject text_semver
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_text_semver_compare
   * @ofsl.public_method semverCompare
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_SEMVER
   */
  abstract semverCompare(left: string, right: string): int32;

  /**
   * 判定指定 SemVer 版本是否满足范围表达式（支持 ^、~、>=、<=、>、<、=、|| 与空格与连接）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_utils.SemVer
   * @ofsl.public_subject text_semver
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_text_semver_validate
   * @ofsl.public_method semverSatisfies
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_SEMVER
   */
  abstract semverSatisfies(versionText: string, rangeExpr: string): boolean;

  /**
   * 按声明式 JSON 规则解析命令行参数数组（零环境变量与进程全局状态读取）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_utils.CliArgs
   * @ofsl.public_subject text_cli_args
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_text_cli_args_parse
   * @ofsl.public_method parseArgs
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_ARGS,LIMIT_EXCEEDED
   */
  abstract parseArgs(args: string[], specJson: string): ParsedArgsResult;
}

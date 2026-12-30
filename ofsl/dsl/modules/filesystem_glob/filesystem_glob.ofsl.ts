// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
/**
 * 文件路径 Glob 模式匹配、纯内存过滤与有界目录扫描契约单元（线性复杂度无 ReDoS 回溯）。
 * @ofsl.file.module ofsl.filesystem_glob
 * @ofsl.file.idlModule filesystem_glob
 * @ofsl.file.generated_core_anchor_namespace ofsl::filesystem_glob
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"filesystem_glob.read","kind":"assignable_action"}
 * @ofsl.error INVALID_PATTERN 1
 * @ofsl.error LIMIT_EXCEEDED 2
 * @ofsl.error IO_ERROR 3
 */

/**
 * 跨平台路径 Glob 匹配、纯内存过滤与 Native 目录扫描服务（Web 端仅支持纯内存匹配/过滤，globScan 为 unsupported）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端仅支持纯内存 Glob 匹配与过滤，不支持直接扫描宿主机目录树" android=supported ios=supported
 */
export default abstract class FilesystemGlob {
  /**
   * 判断单个路径是否匹配 Glob 模式（支持 *、**、?、[abc] 字符类，强制线性时间预算防回溯炸弹）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_glob.Glob
   * @ofsl.public_subject filesystem_glob
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_filesystem_glob_validate
   * @ofsl.public_method globMatch
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_PATTERN,LIMIT_EXCEEDED
   */
  abstract globMatch(pattern: string, pathText: string, caseSensitive: boolean): boolean;

  /**
   * 在纯内存中按 Glob 模式过滤候选路径数组并返回升序匹配子集。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_glob.Glob
   * @ofsl.public_subject filesystem_glob
   * @ofsl.public_verb find
   * @ofsl.c_symbol ofsn_filesystem_glob_find
   * @ofsl.public_method globFilter
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_PATTERN,LIMIT_EXCEEDED
   */
  abstract globFilter(pattern: string, candidates: string[], caseSensitive: boolean): string[];

  /**
   * 按最大深度与最大条目数上限扫描基目录并返回匹配 Glob 模式的相对路径集合。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner filesystem_glob.Glob
   * @ofsl.public_subject filesystem_glob_directory
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_filesystem_glob_directory_list
   * @ofsl.public_method globScan
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止直接扫描宿主机目录树（globScan）" android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires filesystem_glob.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_PATTERN,LIMIT_EXCEEDED,IO_ERROR
   */
  abstract globScan(
    baseDir: string,
    pattern: string,
    maxDepth: uint32,
    maxEntries: uint32,
  ): string[];
}

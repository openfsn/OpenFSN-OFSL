// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-contract-chain
/**
 * @ofsl.file.module ofsl.regexp
 * @ofsl.file.idlModule regexp
 * @ofsl.file.generated_core_anchor_namespace ofsl::regexp
 * @ofsl.file.version 2.0.0
 * @ofsl.error INVALID_PATTERN 1
 * @ofsl.error INVALID_FLAGS 2
 * @ofsl.error MATCH_LIMIT_EXCEEDED 4
 * @ofsl.error DEPTH_LIMIT_EXCEEDED 5
 * @ofsl.error HEAP_LIMIT_EXCEEDED 6
 * @ofsl.error OUTPUT_LIMIT_EXCEEDED 7
 */

/**
 * 正则表达式编译与执行预算选项；任意字段为 null 时采用规格默认值。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner regexp.RegExpOptions
 */
export interface RegExpOptions {
  matchLimit: uint32 | null;
  depthLimit: uint32 | null;
  heapLimitKiB: uint32 | null;
  maxOutputBytes: uint32 | null;
}

/**
 * 单次正则匹配结果，完整对齐 ECMA-262 2025 捕获组、具名组与 indices 语义。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner regexp.RegExpMatch
 */
export interface RegExpMatch {
  matched: boolean;
  fullMatch: string;
  index: uint32;
  endIndex: uint32;
  startUtf8: uint32;
  endUtf8: uint32;
  groups: Array<string | null>;
  namedGroups: Record<string, string | null> | null;
  groupNames: Array<string>;
  indices: Array<int32>;
  nextIndex: uint32;
}

/**
 * 无状态分页 matchAll 返回页。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner regexp.RegExpMatchPage
 */
export interface RegExpMatchPage {
  matches: Array<RegExpMatch>;
  nextIndex: uint32;
  done: boolean;
}

/**
 * 无状态分页 split 返回页。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner regexp.RegExpSplitPage
 */
export interface RegExpSplitPage {
  items: Array<string | null>;
  nextIndex: uint32;
  done: boolean;
}

/**
 * 已编译正则表达式句柄，持有 QuickJS-ng libregexp 字节码与实例预算上下文。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=compile destroy=dispose ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner regexp.RegExp
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface CompiledRegExp {}

/**
 * 独立跨平台正则表达式模块（ECMA-262 2025），三端共享 QuickJS-ng libregexp 唯一引擎。
 *
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Regexp {
  /**
   * 编译正则表达式模式、标志与预算选项，返回受管句柄。
   *
   * @ofsl.resource_result independent
   * @ofsl.throws INVALID_PATTERN,INVALID_FLAGS,DEPTH_LIMIT_EXCEEDED,HEAP_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_regexp_create
   * @ofsl.public_method compile
   * @ofsl.generated_core_anchor ofsl::regexp::compile
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract compile(pattern: string, flags: string, options: RegExpOptions | null): CompiledRegExp;

  /**
   * 销毁已编译的正则表达式句柄并释放其占用的字节码与预算额度。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_regexp_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::regexp::dispose
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(handle: CompiledRegExp): void;

  /**
   * 清理当前实例 owner 持有的全部已编译正则句柄（RFC-0032 teardown 专用入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_regexp_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::regexp::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 测试输入字符串从指定 UTF-16 起点是否命中正则表达式。
   *
   * @ofsl.throws MATCH_LIMIT_EXCEEDED,HEAP_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_match
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_regexp_match_exists
   * @ofsl.public_method test
   * @ofsl.generated_core_anchor ofsl::regexp::test
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract test(handle: CompiledRegExp, input: string, startUtf16Index: uint32 | null): boolean;

  /**
   * 执行单次正则匹配并返回完整匹配与捕获组信息。
   *
   * @ofsl.throws MATCH_LIMIT_EXCEEDED,HEAP_LIMIT_EXCEEDED,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_match
   * @ofsl.public_verb find
   * @ofsl.c_symbol ofsn_regexp_match_find
   * @ofsl.public_method exec
   * @ofsl.generated_core_anchor ofsl::regexp::exec
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract exec(handle: CompiledRegExp, input: string, startUtf16Index: uint32 | null): RegExpMatch;

  /**
   * 对含 g 标志的正则执行无状态分页全局匹配。
   *
   * @ofsl.throws MATCH_LIMIT_EXCEEDED,HEAP_LIMIT_EXCEEDED,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_match
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_regexp_match_list
   * @ofsl.public_method matchAll
   * @ofsl.generated_core_anchor ofsl::regexp::matchAll
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract matchAll(
    handle: CompiledRegExp,
    input: string,
    startUtf16Index: uint32 | null,
    maxMatches: uint32 | null,
  ): RegExpMatchPage;

  /**
   * 查找首个匹配位置的 UTF-16 索引；未命中返回 -1。
   *
   * @ofsl.throws MATCH_LIMIT_EXCEEDED,HEAP_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_index
   * @ofsl.public_verb find
   * @ofsl.c_symbol ofsn_regexp_index_find
   * @ofsl.public_method search
   * @ofsl.generated_core_anchor ofsl::regexp::search
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract search(handle: CompiledRegExp, input: string): int32;

  /**
   * 按 ECMA-262 GetSubstitution 语义执行单次或全局字符串替换。
   *
   * @ofsl.throws MATCH_LIMIT_EXCEEDED,HEAP_LIMIT_EXCEEDED,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_replace
   * @ofsl.public_verb apply
   * @ofsl.c_symbol ofsn_regexp_replace_apply
   * @ofsl.public_method replace
   * @ofsl.generated_core_anchor ofsl::regexp::replace
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract replace(
    handle: CompiledRegExp,
    input: string,
    replacement: string,
    replaceAll: boolean,
    startUtf16Index: uint32 | null,
  ): string;

  /**
   * 执行无状态分页正则切分（含捕获分隔符与剩余 limit 截断）。
   *
   * @ofsl.throws MATCH_LIMIT_EXCEEDED,HEAP_LIMIT_EXCEEDED,DEPTH_LIMIT_EXCEEDED,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_split
   * @ofsl.public_verb apply
   * @ofsl.c_symbol ofsn_regexp_split_apply
   * @ofsl.public_method split
   * @ofsl.generated_core_anchor ofsl::regexp::split
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract split(
    handle: CompiledRegExp,
    input: string,
    limit: uint32 | null,
    startUtf16Index: uint32 | null,
    maxItems: uint32 | null,
  ): RegExpSplitPage;

  /**
   * 按 ES2025 RegExp.escape 语义转义字面量字符串（固定 16 MiB 输出上限）。
   *
   * @ofsl.throws OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner regexp.RegExp
   * @ofsl.public_subject regexp_literal
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_regexp_literal_format
   * @ofsl.public_method escape
   * @ofsl.generated_core_anchor ofsl::regexp::escape
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract escape(literal: string): string;
}

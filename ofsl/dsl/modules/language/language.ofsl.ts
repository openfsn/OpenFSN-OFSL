// @aiep ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover#feature/production-v2-migration
/**
 * @ofsl.file.module ofsl.language
 * @ofsl.file.idlModule language
 * @ofsl.file.generated_core_anchor_namespace ofsl::language
 * @ofsl.file.version 2.0.0
 * @ofsl.error KEY_NOT_FOUND 1
 * @ofsl.error INVALID_DATA 2
 * @ofsl.error INVALID_OPTIONS 3
 * @ofsl.error LIMIT_EXCEEDED 4
 * @ofsl.error CALLBACK_PROTOCOL_ERROR 5
 */

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=create destroy=destroy
 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner language.Language
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface LanguageRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Language {
  /** 创建隔离的 Language 实例。
 * @ofsl.authorization_route legacy_literal
 */
  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner language.Language
   * @ofsl.public_subject language
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_language_create
   * @ofsl.public_method create
   * @ofsl.thread_safe true
   * @ofsl.requires []
   */
  abstract create(): LanguageRef;

  /** 原子替换实例管理配置。
 * @ofsl.authorization_route legacy_literal
 */
  /**
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner language.Language
   * @ofsl.public_subject language
   * @ofsl.public_verb configure
   * @ofsl.c_symbol ofsn_language_configure
   * @ofsl.public_method configure
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.throws INVALID_DATA,INVALID_OPTIONS,LIMIT_EXCEEDED
   */
  abstract configure(language: LanguageRef, config: JsonValue): void;

  /** 查询已加载词典并格式化；异步投影可等待 load/process/save。
 * @ofsl.authorization_route legacy_literal
 */
  /**
   * @ofsl.async true
   * @ofsl.deferred true
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner language.Language
   * @ofsl.public_subject language
   * @ofsl.public_verb trans
   * @ofsl.c_symbol ofsn_language_trans
   * @ofsl.public_method trans
   * @ofsl.async_public_method transAsync
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.throws KEY_NOT_FOUND,INVALID_DATA,INVALID_OPTIONS,LIMIT_EXCEEDED,CALLBACK_PROTOCOL_ERROR
   */
  abstract trans(language: LanguageRef, value: JsonValue, options: JsonValue | null): JsonValue;

  /** 销毁 Language 实例。
 * @ofsl.authorization_route legacy_literal
 */
  /**
   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner language.Language
   * @ofsl.public_subject language
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_language_destroy
   * @ofsl.public_method dispose
   * @ofsl.thread_safe true
   * @ofsl.requires []
   */
  abstract destroy(language: LanguageRef): void;
}

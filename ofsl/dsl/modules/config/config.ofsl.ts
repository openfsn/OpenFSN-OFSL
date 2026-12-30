// @aiep ofsl-config-plan-0001-module-implementation#feature/config-core
/**
 * @ofsl.file.module ofsl.config
 * @ofsl.file.idlModule config
 * @ofsl.file.generated_core_anchor_namespace ofsl::config
 * @ofsl.file.version 2.0.0
 * @ofsl.error KEY_NOT_FOUND 1
 * @ofsl.error TYPE_MISMATCH 2
 */

/** 配置来源的原始 UTF-8 JSON 字节；不包含文件句柄或授权上下文。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner config.ConfigSource
 * @ofsl.reject_unknown_fields true
 */
export interface ConfigSource {
  name: string;
  data: Uint8Array;
}

/** 有序且闭合的完整来源快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner config.ConfigSourcesRequest
 * @ofsl.reject_unknown_fields true
 */
export interface ConfigSourcesRequest {
  sources: ConfigSource[];
}

/** 查询结果以 found 区分缺失与显式 JSON null。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner config.ConfigLookup
 * @ofsl.reject_unknown_fields true
 */
export interface ConfigLookup {
  found: boolean;
  value: JsonValue;
  source: string;
}

/** 分层配置来源格式种类（JSON / KEY_VALUE_ENV / FLAT_PROPERTIES）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner config.ConfigSourceKind
 */
export const enum ConfigSourceKind {
  JSON = 1,
  KEY_VALUE_ENV = 2,
  FLAT_PROPERTIES = 3,
}

/** 带优先级与格式类别的分层配置来源条目。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner config.ConfigLayeredSource
 * @ofsl.reject_unknown_fields true
 */
export interface ConfigLayeredSource {
  name: string;
  kind: ConfigSourceKind;
  data: Uint8Array;
  priority: int32;
  optional: boolean;
  envPrefix: string | null;
  nestedDelimiter: string | null;
}

/** 配置值来源溯源信息（记录命中源名称、格式类别与优先级）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner config.ConfigValueOrigin
 * @ofsl.reject_unknown_fields true
 */
export interface ConfigValueOrigin {
  found: boolean;
  sourceName: string;
  kind: ConfigSourceKind;
  priority: int32;
}

/** Config 实例拥有已完整验证的不可变来源快照。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=create destroy=dispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner config.Config
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface ConfigRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Config {
  /** 建立不含来源的独立配置实例。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_config_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::config::create
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract create(): ConfigRef;

  /** 完整解析并预算校验后一次替换所有来源。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_sources
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_config_sources_set
   * @ofsl.public_method replace
   * @ofsl.generated_core_anchor ofsl::config::replace
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 8388608
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract replace(config: ConfigRef, request: ConfigSourcesRequest): void;

  /** 按点路径读取是否存在；空路径表示根。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config
   * @ofsl.public_verb exists
   * @ofsl.c_symbol ofsn_config_exists
   * @ofsl.public_method has
   * @ofsl.generated_core_anchor ofsl::config::has
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract has(config: ConfigRef, path: string): boolean;

  /** 按点路径读取首个来源中的值，缺失与 null 保持可区分。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config
   * @ofsl.public_verb find
   * @ofsl.c_symbol ofsn_config_find
   * @ofsl.public_method find
   * @ofsl.generated_core_anchor ofsl::config::find
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract find(config: ConfigRef, path: string): ConfigLookup;

  /** 按点路径读取任意 JSON 值；缺失时返回 KEY_NOT_FOUND。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_config_get
   * @ofsl.public_method get
   * @ofsl.generated_core_anchor ofsl::config::get
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEY_NOT_FOUND
   */
  abstract get(config: ConfigRef, path: string): JsonValue;

  /** 按点路径读取严格字符串值。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_string
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_config_string_get
   * @ofsl.public_method getString
   * @ofsl.generated_core_anchor ofsl::config::getString
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEY_NOT_FOUND,TYPE_MISMATCH
   */
  abstract getString(config: ConfigRef, path: string): string;

  /** 按点路径读取严格布尔值。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_boolean
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_config_boolean_get
   * @ofsl.public_method getBoolean
   * @ofsl.generated_core_anchor ofsl::config::getBoolean
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEY_NOT_FOUND,TYPE_MISMATCH
   */
  abstract getBoolean(config: ConfigRef, path: string): boolean;

  /** 按点路径读取严格 JSON 数值。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_number
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_config_number_get
   * @ofsl.public_method getNumber
   * @ofsl.generated_core_anchor ofsl::config::getNumber
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEY_NOT_FOUND,TYPE_MISMATCH
   */
  abstract getNumber(config: ConfigRef, path: string): float64;

  /** 按显式 RFC 6901 指针读取首个来源中的值。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_pointer
   * @ofsl.public_verb find
   * @ofsl.c_symbol ofsn_config_pointer_find
   * @ofsl.public_method findPointer
   * @ofsl.generated_core_anchor ofsl::config::findPointer
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract findPointer(config: ConfigRef, pointer: string): ConfigLookup;

  /** 按显式 RFC 6901 指针读取任意 JSON 值。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_pointer
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_config_pointer_get
   * @ofsl.public_method getPointer
   * @ofsl.generated_core_anchor ofsl::config::getPointer
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEY_NOT_FOUND
   */
  abstract getPointer(config: ConfigRef, pointer: string): JsonValue;

  /** 按优先级解析分层配置来源并原子热切换快照（并发读线程安全）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_layered_sources
   * @ofsl.public_verb set
   * @ofsl.c_symbol ofsn_config_layered_sources_set
   * @ofsl.public_method replaceLayered
   * @ofsl.generated_core_anchor ofsl::config::replaceLayered
   * @ofsl.async true
   * @ofsl.capture_entry_time true
   * @ofsl.canonical_input_max_bytes 8388608
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract replaceLayered(config: ConfigRef, sources: ConfigLayeredSource[]): void;

  /** 按 RFC 6901 指针溯源当前配置值来自哪个分层来源与优先级。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config_value_source
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_config_value_source_get
   * @ofsl.public_method getValueSource
   * @ofsl.generated_core_anchor ofsl::config::getValueSource
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract getValueSource(config: ConfigRef, pointer: string): ConfigValueOrigin;

  /** 释放本单元资源，不触及文件来源或外部 owner。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner config.Config
   * @ofsl.public_subject config
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_config_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::config::dispose
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(config: ConfigRef): void;
}

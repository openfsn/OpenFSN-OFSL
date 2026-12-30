// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
/**
 * TOML v1.0 与严格 INI 解析、序列化与校验纯值契约单元（六端全支持）。
 * @ofsl.file.module ofsl.format_toml_ini
 * @ofsl.file.idlModule format_toml_ini
 * @ofsl.file.generated_core_anchor_namespace ofsl::format_toml_ini
 * @ofsl.file.version 2.2.0
 * @ofsl.error TOML_SYNTAX_ERROR 1
 * @ofsl.error TOML_DUPLICATE_KEY 2
 * @ofsl.error TOML_DEPTH_EXCEEDED 3
 * @ofsl.error TOML_LIMIT_EXCEEDED 4
 * @ofsl.error INI_SYNTAX_ERROR 5
 * @ofsl.error INI_DUPLICATE_KEY 6
 * @ofsl.error INI_CONTROL_CHAR_FORBIDDEN 7
 */

/**
 * TOML v1.0 解析与校验安全预算选项。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_toml_ini.TomlParseOptions
 */
export interface TomlParseOptions {
  maxDepth: uint32 | null;
  maxKeys: uint32 | null;
  maxBytes: uint64 | null;
}

/**
 * 严格 INI 解析与校验选项。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_toml_ini.IniParseOptions
 */
export interface IniParseOptions {
  allowGlobalKeys: boolean;
  maxSections: uint32 | null;
  maxKeys: uint32 | null;
  maxBytes: uint64 | null;
}

/**
 * TOML/INI 语法与安全校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_toml_ini.ConfigFormatValidationResult
 */
export interface ConfigFormatValidationResult {
  valid: boolean;
  keyCount: uint32;
  errorCode: string | null;
  errorMessage: string | null;
  errorLine: uint32 | null;
}

/**
 * 纯值 TOML v1.0 与严格 INI 编解码及校验服务（六端全支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class FormatTomlIni {
  /**
   * 解析 TOML v1.0 文档并产出规范 UTF-8 JSON；拒绝重复键、非法控制符及超过 64 层嵌套。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_toml_ini.TomlIni
   * @ofsl.public_subject format_toml
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_format_toml_parse
   * @ofsl.public_method parseToml
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws TOML_SYNTAX_ERROR,TOML_DUPLICATE_KEY,TOML_DEPTH_EXCEEDED,TOML_LIMIT_EXCEEDED
   */
  abstract parseToml(input: string, options: TomlParseOptions | null): string;

  /**
   * 将规范 UTF-8 JSON 对象序列化为确定性 TOML v1.0 文档文本。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_toml_ini.TomlIni
   * @ofsl.public_subject format_toml
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_format_toml_format
   * @ofsl.public_method stringifyToml
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws TOML_SYNTAX_ERROR,TOML_DEPTH_EXCEEDED,TOML_LIMIT_EXCEEDED
   */
  abstract stringifyToml(documentJson: string): string;

  /**
   * 校验 TOML v1.0 文本的语法、键唯一性与深度预算。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_toml_ini.TomlIni
   * @ofsl.public_subject format_toml
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_format_toml_validate
   * @ofsl.public_method validateToml
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract validateToml(input: string, options: TomlParseOptions | null): ConfigFormatValidationResult;

  /**
   * 按严格 section 与 key=value 语法解析 INI 文本并产出规范 UTF-8 JSON；拒绝重复键与控制符注入。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_toml_ini.TomlIni
   * @ofsl.public_subject format_ini
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_format_ini_parse
   * @ofsl.public_method parseIni
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INI_SYNTAX_ERROR,INI_DUPLICATE_KEY,INI_CONTROL_CHAR_FORBIDDEN,TOML_LIMIT_EXCEEDED
   */
  abstract parseIni(input: string, options: IniParseOptions | null): string;

  /**
   * 将规范 UTF-8 JSON 分节键值对象序列化为严格 INI 文本。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_toml_ini.TomlIni
   * @ofsl.public_subject format_ini
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_format_ini_format
   * @ofsl.public_method stringifyIni
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INI_SYNTAX_ERROR,INI_CONTROL_CHAR_FORBIDDEN,TOML_LIMIT_EXCEEDED
   */
  abstract stringifyIni(documentJson: string): string;

  /**
   * 校验严格 INI 文本的语法、重复键、控制符禁令与规模预算。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_toml_ini.TomlIni
   * @ofsl.public_subject format_ini
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_format_ini_validate
   * @ofsl.public_method validateIni
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract validateIni(input: string, options: IniParseOptions | null): ConfigFormatValidationResult;
}

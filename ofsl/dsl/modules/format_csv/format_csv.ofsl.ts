// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
/**
 * RFC 4180 CSV 解析、格式化、校验与公式防注入纯值契约单元（六端全支持）。
 * @ofsl.file.module ofsl.format_csv
 * @ofsl.file.idlModule format_csv
 * @ofsl.file.generated_core_anchor_namespace ofsl::format_csv
 * @ofsl.file.version 2.2.0
 * @ofsl.error CSV_SYNTAX_ERROR 1
 * @ofsl.error CSV_LIMIT_EXCEEDED 2
 * @ofsl.error CSV_INVALID_UTF8 3
 * @ofsl.error CSV_INVALID_OPTIONS 4
 */

/**
 * CSV 解析与校验选项（含字段/行列硬预算约束）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_csv.CsvParseOptions
 */
export interface CsvParseOptions {
  delimiter: string | null;
  quote: string | null;
  hasHeader: boolean;
  strictCrlf: boolean;
  maxRows: uint32 | null;
  maxColumns: uint32 | null;
  maxFieldBytes: uint32 | null;
}

/**
 * CSV 序列化选项（escapeFormula 默认防止电子表格公式注入）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_csv.CsvStringifyOptions
 */
export interface CsvStringifyOptions {
  delimiter: string | null;
  quote: string | null;
  escapeFormula: boolean;
  lineEnding: string | null;
}

/**
 * CSV 解析结果（规范 UTF-8 JSON 行列结构与表头摘要）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_csv.CsvParseResult
 */
export interface CsvParseResult {
  headers: string[];
  rowsJson: string;
  rowCount: uint32;
  columnCount: uint32;
}

/**
 * CSV 结构与安全校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_csv.CsvValidationResult
 */
export interface CsvValidationResult {
  valid: boolean;
  rowCount: uint32;
  columnCount: uint32;
  errorCode: string | null;
  errorMessage: string | null;
  errorRow: uint32 | null;
  errorColumn: uint32 | null;
}

/**
 * 纯值 CSV 编解码、校验与单元格公式防注入服务（六端全支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class FormatCsv {
  /**
   * 按 RFC 4180 规则解析 CSV 文本并输出规范 JSON 行列结构，执行行列与单字段字节上限防护。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_csv.Csv
   * @ofsl.public_subject format_csv
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_format_csv_parse
   * @ofsl.public_method parse
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CSV_SYNTAX_ERROR,CSV_LIMIT_EXCEEDED,CSV_INVALID_UTF8,CSV_INVALID_OPTIONS
   */
  abstract parse(input: string, options: CsvParseOptions | null): CsvParseResult;

  /**
   * 将规范 JSON 二维行数组或对象数组序列化为 CSV 文本，默认对以 =+-@\t\r 开头的单元格执行公式防注入。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_csv.Csv
   * @ofsl.public_subject format_csv
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_format_csv_format
   * @ofsl.public_method stringify
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CSV_SYNTAX_ERROR,CSV_LIMIT_EXCEEDED,CSV_INVALID_OPTIONS
   */
  abstract stringify(rowsJson: string, options: CsvStringifyOptions | null): string;

  /**
   * 校验 CSV 文本是否存在畸形引号、非法 UTF-8/孤立代理项或超出行列与字段预算。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_csv.Csv
   * @ofsl.public_subject format_csv
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_format_csv_validate
   * @ofsl.public_method validate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CSV_INVALID_OPTIONS
   */
  abstract validate(input: string, options: CsvParseOptions | null): CsvValidationResult;

  /**
   * 对单个 CSV 单元格值执行电子表格公式防注入转义（针对 =、+、-、@、\t、\r 前缀）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_csv.Csv
   * @ofsl.public_subject format_csv_formula
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_format_csv_formula_normalize
   * @ofsl.public_method escapeFormula
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract escapeFormula(cell: string): string;
}

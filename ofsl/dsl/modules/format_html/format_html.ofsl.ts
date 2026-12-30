// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
/**
 * 基于严格词法白名单与 Layer 0 共享净化器的 HTML 净化、纯文本提取与安全校验契约单元（六端全支持）。
 * @ofsl.file.module ofsl.format_html
 * @ofsl.file.idlModule format_html
 * @ofsl.file.generated_core_anchor_namespace ofsl::format_html
 * @ofsl.file.version 2.2.0
 * @ofsl.error HTML_DEPTH_EXCEEDED 1
 * @ofsl.error HTML_NODE_LIMIT_EXCEEDED 2
 * @ofsl.error HTML_INPUT_LIMIT_EXCEEDED 3
 * @ofsl.error HTML_UNSAFE_CONTENT 4
 * @ofsl.error HTML_INVALID_OPTIONS 5
 */

/**
 * HTML 白名单净化选项（一律禁 script/iframe/object/svg/math/on* 事件与危险 URI/CSS）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_html.HtmlSanitizeOptions
 */
export interface HtmlSanitizeOptions {
  allowLinks: boolean;
  allowImages: boolean;
  allowTables: boolean;
  allowFormatting: boolean;
  maxDepth: uint32 | null;
  maxNodes: uint32 | null;
  maxOutputBytes: uint64 | null;
}

/**
 * HTML 白名单净化结果及剥离统计。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_html.HtmlSanitizeResult
 */
export interface HtmlSanitizeResult {
  html: string;
  removedTagCount: uint32;
  removedAttributeCount: uint32;
  nodeCount: uint32;
  maxDepthObserved: uint32;
}

/**
 * HTML 安全性与预算校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_html.HtmlValidationResult
 */
export interface HtmlValidationResult {
  safe: boolean;
  nodeCount: uint32;
  maxDepthObserved: uint32;
  violations: string[];
}

/**
 * 纯值 HTML 防 XSS/mXSS 净化、纯文本提取与安全检查服务（六端全支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class FormatHtml {
  /**
   * 按严格词法白名单净化不可信 HTML，消除 script/iframe/svg/math、事件属性、危险协议与 mXSS 重解析歧义。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_html.Html
   * @ofsl.public_subject format_html
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_format_html_normalize
   * @ofsl.public_method sanitize
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws HTML_DEPTH_EXCEEDED,HTML_NODE_LIMIT_EXCEEDED,HTML_INPUT_LIMIT_EXCEEDED,HTML_INVALID_OPTIONS
   */
  abstract sanitize(input: string, options: HtmlSanitizeOptions | null): HtmlSanitizeResult;

  /**
   * 安全剥离全部 HTML 标签、脚本、样式与注释并解码基础实体，提取纯文本内容。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_html.Html
   * @ofsl.public_subject format_html_text
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_format_html_text_decode
   * @ofsl.public_method extractText
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws HTML_DEPTH_EXCEEDED,HTML_NODE_LIMIT_EXCEEDED,HTML_INPUT_LIMIT_EXCEEDED
   */
  abstract extractText(input: string, maxOutputBytes: uint64 | null): string;

  /**
   * 检测 HTML 片段是否包含危险标签、事件属性、危险协议或超出深度/节点限额。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_html.Html
   * @ofsl.public_subject format_html
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_format_html_validate
   * @ofsl.public_method validate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws HTML_INVALID_OPTIONS
   */
  abstract validate(input: string, options: HtmlSanitizeOptions | null): HtmlValidationResult;
}

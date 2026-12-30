// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
/**
 * 零 DTD / 零 XXE / 零 XInclude 严格 XML 解析、序列化、校验与路径查询纯值契约单元（六端全支持）。
 * @ofsl.file.module ofsl.format_xml
 * @ofsl.file.idlModule format_xml
 * @ofsl.file.generated_core_anchor_namespace ofsl::format_xml
 * @ofsl.file.version 2.2.0
 * @ofsl.error XML_DTD_FORBIDDEN 1
 * @ofsl.error XML_DEPTH_EXCEEDED 2
 * @ofsl.error XML_NODE_LIMIT_EXCEEDED 3
 * @ofsl.error XML_SYNTAX_ERROR 4
 * @ofsl.error XML_INVALID_OPTIONS 5
 */

/**
 * XML 解析与安全预算选项（默认深度上限 64、节点上限 100000，永久禁止 DTD/ENTITY）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_xml.XmlParseOptions
 */
export interface XmlParseOptions {
  maxDepth: uint32 | null;
  maxNodes: uint32 | null;
  maxBytes: uint64 | null;
  preserveWhitespace: boolean;
}

/**
 * XML 序列化选项。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_xml.XmlStringifyOptions
 */
export interface XmlStringifyOptions {
  indent: uint32 | null;
  xmlDeclaration: boolean;
}

/**
 * XML 结构与安全校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_xml.XmlValidationResult
 */
export interface XmlValidationResult {
  valid: boolean;
  nodeCount: uint32;
  maxDepthObserved: uint32;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * 零 DTD/XXE 纯值 XML 编解码、校验与简单元素路径查询服务（六端全支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class FormatXml {
  /**
   * 严格解析 XML 文档并输出规范 UTF-8 JSON DOM；遇 DOCTYPE/ENTITY 立即返回 XML_DTD_FORBIDDEN。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_xml.Xml
   * @ofsl.public_subject format_xml
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_format_xml_parse
   * @ofsl.public_method parse
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws XML_DTD_FORBIDDEN,XML_DEPTH_EXCEEDED,XML_NODE_LIMIT_EXCEEDED,XML_SYNTAX_ERROR,XML_INVALID_OPTIONS
   */
  abstract parse(input: string, options: XmlParseOptions | null): string;

  /**
   * 将规范 JSON XML DOM 序列化为安全转义的 XML 文本。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_xml.Xml
   * @ofsl.public_subject format_xml
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_format_xml_format
   * @ofsl.public_method stringify
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws XML_DEPTH_EXCEEDED,XML_NODE_LIMIT_EXCEEDED,XML_SYNTAX_ERROR,XML_INVALID_OPTIONS
   */
  abstract stringify(documentJson: string, options: XmlStringifyOptions | null): string;

  /**
   * 校验 XML 文本的语法合法性、DTD/ENTITY 禁令及深度与节点硬上限。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_xml.Xml
   * @ofsl.public_subject format_xml
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_format_xml_validate
   * @ofsl.public_method validate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws XML_INVALID_OPTIONS
   */
  abstract validate(input: string, options: XmlParseOptions | null): XmlValidationResult;

  /**
   * 按简单斜杠元素路径（如 root/items/item）提取匹配节点的纯文本内容列表。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_xml.Xml
   * @ofsl.public_subject format_xml_text
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_format_xml_text_query
   * @ofsl.public_method queryText
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws XML_DTD_FORBIDDEN,XML_DEPTH_EXCEEDED,XML_NODE_LIMIT_EXCEEDED,XML_SYNTAX_ERROR,XML_INVALID_OPTIONS
   */
  abstract queryText(input: string, elementPath: string, options: XmlParseOptions | null): string[];
}

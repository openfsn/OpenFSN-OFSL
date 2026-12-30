// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
/**
 * MessagePack 确定性编解码与安全校验纯值契约单元（六端全支持）。
 * @ofsl.file.module ofsl.format_msgpack
 * @ofsl.file.idlModule format_msgpack
 * @ofsl.file.generated_core_anchor_namespace ofsl::format_msgpack
 * @ofsl.file.version 2.2.0
 * @ofsl.error MSGPACK_SYNTAX_ERROR 1
 * @ofsl.error MSGPACK_TRUNCATED 2
 * @ofsl.error MSGPACK_DEPTH_EXCEEDED 3
 * @ofsl.error MSGPACK_NODE_LIMIT_EXCEEDED 4
 * @ofsl.error MSGPACK_SIZE_LIMIT_EXCEEDED 5
 */

/**
 * MessagePack 解码安全预算选项（默认深度 <= 64、节点 <= 100000，强制 len <= remaining 预检）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_msgpack.MsgpackDecodeOptions
 */
export interface MsgpackDecodeOptions {
  maxDepth: uint32 | null;
  maxNodes: uint32 | null;
  maxBytes: uint64 | null;
}

/**
 * MessagePack 结构与边界校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_msgpack.MsgpackValidationResult
 */
export interface MsgpackValidationResult {
  valid: boolean;
  nodeCount: uint32;
  maxDepthObserved: uint32;
  consumedBytes: uint64;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * 纯值 MessagePack 编解码与校验服务（六端全支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class FormatMsgpack {
  /**
   * 将 MessagePack 字节安全解码为规范 UTF-8 JSON；强制剩余字节预检与深度/节点硬上限。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_msgpack.Msgpack
   * @ofsl.public_subject format_msgpack
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_format_msgpack_decode
   * @ofsl.public_method decode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws MSGPACK_SYNTAX_ERROR,MSGPACK_TRUNCATED,MSGPACK_DEPTH_EXCEEDED,MSGPACK_NODE_LIMIT_EXCEEDED,MSGPACK_SIZE_LIMIT_EXCEEDED
   */
  abstract decode(input: Uint8Array, options: MsgpackDecodeOptions | null): string;

  /**
   * 将规范 UTF-8 JSON 确定性编码为 MessagePack 字节流。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_msgpack.Msgpack
   * @ofsl.public_subject format_msgpack
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_format_msgpack_encode
   * @ofsl.public_method encode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws MSGPACK_SYNTAX_ERROR,MSGPACK_DEPTH_EXCEEDED,MSGPACK_NODE_LIMIT_EXCEEDED,MSGPACK_SIZE_LIMIT_EXCEEDED
   */
  abstract encode(jsonInput: string): Uint8Array;

  /**
   * 校验 MessagePack 字节流的格式合法性、截断完整性与安全预算。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_msgpack.Msgpack
   * @ofsl.public_subject format_msgpack
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_format_msgpack_validate
   * @ofsl.public_method validate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract validate(input: Uint8Array, options: MsgpackDecodeOptions | null): MsgpackValidationResult;
}

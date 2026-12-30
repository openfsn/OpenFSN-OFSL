// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
/**
 * RFC 8949 CBOR 确定性编解码、安全校验与硬件证明 CBOR/COSE 信封提取契约单元（六端全支持）。
 * @ofsl.file.module ofsl.format_cbor
 * @ofsl.file.idlModule format_cbor
 * @ofsl.file.generated_core_anchor_namespace ofsl::format_cbor
 * @ofsl.file.version 2.2.0
 * @ofsl.error CBOR_SYNTAX_ERROR 1
 * @ofsl.error CBOR_TRUNCATED 2
 * @ofsl.error CBOR_DEPTH_EXCEEDED 3
 * @ofsl.error CBOR_NODE_LIMIT_EXCEEDED 4
 * @ofsl.error CBOR_SIZE_LIMIT_EXCEEDED 5
 * @ofsl.error CBOR_INVALID_ENVELOPE 6
 */

/**
 * CBOR 解码安全预算选项（默认深度 <= 64、节点 <= 100000、字节 <= 16 MiB，强制 len <= remaining 预检）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_cbor.CborDecodeOptions
 */
export interface CborDecodeOptions {
  maxDepth: uint32 | null;
  maxNodes: uint32 | null;
  maxBytes: uint64 | null;
  allowIndefiniteLength: boolean;
}

/**
 * CBOR 结构与边界校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_cbor.CborValidationResult
 */
export interface CborValidationResult {
  valid: boolean;
  nodeCount: uint32;
  maxDepthObserved: uint32;
  consumedBytes: uint64;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * 从不可信 CBOR/COSE/WebAuthn/AppAttest 证明对象提取的纯值证明信封（跨单元按值传给 device_identity）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner format_cbor.CborAttestationEnvelope
 */
export interface CborAttestationEnvelope {
  format: string;
  fmt: string;
  authDataHex: string;
  attStmtJson: string;
  x5cDerBase64List: string[];
  signatureHex: string | null;
  alg: int32 | null;
  credentialPublicKeyHex: string | null;
}

/**
 * 纯值 RFC 8949 CBOR 编解码、校验与证明信封提取服务（六端全支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class FormatCbor {
  /**
   * 将 RFC 8949 CBOR 字节安全解码为规范 UTF-8 JSON；强制剩余字节预检与深度/节点/体积硬上限。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_cbor.Cbor
   * @ofsl.public_subject format_cbor
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_format_cbor_decode
   * @ofsl.public_method decode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CBOR_SYNTAX_ERROR,CBOR_TRUNCATED,CBOR_DEPTH_EXCEEDED,CBOR_NODE_LIMIT_EXCEEDED,CBOR_SIZE_LIMIT_EXCEEDED
   */
  abstract decode(input: Uint8Array, options: CborDecodeOptions | null): string;

  /**
   * 将规范 UTF-8 JSON 确定性编码为 RFC 8949 CBOR 字节流。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_cbor.Cbor
   * @ofsl.public_subject format_cbor
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_format_cbor_encode
   * @ofsl.public_method encode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CBOR_SYNTAX_ERROR,CBOR_DEPTH_EXCEEDED,CBOR_NODE_LIMIT_EXCEEDED,CBOR_SIZE_LIMIT_EXCEEDED
   */
  abstract encode(jsonInput: string): Uint8Array;

  /**
   * 校验 CBOR 字节流的格式合法性、尾字节完整性与安全预算。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_cbor.Cbor
   * @ofsl.public_subject format_cbor
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_format_cbor_validate
   * @ofsl.public_method validate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract validate(input: Uint8Array, options: CborDecodeOptions | null): CborValidationResult;

  /**
   * 在独立 format_cbor 二进制内解析不可信 CBOR/COSE/WebAuthn/AppAttest 证明对象并输出纯值信封。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner format_cbor.Cbor
   * @ofsl.public_subject format_cbor_attestation
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_format_cbor_attestation_decode
   * @ofsl.public_method extractAttestationEnvelope
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws CBOR_SYNTAX_ERROR,CBOR_TRUNCATED,CBOR_DEPTH_EXCEEDED,CBOR_NODE_LIMIT_EXCEEDED,CBOR_SIZE_LIMIT_EXCEEDED,CBOR_INVALID_ENVELOPE
   */
  abstract extractAttestationEnvelope(cborBytes: Uint8Array): CborAttestationEnvelope;
}

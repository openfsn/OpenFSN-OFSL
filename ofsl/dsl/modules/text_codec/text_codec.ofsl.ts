// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
/**
 * @ofsl.file.module ofsl.text_codec
 * @ofsl.file.idlModule text_codec
 * @ofsl.file.generated_core_anchor_namespace ofsl::text_codec
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_codec.Encoding
 */
export const enum Encoding {
  HEX_LOWERCASE = 1,
  HEX_UPPERCASE = 2,
  BASE64_STANDARD = 3,
  BASE64_URL = 4,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_codec.UTF8Options
 */
export const enum Utf8 {
  REJECT_NUL = 1,
}

/**
 * Unicode 规范化形式枚举，映射至 ofsl_libunicode。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_codec.UnicodeNormalizationForm
 */
export const enum UnicodeNormalizationForm {
  NFC = 1,
  NFD = 2,
  NFKC = 3,
  NFKD = 4,
}

/**
 * Unicode 大小写转换与折叠模式枚举。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_codec.CaseConversionMode
 */
export const enum CaseConversionMode {
  LOWER = 1,
  UPPER = 2,
  CASE_FOLD = 3,
}

/**
 * Unicode 码点分类属性枚举。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner text_codec.CodePointProperty
 */
export const enum CodePointProperty {
  WHITE_SPACE = 1,
  ID_START = 2,
  ID_CONTINUE = 3,
  CASED = 4,
  CASE_IGNORABLE = 5,
}

/**
 * 流式多字符集文本解码器句柄，由 Layer 0 ofsl_lexbor_encoding 支撑。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=textDecoderCreate destroy=textDecoderDestroy ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner text_codec.TextDecoderStream
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface TextDecoderStream {}

/**
 * 流式多字符集文本编码器句柄，支持有界背压与取消令牌（RFC-0054）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=encoderStreamCreate destroy=encoderStreamDestroy ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner text_codec.TextEncoderStream
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe false
 */
export interface TextEncoderStream {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class TextCodec {
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.UTF8
   * @ofsl.public_subject memory_utf8
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_memory_utf8_validate
   * @ofsl.public_method validate
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract utf8Validate(input: bytes, flags: uint32): void;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.UTF8
   * @ofsl.public_subject memory_utf8
   * @ofsl.public_verb is_ascii
   * @ofsl.c_symbol ofsn_memory_utf8_is_ascii
   * @ofsl.public_method isAscii
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract utf8IsAscii(input: bytes): boolean;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.UTF8
   * @ofsl.public_subject memory_utf8_code_point_count
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_memory_utf8_code_point_count_get
   * @ofsl.public_method codePointCount
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract utf8GetCodePointCount(input: bytes): uint64;

/** @ofsl.out packed

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner text_codec.UTF8
 * @ofsl.public_subject memory_utf8
 * @ofsl.public_verb decode
 * @ofsl.c_symbol ofsn_memory_utf8_decode
 * @ofsl.public_method decodeNext
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract utf8DecodeNext(input: bytes, offset: uint64, packed: uint64): void;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.UTF8
   * @ofsl.public_subject memory_utf8
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_memory_utf8_encode
   * @ofsl.public_method encodeCodePoint
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract utf8EncodeCodePoint(codePoint: uint32): bytes;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.UTF8
   * @ofsl.public_subject memory_utf8
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_memory_utf8_compare
   * @ofsl.public_method compare
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract utf8Compare(left: bytes, right: bytes): int32;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.EncodingCodec
   * @ofsl.public_subject memory_encoding
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_memory_encoding_encode
   * @ofsl.public_method encode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract encodingEncode(encoding: Encoding, input: bytes): bytes;
/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.EncodingCodec
   * @ofsl.public_subject memory_encoding
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_memory_encoding_decode
   * @ofsl.public_method decode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract encodingDecode(encoding: Encoding, input: bytes): bytes;

  /**
   * 执行 UTF-8 字符串 Unicode 规范化（NFC / NFD / NFKC / NFKD），由 ofsl_libunicode 支撑。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject string_unicode
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_string_unicode_normalize
   * @ofsl.public_method normalize
   * @ofsl.generated_core_anchor ofsl::text_codec::stringNormalize
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract stringNormalize(text: string, form: UnicodeNormalizationForm): string;

  /**
   * 执行 UTF-8 字符串 Unicode 大小写转换或大小写折叠。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject string_case
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_string_case_convert
   * @ofsl.public_method convertCase
   * @ofsl.generated_core_anchor ofsl::text_codec::stringConvertCase
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract stringConvertCase(text: string, mode: CaseConversionMode): string;

  /**
   * 按 Unicode 空白定义去除 UTF-8 字符串首尾空白字符。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject string_whitespace
   * @ofsl.public_verb trim
   * @ofsl.c_symbol ofsn_string_whitespace_trim
   * @ofsl.public_method trim
   * @ofsl.generated_core_anchor ofsl::text_codec::stringTrim
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract stringTrim(text: string): string;

  /**
   * 基于 Unicode 大小写折叠判断两个 UTF-8 字符串是否等价。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject string_case_insensitive
   * @ofsl.public_verb equal
   * @ofsl.c_symbol ofsn_string_case_insensitive_equal
   * @ofsl.public_method equalsIgnoreCase
   * @ofsl.generated_core_anchor ofsl::text_codec::stringEqualsIgnoreCase
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract stringEqualsIgnoreCase(left: string, right: string): boolean;

  /**
   * 基于 Unicode 大小写折叠按码点字典序比较两个 UTF-8 字符串（返回 -1、0、1）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject string_case_insensitive
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_string_case_insensitive_compare
   * @ofsl.public_method compareIgnoreCase
   * @ofsl.generated_core_anchor ofsl::text_codec::stringCompareIgnoreCase
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract stringCompareIgnoreCase(left: string, right: string): int32;

  /**
   * 查询单个 Unicode 标量码点是否具备指定分类属性。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject unicode_code_point_property
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_unicode_code_point_property_query
   * @ofsl.public_method hasCodePointProperty
   * @ofsl.generated_core_anchor ofsl::text_codec::utf8HasCodePointProperty
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract utf8HasCodePointProperty(codePoint: uint32, property: CodePointProperty): boolean;

  /**
   * 将合法 UTF-8 字符串解码为 Unicode 码点数组。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject string_code_points
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_string_code_points_decode
   * @ofsl.public_method toCodePoints
   * @ofsl.generated_core_anchor ofsl::text_codec::stringToCodePoints
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract stringToCodePoints(text: string): uint32[];

  /**
   * 将 Unicode 标量码点数组编码为 UTF-8 字符串（非法码点返回错误）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.StringOps
   * @ofsl.public_subject string_code_points
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_string_code_points_encode
   * @ofsl.public_method fromCodePoints
   * @ofsl.generated_core_anchor ofsl::text_codec::stringFromCodePoints
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract stringFromCodePoints(codePoints: uint32[]): string;

  /**
   * 按 WHATWG Encoding 标签一次性将多字符集字节解码为 UTF-8 文本（单块上限 4 MiB）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextCodec
   * @ofsl.public_subject memory_text_codec
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_memory_text_codec_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::text_codec::textCodecDecode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textCodecDecode(label: string, input: bytes, fatal: boolean, ignoreBom: boolean): string;

  /**
   * 按 WHATWG Encoding 标签一次性将 UTF-8 文本编码为目标字符集字节（单块上限 4 MiB）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextCodec
   * @ofsl.public_subject memory_text_codec
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_memory_text_codec_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::text_codec::textCodecEncode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textCodecEncode(label: string, text: string, fatal: boolean): bytes;

  /**
   * 解析 WHATWG 编码标签别名并返回规范编码名。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextCodec
   * @ofsl.public_subject memory_text_codec_label
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_memory_text_codec_label_resolve
   * @ofsl.public_method resolveLabel
   * @ofsl.generated_core_anchor ofsl::text_codec::textCodecResolveLabel
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textCodecResolveLabel(label: string): string;

  /**
   * 列出当前 TextCodec 支持的全部规范编码名（升序）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextCodec
   * @ofsl.public_subject memory_text_codec_label
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_memory_text_codec_label_list
   * @ofsl.public_method supportedLabels
   * @ofsl.generated_core_anchor ofsl::text_codec::textCodecListLabels
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textCodecListLabels(): string[];

  /**
   * 创建流式多字符集文本解码器句柄。
   *
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextDecoderStream
   * @ofsl.public_subject memory_text_decoder_stream
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_memory_text_decoder_stream_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::text_codec::textDecoderCreate
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textDecoderCreate(label: string, fatal: boolean, ignoreBom: boolean): TextDecoderStream;

  /**
   * 释放流式多字符集文本解码器句柄。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextDecoderStream
   * @ofsl.public_subject memory_text_decoder_stream
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_memory_text_decoder_stream_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::text_codec::textDecoderDestroy
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textDecoderDestroy(decoder: TextDecoderStream): void;

  /**
   * 向流式解码器喂入单个分块（单块上限 4 MiB）并返回已解出的 UTF-8 片段。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextDecoderStream
   * @ofsl.public_subject memory_text_decoder_stream
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_memory_text_decoder_stream_decode
   * @ofsl.public_method decodeChunk
   * @ofsl.generated_core_anchor ofsl::text_codec::textDecoderDecodeChunk
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textDecoderDecodeChunk(decoder: TextDecoderStream, chunk: bytes): string;

  /**
   * 冲刷流式解码器尾部未完结字节序列并返回最终 UTF-8 片段。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextDecoderStream
   * @ofsl.public_subject memory_text_decoder_stream
   * @ofsl.public_verb flush
   * @ofsl.c_symbol ofsn_memory_text_decoder_stream_flush
   * @ofsl.public_method finish
   * @ofsl.generated_core_anchor ofsl::text_codec::textDecoderFlush
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract textDecoderFlush(decoder: TextDecoderStream): string;

  /**
   * 清理本实例持有的全部 TextDecoderStream 资源（实例 teardown 内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner text_codec.TextDecoderStream
   * @ofsl.public_subject text_codec_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_text_codec_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::text_codec::ownerCleanup
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;

  /**
   * 按 RFC 4648 将原始字节编码为 Base32 或 Base32Hex 字符串（可选 '=' 填充）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.Base32
   * @ofsl.public_subject text_base32
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_text_base32_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::text_codec::base32Encode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract base32Encode(input: Uint8Array, useHexAlphabet: boolean, pad: boolean): string;

  /**
   * 按 RFC 4648 解码 Base32 或 Base32Hex 字符串为原始字节。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.Base32
   * @ofsl.public_subject text_base32
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_text_base32_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::text_codec::base32Decode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract base32Decode(encoded: string, useHexAlphabet: boolean): Uint8Array;

  /**
   * 按 RFC 3986 执行 UTF-8 百分号编码（componentMode 为 true 时额外转义保留分隔符）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.PercentCodec
   * @ofsl.public_subject text_percent
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_text_percent_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::text_codec::percentEncode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract percentEncode(input: string, componentMode: boolean): string;

  /**
   * 按 RFC 3986 解码百分号编码字符串并校验解码结果为合法 UTF-8。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.PercentCodec
   * @ofsl.public_subject text_percent
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_text_percent_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::text_codec::percentDecode
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract percentDecode(encoded: string): string;

  /**
   * 创建带背压缓冲上限与可选取消令牌绑定的流式文本解码器句柄（RFC-0054）。
   *
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextDecoderStream
   * @ofsl.public_subject memory_text_decoder_stream_bounded
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_memory_text_decoder_stream_bounded_create
   * @ofsl.public_method createBounded
   * @ofsl.generated_core_anchor ofsl::text_codec::decoderStreamCreateBounded
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract decoderStreamCreateBounded(
    label: string,
    fatal: boolean,
    ignoreBom: boolean,
    maxBufferedBytes: uint64,
    cancelId: uint64 | null,
  ): TextDecoderStream;

  /**
   * 创建带背压缓冲上限与可选取消令牌绑定的流式多字符集文本编码器句柄（RFC-0054）。
   *
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextEncoderStream
   * @ofsl.public_subject memory_text_encoder_stream
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_memory_text_encoder_stream_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::text_codec::encoderStreamCreate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract encoderStreamCreate(
    label: string,
    fatal: boolean,
    maxBufferedBytes: uint64,
    cancelId: uint64 | null,
  ): TextEncoderStream;

  /**
   * 向流式文本编码器喂入一段 UTF-8 文本分块并返回编码后的目标字符集字节。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextEncoderStream
   * @ofsl.public_subject memory_text_encoder_stream
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_memory_text_encoder_stream_encode
   * @ofsl.public_method encodeChunk
   * @ofsl.generated_core_anchor ofsl::text_codec::encoderStreamEncodeChunk
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract encoderStreamEncodeChunk(encoder: TextEncoderStream, textChunk: string): bytes;

  /**
   * 冲刷流式文本编码器尾部状态并返回剩余编码字节。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextEncoderStream
   * @ofsl.public_subject memory_text_encoder_stream
   * @ofsl.public_verb flush
   * @ofsl.c_symbol ofsn_memory_text_encoder_stream_flush
   * @ofsl.public_method finish
   * @ofsl.generated_core_anchor ofsl::text_codec::encoderStreamFlush
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract encoderStreamFlush(encoder: TextEncoderStream): bytes;

  /**
   * 释放流式文本编码器句柄及其关联缓冲资源（幂等）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner text_codec.TextEncoderStream
   * @ofsl.public_subject memory_text_encoder_stream
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_memory_text_encoder_stream_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::text_codec::encoderStreamDestroy
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe false
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract encoderStreamDestroy(encoder: TextEncoderStream): void;
}

// @aiep ofsl-compression-plan-0001-v2-12-zlib-module#feature/compression-contract-and-registry
/**
 * @ofsl.file.module ofsl.compression
 * @ofsl.file.idlModule compression
 * @ofsl.file.generated_core_anchor_namespace ofsl::compression
 * @ofsl.file.version 2.0.0
 * @ofsl.error INVALID_DATA 1
 * @ofsl.error OUTPUT_LIMIT_EXCEEDED 2
 * @ofsl.error INVALID_STATE 3
 */

/**
 * zlib 压缩与解压流工作模式枚举，从 1 起编（VIR-004）。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner compression.ZlibMode
 */
export const enum ZlibMode {
  GZIP_COMPRESS = 1,
  GZIP_DECOMPRESS = 2,
  DEFLATE_COMPRESS = 3,
  DEFLATE_DECOMPRESS = 4,
  ZLIB_COMPRESS = 5,
  ZLIB_DECOMPRESS = 6,
}

/**
 * 有界流式 zlib 句柄（纯内存去 gz*，单次输出硬上限 16 MiB，支持 RFC-0015/0032 实例销毁与 O2 asyncDispose）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=zlibStreamCreate destroy=zlibStreamDestroy ownerCleanup=zlibOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner compression.ZlibStream
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface ZlibStream {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Compression {
  /**
   * 清理本实例持有的全部 ZlibStream 资源（RFC-0032 实例 teardown 专用内部入口）。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject compression_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_compression_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::compression::zlibOwnerCleanup
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibOwnerCleanup(): void;

  /**
   * 使用 gzip 格式一次性压缩输入字节，level 为 -1（默认）或 0..9。
   *
   * @ofsl.throws INVALID_DATA,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.Gzip
   * @ofsl.public_subject compression_gzip
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_compression_gzip_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::compression::gzipEncode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract gzipEncode(input: Uint8Array, level: int32): Uint8Array;

  /**
   * 使用 gzip 格式一次性解压输入字节，受 16 MiB（16,777,216 字节）硬上限约束以防膨胀攻击。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.Gzip
   * @ofsl.public_subject compression_gzip
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_compression_gzip_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::compression::gzipDecode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract gzipDecode(input: Uint8Array, maxOutputBytes: uint64): Uint8Array;

  /**
   * 使用 raw deflate 格式一次性压缩输入字节，level 为 -1（默认）或 0..9。
   *
   * @ofsl.throws INVALID_DATA,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.Deflate
   * @ofsl.public_subject compression_deflate
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_compression_deflate_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::compression::deflateEncode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract deflateEncode(input: Uint8Array, level: int32): Uint8Array;

  /**
   * 使用 raw deflate 格式一次性解压输入字节，受 16 MiB（16,777,216 字节）硬上限约束以防膨胀攻击。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.Deflate
   * @ofsl.public_subject compression_deflate
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_compression_deflate_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::compression::deflateDecode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract deflateDecode(input: Uint8Array, maxOutputBytes: uint64): Uint8Array;

  /**
   * 创建有界流式 zlib 句柄（单次输出缓冲上限不超过 16 MiB）。
   *
   * @ofsl.resource_result independent
   * @ofsl.throws INVALID_STATE,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_zlib_stream_create
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamCreate
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamCreate(mode: ZlibMode, level: int32, maxOutputBytes: uint64): ZlibStream;

  /**
   * 向流式 zlib 句柄写入一段输入数据并推进编码/解码（输出超限返 OUTPUT_LIMIT_EXCEEDED）。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_zlib_stream_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamWrite
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamWrite(stream: ZlibStream, chunk: Uint8Array): void;

  /**
   * 对流式 zlib 句柄执行同步刷新（Z_SYNC_FLUSH），将待输出数据推入读缓冲区。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb flush
   * @ofsl.c_symbol ofsn_zlib_stream_flush
   * @ofsl.public_method flush
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamFlush
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamFlush(stream: ZlibStream): void;

  /**
   * 从流式 zlib 句柄读取最多 maxOutputBytes（不超过 16 MiB）的已产出输出字节。
   *
   * @ofsl.throws OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_zlib_stream_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamRead
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamRead(stream: ZlibStream, maxOutputBytes: uint64): Uint8Array;

  /**
   * 结束流式 zlib 输入（Z_FINISH）并产出尾部校验块；随后可通过 read 取回全部剩余输出。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb complete
   * @ofsl.c_symbol ofsn_zlib_stream_complete
   * @ofsl.public_method complete
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamComplete
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamComplete(stream: ZlibStream): void;

  /**
   * 重置流式 zlib 句柄状态与缓冲区，复用已分配的底层流上下文。
   *
   * @ofsl.throws INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb reset
   * @ofsl.c_symbol ofsn_zlib_stream_reset
   * @ofsl.public_method reset
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamReset
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamReset(stream: ZlibStream): void;

  /**
   * 释放流式 zlib 句柄及其关联内存资源（幂等，投影为 dispose 与 async [Symbol.asyncDispose]）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb destroy
   * @ofsl.c_symbol ofsn_zlib_stream_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamDestroy
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamDestroy(stream: ZlibStream): void;

  /**
   * 使用 RFC 1950 zlib 格式一次性压缩输入字节，level 为 -1（默认）或 0..9，可选不超过 32 KiB 的预置词典。
   *
   * @ofsl.throws INVALID_DATA,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.Zlib
   * @ofsl.public_subject compression_zlib
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_compression_zlib_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::compression::zlibEncode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibEncode(input: Uint8Array, level: int32, dictionary: Uint8Array | null): Uint8Array;

  /**
   * 使用 RFC 1950 zlib 格式一次性解压输入字节（受 16 MiB 硬上限约束），支持不超过 32 KiB 的预置词典。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.Zlib
   * @ofsl.public_subject compression_zlib
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_compression_zlib_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::compression::zlibDecode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibDecode(input: Uint8Array, maxOutputBytes: uint64, dictionary: Uint8Array | null): Uint8Array;

  /**
   * 创建带背压缓冲上限与可选取消令牌绑定的有界流式 zlib 句柄（RFC-0054）。
   *
   * @ofsl.resource_result independent
   * @ofsl.throws INVALID_STATE,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream_bounded
   * @ofsl.public_verb create
   * @ofsl.c_symbol ofsn_zlib_stream_bounded_create
   * @ofsl.public_method createBounded
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamCreateBounded
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamCreateBounded(
    mode: ZlibMode,
    level: int32,
    maxBufferedBytes: uint64,
    maxOutputBytes: uint64,
    cancelId: uint64 | null,
  ): ZlibStream;

  /**
   * 协作式取消流式 zlib 句柄的后续推进并记录取消令牌状态（幂等）。
   *
   * @ofsl.throws INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression.ZlibStream
   * @ofsl.public_subject zlib_stream
   * @ofsl.public_verb cancel
   * @ofsl.c_symbol ofsn_zlib_stream_cancel
   * @ofsl.public_method cancel
   * @ofsl.generated_core_anchor ofsl::compression::zlibStreamCancel
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zlibStreamCancel(stream: ZlibStream, cancelId: uint64 | null): void;
}

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
/**
 * @ofsl.file.module ofsl.compression_xz_bzip2
 * @ofsl.file.idlModule compression_xz_bzip2
 * @ofsl.file.generated_core_anchor_namespace ofsl::compression_xz_bzip2
 * @ofsl.file.version 2.0.0
 * @ofsl.error INVALID_DATA 1
 * @ofsl.error OUTPUT_LIMIT_EXCEEDED 2
 * @ofsl.error INVALID_STATE 3
 */

/**
 * 流式压缩算法枚举（BZIP2 / XZ / BROTLI / ZSTD）。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner compression_xz_bzip2.CodecStreamAlgorithm
 */
export const enum CodecStreamAlgorithm {
  BZIP2 = 1,
  XZ = 2,
  BROTLI = 3,
  ZSTD = 4,
}

/**
 * 流式压缩/解压工作模式枚举。
 *
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner compression_xz_bzip2.CodecStreamMode
 */
export const enum CodecStreamMode {
  COMPRESS = 1,
  DECOMPRESS = 2,
}

/**
 * 线性化有界多算法流式编解码句柄（RFC-0054 背压与取消协议）。
 *
 * @ofsl.kind resource
 * @ofsl.lifecycle create=codecStreamOpen destroy=codecStreamClose ownerCleanup=codecStreamOwnerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner compression_xz_bzip2.CodecStream
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface CodecStream {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CompressionXzBzip2 {
  /**
   * 使用 bzip2 格式一次性压缩输入字节，blockSize100k 为 1..9。
   *
   * @ofsl.throws INVALID_DATA,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Bzip2
   * @ofsl.public_subject compression_bzip2
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_compression_bzip2_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::bzip2Encode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bzip2Encode(input: Uint8Array, blockSize100k: int32): Uint8Array;

  /**
   * 使用 bzip2 格式一次性解压输入字节，受 16 MiB（16,777,216 字节）硬上限约束以防膨胀攻击。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Bzip2
   * @ofsl.public_subject compression_bzip2
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_compression_bzip2_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::bzip2Decode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bzip2Decode(input: Uint8Array, maxOutputBytes: uint64): Uint8Array;

  /**
   * 使用 xz（liblzma 0BSD）格式一次性压缩输入字节，preset 为 0..9（可含 LZMA_PRESET_EXTREME 标志）。
   *
   * @ofsl.throws INVALID_DATA,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Xz
   * @ofsl.public_subject compression_xz
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_compression_xz_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::xzEncode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract xzEncode(input: Uint8Array, preset: uint32): Uint8Array;

  /**
   * 使用 xz（liblzma 0BSD）格式一次性解压输入字节，受 16 MiB 输出上限与 64 MiB 解压内存硬顶（0 表示默认 32 MiB）约束。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Xz
   * @ofsl.public_subject compression_xz
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_compression_xz_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::xzDecode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract xzDecode(input: Uint8Array, maxOutputBytes: uint64, memLimitBytes: uint64): Uint8Array;

  /**
   * 使用 Brotli 格式一次性压缩输入字节，quality 为 0..11，lgwin 为 10..24。
   *
   * @ofsl.throws INVALID_DATA,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Brotli
   * @ofsl.public_subject compression_brotli
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_compression_brotli_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::brotliEncode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract brotliEncode(input: Uint8Array, quality: int32, lgwin: int32): Uint8Array;

  /**
   * 使用 Brotli 格式一次性解压输入字节，流式有界输出受 16 MiB（16,777,216 字节）硬上限约束以防膨胀攻击。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Brotli
   * @ofsl.public_subject compression_brotli
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_compression_brotli_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::brotliDecode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract brotliDecode(input: Uint8Array, maxOutputBytes: uint64): Uint8Array;

  /**
   * 使用 Zstandard 格式一次性压缩输入字节，level 为 1..19，可选预置词典。
   *
   * @ofsl.throws INVALID_DATA,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Zstd
   * @ofsl.public_subject compression_zstd
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_compression_zstd_encode
   * @ofsl.public_method encode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::zstdEncode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zstdEncode(input: Uint8Array, level: int32, dictionary: Uint8Array | null): Uint8Array;

  /**
   * 使用 Zstandard 格式一次性解压输入字节，强制窗口硬顶（windowLogMax = 27 / 128 MiB）与 16 MiB 输出硬上限，可选预置词典。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.Zstd
   * @ofsl.public_subject compression_zstd
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_compression_zstd_decode
   * @ofsl.public_method decode
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::zstdDecode
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract zstdDecode(input: Uint8Array, maxOutputBytes: uint64, dictionary: Uint8Array | null): Uint8Array;

  /**
   * 打开带背压缓冲与输出上限的多算法流式编解码句柄（支持 BZIP2/XZ/BROTLI/ZSTD）。
   *
   * @ofsl.resource_result independent
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.CodecStream
   * @ofsl.public_subject codec_stream
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_codec_stream_open
   * @ofsl.public_method open
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::codecStreamOpen
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract codecStreamOpen(
    algorithm: CodecStreamAlgorithm,
    mode: CodecStreamMode,
    level: int32,
    maxBufferedBytes: uint64,
    maxOutputBytes: uint64,
    cancelId: uint64 | null,
  ): CodecStream;

  /**
   * 向流式编解码句柄写入分块输入字节并返回本次已接收字节数。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.CodecStream
   * @ofsl.public_subject codec_stream
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_codec_stream_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::codecStreamWrite
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract codecStreamWrite(stream: CodecStream, chunk: Uint8Array): uint64;

  /**
   * 从流式编解码句柄拉取最多 maxChunkBytes 字节的已产出输出。
   *
   * @ofsl.throws OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.CodecStream
   * @ofsl.public_subject codec_stream
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_codec_stream_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::codecStreamRead
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract codecStreamRead(stream: CodecStream, maxChunkBytes: uint64): Uint8Array;

  /**
   * 冲刷流式编解码句柄尾帧并返回剩余输出字节。
   *
   * @ofsl.throws INVALID_DATA,OUTPUT_LIMIT_EXCEEDED,INVALID_STATE
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.CodecStream
   * @ofsl.public_subject codec_stream
   * @ofsl.public_verb complete
   * @ofsl.c_symbol ofsn_codec_stream_complete
   * @ofsl.public_method finish
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::codecStreamFinish
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract codecStreamFinish(stream: CodecStream): Uint8Array;

  /**
   * 关闭并释放多算法流式编解码句柄（幂等）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner compression_xz_bzip2.CodecStream
   * @ofsl.public_subject codec_stream
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_codec_stream_close
   * @ofsl.public_method close
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::codecStreamClose
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract codecStreamClose(stream: CodecStream): void;

  /**
   * 宿主实例退出时统一清理当前实例持有的残留 CodecStream 句柄。
   *
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner compression_xz_bzip2.CodecStream
   * @ofsl.public_subject compression_xz_bzip2_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_compression_xz_bzip2_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.generated_core_anchor ofsl::compression_xz_bzip2::codecStreamOwnerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract codecStreamOwnerCleanup(): void;
}

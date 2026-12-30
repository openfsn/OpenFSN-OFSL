// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/binary-contract-core
/**
 * @ofsl.file.module ofsl.binary
 * @ofsl.file.idlModule binary
 * @ofsl.file.generated_core_anchor_namespace ofsl::binary
 * @ofsl.file.version 2.0.0
 */

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner binary.BinaryType
 */
export const enum Type {
  INT8 = 1,
  UINT8 = 2,
  INT16 = 3,
  UINT16 = 4,
  INT32 = 5,
  UINT32 = 6,
  INT64 = 7,
  UINT64 = 8,
  FLOAT32 = 9,
  FLOAT64 = 10,
}

/** @ofsl.kind enum

 * @ofsl.action move
 * @ofsl.exposure value_type
 * @ofsl.public_owner binary.ByteOrder
 */
export const enum ByteOrder {
  LITTLE_ENDIAN = 1,
  BIG_ENDIAN = 2,
}

/**
 * 无符号 LEB128 Varint 解码结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner binary.VarintDecodeResult
 */
export interface VarintDecodeResult {
  value: uint64;
  nextOffset: uint32;
  bytesRead: uint32;
}

/**
 * 有符号 ZigZag+LEB128 Varint 解码结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner binary.VarintSignedDecodeResult
 */
export interface VarintSignedDecodeResult {
  value: int64;
  nextOffset: uint32;
  bytesRead: uint32;
}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Binary {
/** @ofsl.out payload, nextOffset

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner binary.BinaryReader
 * @ofsl.public_subject binary_numeric
 * @ofsl.public_verb read
 * @ofsl.c_symbol ofsn_binary_numeric_read
 * @ofsl.public_method readNumeric
 * @ofsl.generated_core_anchor ofsl::binary::readNumeric
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract readNumeric(
    input: bytes,
    offset: uint64,
    type: Type,
    byteOrder: ByteOrder,
    payload: uint64,
    nextOffset: uint64,
  ): void;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.BinaryWriter
   * @ofsl.public_subject binary_numeric
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_binary_numeric_write
   * @ofsl.public_method writeNumeric
   * @ofsl.generated_core_anchor ofsl::binary::writeNumeric
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract writeNumeric(type: Type, payload: uint64, byteOrder: ByteOrder): bytes;

/** @ofsl.out payloadOffset, payloadLength, nextOffset

 * @ofsl.action move
 * @ofsl.exposure portable_api
 * @ofsl.public_owner binary.BinaryReader
 * @ofsl.public_subject binary_length_prefixed_bytes_layout
 * @ofsl.public_verb get
 * @ofsl.c_symbol ofsn_binary_length_prefixed_bytes_layout_get
 * @ofsl.public_method inspectLengthPrefixedBytes
 * @ofsl.generated_core_anchor ofsl::binary::inspectLengthPrefixedBytes
 * @ofsl.thread_safe true
 * @ofsl.requires []
 * @ofsl.authorization_route legacy_literal
 */
  abstract inspectLengthPrefixedBytes(
    input: bytes,
    offset: uint64,
    lengthType: Type,
    byteOrder: ByteOrder,
    payloadOffset: uint64,
    payloadLength: uint64,
    nextOffset: uint64,
  ): void;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.BinaryReader
   * @ofsl.public_subject binary_length_prefixed_bytes
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_binary_length_prefixed_bytes_read
   * @ofsl.public_method readLengthPrefixedBytes
   * @ofsl.generated_core_anchor ofsl::binary::readLengthPrefixedBytes
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract readLengthPrefixedBytes(
    input: bytes,
    offset: uint64,
    lengthType: Type,
    byteOrder: ByteOrder,
  ): bytes;

/**

   * @ofsl.action move
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.BinaryWriter
   * @ofsl.public_subject binary_length_prefixed_bytes
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_binary_length_prefixed_bytes_write
   * @ofsl.public_method writeLengthPrefixedBytes
   * @ofsl.generated_core_anchor ofsl::binary::writeLengthPrefixedBytes
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract writeLengthPrefixedBytes(input: bytes, lengthType: Type, byteOrder: ByteOrder): bytes;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Compression
   * @ofsl.public_subject binary_gzip
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_binary_gzip_encode
   * @ofsl.public_method gzipCompress
   * @ofsl.generated_core_anchor ofsl::binary::gzipCompress
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract gzipCompress(input: bytes, level: int32): bytes;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Compression
   * @ofsl.public_subject binary_gzip
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_binary_gzip_decode
   * @ofsl.public_method gzipDecompress
   * @ofsl.generated_core_anchor ofsl::binary::gzipDecompress
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract gzipDecompress(input: bytes, maxOutputBytes: uint64): bytes;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Compression
   * @ofsl.public_subject binary_deflate
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_binary_deflate_encode
   * @ofsl.public_method deflateCompress
   * @ofsl.generated_core_anchor ofsl::binary::deflateCompress
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract deflateCompress(input: bytes, level: int32): bytes;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Compression
   * @ofsl.public_subject binary_deflate
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_binary_deflate_decode
   * @ofsl.public_method deflateDecompress
   * @ofsl.generated_core_anchor ofsl::binary::deflateDecompress
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract deflateDecompress(input: bytes, maxOutputBytes: uint64): bytes;

  /**
   * 计算 IEEE 802.3 CRC-32 校验值（支持传入上次 CRC 作为 seed 实现增量续算，单次传 0）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Checksum
   * @ofsl.public_subject binary_crc32
   * @ofsl.public_verb derive
   * @ofsl.c_symbol ofsn_binary_crc32_derive
   * @ofsl.public_method crc32
   * @ofsl.generated_core_anchor ofsl::binary::crc32
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract crc32(input: bytes, seed: uint32): uint32;

  /**
   * 计算 RFC 1950 Adler-32 校验值（标准初值传 1，支持分段增量续算）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Checksum
   * @ofsl.public_subject binary_adler32
   * @ofsl.public_verb derive
   * @ofsl.c_symbol ofsn_binary_adler32_derive
   * @ofsl.public_method adler32
   * @ofsl.generated_core_anchor ofsl::binary::adler32
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract adler32(input: bytes, seed: uint32): uint32;

  /**
   * 将 64 位无符号整数编码为 LEB128 Varint 字节序列（1..10 字节）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Varint
   * @ofsl.public_subject binary_varint_unsigned
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_binary_varint_unsigned_encode
   * @ofsl.public_method encodeUnsigned
   * @ofsl.generated_core_anchor ofsl::binary::varintEncodeUnsigned
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract varintEncodeUnsigned(value: uint64): Uint8Array;

  /**
   * 从指定字节偏移解码 LEB128 无符号 64 位 Varint，拒绝超长与溢出编码。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Varint
   * @ofsl.public_subject binary_varint_unsigned
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_binary_varint_unsigned_decode
   * @ofsl.public_method decodeUnsigned
   * @ofsl.generated_core_anchor ofsl::binary::varintDecodeUnsigned
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract varintDecodeUnsigned(input: Uint8Array, offset: uint32): VarintDecodeResult;

  /**
   * 将 64 位有符号整数经 ZigZag 映射后编码为 LEB128 Varint 字节序列。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Varint
   * @ofsl.public_subject binary_varint_signed
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_binary_varint_signed_encode
   * @ofsl.public_method encodeSigned
   * @ofsl.generated_core_anchor ofsl::binary::varintEncodeSigned
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract varintEncodeSigned(value: int64): Uint8Array;

  /**
   * 从指定字节偏移解码 ZigZag+LEB128 有符号 64 位 Varint。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.Varint
   * @ofsl.public_subject binary_varint_signed
   * @ofsl.public_verb decode
   * @ofsl.c_symbol ofsn_binary_varint_signed_decode
   * @ofsl.public_method decodeSigned
   * @ofsl.generated_core_anchor ofsl::binary::varintDecodeSigned
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract varintDecodeSigned(input: Uint8Array, offset: uint32): VarintSignedDecodeResult;

  /**
   * 按高位优先（MSB-first）从字节缓冲区的 bitOffset 处无符号读取 bitCount（1..64）位整数。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.BitReader
   * @ofsl.public_subject binary_bits
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_binary_bits_read
   * @ofsl.public_method readUnsigned
   * @ofsl.generated_core_anchor ofsl::binary::bitsReadUnsigned
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitsReadUnsigned(input: Uint8Array, bitOffset: uint32, bitCount: uint32): uint64;

  /**
   * 按高位优先（MSB-first）在拷贝后的缓冲区 bitOffset 处写入 bitCount（1..64）位无符号整数并返回新字节流。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner binary.BitWriter
   * @ofsl.public_subject binary_bits
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_binary_bits_write
   * @ofsl.public_method writeUnsigned
   * @ofsl.generated_core_anchor ofsl::binary::bitsWriteUnsigned
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract bitsWriteUnsigned(
    input: Uint8Array,
    bitOffset: uint32,
    bitCount: uint32,
    value: uint64,
  ): Uint8Array;
}

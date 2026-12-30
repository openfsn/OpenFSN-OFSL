// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
/**
 * 流式密码学上下文契约单元（HashStream / HmacStream / AeadStream 与统一 ownerCleanup）。
 *@ofsl.file.module ofsl.crypto_stream
 *@ofsl.file.idlModule crypto_stream
 *@ofsl.file.generated_core_anchor_namespace ofsl::crypto_stream
 *@ofsl.file.version 2.0.0
 *@ofsl.permission_definition {"id":"crypto_stream.stream","kind":"assignable_action"}
 *@ofsl.error INVALID_CIPHERTEXT 1
 *@ofsl.error INVALID_KEY 2
 *@ofsl.error UNSUPPORTED_ALGORITHM 3
 *@ofsl.error INVALID_STATE 4
 */

/**
 * 流式哈希/XOF 上下文句柄。
 *@ofsl.kind resource*@ofsl.lifecycle create=hashStreamCreate destroy=hashStreamDestroy ownerCleanup=ownerCleanup
 *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HashStream
 *@ofsl.resource_capability linearized*@ofsl.thread_safe false
 */
export interface HashStream {}

/**
 * 流式 HMAC/KMAC 上下文句柄。
 *@ofsl.kind resource*@ofsl.lifecycle create=hmacStreamCreate destroy=hmacStreamDestroy ownerCleanup=ownerCleanup
 *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HmacStream
 *@ofsl.resource_capability linearized*@ofsl.thread_safe false
 */
export interface HmacStream {}

/**
 * 流式 AEAD 加密/解密上下文句柄。
 *@ofsl.kind resource*@ofsl.lifecycle create=aeadStreamCreate destroy=aeadStreamDestroy ownerCleanup=ownerCleanup
 *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.AeadStream
 *@ofsl.resource_capability linearized*@ofsl.thread_safe false
 */
export interface AeadStream {}

/**
 * 流式密码学服务类。
 *@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoStream {
  /** 清理当前实例 owner 持有的全部流式哈希、MAC 与 AEAD 句柄。
   *@ofsl.action add*@ofsl.exposure native_runtime_abi*@ofsl.public_owner crypto.stream.HashStream*@ofsl.public_subject crypto_stream_owner*@ofsl.public_verb cleanup*@ofsl.c_symbol ofsn_crypto_stream_owner_cleanup*@ofsl.public_method ownerCleanup*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract ownerCleanup(): void;

  /** 创建流式哈希/XOF 句柄。
   *@ofsl.resource_result independent*@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HashStream*@ofsl.public_subject hash_stream*@ofsl.public_verb create*@ofsl.c_symbol ofsn_hash_stream_create*@ofsl.public_method create*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hashStreamCreate(algorithm: string, outputLength: uint32): HashStream;

  /** 向流式哈希句柄追加分块输入数据。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HashStream*@ofsl.public_subject hash_stream*@ofsl.public_verb update*@ofsl.c_symbol ofsn_hash_stream_update*@ofsl.public_method update*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hashStreamUpdate(stream: HashStream, data: Uint8Array): void;

  /** 完成流式哈希计算并输出摘要字节。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HashStream*@ofsl.public_subject hash_stream*@ofsl.public_verb complete*@ofsl.c_symbol ofsn_hash_stream_complete*@ofsl.public_method digest*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hashStreamDigest(stream: HashStream): Uint8Array;

  /** 销毁流式哈希句柄并释放底层状态（幂等）。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HashStream*@ofsl.public_subject hash_stream*@ofsl.public_verb destroy*@ofsl.c_symbol ofsn_hash_stream_destroy*@ofsl.public_method dispose*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract hashStreamDestroy(stream: HashStream): void;

  /** 创建流式 HMAC/KMAC 句柄。
   *@ofsl.resource_result independent*@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY,INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HmacStream*@ofsl.public_subject hmac_stream*@ofsl.public_verb create*@ofsl.c_symbol ofsn_hmac_stream_create*@ofsl.public_method create*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hmacStreamCreate(algorithm: string, key: Uint8Array, customization: Uint8Array, outputLength: uint32): HmacStream;

  /** 向流式 HMAC/KMAC 句柄追加分块输入数据。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HmacStream*@ofsl.public_subject hmac_stream*@ofsl.public_verb update*@ofsl.c_symbol ofsn_hmac_stream_update*@ofsl.public_method update*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hmacStreamUpdate(stream: HmacStream, data: Uint8Array): void;

  /** 完成流式 HMAC/KMAC 计算并输出认证标签。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HmacStream*@ofsl.public_subject hmac_stream*@ofsl.public_verb mac*@ofsl.c_symbol ofsn_hmac_stream_mac*@ofsl.public_method finalize*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hmacStreamFinalize(stream: HmacStream): Uint8Array;

  /** 销毁流式 HMAC/KMAC 句柄并清零敏感密钥材料（幂等）。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HmacStream*@ofsl.public_subject hmac_stream*@ofsl.public_verb destroy*@ofsl.c_symbol ofsn_hmac_stream_destroy*@ofsl.public_method dispose*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract hmacStreamDestroy(stream: HmacStream): void;

  /** 创建流式 AEAD 加密或解密句柄。
   *@ofsl.resource_result independent*@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY,INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.AeadStream*@ofsl.public_subject aead_stream*@ofsl.public_verb create*@ofsl.c_symbol ofsn_aead_stream_create*@ofsl.public_method create*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract aeadStreamCreate(algorithm: string, encryptMode: boolean, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array): AeadStream;

  /** 处理流式 AEAD 数据分块并返回当前输出。
   *@ofsl.throws INVALID_STATE,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.AeadStream*@ofsl.public_subject aead_stream*@ofsl.public_verb update*@ofsl.c_symbol ofsn_aead_stream_update*@ofsl.public_method update*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract aeadStreamUpdate(stream: AeadStream, chunk: Uint8Array): Uint8Array;

  /** 完成流式 AEAD 加解密并校验/附加认证标签。
   *@ofsl.throws INVALID_STATE,INVALID_CIPHERTEXT*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.AeadStream*@ofsl.public_subject aead_stream*@ofsl.public_verb complete*@ofsl.c_symbol ofsn_aead_stream_complete*@ofsl.public_method finish*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract aeadStreamFinish(stream: AeadStream, finalChunk: Uint8Array): Uint8Array;

  /** 销毁流式 AEAD 句柄并清零密钥与缓冲区（幂等）。
   *@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.AeadStream*@ofsl.public_subject aead_stream*@ofsl.public_verb destroy*@ofsl.c_symbol ofsn_aead_stream_destroy*@ofsl.public_method dispose*@ofsl.thread_safe false*@ofsl.requires []*@ofsl.authorization_route legacy_literal */
  abstract aeadStreamDestroy(stream: AeadStream): void;

  /** 创建带背压缓冲上限与可选取消令牌绑定的流式 AEAD 句柄（RFC-0054）。
   *@ofsl.resource_result independent*@ofsl.throws UNSUPPORTED_ALGORITHM,INVALID_KEY,INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.AeadStream*@ofsl.public_subject aead_stream_bounded*@ofsl.public_verb create*@ofsl.c_symbol ofsn_aead_stream_bounded_create*@ofsl.public_method createBounded*@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract aeadStreamCreateBounded(algorithm: string, encryptMode: boolean, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, maxBufferedBytes: uint64, cancelId: uint64 | null): AeadStream;

  /** 为流式哈希句柄绑定协作式取消令牌 ID（RFC-0054）。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HashStream*@ofsl.public_subject hash_stream_cancel*@ofsl.public_verb bind*@ofsl.c_symbol ofsn_hash_stream_cancel_bind*@ofsl.public_method bindCancel*@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hashStreamBindCancel(stream: HashStream, cancelId: uint64): void;

  /** 为流式 HMAC/KMAC 句柄绑定协作式取消令牌 ID（RFC-0054）。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.HmacStream*@ofsl.public_subject hmac_stream_cancel*@ofsl.public_verb bind*@ofsl.c_symbol ofsn_hmac_stream_cancel_bind*@ofsl.public_method bindCancel*@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract hmacStreamBindCancel(stream: HmacStream, cancelId: uint64): void;

  /** 为流式 AEAD 句柄绑定协作式取消令牌 ID（RFC-0054）。
   *@ofsl.throws INVALID_STATE*@ofsl.action add*@ofsl.exposure portable_api*@ofsl.public_owner crypto.stream.AeadStream*@ofsl.public_subject aead_stream_cancel*@ofsl.public_verb bind*@ofsl.c_symbol ofsn_aead_stream_cancel_bind*@ofsl.public_method bindCancel*@ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported*@ofsl.thread_safe false*@ofsl.requires crypto_stream.stream*@ofsl.authorization_route legacy_literal */
  abstract aeadStreamBindCancel(stream: AeadStream, cancelId: uint64): void;
}

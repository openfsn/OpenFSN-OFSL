// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
/**
 * 一次性口令契约单元（RFC 4226 HOTP 与 RFC 6238 TOTP）：
 * 密钥材料采用 Uint8Array 并在 C++ Core 侧使用恒定时间比对与安全清零。
 * @ofsl.file.module ofsl.crypto_otp
 * @ofsl.file.idlModule crypto_otp
 * @ofsl.file.generated_core_anchor_namespace ofsl::crypto_otp
 * @ofsl.file.version 2.2.0
 * @ofsl.error INVALID_SECRET 1
 * @ofsl.error INVALID_PARAMETERS 2
 * @ofsl.error INVALID_URI 3
 */

/**
 * OTP 底层 HMAC 摘要算法枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner crypto_otp.OtpHashAlgorithm
 */
export const enum OtpHashAlgorithm {
  SHA1 = 1,
  SHA256 = 2,
  SHA512 = 3,
}

/**
 * 六端全支持、零敏感权限的 RFC 4226 HOTP / RFC 6238 TOTP 生成与校验服务。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class CryptoOtp {
  /**
   * 按 RFC 4226 生成指定计数器的 HOTP 数字口令（digits 支持 6..8）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner crypto_otp.OTP
   * @ofsl.public_subject crypto_hotp
   * @ofsl.public_verb generate
   * @ofsl.c_symbol ofsn_crypto_hotp_generate
   * @ofsl.public_method hotpGenerate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_SECRET,INVALID_PARAMETERS
   */
  abstract hotpGenerate(
    secret: Uint8Array,
    counter: uint64,
    digits: uint32,
    algorithm: OtpHashAlgorithm,
  ): string;

  /**
   * 在向前搜索窗口内校验 HOTP 口令，命中返回匹配的 counter 值，未命中返回 -1。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner crypto_otp.OTP
   * @ofsl.public_subject crypto_hotp
   * @ofsl.public_verb verify
   * @ofsl.c_symbol ofsn_crypto_hotp_verify
   * @ofsl.public_method hotpVerify
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_SECRET,INVALID_PARAMETERS
   */
  abstract hotpVerify(
    secret: Uint8Array,
    code: string,
    counter: uint64,
    window: uint32,
    digits: uint32,
    algorithm: OtpHashAlgorithm,
  ): int64;

  /**
   * 按 RFC 6238 生成指定 Unix 秒时间戳的 TOTP 数字口令。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner crypto_otp.OTP
   * @ofsl.public_subject crypto_totp
   * @ofsl.public_verb generate
   * @ofsl.c_symbol ofsn_crypto_totp_generate
   * @ofsl.public_method totpGenerate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_SECRET,INVALID_PARAMETERS
   */
  abstract totpGenerate(
    secret: Uint8Array,
    unixTimeSec: uint64,
    stepSec: uint32,
    digits: uint32,
    algorithm: OtpHashAlgorithm,
  ): string;

  /**
   * 在允许时间步长偏移窗口内恒定时间校验 TOTP 口令。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner crypto_otp.OTP
   * @ofsl.public_subject crypto_totp
   * @ofsl.public_verb verify
   * @ofsl.c_symbol ofsn_crypto_totp_verify
   * @ofsl.public_method totpVerify
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws INVALID_SECRET,INVALID_PARAMETERS
   */
  abstract totpVerify(
    secret: Uint8Array,
    code: string,
    unixTimeSec: uint64,
    stepSec: uint32,
    skewSteps: uint32,
    digits: uint32,
    algorithm: OtpHashAlgorithm,
  ): boolean;
}

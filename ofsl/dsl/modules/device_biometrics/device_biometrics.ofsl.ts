// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
/**
 * 设备生物识别原子签名认证契约单元（严禁返回裸 boolean，强制硬件/受保护密钥对挑战绑定载荷签名）。
 * @ofsl.file.module ofsl.device_biometrics
 * @ofsl.file.idlModule device_biometrics
 * @ofsl.file.generated_core_anchor_namespace ofsl::device_biometrics
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"secret.biometrics.authenticate","kind":"assignable_action"}
 * @ofsl.error BIOMETRICS_UNAVAILABLE 1
 * @ofsl.error INVALID_CHALLENGE 2
 * @ofsl.error AUTH_CANCELLED 3
 * @ofsl.error AUTH_FAILED 4
 * @ofsl.error LOCKOUT 5
 * @ofsl.error KEY_UNAVAILABLE 6
 * @ofsl.error HEADLESS_SESSION 7
 */

/**
 * 宿主设备生物识别传感器/后端类型枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_biometrics.BiometricKind
 */
export const enum BiometricKind {
  NONE = 1,
  FINGERPRINT = 2,
  FACE = 3,
  IRIS = 4,
  WINDOWS_HELLO = 5,
  TOUCH_ID = 6,
  WEBAUTHN_PLATFORM = 7,
}

/**
 * 生物识别认证安全强度等级枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_biometrics.BiometricAuthLevel
 */
export const enum BiometricAuthLevel {
  UNAVAILABLE = 1,
  DEVICE_CREDENTIAL = 2,
  BIOMETRIC_STRONG = 3,
}

/**
 * 设备生物识别与硬件密钥签名能力快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_biometrics.BiometricCapabilities
 */
export interface BiometricCapabilities {
  available: boolean;
  enrolled: boolean;
  biometricKind: BiometricKind;
  authLevel: BiometricAuthLevel;
  hardwareKeySignSupported: boolean;
  webAuthnBridge: boolean;
  detail: string;
}

/**
 * 生物识别原子鉴权与签名请求（强制 challengeHex >= 16 字节、principalId 与 sessionContext 绑定）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_biometrics.BiometricSignRequest
 */
export interface BiometricSignRequest {
  challengeHex: string;
  keyAlias: string;
  principalId: string;
  sessionContext: string;
  reason: string;
  allowDevicePinFallback: boolean;
}

/**
 * 生物识别原子鉴权并签名输出的密码学断言（绝不返回裸 boolean）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_biometrics.BiometricSignAssertion
 */
export interface BiometricSignAssertion {
  signatureHex: string;
  publicKeySpkiBase64: string;
  algorithm: string;
  authLevel: BiometricAuthLevel;
  signCounter: uint64;
  authenticatedAtUnixSec: int64;
}

/**
 * 设备生物识别能力探测与原子硬件私钥签名认证服务（与 SecretStore 零共享句柄）。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端须经 WebAuthn 平台验证器桥接强绑定 RP ID 与 Origin，未接桥接时返回不可用"
 */
export default abstract class DeviceBiometrics {
  /**
   * 探测设备生物识别传感器类型、强认证等级及硬件私钥签名支持度。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner device_biometrics.DeviceBiometrics
   * @ofsl.public_subject device_biometrics
   * @ofsl.public_verb get_capabilities
   * @ofsl.c_symbol ofsn_device_biometrics_get_capabilities
   * @ofsl.public_method getCapabilities
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅探测 WebAuthn 平台认证器可用性"
   * @ofsl.thread_safe true
   * @ofsl.requires secret.biometrics.authenticate
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws BIOMETRICS_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract getCapabilities(): BiometricCapabilities;

  /**
   * 原子触发设备生物认证并对 SHA-256("ofsl-biometric-v1\0" || challenge || principalId || keyAlias || sessionContext) 签名产出密码学断言。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner device_biometrics.DeviceBiometrics
   * @ofsl.public_subject device_biometrics_assertion
   * @ofsl.public_verb sign
   * @ofsl.c_symbol ofsn_device_biometrics_assertion_sign
   * @ofsl.public_method authenticateAndSign
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端依赖 WebAuthn 宿主桥接完成强认证断言签名"
   * @ofsl.thread_safe true
   * @ofsl.requires secret.biometrics.authenticate
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws BIOMETRICS_UNAVAILABLE,INVALID_CHALLENGE,AUTH_CANCELLED,AUTH_FAILED,LOCKOUT,KEY_UNAVAILABLE,HEADLESS_SESSION
   */
  abstract authenticateAndSign(request: BiometricSignRequest): BiometricSignAssertion;
}

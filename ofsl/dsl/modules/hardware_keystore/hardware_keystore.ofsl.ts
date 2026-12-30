// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
/**
 * 不可导出硬件密钥库契约单元（独立线性化 HardwareKeyRef 句柄，与 SecretStore 彻底零共享句柄）。
 * @ofsl.file.module ofsl.hardware_keystore
 * @ofsl.file.idlModule hardware_keystore
 * @ofsl.file.generated_core_anchor_namespace ofsl::hardware_keystore
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"secret.keystore.manage","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"secret.keystore.sign","kind":"assignable_action"}
 * @ofsl.error KEYSTORE_UNAVAILABLE 1
 * @ofsl.error KEY_NOT_FOUND 2
 * @ofsl.error KEY_ALREADY_EXISTS 3
 * @ofsl.error INVALID_ALIAS 4
 * @ofsl.error UNSUPPORTED_ALGORITHM 5
 * @ofsl.error SIGN_FAILED 6
 * @ofsl.error PRINCIPAL_MISMATCH 7
 * @ofsl.error BIOMETRIC_REQUIRED 8
 * @ofsl.error PAYLOAD_TOO_LARGE 9
 */

/**
 * 硬件密钥库支持的现代签名算法枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_keystore.HardwareKeyAlgorithm
 */
export const enum HardwareKeyAlgorithm {
  ECDSA_P256 = 1,
  ED25519 = 2,
}

/**
 * 密钥底层保护强度等级枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_keystore.HardwareKeyProtectionLevel
 */
export const enum HardwareKeyProtectionLevel {
  SOFTWARE_ISOLATED = 1,
  OS_KEYSTORE = 2,
  TPM_OR_TEE = 3,
  SECURE_ENCLAVE_OR_STRONGBOX = 4,
}

/**
 * 生成不可导出硬件密钥的配置选项（强制绑定 principalId、alias 与生物识别门槛）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_keystore.HardwareKeyGenerateOptions
 */
export interface HardwareKeyGenerateOptions {
  alias: string;
  principalId: string;
  algorithm: HardwareKeyAlgorithm;
  requireBiometric: boolean;
  overwrite: boolean | null;
}

/**
 * 硬件密钥公开元数据与 SPKI 公钥（绝不导出私钥字节）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_keystore.HardwareKeyPublicInfo
 */
export interface HardwareKeyPublicInfo {
  alias: string;
  principalId: string;
  algorithm: HardwareKeyAlgorithm;
  publicKeySpkiBase64: string;
  exportable: boolean;
  requireBiometric: boolean;
  protectionLevel: HardwareKeyProtectionLevel;
  createdAtUnixSec: int64;
}

/**
 * 硬件密钥签名附加选项。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_keystore.HardwareKeySignOptions
 */
export interface HardwareKeySignOptions {
  reason: string | null;
  sessionContext: string | null;
  allowDevicePinFallback: boolean | null;
}

/**
 * 硬件密钥签名结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_keystore.HardwareKeySignResult
 */
export interface HardwareKeySignResult {
  signatureHex: string;
  algorithm: HardwareKeyAlgorithm;
  signCounter: uint64;
}

/**
 * 离线纯值验签结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_keystore.HardwareKeyVerifyResult
 */
export interface HardwareKeyVerifyResult {
  valid: boolean;
  algorithm: HardwareKeyAlgorithm;
  reason: string | null;
}

/**
 * 不可导出硬件密钥线性化句柄（严禁与 SecretStore 共享句柄，析构时自动安全清零内存副本）。
 * @ofsl.kind resource
 * @ofsl.lifecycle create=generateKey destroy=closeKey ownerCleanup=ownerCleanup
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner hardware_keystore.HardwareKeyRef
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface HardwareKeyRef {}

/**
 * 硬件密钥库生命周期管理与签名/验签服务（支持 ECDSA_P256 / ED25519，强制不可导出）。
 * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端无原生 TPM/Keychain 持久化，仅通过受限 WebCrypto/会话隔离提供降级支持，verify 纯值验签全端支持"
 */
export default abstract class HardwareKeystore {
  /**
   * 在受保护密钥库中生成绑定主体与别名的不可导出密钥并返回句柄。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_keystore.HardwareKeyRef
   * @ofsl.public_subject hardware_key
   * @ofsl.public_verb generate
   * @ofsl.c_symbol ofsn_hardware_key_generate
   * @ofsl.public_method generateKey
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅提供会话级不可导出密钥降级实现，不提供硬件 TPM 持久化"
   * @ofsl.thread_safe true
   * @ofsl.requires secret.keystore.manage
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEYSTORE_UNAVAILABLE,KEY_ALREADY_EXISTS,INVALID_ALIAS,UNSUPPORTED_ALGORITHM
   */
  abstract generateKey(options: HardwareKeyGenerateOptions): HardwareKeyRef;

  /**
   * 按别名与主体标识打开已存在的不可导出密钥句柄（强制校验主体归属）。
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_keystore.HardwareKeyRef
   * @ofsl.public_subject hardware_key
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_hardware_key_open
   * @ofsl.public_method openKey
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅能打开当前会话隔离域内的降级密钥句柄"
   * @ofsl.thread_safe true
   * @ofsl.requires secret.keystore.sign
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEYSTORE_UNAVAILABLE,KEY_NOT_FOUND,INVALID_ALIAS,PRINCIPAL_MISMATCH
   */
  abstract openKey(alias: string, principalId: string): HardwareKeyRef;

  /**
   * 查询密钥句柄对应的公开属性与 SPKI 公钥（绝不导出任何私钥材料）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_keystore.HardwareKeyRef
   * @ofsl.public_subject hardware_key_public
   * @ofsl.public_verb get
   * @ofsl.c_symbol ofsn_hardware_key_public_get
   * @ofsl.public_method getPublicKey
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端返回当前会话降级密钥的 SPKI 公钥与属性"
   * @ofsl.thread_safe true
   * @ofsl.requires secret.keystore.sign
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEYSTORE_UNAVAILABLE,KEY_NOT_FOUND
   */
  abstract getPublicKey(key: HardwareKeyRef): HardwareKeyPublicInfo;

  /**
   * 使用不可导出硬件密钥对载荷执行签名并递增单调签名计数器。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_keystore.HardwareKeyRef
   * @ofsl.public_subject hardware_key
   * @ofsl.public_verb sign
   * @ofsl.c_symbol ofsn_hardware_key_sign
   * @ofsl.public_method sign
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅对会话降级密钥执行签名，不具备原生硬件隔离"
   * @ofsl.thread_safe true
   * @ofsl.requires secret.keystore.sign
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEYSTORE_UNAVAILABLE,SIGN_FAILED,BIOMETRIC_REQUIRED,PAYLOAD_TOO_LARGE
   */
  abstract sign(key: HardwareKeyRef, payload: bytes, options: HardwareKeySignOptions | null): HardwareKeySignResult;

  /**
   * 使用 SPKI 公钥对载荷与十六进制签名执行纯值离线验签（无需权限，全端一致）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_keystore.HardwareKeystore
   * @ofsl.public_subject hardware_key_signature
   * @ofsl.public_verb verify
   * @ofsl.c_symbol ofsn_hardware_key_signature_verify
   * @ofsl.public_method verify
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws UNSUPPORTED_ALGORITHM,PAYLOAD_TOO_LARGE
   */
  abstract verify(publicKeySpkiBase64: string, algorithm: HardwareKeyAlgorithm, payload: bytes, signatureHex: string): HardwareKeyVerifyResult;

  /**
   * 按别名与主体标识从密钥库永久删除密钥（强制核验主体归属，成功删除返回 true）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_keystore.HardwareKeystore
   * @ofsl.public_subject hardware_key
   * @ofsl.public_verb remove
   * @ofsl.c_symbol ofsn_hardware_key_remove
   * @ofsl.public_method deleteKey
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端仅删除当前会话隔离域内的降级密钥"
   * @ofsl.thread_safe true
   * @ofsl.requires secret.keystore.manage
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws KEYSTORE_UNAVAILABLE,INVALID_ALIAS,PRINCIPAL_MISMATCH
   */
  abstract deleteKey(alias: string, principalId: string): boolean;

  /**
   * 关闭并安全销毁硬件密钥句柄（幂等，释放前执行内存清零）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_keystore.HardwareKeyRef
   * @ofsl.public_subject hardware_key
   * @ofsl.public_verb close
   * @ofsl.c_symbol ofsn_hardware_key_close
   * @ofsl.public_method closeKey
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端销毁会话降级密钥句柄并清零内存"
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract closeKey(key: HardwareKeyRef): void;

  /**
   * 宿主实例退出时统一清理残留 HardwareKeyRef 句柄并安全清零密钥状态。
   * @ofsl.action add
   * @ofsl.exposure native_runtime_abi
   * @ofsl.public_owner hardware_keystore.HardwareKeyRef
   * @ofsl.public_subject hardware_keystore_owner
   * @ofsl.public_verb cleanup
   * @ofsl.c_symbol ofsn_hardware_keystore_owner_cleanup
   * @ofsl.public_method ownerCleanup
   * @ofsl.target_support windows=supported linux=supported macos=supported android=supported ios=supported web=degraded web_reason="浏览器端清理当前实例持有的全部会话降级密钥句柄"
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract ownerCleanup(): void;
}

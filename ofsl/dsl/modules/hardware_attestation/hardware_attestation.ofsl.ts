// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
/**
 * HW-L4 宿主硬件证明采集契约单元（TPM 2.0 / TEE 签名、证书链与绑定上下文采集；与纯值验签 device_identity 解耦）。
 * @ofsl.file.module ofsl.hardware_attestation
 * @ofsl.file.idlModule hardware_attestation
 * @ofsl.file.generated_core_anchor_namespace ofsl::hardware_attestation
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"hardware.attest","kind":"assignable_action"}
 * @ofsl.error ATTEST_UNAVAILABLE 1
 * @ofsl.error ATTEST_NONCE_INVALID 2
 * @ofsl.error ATTEST_RATE_LIMITED 3
 * @ofsl.error ATTEST_HARDWARE_FAILED 4
 * @ofsl.error ATTEST_INVALID_REQUEST 5
 */

/**
 * 硬件证明后端类型枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_attestation.AttestationProviderKind
 */
export const enum AttestationProviderKind {
  NONE = 1,
  WINDOWS_TPM_PCP = 2,
  LINUX_TPM2_CHARDEV = 3,
  MACOS_SECURE_ENCLAVE = 4,
  ANDROID_KEY_ATTESTATION = 5,
  IOS_APP_ATTEST = 6,
  SOFTWARE_FALLBACK = 7,
}

/**
 * 硬件证明安全保障等级枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_attestation.AttestationSecurityLevel
 */
export const enum AttestationSecurityLevel {
  NONE = 1,
  SOFTWARE = 2,
  TRUSTED_ENVIRONMENT = 3,
  HARDWARE_TPM = 4,
  STRONGBOX_SE = 5,
}

/**
 * 宿主机硬件证明能力与限流配额快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_attestation.HardwareAttestationCapabilities
 */
export interface HardwareAttestationCapabilities {
  supported: boolean;
  providerKind: AttestationProviderKind;
  securityLevel: AttestationSecurityLevel;
  tpmAvailable: boolean;
  teeAvailable: boolean;
  rateLimitPerMinute: uint32;
  remainingQuota: uint32;
  detail: string;
}

/**
 * 硬件证明签发请求（强制要求 nonceHex >= 16 字节并与指纹摘要/主体/应用/密钥版本/会话绑定）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_attestation.HardwareAttestationRequest
 */
export interface HardwareAttestationRequest {
  nonceHex: string;
  fingerprintDigestHex: string;
  principalId: string;
  appId: string;
  keyVersion: uint32;
  sessionContext: string;
  includeRawCbor: boolean;
}

/**
 * 硬件证明签发证据纯值载荷（可序列化跨单元传给 device_identity.verifyAttestation 离线验签）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_attestation.HardwareAttestationEvidence
 */
export interface HardwareAttestationEvidence {
  schemaVersion: string;
  providerKind: AttestationProviderKind;
  attestationLevel: AttestationSecurityLevel;
  issuedAtUnixSec: int64;
  nonceHex: string;
  fingerprintDigestHex: string;
  principalId: string;
  appId: string;
  keyVersion: uint32;
  sessionContext: string;
  signatureHex: string;
  signatureAlgorithm: string;
  certificateChainPem: string[];
  certificateChainDerBase64: string[];
  hardwareQuoteHex: string | null;
  hardwareClaimsJson: string;
  rawCborBase64: string | null;
}

/**
 * 宿主机硬件 TPM/TEE 证明采集服务（需 hardware.attest 权限；Web 端编译期显式不支持）。
 * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 端 Secure Enclave 证明需应用签名与宿主桥接，未接入桥接时返回降级能力" android=degraded android_reason="Android Key Attestation 需宿主 KeyStore JNI 桥接，未接入桥接时返回降级能力" ios=degraded ios_reason="iOS App Attest 需宿主 DCAppAttestService 桥接，未接入桥接时返回降级能力" web=unsupported web_reason="浏览器安全沙箱禁止直接访问宿主机硬件 TPM/TEE 证明后端"
 */
export default abstract class HardwareAttestation {
  /**
   * 探测当前宿主机支持的硬件证明后端类型、TPM/TEE 可用性与每分钟限流配额。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_attestation.HardwareAttestation
   * @ofsl.public_subject hardware_attestation
   * @ofsl.public_verb get_capabilities
   * @ofsl.c_symbol ofsn_hardware_attestation_get_capabilities
   * @ofsl.public_method getCapabilities
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 端 Secure Enclave 证明需应用签名与宿主桥接，未接入桥接时返回降级能力" android=degraded android_reason="Android Key Attestation 需宿主 KeyStore JNI 桥接，未接入桥接时返回降级能力" ios=degraded ios_reason="iOS App Attest 需宿主 DCAppAttestService 桥接，未接入桥接时返回降级能力" web=unsupported web_reason="浏览器安全沙箱禁止直接访问宿主机硬件 TPM/TEE 证明后端"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.attest
   * @ofsl.authorization_route legacy_literal
   */
  abstract getCapabilities(): HardwareAttestationCapabilities;

  /**
   * 请求宿主机 TPM/TEE 生成绑定挑战随机数、设备指纹摘要与会话上下文的硬件证明证据。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_attestation.HardwareAttestation
   * @ofsl.public_subject hardware_attestation
   * @ofsl.public_verb sign
   * @ofsl.c_symbol ofsn_hardware_attestation_sign
   * @ofsl.public_method attest
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 端 Secure Enclave 证明需应用签名与宿主桥接，未接入桥接时返回降级能力" android=degraded android_reason="Android Key Attestation 需宿主 KeyStore JNI 桥接，未接入桥接时返回降级能力" ios=degraded ios_reason="iOS App Attest 需宿主 DCAppAttestService 桥接，未接入桥接时返回降级能力" web=unsupported web_reason="浏览器安全沙箱禁止直接访问宿主机硬件 TPM/TEE 证明后端"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.attest
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws ATTEST_UNAVAILABLE,ATTEST_NONCE_INVALID,ATTEST_RATE_LIMITED,ATTEST_HARDWARE_FAILED,ATTEST_INVALID_REQUEST
   */
  abstract attest(request: HardwareAttestationRequest): HardwareAttestationEvidence;
}

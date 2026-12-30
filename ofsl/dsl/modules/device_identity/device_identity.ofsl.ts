// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
/**
 * @ofsl.file.module ofsl.device_identity
 * @ofsl.file.idlModule device_identity
 * @ofsl.file.generated_core_anchor_namespace ofsl::device_identity
 * @ofsl.file.version 2.2.0
 */

/**
 * 参与设备指纹派生的硬件分量类别（数值按 RFC-0057 冻结，仅追加不重排）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareComponentKind
 */
export const enum HardwareComponentKind {
  TPM_EK_DIGEST = 1,
  SYSTEM_SERIAL = 2,
  MAINBOARD_SERIAL = 3,
  DISK_SERIAL = 4,
  PERMANENT_MAC = 5,
  APP_SCOPED_ID = 6,
  OS_MACHINE_ID = 7,
  CPU_SIGNATURE = 8,
  PCI_TOPOLOGY = 9,
  EDID_PANEL = 10,
}

/**
 * 设备指纹整体置信度等级。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.FingerprintConfidence
 */
export const enum FingerprintConfidence {
  LOW = 1,
  MEDIUM = 2,
  HIGH = 3,
}

/**
 * 单个硬件信号经 Layer 0/1 过滤与 scopeSalt HMAC 脱敏后的摘要条目（不含任何原始序列号或 MAC）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareComponentDigest
 */
export interface HardwareComponentDigest {
  kind: HardwareComponentKind;
  digestHex: string;
  weight: uint32;
  uniqueSignal: boolean;
  degraded: boolean;
  sourceTag: string;
}

/**
 * 设备指纹脱敏快照，跨 @openfsn/ofsl-hardware 与 @openfsn/ofsl-device-identity 纯值传递。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareFingerprintSnapshot
 */
export interface HardwareFingerprintSnapshot {
  schemaVersion: string;
  blacklistVersion: string;
  confidence: FingerprintConfidence;
  insufficientEntropy: boolean;
  uniqueSignalCount: uint32;
  totalWeight: uint32;
  tpmAvailable: boolean;
  tpmRateLimited: boolean;
  componentDigests: HardwareComponentDigest[];
}

/**
 * 单个设备指纹快照的纯计算置信度与熵门槛评估结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_identity.DeviceIdentityAssessment
 */
export interface DeviceIdentityAssessment {
  valid: boolean;
  confidence: FingerprintConfidence;
  insufficientEntropy: boolean;
  uniqueSignalCount: uint32;
  totalWeight: uint32;
  validComponentCount: uint32;
  tpmPresent: boolean;
  reasons: string[];
}

/**
 * 策略无关的双快照比对阈值配置（为 null 时使用 RFC-0057 基准默认阈值）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_identity.DeviceIdentityComparePolicy
 */
export interface DeviceIdentityComparePolicy {
  minMatchScorePermille: uint32;
  minMatchedUniqueSignals: uint32;
  requireTpmMatchIfPresent: boolean;
  allowDegradedFallback: boolean;
  maxChangedComponents: uint32 | null;
}

/**
 * 两个设备指纹快照之间的纯计算比对结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_identity.DeviceIdentityCompareResult
 */
export interface DeviceIdentityCompareResult {
  matched: boolean;
  matchScorePermille: uint32;
  matchedWeight: uint32;
  comparableWeight: uint32;
  matchedUniqueSignals: uint32;
  changedKinds: HardwareComponentKind[];
  matchedKinds: HardwareComponentKind[];
  missingInCurrentKinds: HardwareComponentKind[];
  addedInCurrentKinds: HardwareComponentKind[];
  tpmMatched: boolean | null;
  insufficientEntropy: boolean;
  confidence: FingerprintConfidence;
  reasons: string[];
}

/**
 * 硬件证明验证安全等级枚举（用于离线防降级门槛校验）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_identity.AttestationVerificationLevel
 */
export const enum AttestationVerificationLevel {
  NONE = 1,
  SOFTWARE = 2,
  TRUSTED_ENVIRONMENT = 3,
  HARDWARE_TPM = 4,
  STRONGBOX_SE = 5,
}

/**
 * 待验证的纯值硬件证明输入（不含任何原始 CBOR，由上层按值解包后传入）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_identity.AttestationVerificationInput
 */
export interface AttestationVerificationInput {
  schemaVersion: string;
  attestationLevel: AttestationVerificationLevel;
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
}

/**
 * 离线注入的硬件证明验签策略（含根证书、防回拨时间水位、热更新 CRL 与预期绑定字段）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_identity.AttestationVerificationPolicy
 */
export interface AttestationVerificationPolicy {
  trustedRootCaPems: string[];
  authoritativeNowUnixSec: int64;
  minAcceptedTimestampUnixSec: int64;
  maxClockSkewSec: uint32;
  revokedSerialHexList: string[];
  revokedSpkiSha256HexList: string[];
  minSecurityLevel: AttestationVerificationLevel;
  expectedNonceHex: string;
  expectedFingerprintDigestHex: string;
  expectedPrincipalId: string;
  expectedAppId: string;
  minKeyVersion: uint32;
  expectedSessionContext: string;
}

/**
 * 纯值硬件证明离线验签与证书链、吊销列表、时间窗及上下文绑定校验结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner device_identity.AttestationVerificationResult
 */
export interface AttestationVerificationResult {
  valid: boolean;
  verifiedLevel: AttestationVerificationLevel;
  chainVerified: boolean;
  signatureVerified: boolean;
  revocationChecked: boolean;
  timeWindowValid: boolean;
  bindingsMatched: boolean;
  leafSubject: string | null;
  leafSpkiSha256Hex: string | null;
  leafSerialHex: string | null;
  reasons: string[];
}

/**
 * 零 OS PAL、零敏感权限的纯计算设备指纹评估与跨快照比对契约单元（六端全支持）。
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class DeviceIdentity {
  /**
   * 对单个脱敏设备指纹快照执行最低熵门槛、分量合法性与置信度评估。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner device_identity.DeviceIdentity
   * @ofsl.public_subject device_identity
   * @ofsl.public_verb inspect
   * @ofsl.c_symbol ofsn_device_identity_inspect
   * @ofsl.public_method evaluate
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract evaluate(snapshot: HardwareFingerprintSnapshot): DeviceIdentityAssessment;

  /**
   * 对历史与当前脱敏设备指纹快照执行加权评分与策略无关纯计算比对。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner device_identity.DeviceIdentity
   * @ofsl.public_subject device_identity
   * @ofsl.public_verb compare
   * @ofsl.c_symbol ofsn_device_identity_compare
   * @ofsl.public_method compare
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract compare(
    stored: HardwareFingerprintSnapshot,
    current: HardwareFingerprintSnapshot,
    policy: DeviceIdentityComparePolicy | null,
  ): DeviceIdentityCompareResult;

  /**
   * 离线纯值验证硬件证明证书链、签名、热更新 CRL 吊销表、防回拨时间窗及绑定声明（六端全支持，零网络与零 CBOR）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner device_identity.DeviceIdentity
   * @ofsl.public_subject device_identity_attestation
   * @ofsl.public_verb verify
   * @ofsl.c_symbol ofsn_device_identity_attestation_verify
   * @ofsl.public_method verifyAttestation
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract verifyAttestation(
    input: AttestationVerificationInput,
    policy: AttestationVerificationPolicy,
  ): AttestationVerificationResult;
}

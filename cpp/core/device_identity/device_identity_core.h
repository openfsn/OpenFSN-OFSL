// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
// device_identity 纯计算 Core 公开契约类型与 C ABI 锚点入口（零 OS PAL、零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_CORE_H_

#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::device_identity {

// 设备指纹整体置信度等级（与 RFC-0057 冻结枚举值一一对应）。
enum class FingerprintConfidence : std::int32_t {
  LOW = 1,
  MEDIUM = 2,
  HIGH = 3,
};

// 参与设备指纹派生的硬件分量类别（与 RFC-0057 冻结枚举值一一对应）。
enum class HardwareComponentKind : std::int32_t {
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
};

// 单个脱敏硬件组件摘要值类型（供生成 Canonical 适配器与 Core 共享）。
struct HardwareComponentDigest final {
  HardwareComponentKind kind = HardwareComponentKind::CPU_SIGNATURE;
  ofsl::ofstd::TextStorage digestHex;
  std::uint32_t weight = 0U;
  bool uniqueSignal = false;
  bool degraded = false;
  ofsl::ofstd::TextStorage sourceTag;
};

// 脱敏设备指纹快照值类型。
struct HardwareFingerprintSnapshot final {
  ofsl::ofstd::TextStorage schemaVersion;
  ofsl::ofstd::TextStorage blacklistVersion;
  FingerprintConfidence confidence = FingerprintConfidence::LOW;
  bool insufficientEntropy = true;
  std::uint32_t uniqueSignalCount = 0U;
  std::uint32_t totalWeight = 0U;
  bool tpmAvailable = false;
  bool tpmRateLimited = false;
  ofsl::ofstd::ValueStorage<HardwareComponentDigest> componentDigests;
};

// 单个脱敏设备指纹快照的纯计算评估结果。
struct DeviceIdentityAssessment final {
  bool valid = false;
  FingerprintConfidence confidence = FingerprintConfidence::LOW;
  bool insufficientEntropy = true;
  std::uint32_t uniqueSignalCount = 0U;
  std::uint32_t totalWeight = 0U;
  std::uint32_t validComponentCount = 0U;
  bool tpmPresent = false;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> reasons;
};

// 双快照纯计算比对策略（传 null 时由 Core 应用 RFC-0057 默认阈值）。
struct DeviceIdentityComparePolicy final {
  std::uint32_t minMatchScorePermille = 700U;
  std::uint32_t minMatchedUniqueSignals = 1U;
  bool requireTpmMatchIfPresent = true;
  bool allowDegradedFallback = false;
  ofsl::ofstd::Optional<std::uint32_t> maxChangedComponents;
};

// 双快照纯计算比对结果。
struct DeviceIdentityCompareResult final {
  bool matched = false;
  std::uint32_t matchScorePermille = 0U;
  std::uint32_t matchedWeight = 0U;
  std::uint32_t comparableWeight = 0U;
  std::uint32_t matchedUniqueSignals = 0U;
  ofsl::ofstd::ValueStorage<HardwareComponentKind> changedKinds;
  ofsl::ofstd::ValueStorage<HardwareComponentKind> matchedKinds;
  ofsl::ofstd::ValueStorage<HardwareComponentKind> missingInCurrentKinds;
  ofsl::ofstd::ValueStorage<HardwareComponentKind> addedInCurrentKinds;
  ofsl::ofstd::Optional<bool> tpmMatched;
  bool insufficientEntropy = true;
  FingerprintConfidence confidence = FingerprintConfidence::LOW;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> reasons;
};

// 离线硬件证明验签安全等级（与 device_identity.ofsl.ts 冻结枚举一一对应）。
enum class AttestationVerificationLevel : std::int32_t {
  NONE = 1,
  SOFTWARE = 2,
  TRUSTED_ENVIRONMENT = 3,
  HARDWARE_TPM = 4,
  STRONGBOX_SE = 5,
};

// 硬件证明纯值验签输入。
struct AttestationVerificationInput final {
  ofsl::ofstd::TextStorage schemaVersion;
  AttestationVerificationLevel attestationLevel = AttestationVerificationLevel::NONE;
  std::int64_t issuedAtUnixSec = 0;
  ofsl::ofstd::TextStorage nonceHex;
  ofsl::ofstd::TextStorage fingerprintDigestHex;
  ofsl::ofstd::TextStorage principalId;
  ofsl::ofstd::TextStorage appId;
  std::uint32_t keyVersion = 0U;
  ofsl::ofstd::TextStorage sessionContext;
  ofsl::ofstd::TextStorage signatureHex;
  ofsl::ofstd::TextStorage signatureAlgorithm;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> certificateChainPem;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> certificateChainDerBase64;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> hardwareQuoteHex;
  ofsl::ofstd::TextStorage hardwareClaimsJson;
};

// 硬件证明离线验签策略。
struct AttestationVerificationPolicy final {
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> trustedRootCaPems;
  std::int64_t authoritativeNowUnixSec = 0;
  std::int64_t minAcceptedTimestampUnixSec = 0;
  std::uint32_t maxClockSkewSec = 300U;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> revokedSerialHexList;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> revokedSpkiSha256HexList;
  AttestationVerificationLevel minSecurityLevel = AttestationVerificationLevel::TRUSTED_ENVIRONMENT;
  ofsl::ofstd::TextStorage expectedNonceHex;
  ofsl::ofstd::TextStorage expectedFingerprintDigestHex;
  ofsl::ofstd::TextStorage expectedPrincipalId;
  ofsl::ofstd::TextStorage expectedAppId;
  std::uint32_t minKeyVersion = 0U;
  ofsl::ofstd::TextStorage expectedSessionContext;
};

// 硬件证明纯值验签结果。
struct AttestationVerificationResult final {
  bool valid = false;
  AttestationVerificationLevel verifiedLevel = AttestationVerificationLevel::NONE;
  bool chainVerified = false;
  bool signatureVerified = false;
  bool revocationChecked = false;
  bool timeWindowValid = false;
  bool bindingsMatched = false;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> leafSubject;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> leafSpkiSha256Hex;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> leafSerialHex;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> reasons;
};

ofsn_status_t evaluate(
    const std::uint8_t* snapshot,
    std::uint64_t snapshot_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t compare(
    const std::uint8_t* stored,
    std::uint64_t stored_len,
    const std::uint8_t* current,
    std::uint64_t current_len,
    const std::uint8_t* policy,
    std::uint64_t policy_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t verifyAttestation(
    const std::uint8_t* input,
    std::uint64_t input_len,
    const std::uint8_t* policy,
    std::uint64_t policy_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::device_identity

#endif  // OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_CORE_H_

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// hardware_attestation Core 公开契约类型与 C ABI 入口声明（经独立 PAL 与权限复验、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_ATTESTATION_HARDWARE_ATTESTATION_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_ATTESTATION_HARDWARE_ATTESTATION_CORE_H_

#include "../../c_api/ofsn_hardware_attestation.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::hardware_attestation {

// 硬件证明后端提供方枚举。
enum class AttestationProviderKind : std::int32_t {
  NONE = 1,
  WINDOWS_TPM_PCP = 2,
  LINUX_TPM2_CHARDEV = 3,
  MACOS_SECURE_ENCLAVE = 4,
  ANDROID_KEY_ATTESTATION = 5,
  IOS_APP_ATTEST = 6,
  SOFTWARE_FALLBACK = 7,
};

// 硬件证明安全保障等级枚举。
enum class AttestationSecurityLevel : std::int32_t {
  NONE = 1,
  SOFTWARE = 2,
  TRUSTED_ENVIRONMENT = 3,
  HARDWARE_TPM = 4,
  STRONGBOX_SE = 5,
};

// 宿主硬件证明能力探测结果。
struct HardwareAttestationCapabilities final {
  bool supported = false;
  AttestationProviderKind providerKind = AttestationProviderKind::NONE;
  AttestationSecurityLevel securityLevel = AttestationSecurityLevel::NONE;
  bool tpmAvailable = false;
  bool teeAvailable = false;
  std::uint32_t rateLimitPerMinute = 0U;
  std::uint32_t remainingQuota = 0U;
  ofsl::ofstd::TextStorage detail;
};

// 硬件证明签发请求。
struct HardwareAttestationRequest final {
  ofsl::ofstd::TextStorage nonceHex;
  ofsl::ofstd::TextStorage fingerprintDigestHex;
  ofsl::ofstd::TextStorage principalId;
  ofsl::ofstd::TextStorage appId;
  std::uint32_t keyVersion = 0U;
  ofsl::ofstd::TextStorage sessionContext;
  bool includeRawCbor = false;
};

// 硬件证明签发证据包。
struct HardwareAttestationEvidence final {
  ofsl::ofstd::TextStorage schemaVersion;
  AttestationProviderKind providerKind = AttestationProviderKind::NONE;
  AttestationSecurityLevel attestationLevel = AttestationSecurityLevel::NONE;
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
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> rawCborBase64;
};

ofsn_status_t getCapabilities(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t attest(
    const ofsn_context_t* context,
    const std::uint8_t* request,
    std::uint64_t request_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::hardware_attestation

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_ATTESTATION_HARDWARE_ATTESTATION_CORE_H_

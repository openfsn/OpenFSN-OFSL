// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// 硬件证明平台抽象层内部头文件（由 6 宿主平台独立实现，零未授权 STL 与零异常）。
#ifndef OFSL_PAL_HARDWARE_ATTESTATION_PAL_HPP
#define OFSL_PAL_HARDWARE_ATTESTATION_PAL_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

namespace ofsl::pal::hardware_attestation {

inline constexpr std::size_t kMaxPalDetailBytes = 256U;
inline constexpr std::size_t kMaxPalSignatureHexBytes = 2048U;
inline constexpr std::size_t kMaxPalAlgorithmBytes = 64U;
inline constexpr std::size_t kMaxPalQuoteHexBytes = 8192U;
inline constexpr std::size_t kMaxPalClaimsJsonBytes = 4096U;
inline constexpr std::size_t kMaxPalCertChainCount = 4U;
inline constexpr std::size_t kMaxPalCertPemBytes = 4096U;
inline constexpr std::size_t kMaxPalCertDerB64Bytes = 4096U;

// 宿主平台探测到的硬件证明能力快照（配额由 Core 层滑动窗口统一注入）。
struct PalCapabilities final {
  bool supported = false;
  std::int32_t providerKind = 1;   // 对应 AttestationProviderKind 枚举值
  std::int32_t securityLevel = 1;  // 对应 AttestationSecurityLevel 枚举值
  bool tpmAvailable = false;
  bool teeAvailable = false;
  char detail[kMaxPalDetailBytes]{};
};

// Core 层校验并计算完确定性绑定摘要后下发给 PAL 的硬件签名请求。
struct PalAttestationInput final {
  std::uint8_t bindingDigest[32]{};
  char bindingDigestHex[65]{};
  char nonceHex[257]{};
  char fingerprintDigestHex[65]{};
  char principalId[257]{};
  char appId[257]{};
  std::uint32_t keyVersion = 0U;
  char sessionContext[1025]{};
  bool includeRawCbor = false;
};

// 宿主平台返回的硬件证明原始成果（仅在真实硬件后端可用时填充，严禁软件伪造）。
struct PalAttestationOutput final {
  std::int32_t providerKind = 1;
  std::int32_t attestationLevel = 1;
  std::int64_t issuedAtUnixSec = 0;
  char signatureHex[kMaxPalSignatureHexBytes]{};
  char signatureAlgorithm[kMaxPalAlgorithmBytes]{};
  std::size_t certChainCount = 0U;
  bool omitCertDerBase64 = false;
  char certChainPem[kMaxPalCertChainCount][kMaxPalCertPemBytes]{};
  char certChainDerBase64[kMaxPalCertChainCount][kMaxPalCertDerB64Bytes]{};
  bool hasHardwareQuote = false;
  char hardwareQuoteHex[kMaxPalQuoteHexBytes]{};
  char hardwareClaimsJson[kMaxPalClaimsJsonBytes]{};
};

// 探测宿主平台真实硬件证明后端能力（WASM 返回 OFSN_ERR_NOT_SUPPORTED）。
ofsn_status_t probe_platform_capabilities(PalCapabilities* out) noexcept;

// 调用宿主平台真实 TPM/TEE 执行绑定摘要签名与证书链采集（无物理硬件时诚实返回不可用）。
ofsn_status_t execute_platform_attestation(
    const PalAttestationInput& input,
    PalAttestationOutput* out) noexcept;

// 兼容既有 JSON 探测入口签名。
ofsn_status_t query_capabilities_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

// 兼容既有 JSON 签发入口签名。
ofsn_status_t generate_attestation_json(
    const std::uint8_t* request_json,
    std::uint64_t request_json_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::pal::hardware_attestation

#endif  // OFSL_PAL_HARDWARE_ATTESTATION_PAL_HPP

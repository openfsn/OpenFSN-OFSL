// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// device_identity 离线硬件证明真密码学验签内部头文件（零 CBOR 依赖、零未授权 STL、零公开 Botan 符号）。
#ifndef OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_HPP_
#define OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_HPP_

#include "device_identity_core.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::device_identity::attest_detail {

// 确定性 HW-L4 挑战绑定摘要公式常量（与 hardware_attestation Core 100% 同源）。
inline constexpr char kBindingDomainPrefix[] = "ofsl-hw-l4-v1";  // 含结尾 NUL 共 14 字节
inline constexpr char kSupportedAttestSchemaVersion[] = "ofsl.attest.v1";

// TCG TPM 2.0 TPMS_ATTEST / TPMT_PUBLIC 常量与不可导出属性位掩码：
// fixedTPM (bit 1 = 0x02) | fixedParent (bit 4 = 0x10) | sensitiveDataOrigin (bit 5 = 0x20)。
inline constexpr std::uint32_t kTpmGeneratedMagic = 0xFF544347U;
inline constexpr std::uint16_t kTpmStAttestCertify = 0x8017U;
inline constexpr std::uint16_t kTpmAlgSha256 = 0x000BU;
inline constexpr std::uint16_t kTpmAlgSha384 = 0x000CU;
inline constexpr std::uint32_t kTpmaFixedTpmBit = (1U << 1U);
inline constexpr std::uint32_t kTpmaFixedParentBit = (1U << 4U);
inline constexpr std::uint32_t kTpmaSensitiveDataOriginBit = (1U << 5U);
inline constexpr std::uint32_t kTpmaRequiredNonExportableMask =
    kTpmaFixedTpmBit | kTpmaFixedParentBit | kTpmaSensitiveDataOriginBit;

// Android Key Attestation X.509 扩展 OID（KeyDescription ASN.1 DER）与 Keymaster 常量。
inline constexpr char kAndroidKeyAttestationOid[] = "1.3.6.1.4.1.11129.2.1.17";
inline constexpr std::uint32_t kAndroidKmTagOrigin = 702U;
inline constexpr std::uint32_t kAndroidKmTagRootOfTrust = 704U;
inline constexpr std::uint32_t kAndroidKmOriginGenerated = 0U;
inline constexpr std::uint32_t kAndroidSecurityLevelSoftware = 0U;
inline constexpr std::uint32_t kAndroidSecurityLevelTee = 1U;
inline constexpr std::uint32_t kAndroidSecurityLevelStrongBox = 2U;
inline constexpr std::uint32_t kAndroidVerifiedBootStateVerified = 0U;

// 确定性重算 HW-L4 挑战绑定摘要（32 字节原始值及 64 位小写 hex）。
void computeExpectedBindingDigest(
    const std::uint8_t* nonceBytes,
    std::size_t nonceLen,
    const char* fpHexLower64,
    const char* principalId,
    std::size_t principalLen,
    const char* appId,
    std::size_t appLen,
    std::uint32_t keyVersion,
    const char* sessionContext,
    std::size_t sessionLen,
    std::uint8_t outDigest[32],
    char outHex65[65]) noexcept;

// 规范化证书序列号十六进制（剥离空白、冒号、连字符与可选 0x/0X 前缀，严格校验非空且全为合法 hex）。
bool normalizeSerialHexText(
    const char* raw,
    std::size_t rawLen,
    ofsl::ofstd::TextStorage& outNormalized);

// 规范化 SPKI SHA-256 指纹十六进制（剥离空白、冒号、连字符与可选 0x/0X 前缀，严格校验解码后恰好 32 字节）。
bool normalizeSpkiSha256HexText(
    const char* raw,
    std::size_t rawLen,
    ofsl::ofstd::TextStorage& outNormalized);

// 规范化十六进制字节串为二进制字节与小写十六进制文本。
bool decodeHexToBytes(
    const char* hex,
    std::size_t hexLen,
    ofsl::ofstd::ValueStorage<std::uint8_t>& outBytes,
    ofsl::ofstd::TextStorage* outLowerHex = nullptr);

}  // namespace ofsl::device_identity::attest_detail

#endif  // OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_HPP_

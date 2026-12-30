// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// TPM 2.0 原始命令帧构造与响应校验内部辅助头（供 Windows TBS 与 Linux /dev/tpmrm0 PAL 共用，零外部依赖、零异常）。
#ifndef OFSL_PAL_HARDWARE_ATTESTATION_TPM2_PROTO_HPP
#define OFSL_PAL_HARDWARE_ATTESTATION_TPM2_PROTO_HPP

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::pal::hardware_attestation::tpm2 {

// TCG PC Client TPM 2.0 规范标准句柄与 NV 索引。
inline constexpr std::uint32_t kNvIndexRsaEkCert = 0x01C00002U;
inline constexpr std::uint32_t kNvIndexEccEkCert = 0x01C0000AU;
inline constexpr std::uint32_t kHandleRsaEkPersistent = 0x81010001U;
inline constexpr std::uint32_t kHandleEccEkPersistent = 0x81010002U;
inline constexpr std::uint32_t kTpmRhOwner = 0x40000001U;
inline constexpr std::uint32_t kTpmRsPw = 0x40000009U;

inline constexpr std::uint16_t kTpmStNoSessions = 0x8001U;
inline constexpr std::uint16_t kTpmStSessions = 0x8002U;
inline constexpr std::uint32_t kTpmCcCreatePrimary = 0x00000131U;
inline constexpr std::uint32_t kTpmCcNvRead = 0x0000014EU;
inline constexpr std::uint32_t kTpmCcCreate = 0x00000153U;
inline constexpr std::uint32_t kTpmCcLoad = 0x00000157U;
inline constexpr std::uint32_t kTpmCcQuote = 0x00000158U;
inline constexpr std::uint32_t kTpmCcFlushContext = 0x00000165U;
inline constexpr std::uint32_t kTpmCcNvReadPublic = 0x00000169U;
inline constexpr std::uint32_t kTpmCcGetCapability = 0x0000017AU;
inline constexpr std::uint32_t kTpmCapTpmProperties = 0x00000006U;
inline constexpr std::uint32_t kTpmPtFamilyIndicator = 0x00000100U;
inline constexpr std::uint32_t kTpmFamily20Value = 0x322E3000U;  // "2.0\0"

inline constexpr std::uint16_t kTpmAlgAes = 0x0006U;
inline constexpr std::uint16_t kTpmAlgSha256 = 0x000BU;
inline constexpr std::uint16_t kTpmAlgNull = 0x0010U;
inline constexpr std::uint16_t kTpmAlgEcdsa = 0x0018U;
inline constexpr std::uint16_t kTpmAlgEcc = 0x0023U;
inline constexpr std::uint16_t kTpmAlgCfb = 0x0043U;
inline constexpr std::uint16_t kTpmEccNistP256 = 0x0003U;

// 标准化不可导出对象属性：SRK 与受限签名 AK。
inline constexpr std::uint32_t kTpmaEccSrk = 0x00030472U;
inline constexpr std::uint32_t kTpmaRestrictedSignAk = 0x00050472U;

inline constexpr std::size_t kMaxNvCertBytes = 3072U;
inline constexpr std::uint16_t kNvReadChunkBytes = 512U;

inline std::uint16_t loadBe16(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint16_t>(
      (static_cast<std::uint16_t>(p[0]) << 8U) | static_cast<std::uint16_t>(p[1]));
}

inline std::uint32_t loadBe32(const std::uint8_t* const p) noexcept {
  return (static_cast<std::uint32_t>(p[0]) << 24U)
      | (static_cast<std::uint32_t>(p[1]) << 16U)
      | (static_cast<std::uint32_t>(p[2]) << 8U)
      | static_cast<std::uint32_t>(p[3]);
}

inline void storeBe16(std::uint8_t* const p, const std::uint16_t v) noexcept {
  p[0] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  p[1] = static_cast<std::uint8_t>(v & 0xFFU);
}

inline void storeBe32(std::uint8_t* const p, const std::uint32_t v) noexcept {
  p[0] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
  p[1] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
  p[2] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  p[3] = static_cast<std::uint8_t>(v & 0xFFU);
}

// 构造 TPM2_GetCapability(TPM_CAP_TPM_PROPERTIES, TPM_PT_FAMILY_INDICATOR, 1) 命令帧（22 字节）。
inline std::size_t buildGetFamilyCapabilityCmd(std::uint8_t outBuf[22]) noexcept {
  storeBe16(outBuf + 0U, kTpmStNoSessions);
  storeBe32(outBuf + 2U, 22U);
  storeBe32(outBuf + 6U, kTpmCcGetCapability);
  storeBe32(outBuf + 10U, kTpmCapTpmProperties);
  storeBe32(outBuf + 14U, kTpmPtFamilyIndicator);
  storeBe32(outBuf + 18U, 1U);
  return 22U;
}

// 解析 TPM2_GetCapability 响应并确认设备确为 TPM 2.0 规范家族。
inline bool parseGetFamilyCapabilityResp(const std::uint8_t* const resp, const std::size_t respLen) noexcept {
  if (resp == nullptr || respLen < 27U) return false;
  const std::uint16_t tag = loadBe16(resp + 0U);
  const std::uint32_t size = loadBe32(resp + 2U);
  const std::uint32_t rc = loadBe32(resp + 6U);
  if (tag != kTpmStNoSessions || rc != 0U || size < 27U || size > respLen) return false;
  const std::uint32_t cap = loadBe32(resp + 11U);
  const std::uint32_t count = loadBe32(resp + 15U);
  const std::uint32_t prop = loadBe32(resp + 19U);
  const std::uint32_t val = loadBe32(resp + 23U);
  return cap == kTpmCapTpmProperties && count >= 1U && prop == kTpmPtFamilyIndicator && val == kTpmFamily20Value;
}

// 构造 TPM2_NV_ReadPublic 命令帧（14 字节）。
inline std::size_t buildNvReadPublicCmd(const std::uint32_t nvIndex, std::uint8_t outBuf[14]) noexcept {
  storeBe16(outBuf + 0U, kTpmStNoSessions);
  storeBe32(outBuf + 2U, 14U);
  storeBe32(outBuf + 6U, kTpmCcNvReadPublic);
  storeBe32(outBuf + 10U, nvIndex);
  return 14U;
}

// 解析 TPM2_NV_ReadPublic 响应并提取该 NV 索引的数据总字节数。
inline bool parseNvReadPublicResp(
    const std::uint8_t* const resp,
    const std::size_t respLen,
    std::uint16_t* const outDataSize) noexcept {
  if (resp == nullptr || outDataSize == nullptr || respLen < 14U) return false;
  *outDataSize = 0U;
  const std::uint16_t tag = loadBe16(resp + 0U);
  const std::uint32_t size = loadBe32(resp + 2U);
  const std::uint32_t rc = loadBe32(resp + 6U);
  if (tag != kTpmStNoSessions || rc != 0U || size < 14U || size > respLen) return false;

  const std::uint16_t nvPubSize = loadBe16(resp + 10U);
  if (nvPubSize < 14U || static_cast<std::size_t>(12U) + nvPubSize > size) return false;
  const std::size_t base = 12U;
  const std::uint16_t authPolicyLen = loadBe16(resp + base + 10U);
  const std::size_t dataSizeOff = base + 12U + static_cast<std::size_t>(authPolicyLen);
  if (dataSizeOff + 2U > base + nvPubSize) return false;
  const std::uint16_t dataSize = loadBe16(resp + dataSizeOff);
  if (dataSize == 0U || dataSize > kMaxNvCertBytes) return false;
  *outDataSize = dataSize;
  return true;
}

// 构造带 TPM_RS_PW 空密码授权会话的 TPM2_NV_Read 命令帧（35 字节）。
inline std::size_t buildNvReadCmd(
    const std::uint32_t nvIndex,
    const std::uint16_t readSize,
    const std::uint16_t offset,
    std::uint8_t outBuf[35]) noexcept {
  storeBe16(outBuf + 0U, kTpmStSessions);
  storeBe32(outBuf + 2U, 35U);
  storeBe32(outBuf + 6U, kTpmCcNvRead);
  storeBe32(outBuf + 10U, kTpmRhOwner);
  storeBe32(outBuf + 14U, nvIndex);
  storeBe32(outBuf + 18U, 9U);
  storeBe32(outBuf + 22U, kTpmRsPw);
  storeBe16(outBuf + 26U, 0U);
  outBuf[28] = 0U;
  storeBe16(outBuf + 29U, 0U);
  storeBe16(outBuf + 31U, readSize);
  storeBe16(outBuf + 33U, offset);
  return 35U;
}

inline std::size_t buildNvReadSelfAuthCmd(
    const std::uint32_t nvIndex,
    const std::uint16_t readSize,
    const std::uint16_t offset,
    std::uint8_t outBuf[35]) noexcept {
  const std::size_t len = buildNvReadCmd(nvIndex, readSize, offset, outBuf);
  storeBe32(outBuf + 10U, nvIndex);
  return len;
}

inline bool parseNvReadResp(
    const std::uint8_t* const resp,
    const std::size_t respLen,
    std::uint8_t* const outChunk,
    const std::size_t outCap,
    std::size_t* const outChunkLen) noexcept {
  if (resp == nullptr || outChunk == nullptr || outChunkLen == nullptr || respLen < 16U) return false;
  *outChunkLen = 0U;
  const std::uint16_t tag = loadBe16(resp + 0U);
  const std::uint32_t size = loadBe32(resp + 2U);
  const std::uint32_t rc = loadBe32(resp + 6U);
  if (tag != kTpmStSessions || rc != 0U || size < 16U || size > respLen) return false;
  const std::uint32_t paramSize = loadBe32(resp + 10U);
  if (paramSize < 2U || 14U + static_cast<std::size_t>(paramSize) > size) return false;
  const std::uint16_t chunkLen = loadBe16(resp + 14U);
  if (chunkLen == 0U || static_cast<std::size_t>(chunkLen) + 2U > paramSize || chunkLen > outCap) return false;
  std::memcpy(outChunk, resp + 16U, chunkLen);
  *outChunkLen = chunkLen;
  return true;
}

// 构造空密码授权段（13 字节：authorizationSize=9 + TPMS_AUTH_COMMAND）。
inline std::size_t writeEmptyPwAuth(std::uint8_t* const dst) noexcept {
  storeBe32(dst + 0U, 9U);
  storeBe32(dst + 4U, kTpmRsPw);
  storeBe16(dst + 8U, 0U);
  dst[10] = 0U;
  storeBe16(dst + 11U, 0U);
  return 13U;
}

// 构造 TPM2_CreatePrimary（ECC P-256 SRK on TPM_RH_OWNER，总长 67 字节）。
inline std::size_t buildCreatePrimaryEccSrkCmd(std::uint8_t* const outBuf, const std::size_t outCap) noexcept {
  if (outBuf == nullptr || outCap < 67U) return 0U;
  std::size_t pos = 0U;
  storeBe16(outBuf + pos, kTpmStSessions); pos += 2U;
  storeBe32(outBuf + pos, 67U); pos += 4U;
  storeBe32(outBuf + pos, kTpmCcCreatePrimary); pos += 4U;
  storeBe32(outBuf + pos, kTpmRhOwner); pos += 4U;
  pos += writeEmptyPwAuth(outBuf + pos);
  // inSensitive (6B): size=4, userAuth=0, data=0
  storeBe16(outBuf + pos, 4U); pos += 2U;
  storeBe16(outBuf + pos, 0U); pos += 2U;
  storeBe16(outBuf + pos, 0U); pos += 2U;
  // inPublic (2 + 26 = 28B)
  storeBe16(outBuf + pos, 26U); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgEcc); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgSha256); pos += 2U;
  storeBe32(outBuf + pos, kTpmaEccSrk); pos += 4U;
  storeBe16(outBuf + pos, 0U); pos += 2U;               // authPolicy
  storeBe16(outBuf + pos, kTpmAlgAes); pos += 2U;
  storeBe16(outBuf + pos, 128U); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgCfb); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgNull); pos += 2U;      // scheme
  storeBe16(outBuf + pos, kTpmEccNistP256); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgNull); pos += 2U;      // kdf
  storeBe16(outBuf + pos, 0U); pos += 2U;               // unique.x
  storeBe16(outBuf + pos, 0U); pos += 2U;               // unique.y
  // outsideInfo (2B) + creationPCR (4B)
  storeBe16(outBuf + pos, 0U); pos += 2U;
  storeBe32(outBuf + pos, 0U); pos += 4U;
  storeBe32(outBuf + 2U, static_cast<std::uint32_t>(pos));
  return pos;
}

inline bool parseCreatePrimaryResp(
    const std::uint8_t* const resp,
    const std::size_t respLen,
    std::uint32_t* const outHandle) noexcept {
  if (resp == nullptr || outHandle == nullptr || respLen < 18U) return false;
  *outHandle = 0U;
  const std::uint16_t tag = loadBe16(resp + 0U);
  const std::uint32_t size = loadBe32(resp + 2U);
  const std::uint32_t rc = loadBe32(resp + 6U);
  if (tag != kTpmStSessions || rc != 0U || size < 18U || size > respLen) return false;
  *outHandle = loadBe32(resp + 10U);
  return *outHandle != 0U;
}

// 构造 TPM2_Create（ECC P-256 Restricted Signing AK，总长 65 字节）。
inline std::size_t buildCreateEccAkCmd(
    const std::uint32_t srkHandle,
    std::uint8_t* const outBuf,
    const std::size_t outCap) noexcept {
  if (outBuf == nullptr || outCap < 65U || srkHandle == 0U) return 0U;
  std::size_t pos = 0U;
  storeBe16(outBuf + pos, kTpmStSessions); pos += 2U;
  storeBe32(outBuf + pos, 65U); pos += 4U;
  storeBe32(outBuf + pos, kTpmCcCreate); pos += 4U;
  storeBe32(outBuf + pos, srkHandle); pos += 4U;
  pos += writeEmptyPwAuth(outBuf + pos);
  // inSensitive (6B)
  storeBe16(outBuf + pos, 4U); pos += 2U;
  storeBe16(outBuf + pos, 0U); pos += 2U;
  storeBe16(outBuf + pos, 0U); pos += 2U;
  // inPublic (2 + 24 = 26B): Restricted Signing ECC P-256 ECDSA-SHA256 AK
  storeBe16(outBuf + pos, 24U); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgEcc); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgSha256); pos += 2U;
  storeBe32(outBuf + pos, kTpmaRestrictedSignAk); pos += 4U;
  storeBe16(outBuf + pos, 0U); pos += 2U;               // authPolicy
  storeBe16(outBuf + pos, kTpmAlgNull); pos += 2U;      // symmetric
  storeBe16(outBuf + pos, kTpmAlgEcdsa); pos += 2U;     // scheme
  storeBe16(outBuf + pos, kTpmAlgSha256); pos += 2U;    // scheme.hashAlg
  storeBe16(outBuf + pos, kTpmEccNistP256); pos += 2U;
  storeBe16(outBuf + pos, kTpmAlgNull); pos += 2U;      // kdf
  storeBe16(outBuf + pos, 0U); pos += 2U;               // unique.x
  storeBe16(outBuf + pos, 0U); pos += 2U;               // unique.y
  // outsideInfo (2B) + creationPCR (4B)
  storeBe16(outBuf + pos, 0U); pos += 2U;
  storeBe32(outBuf + pos, 0U); pos += 4U;
  storeBe32(outBuf + 2U, static_cast<std::uint32_t>(pos));
  return pos;
}

inline bool parseCreateResp(
    const std::uint8_t* const resp,
    const std::size_t respLen,
    std::uint8_t* const outPriv,
    const std::size_t privCap,
    std::size_t* const outPrivLen,
    std::uint8_t* const outPub,
    const std::size_t pubCap,
    std::size_t* const outPubLen) noexcept {
  if (resp == nullptr || outPriv == nullptr || outPrivLen == nullptr
      || outPub == nullptr || outPubLen == nullptr || respLen < 20U) {
    return false;
  }
  *outPrivLen = 0U;
  *outPubLen = 0U;
  const std::uint16_t tag = loadBe16(resp + 0U);
  const std::uint32_t size = loadBe32(resp + 2U);
  const std::uint32_t rc = loadBe32(resp + 6U);
  if (tag != kTpmStSessions || rc != 0U || size < 20U || size > respLen) return false;
  const std::uint32_t paramSize = loadBe32(resp + 10U);
  if (14U + static_cast<std::size_t>(paramSize) > size) return false;

  std::size_t off = 14U;
  const std::uint16_t privLen = loadBe16(resp + off);
  off += 2U;
  if (privLen == 0U || privLen > privCap || off + privLen + 2U > size) return false;
  std::memcpy(outPriv, resp + off, privLen);
  *outPrivLen = privLen;
  off += privLen;

  const std::uint16_t pubLen = loadBe16(resp + off);
  off += 2U;
  if (pubLen == 0U || pubLen > pubCap || off + pubLen > size) return false;
  std::memcpy(outPub, resp + off, pubLen);
  *outPubLen = pubLen;
  return true;
}

// 构造 TPM2_Load 命令帧。
inline std::size_t buildLoadCmd(
    const std::uint32_t srkHandle,
    const std::uint8_t* const priv,
    const std::size_t privLen,
    const std::uint8_t* const pub,
    const std::size_t pubLen,
    std::uint8_t* const outBuf,
    const std::size_t outCap) noexcept {
  const std::size_t total = 10U + 4U + 13U + 2U + privLen + 2U + pubLen;
  if (outBuf == nullptr || priv == nullptr || pub == nullptr || total > outCap) return 0U;
  std::size_t pos = 0U;
  storeBe16(outBuf + pos, kTpmStSessions); pos += 2U;
  storeBe32(outBuf + pos, static_cast<std::uint32_t>(total)); pos += 4U;
  storeBe32(outBuf + pos, kTpmCcLoad); pos += 4U;
  storeBe32(outBuf + pos, srkHandle); pos += 4U;
  pos += writeEmptyPwAuth(outBuf + pos);
  storeBe16(outBuf + pos, static_cast<std::uint16_t>(privLen)); pos += 2U;
  std::memcpy(outBuf + pos, priv, privLen); pos += privLen;
  storeBe16(outBuf + pos, static_cast<std::uint16_t>(pubLen)); pos += 2U;
  std::memcpy(outBuf + pos, pub, pubLen); pos += pubLen;
  return pos;
}

inline bool parseLoadResp(
    const std::uint8_t* const resp,
    const std::size_t respLen,
    std::uint32_t* const outHandle) noexcept {
  return parseCreatePrimaryResp(resp, respLen, outHandle);
}

// 构造 TPM2_Quote 命令帧（将 qualifyingData 严格绑定为 32 字节 bindingDigest）。
inline std::size_t buildQuoteCmd(
    const std::uint32_t akHandle,
    const std::uint8_t qualifyingData[32],
    const bool selectSha256Pcr0,
    std::uint8_t* const outBuf,
    const std::size_t outCap) noexcept {
  const std::size_t pcrSection = selectSha256Pcr0 ? (4U + 2U + 1U + 3U) : 4U;
  const std::size_t total = 10U + 4U + 13U + (2U + 32U) + 2U + pcrSection;
  if (outBuf == nullptr || qualifyingData == nullptr || akHandle == 0U || total > outCap) return 0U;
  std::size_t pos = 0U;
  storeBe16(outBuf + pos, kTpmStSessions); pos += 2U;
  storeBe32(outBuf + pos, static_cast<std::uint32_t>(total)); pos += 4U;
  storeBe32(outBuf + pos, kTpmCcQuote); pos += 4U;
  storeBe32(outBuf + pos, akHandle); pos += 4U;
  pos += writeEmptyPwAuth(outBuf + pos);
  storeBe16(outBuf + pos, 32U); pos += 2U;
  std::memcpy(outBuf + pos, qualifyingData, 32U); pos += 32U;
  storeBe16(outBuf + pos, kTpmAlgNull); pos += 2U;  // inScheme = NULL（使用 AK 内置 ECDSA-SHA256）
  if (selectSha256Pcr0) {
    storeBe32(outBuf + pos, 1U); pos += 4U;
    storeBe16(outBuf + pos, kTpmAlgSha256); pos += 2U;
    outBuf[pos++] = 3U;
    outBuf[pos++] = 0x01U;  // PCR 0
    outBuf[pos++] = 0x00U;
    outBuf[pos++] = 0x00U;
  } else {
    storeBe32(outBuf + pos, 0U); pos += 4U;
  }
  return pos;
}

// 构造 TPM2_FlushContext 命令帧（14 字节，释放瞬态句柄防槽位耗尽）。
inline std::size_t buildFlushContextCmd(const std::uint32_t handle, std::uint8_t outBuf[14]) noexcept {
  storeBe16(outBuf + 0U, kTpmStNoSessions);
  storeBe32(outBuf + 2U, 14U);
  storeBe32(outBuf + 6U, kTpmCcFlushContext);
  storeBe32(outBuf + 10U, handle);
  return 14U;
}

// 将 64 字节 P1363 (R||S) 转为规范 ASN.1 DER ECDSA 签名（<= 72 字节）。
inline bool encodeP1363ToAsn1Der(
    const std::uint8_t p1363[64],
    std::uint8_t* const outDer,
    const std::size_t outCap,
    std::size_t* const outLen) noexcept {
  if (p1363 == nullptr || outDer == nullptr || outLen == nullptr || outCap < 72U) return false;
  auto encInt = [](const std::uint8_t in[32], std::uint8_t dst[35], std::size_t& len) noexcept {
    std::size_t s = 0U;
    while (s < 31U && in[s] == 0x00U) ++s;
    const std::size_t raw = 32U - s;
    const bool pad = (in[s] & 0x80U) != 0U;
    dst[0] = 0x02U;
    dst[1] = static_cast<std::uint8_t>(raw + (pad ? 1U : 0U));
    std::size_t p = 2U;
    if (pad) dst[p++] = 0x00U;
    std::memcpy(dst + p, in + s, raw);
    len = p + raw;
  };
  std::uint8_t rDer[35]{};
  std::uint8_t sDer[35]{};
  std::size_t rLen = 0U, sLen = 0U;
  encInt(p1363, rDer, rLen);
  encInt(p1363 + 32U, sDer, sLen);
  if (2U + rLen + sLen > outCap) return false;
  outDer[0] = 0x30U;
  outDer[1] = static_cast<std::uint8_t>(rLen + sLen);
  std::memcpy(outDer + 2U, rDer, rLen);
  std::memcpy(outDer + 2U + rLen, sDer, sLen);
  *outLen = 2U + rLen + sLen;
  return true;
}

// 解析 TPM2_Quote 响应，输出原始 TPMS_ATTEST 字节与规范 ASN.1 DER ECDSA 签名。
inline bool parseQuoteResp(
    const std::uint8_t* const resp,
    const std::size_t respLen,
    std::uint8_t* const outAttest,
    const std::size_t attestCap,
    std::size_t* const outAttestLen,
    std::uint8_t* const outSigDer,
    const std::size_t sigDerCap,
    std::size_t* const outSigDerLen) noexcept {
  if (resp == nullptr || outAttest == nullptr || outAttestLen == nullptr
      || outSigDer == nullptr || outSigDerLen == nullptr || respLen < 24U) {
    return false;
  }
  *outAttestLen = 0U;
  *outSigDerLen = 0U;
  const std::uint16_t tag = loadBe16(resp + 0U);
  const std::uint32_t size = loadBe32(resp + 2U);
  const std::uint32_t rc = loadBe32(resp + 6U);
  if (tag != kTpmStSessions || rc != 0U || size < 24U || size > respLen) return false;
  const std::uint32_t paramSize = loadBe32(resp + 10U);
  if (14U + static_cast<std::size_t>(paramSize) > size) return false;

  std::size_t off = 14U;
  const std::uint16_t attestLen = loadBe16(resp + off);
  off += 2U;
  if (attestLen < 32U || attestLen > attestCap || off + attestLen + 6U > size) return false;
  std::memcpy(outAttest, resp + off, attestLen);
  *outAttestLen = attestLen;
  off += attestLen;

  const std::uint16_t sigAlg = loadBe16(resp + off);
  off += 2U;
  if (sigAlg != kTpmAlgEcdsa) return false;
  off += 2U;  // hashAlg
  const std::uint16_t rLen = loadBe16(resp + off);
  off += 2U;
  if (rLen == 0U || rLen > 32U || off + rLen + 2U > size) return false;
  std::uint8_t p1363[64]{};
  std::memcpy(p1363 + (32U - rLen), resp + off, rLen);
  off += rLen;
  const std::uint16_t sLen = loadBe16(resp + off);
  off += 2U;
  if (sLen == 0U || sLen > 32U || off + sLen > size) return false;
  std::memcpy(p1363 + 32U + (32U - sLen), resp + off, sLen);

  return encodeP1363ToAsn1Der(p1363, outSigDer, sigDerCap, outSigDerLen);
}

inline bool encodeBytesToLowerHex(
    const std::uint8_t* const data,
    const std::size_t len,
    char* const outHex,
    const std::size_t outCap) noexcept {
  if (outHex == nullptr || outCap < len * 2U + 1U) return false;
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < len; ++i) {
    outHex[i * 2U] = kHex[(data[i] >> 4U) & 0x0FU];
    outHex[i * 2U + 1U] = kHex[data[i] & 0x0FU];
  }
  outHex[len * 2U] = '\0';
  return true;
}

// 将字节数组编码为标准 Base64 字符串（零 STL、零异常，用于导出 DER 证书与 SPKI）。
inline bool encodeBase64(
    const std::uint8_t* const data,
    const std::size_t len,
    char* const out,
    const std::size_t outCap,
    std::size_t* const outLen) noexcept {
  if (out == nullptr || outCap == 0U || outLen == nullptr) return false;
  *outLen = 0U;
  out[0] = '\0';
  if (data == nullptr && len != 0U) return false;
  const std::size_t encodedLen = ((len + 2U) / 3U) * 4U;
  if (encodedLen + 1U > outCap) return false;

  static constexpr char kTable[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::size_t di = 0U;
  std::size_t si = 0U;
  while (si + 3U <= len) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[si]) << 16U)
        | (static_cast<std::uint32_t>(data[si + 1U]) << 8U)
        | static_cast<std::uint32_t>(data[si + 2U]);
    out[di++] = kTable[(v >> 18U) & 0x3FU];
    out[di++] = kTable[(v >> 12U) & 0x3FU];
    out[di++] = kTable[(v >> 6U) & 0x3FU];
    out[di++] = kTable[v & 0x3FU];
    si += 3U;
  }
  const std::size_t rem = len - si;
  if (rem == 1U) {
    const std::uint32_t v = static_cast<std::uint32_t>(data[si]) << 16U;
    out[di++] = kTable[(v >> 18U) & 0x3FU];
    out[di++] = kTable[(v >> 12U) & 0x3FU];
    out[di++] = '=';
    out[di++] = '=';
  } else if (rem == 2U) {
    const std::uint32_t v = (static_cast<std::uint32_t>(data[si]) << 16U)
        | (static_cast<std::uint32_t>(data[si + 1U]) << 8U);
    out[di++] = kTable[(v >> 18U) & 0x3FU];
    out[di++] = kTable[(v >> 12U) & 0x3FU];
    out[di++] = kTable[(v >> 6U) & 0x3FU];
    out[di++] = '=';
  }
  out[di] = '\0';
  *outLen = di;
  return true;
}

// 将 64 字节未压缩 P-256 坐标 (X||Y) 编码为标准 91 字节 SPKI DER 并输出 Base64。
inline bool encodeEccP256XyToSpkiBase64(
    const std::uint8_t xy[64],
    char* const outB64,
    const std::size_t outCap) noexcept {
  static constexpr std::uint8_t kP256SpkiPrefix[26] = {
      0x30U, 0x59U, 0x30U, 0x13U, 0x06U, 0x07U, 0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x02U, 0x01U,
      0x06U, 0x08U, 0x2AU, 0x86U, 0x48U, 0xCEU, 0x3DU, 0x03U, 0x01U, 0x07U, 0x03U, 0x42U, 0x00U,
  };
  std::uint8_t spki[91]{};
  std::memcpy(spki, kP256SpkiPrefix, 26U);
  spki[26] = 0x04U;
  std::memcpy(spki + 27U, xy, 64U);
  std::size_t b64Len = 0U;
  return encodeBase64(spki, sizeof(spki), outB64, outCap, &b64Len);
}

// 从 TPMT_PUBLIC（ECC P-256）提取公钥坐标并编码为标准 SPKI Base64。
inline bool extractEccP256SpkiFromTpmtPublic(
    const std::uint8_t* const pub,
    const std::size_t pubLen,
    char* const outB64,
    const std::size_t outCap) noexcept {
  if (pub == nullptr || pubLen < 24U) return false;
  std::size_t off = 0U;
  if (loadBe16(pub + off) != kTpmAlgEcc) return false;
  off += 8U;  // type(2) + nameAlg(2) + objectAttributes(4)
  const std::uint16_t authPolLen = loadBe16(pub + off);
  off += 2U;
  if (off + authPolLen + 10U > pubLen) return false;
  off += authPolLen;
  const std::uint16_t symAlg = loadBe16(pub + off);
  off += 2U;
  if (symAlg != kTpmAlgNull) off += 4U;
  if (off + 2U > pubLen) return false;
  const std::uint16_t schemeAlg = loadBe16(pub + off);
  off += 2U;
  if (schemeAlg == kTpmAlgEcdsa) off += 2U;
  if (off + 4U > pubLen || loadBe16(pub + off) != kTpmEccNistP256) return false;
  off += 2U;
  const std::uint16_t kdfAlg = loadBe16(pub + off);
  off += 2U;
  if (kdfAlg != kTpmAlgNull) off += 2U;

  if (off + 2U > pubLen) return false;
  const std::uint16_t xLen = loadBe16(pub + off);
  off += 2U;
  if (xLen == 0U || xLen > 32U || off + xLen + 2U > pubLen) return false;
  std::uint8_t xy[64]{};
  std::memcpy(xy + (32U - xLen), pub + off, xLen);
  off += xLen;
  const std::uint16_t yLen = loadBe16(pub + off);
  off += 2U;
  if (yLen == 0U || yLen > 32U || off + yLen > pubLen) return false;
  std::memcpy(xy + 32U + (32U - yLen), pub + off, yLen);
  return encodeEccP256XyToSpkiBase64(xy, outB64, outCap);
}

// 将 DER X.509 证书编码为规范 64 列折行 PEM 文本。
inline bool encodeCertDerToPem(
    const std::uint8_t* const der,
    const std::size_t derLen,
    char* const outPem,
    const std::size_t outCap) noexcept {
  if (der == nullptr || derLen < 4U || der[0] != 0x30U || outPem == nullptr || outCap == 0U) return false;
  char b64[kMaxNvCertBytes * 2U]{};
  std::size_t b64Len = 0U;
  if (!encodeBase64(der, derLen, b64, sizeof(b64), &b64Len)) return false;

  static constexpr char kHeader[] = "-----BEGIN CERTIFICATE-----\n";
  static constexpr char kFooter[] = "-----END CERTIFICATE-----\n";
  std::size_t pos = 0U;
  const auto appendSlice = [&](const char* const s, const std::size_t n) noexcept -> bool {
    if (pos + n + 1U > outCap) return false;
    std::memcpy(outPem + pos, s, n);
    pos += n;
    return true;
  };
  if (!appendSlice(kHeader, sizeof(kHeader) - 1U)) return false;
  for (std::size_t off = 0U; off < b64Len; off += 64U) {
    const std::size_t lineLen = (b64Len - off < 64U) ? (b64Len - off) : 64U;
    if (!appendSlice(b64 + off, lineLen)) return false;
    if (!appendSlice("\n", 1U)) return false;
  }
  if (!appendSlice(kFooter, sizeof(kFooter) - 1U)) return false;
  outPem[pos] = '\0';
  return true;
}

}  // namespace ofsl::pal::hardware_attestation::tpm2

#endif  // OFSL_PAL_HARDWARE_ATTESTATION_TPM2_PROTO_HPP

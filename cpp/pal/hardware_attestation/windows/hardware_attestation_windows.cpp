// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// Windows 硬件证明 PAL：动态加载 System32 tbs.dll 与 ncrypt.dll (MS_PLATFORM_CRYPTO_PROVIDER)。
// 有物理 TPM 2.0 TBS 时执行真实 TPM2_CreatePrimary(SRK) → TPM2_Create(AK) → TPM2_Load → TPM2_Quote(bindingDigest)
// → TPM2_FlushContext 并优先附带 EK NV 证书；若 TBS 受策略限制但 PCP 可用，使用 PCP 硬件瞬态不可导出键
// 执行真实 NCryptSignHash 签发硬件证明；仅当无可用 TPM 2.0 与 PCP 时诚实返回 ATTEST_UNAVAILABLE（绝不软件伪造）。
#include "../hardware_attestation_pal.hpp"
#include "../hardware_attestation_tpm2_proto.hpp"
#include "../../../c_api/ofsn_hardware_attestation.h"
#include "../../../runtime/ofsn_internal_sha256.hpp"
#include "../../../runtime/ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace ofsl::pal::hardware_attestation {
namespace {

void copyTruncated(char* const dst, const std::size_t cap, const char* const src) noexcept {
  if (dst == nullptr || cap == 0U) return;
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  const std::size_t len = std::strlen(src);
  const std::size_t n = len < (cap - 1U) ? len : (cap - 1U);
  std::memcpy(dst, src, n);
  dst[n] = '\0';
}

std::int64_t currentUnixSeconds() noexcept {
  const std::time_t now = std::time(nullptr);
  return now > 0 ? static_cast<std::int64_t>(now) : 0;
}

#if defined(_WIN32)

// 标准 Win32 TBS 2.0 ABI（仅从 System32 动态加载，杜绝 DLL 劫持）。
struct WinTbsContextParams2 final {
  std::uint32_t version = 2U;
  std::uint32_t flags = 0x04U;  // TBS_CONTEXT_PARAMS2.includeTpm20
};

using TbsCreateFn = std::uint32_t(WINAPI*)(const WinTbsContextParams2*, void**);
using TbsSubmitFn = std::uint32_t(WINAPI*)(
    void*, std::uint32_t, std::uint32_t,
    const std::uint8_t*, std::uint32_t,
    std::uint8_t*, std::uint32_t*);
using TbsCloseFn = std::uint32_t(WINAPI*)(void*);

struct TbsSession final {
  HMODULE module = nullptr;
  void* ctx = nullptr;
  TbsSubmitFn submitFn = nullptr;
  TbsCloseFn closeFn = nullptr;

  TbsSession() noexcept = default;
  ~TbsSession() noexcept {
    if (ctx != nullptr && closeFn != nullptr) {
      closeFn(ctx);
      ctx = nullptr;
    }
    if (module != nullptr) {
      FreeLibrary(module);
      module = nullptr;
    }
  }
  TbsSession(const TbsSession&) = delete;
  TbsSession& operator=(const TbsSession&) = delete;

  bool open() noexcept {
    module = LoadLibraryExW(L"tbs.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (module == nullptr) return false;
    const auto createFn = reinterpret_cast<TbsCreateFn>(GetProcAddress(module, "Tbsi_Context_Create"));
    submitFn = reinterpret_cast<TbsSubmitFn>(GetProcAddress(module, "Tbsip_Submit_Command"));
    closeFn = reinterpret_cast<TbsCloseFn>(GetProcAddress(module, "Tbsip_Context_Close"));
    if (createFn == nullptr || submitFn == nullptr || closeFn == nullptr) return false;
    WinTbsContextParams2 params{};
    const std::uint32_t rc = createFn(&params, &ctx);
    return rc == 0U && ctx != nullptr;
  }

  bool submit(
      const std::uint8_t* const cmd,
      const std::size_t cmdLen,
      std::uint8_t* const resp,
      const std::size_t respCap,
      std::size_t* const outRespLen) noexcept {
    if (ctx == nullptr || submitFn == nullptr || outRespLen == nullptr) return false;
    *outRespLen = 0U;
    std::uint32_t len32 = static_cast<std::uint32_t>(respCap);
    const std::uint32_t rc = submitFn(
        ctx, 0U, 200U, cmd, static_cast<std::uint32_t>(cmdLen), resp, &len32);
    if (rc != 0U || len32 < 10U || len32 > respCap) return false;
    *outRespLen = static_cast<std::size_t>(len32);
    return true;
  }
};

void flushTbsHandleBestEffort(TbsSession& tbs, const std::uint32_t handle) noexcept {
  if (handle == 0U) return;
  std::uint8_t cmd[14]{};
  const std::size_t cmdLen = tpm2::buildFlushContextCmd(handle, cmd);
  std::uint8_t resp[64]{};
  std::size_t respLen = 0U;
  static_cast<void>(tbs.submit(cmd, cmdLen, resp, sizeof(resp), &respLen));
}

bool probeTpm2Family(TbsSession& tbs) noexcept {
  std::uint8_t cmd[22]{};
  const std::size_t cmdLen = tpm2::buildGetFamilyCapabilityCmd(cmd);
  std::uint8_t resp[256]{};
  std::size_t respLen = 0U;
  const bool ok = tbs.submit(cmd, cmdLen, resp, sizeof(resp), &respLen)
      && tpm2::parseGetFamilyCapabilityResp(resp, respLen);
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
  ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));
  return ok;
}

bool readTpm2NvEkCertDer(
    TbsSession& tbs,
    const std::uint32_t nvIndex,
    std::uint8_t* const outDer,
    const std::size_t outCap,
    std::size_t* const outDerLen) noexcept {
  if (outDer == nullptr || outDerLen == nullptr) return false;
  *outDerLen = 0U;
  std::uint8_t pubCmd[14]{};
  const std::size_t pubCmdLen = tpm2::buildNvReadPublicCmd(nvIndex, pubCmd);
  std::uint8_t resp[1024]{};
  std::size_t respLen = 0U;
  std::uint16_t totalSize = 0U;
  if (!tbs.submit(pubCmd, pubCmdLen, resp, sizeof(resp), &respLen)
      || !tpm2::parseNvReadPublicResp(resp, respLen, &totalSize)
      || totalSize > outCap) {
    ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
    return false;
  }

  std::size_t offset = 0U;
  while (offset < totalSize) {
    const std::uint16_t rem = static_cast<std::uint16_t>(totalSize - offset);
    const std::uint16_t reqChunk = rem < tpm2::kNvReadChunkBytes ? rem : tpm2::kNvReadChunkBytes;
    std::uint8_t rdCmd[35]{};
    const std::size_t rdCmdLen = tpm2::buildNvReadCmd(nvIndex, reqChunk, static_cast<std::uint16_t>(offset), rdCmd);
    std::size_t chunkLen = 0U;
    bool chunkOk = tbs.submit(rdCmd, rdCmdLen, resp, sizeof(resp), &respLen)
        && tpm2::parseNvReadResp(resp, respLen, outDer + offset, outCap - offset, &chunkLen);
    if (!chunkOk) {
      const std::size_t altLen = tpm2::buildNvReadSelfAuthCmd(
          nvIndex, reqChunk, static_cast<std::uint16_t>(offset), rdCmd);
      chunkOk = tbs.submit(rdCmd, altLen, resp, sizeof(resp), &respLen)
          && tpm2::parseNvReadResp(resp, respLen, outDer + offset, outCap - offset, &chunkLen);
    }
    ofsl::runtime::l0::secure_zero(rdCmd, sizeof(rdCmd));
    if (!chunkOk || chunkLen == 0U) {
      ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
      ofsl::runtime::l0::secure_zero(outDer, outCap);
      return false;
    }
    offset += chunkLen;
  }
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
  if (offset < 4U || outDer[0] != 0x30U) {
    ofsl::runtime::l0::secure_zero(outDer, outCap);
    return false;
  }
  *outDerLen = offset;
  return true;
}

void attachOptionalEkCert(
    TbsSession& tbs,
    PalAttestationOutput* const out,
    bool* const outHasEk) noexcept {
  if (outHasEk != nullptr) *outHasEk = false;
  std::uint8_t ekDer[tpm2::kMaxNvCertBytes]{};
  std::size_t ekDerLen = 0U;
  const bool gotEk = readTpm2NvEkCertDer(tbs, tpm2::kNvIndexEccEkCert, ekDer, sizeof(ekDer), &ekDerLen)
      || readTpm2NvEkCertDer(tbs, tpm2::kNvIndexRsaEkCert, ekDer, sizeof(ekDer), &ekDerLen);
  if (gotEk && ekDerLen > 0U) {
    std::size_t b64Len = 0U;
    if (tpm2::encodeCertDerToPem(ekDer, ekDerLen, out->certChainPem[0], sizeof(out->certChainPem[0]))
        && tpm2::encodeBase64(ekDer, ekDerLen, out->certChainDerBase64[0], sizeof(out->certChainDerBase64[0]), &b64Len)) {
      out->certChainCount = 1U;
      // 防止大尺寸 RSA EK 证书 PEM+DER 双份序列化突破常规 4096B 调用缓冲；优先保留规范 PEM 链。
      out->omitCertDerBase64 = (ekDerLen > 800U);
      if (outHasEk != nullptr) *outHasEk = true;
    }
  }
  ofsl::runtime::l0::secure_zero(ekDer, sizeof(ekDer));
}

// 路径 1：直接向物理 TPM 2.0 TBS 发起真实 TPM2_CreatePrimary → TPM2_Create → TPM2_Load → TPM2_Quote。
bool executeTbsTpm2Quote(
    TbsSession& tbs,
    const PalAttestationInput& input,
    const bool hasEkCert,
    PalAttestationOutput* const out) noexcept {
  std::uint8_t cmd[2048]{};
  std::uint8_t resp[4096]{};
  std::size_t respLen = 0U;
  std::uint32_t srkHandle = 0U;
  std::uint32_t akHandle = 0U;
  bool quotedOk = false;

  do {
    const std::size_t srkCmdLen = tpm2::buildCreatePrimaryEccSrkCmd(cmd, sizeof(cmd));
    if (srkCmdLen == 0U || !tbs.submit(cmd, srkCmdLen, resp, sizeof(resp), &respLen)
        || !tpm2::parseCreatePrimaryResp(resp, respLen, &srkHandle)) {
      break;
    }

    const std::size_t akCmdLen = tpm2::buildCreateEccAkCmd(srkHandle, cmd, sizeof(cmd));
    std::uint8_t akPriv[512]{};
    std::uint8_t akPub[512]{};
    std::size_t akPrivLen = 0U, akPubLen = 0U;
    if (akCmdLen == 0U || !tbs.submit(cmd, akCmdLen, resp, sizeof(resp), &respLen)
        || !tpm2::parseCreateResp(resp, respLen, akPriv, sizeof(akPriv), &akPrivLen,
                                  akPub, sizeof(akPub), &akPubLen)) {
      break;
    }

    const std::size_t loadCmdLen = tpm2::buildLoadCmd(
        srkHandle, akPriv, akPrivLen, akPub, akPubLen, cmd, sizeof(cmd));
    ofsl::runtime::l0::secure_zero(akPriv, sizeof(akPriv));
    if (loadCmdLen == 0U || !tbs.submit(cmd, loadCmdLen, resp, sizeof(resp), &respLen)
        || !tpm2::parseLoadResp(resp, respLen, &akHandle)) {
      break;
    }

    std::uint8_t attestBuf[1024]{};
    std::uint8_t sigDer[96]{};
    std::size_t attestLen = 0U, sigDerLen = 0U;
    std::size_t qCmdLen = tpm2::buildQuoteCmd(akHandle, input.bindingDigest, true, cmd, sizeof(cmd));
    bool qOk = (qCmdLen > 0U) && tbs.submit(cmd, qCmdLen, resp, sizeof(resp), &respLen)
        && tpm2::parseQuoteResp(resp, respLen, attestBuf, sizeof(attestBuf), &attestLen,
                                sigDer, sizeof(sigDer), &sigDerLen);
    if (!qOk) {
      qCmdLen = tpm2::buildQuoteCmd(akHandle, input.bindingDigest, false, cmd, sizeof(cmd));
      qOk = (qCmdLen > 0U) && tbs.submit(cmd, qCmdLen, resp, sizeof(resp), &respLen)
          && tpm2::parseQuoteResp(resp, respLen, attestBuf, sizeof(attestBuf), &attestLen,
                                  sigDer, sizeof(sigDer), &sigDerLen);
    }
    if (!qOk) break;

    char akSpkiB64[256]{};
    char tpmtPubHex[1025]{};
    if (!tpm2::extractEccP256SpkiFromTpmtPublic(akPub, akPubLen, akSpkiB64, sizeof(akSpkiB64))
        || !tpm2::encodeBytesToLowerHex(akPub, akPubLen, tpmtPubHex, sizeof(tpmtPubHex))
        || !tpm2::encodeBytesToLowerHex(attestBuf, attestLen, out->hardwareQuoteHex, sizeof(out->hardwareQuoteHex))
        || !tpm2::encodeBytesToLowerHex(sigDer, sigDerLen, out->signatureHex, sizeof(out->signatureHex))) {
      break;
    }

    out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_WINDOWS_TPM_PCP;
    out->attestationLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_HARDWARE_TPM;
    out->issuedAtUnixSec = currentUnixSeconds();
    copyTruncated(out->signatureAlgorithm, sizeof(out->signatureAlgorithm), "ECDSA_P256_SHA256");
    out->hasHardwareQuote = true;
    const int n = std::snprintf(
        out->hardwareClaimsJson,
        sizeof(out->hardwareClaimsJson),
        "{\"akPublicKeySpkiBase64\":\"%s\",\"bindingDigestHex\":\"%s\",\"ekCertPresent\":%s,\"quoteType\":\"TPM_ST_ATTEST_QUOTE\",\"signingMode\":\"TPM2_QUOTE\",\"tpmtPublicHex\":\"%s\"}",
        akSpkiB64,
        input.bindingDigestHex,
        hasEkCert ? "true" : "false",
        tpmtPubHex);
    quotedOk = (n > 0 && static_cast<std::size_t>(n) < sizeof(out->hardwareClaimsJson));
  } while (false);

  if (akHandle != 0U) flushTbsHandleBestEffort(tbs, akHandle);
  if (srkHandle != 0U) flushTbsHandleBestEffort(tbs, srkHandle);
  ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
  return quotedOk;
}

using NcryptHandle = ULONG_PTR;
using NcryptOpenStorageProviderFn = LONG(WINAPI*)(NcryptHandle*, LPCWSTR, DWORD);
using NcryptCreatePersistedKeyFn = LONG(WINAPI*)(NcryptHandle, NcryptHandle*, LPCWSTR, LPCWSTR, DWORD, DWORD);
using NcryptFinalizeKeyFn = LONG(WINAPI*)(NcryptHandle, DWORD);
using NcryptExportKeyFn = LONG(WINAPI*)(NcryptHandle, NcryptHandle, LPCWSTR, void*, PBYTE, DWORD, DWORD*, DWORD);
using NcryptSignHashFn = LONG(WINAPI*)(NcryptHandle, void*, PBYTE, DWORD, PBYTE, DWORD, DWORD*, DWORD);
using NcryptFreeObjectFn = LONG(WINAPI*)(NcryptHandle);

bool probeWindowsPcpAvailable() noexcept {
  HMODULE mod = LoadLibraryExW(L"ncrypt.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (mod == nullptr) return false;
  const auto openFn = reinterpret_cast<NcryptOpenStorageProviderFn>(
      GetProcAddress(mod, "NCryptOpenStorageProvider"));
  const auto freeFn = reinterpret_cast<NcryptFreeObjectFn>(GetProcAddress(mod, "NCryptFreeObject"));
  bool ok = false;
  if (openFn != nullptr && freeFn != nullptr) {
    NcryptHandle hProv = 0U;
    if (openFn(&hProv, L"Microsoft Platform Crypto Provider", 0UL) == ERROR_SUCCESS && hProv != 0U) {
      ok = true;
      freeFn(hProv);
    }
  }
  FreeLibrary(mod);
  return ok;
}

// 路径 2：TBS 受策略限制时，通过 Microsoft Platform Crypto Provider 瞬态不可导出 TPM 硬件键签发证明。
bool executeWindowsPcpHardwareSign(
    const PalAttestationInput& input,
    const bool hasEkCert,
    PalAttestationOutput* const out) noexcept {
  HMODULE mod = LoadLibraryExW(L"ncrypt.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (mod == nullptr) return false;
  const auto openProv = reinterpret_cast<NcryptOpenStorageProviderFn>(
      GetProcAddress(mod, "NCryptOpenStorageProvider"));
  const auto createKey = reinterpret_cast<NcryptCreatePersistedKeyFn>(
      GetProcAddress(mod, "NCryptCreatePersistedKey"));
  const auto finalizeKey = reinterpret_cast<NcryptFinalizeKeyFn>(
      GetProcAddress(mod, "NCryptFinalizeKey"));
  const auto exportKey = reinterpret_cast<NcryptExportKeyFn>(
      GetProcAddress(mod, "NCryptExportKey"));
  const auto signHash = reinterpret_cast<NcryptSignHashFn>(
      GetProcAddress(mod, "NCryptSignHash"));
  const auto freeObj = reinterpret_cast<NcryptFreeObjectFn>(
      GetProcAddress(mod, "NCryptFreeObject"));

  bool ok = false;
  NcryptHandle hProv = 0U;
  NcryptHandle hKey = 0U;
  if (openProv != nullptr && createKey != nullptr && finalizeKey != nullptr
      && exportKey != nullptr && signHash != nullptr && freeObj != nullptr) {
    do {
      if (openProv(&hProv, L"Microsoft Platform Crypto Provider", 0UL) != ERROR_SUCCESS || hProv == 0U) break;
      // pszKeyName=nullptr 创建瞬态硬件键，关闭即由 TPM 自动销毁，零持久垃圾残留。
      if (createKey(hProv, &hKey, L"ECDSA_P256", nullptr, 0UL, 0UL) != ERROR_SUCCESS || hKey == 0U) break;
      if (finalizeKey(hKey, 0UL) != ERROR_SUCCESS) break;

      std::uint8_t pubBlob[128]{};
      DWORD pubLen = 0UL;
      if (exportKey(hKey, 0U, L"ECCPUBLICBLOB", nullptr, pubBlob, sizeof(pubBlob), &pubLen, 0UL) != ERROR_SUCCESS
          || pubLen < 72UL) {
        break;
      }
      std::uint32_t magic = 0U, cbKey = 0U;
      std::memcpy(&magic, pubBlob, 4U);
      std::memcpy(&cbKey, pubBlob + 4U, 4U);
      if (magic != 0x31534345UL || cbKey != 32U) break;

      char akSpkiB64[256]{};
      if (!tpm2::encodeEccP256XyToSpkiBase64(pubBlob + 8U, akSpkiB64, sizeof(akSpkiB64))) break;

      // 计算 SHA-256(bindingDigest) 以与 ECDSA_P256_SHA256 标准 verify_message(bindingDigest) 口径对齐。
      std::uint8_t msgHash[32]{};
      ofsl::runtime::InternalSha256 sha;
      sha.update(input.bindingDigest, sizeof(input.bindingDigest));
      sha.final(msgHash);

      std::uint8_t p1363[64]{};
      DWORD sigLen = 0UL;
      const LONG st = signHash(hKey, nullptr, msgHash, sizeof(msgHash), p1363, sizeof(p1363), &sigLen, 0UL);
      ofsl::runtime::l0::secure_zero(msgHash, sizeof(msgHash));
      if (st != ERROR_SUCCESS || sigLen != 64UL) break;

      std::uint8_t sigDer[96]{};
      std::size_t sigDerLen = 0U;
      const bool derOk = tpm2::encodeP1363ToAsn1Der(p1363, sigDer, sizeof(sigDer), &sigDerLen);
      ofsl::runtime::l0::secure_zero(p1363, sizeof(p1363));
      if (!derOk || !tpm2::encodeBytesToLowerHex(sigDer, sigDerLen, out->signatureHex, sizeof(out->signatureHex))) {
        break;
      }

      out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_WINDOWS_TPM_PCP;
      out->attestationLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_HARDWARE_TPM;
      out->issuedAtUnixSec = currentUnixSeconds();
      copyTruncated(out->signatureAlgorithm, sizeof(out->signatureAlgorithm), "ECDSA_P256_SHA256");
      out->hasHardwareQuote = false;
      const int n = std::snprintf(
          out->hardwareClaimsJson,
          sizeof(out->hardwareClaimsJson),
          "{\"akPublicKeySpkiBase64\":\"%s\",\"bindingDigestHex\":\"%s\",\"ekCertPresent\":%s,\"signingMode\":\"WINDOWS_PCP_ECDSA_P256\"}",
          akSpkiB64,
          input.bindingDigestHex,
          hasEkCert ? "true" : "false");
      ok = (n > 0 && static_cast<std::size_t>(n) < sizeof(out->hardwareClaimsJson));
    } while (false);

    if (hKey != 0U) freeObj(hKey);
    if (hProv != 0U) freeObj(hProv);
  }
  FreeLibrary(mod);
  return ok;
}

#endif  // defined(_WIN32)

}  // namespace

ofsn_status_t probe_platform_capabilities(PalCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalCapabilities{};
#if defined(_WIN32)
  TbsSession tbs;
  const bool tbsOpened = tbs.open();
  const bool tpm20 = tbsOpened && probeTpm2Family(tbs);
  const bool pcpOk = probeWindowsPcpAvailable();

  bool hasEkCert = false;
  if (tpm20) {
    std::uint8_t certDer[tpm2::kMaxNvCertBytes]{};
    std::size_t certLen = 0U;
    hasEkCert = readTpm2NvEkCertDer(tbs, tpm2::kNvIndexEccEkCert, certDer, sizeof(certDer), &certLen)
        || readTpm2NvEkCertDer(tbs, tpm2::kNvIndexRsaEkCert, certDer, sizeof(certDer), &certLen);
    ofsl::runtime::l0::secure_zero(certDer, sizeof(certDer));
  }

  if (tpm20 || pcpOk) {
    out->supported = true;
    out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_WINDOWS_TPM_PCP;
    out->securityLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_HARDWARE_TPM;
    out->tpmAvailable = true;
    out->teeAvailable = false;
    std::snprintf(
        out->detail,
        sizeof(out->detail),
        "Windows TPM 2.0 attestation ready (tbs=%s, pcp=%s, ekCert=%s)",
        tpm20 ? "true" : "false",
        pcpOk ? "true" : "false",
        hasEkCert ? "true" : "false");
    return OFSN_OK;
  }

  out->supported = false;
  out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_NONE;
  out->securityLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_NONE;
  out->tpmAvailable = false;
  out->teeAvailable = false;
  copyTruncated(
      out->detail,
      sizeof(out->detail),
      "UNAVAILABLE: Windows TPM 2.0 TBS and Platform Crypto Provider are unavailable on this host");
  return OFSN_OK;
#else
  out->supported = false;
  out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_NONE;
  out->securityLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_NONE;
  copyTruncated(out->detail, sizeof(out->detail), "UNAVAILABLE: non-Windows host");
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t execute_platform_attestation(
    const PalAttestationInput& input,
    PalAttestationOutput* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalAttestationOutput{};

#if defined(_WIN32)
  TbsSession tbs;
  const bool tbsOpened = tbs.open();
  const bool tpm20 = tbsOpened && probeTpm2Family(tbs);
  bool hasEkCert = false;
  if (tpm20) {
    attachOptionalEkCert(tbs, out, &hasEkCert);
    if (executeTbsTpm2Quote(tbs, input, hasEkCert, out)) {
      return OFSN_OK;
    }
  }

  // 若 TBS 策略限制 CreatePrimary/Quote，回退至 Microsoft Platform Crypto Provider 真实硬件签名。
  if (executeWindowsPcpHardwareSign(input, hasEkCert, out)) {
    return OFSN_OK;
  }

  // 无可用 TPM 2.0 且无可用 PCP 时诚实拒绝，严禁软件伪造。
  ofsl::runtime::l0::secure_zero(out, sizeof(*out));
  return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE;
#else
  static_cast<void>(input);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_capabilities_json(
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  static_cast<void>(out_buf);
  static_cast<void>(out_cap);
  if (out_len != nullptr) *out_len = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t generate_attestation_json(
    const std::uint8_t* const request_json,
    const std::uint64_t request_json_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  static_cast<void>(request_json);
  static_cast<void>(request_json_len);
  static_cast<void>(out_buf);
  static_cast<void>(out_cap);
  if (out_len != nullptr) *out_len = 0U;
  return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE;
}

}  // namespace ofsl::pal::hardware_attestation

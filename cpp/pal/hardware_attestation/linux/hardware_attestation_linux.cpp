// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// Linux 硬件证明 PAL：以 O_NONBLOCK + fstat 严格校验 /dev/tpmrm0 字符设备并执行真实 TPM 2.0 原始帧
// TPM2_CreatePrimary(SRK) → TPM2_Create(AK) → TPM2_Load → TPM2_Quote(bindingDigest) → TPM2_FlushContext；
// 无设备或无权限访问时诚实报告不可用，绝不软件伪造假证明。
#include "../hardware_attestation_pal.hpp"
#include "../hardware_attestation_tpm2_proto.hpp"
#include "../../../c_api/ofsn_hardware_attestation.h"
#include "../../../runtime/ofsn_l0_security.hpp"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>

#if defined(__linux__)
#include <fcntl.h>
#include <poll.h>
#include <sys/stat.h>
#include <unistd.h>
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

#if defined(__linux__)

bool waitFdReady(const int fd, const short events, const int timeoutMs) noexcept {
  struct pollfd pfd{};
  pfd.fd = fd;
  pfd.events = events;
  while (true) {
    const int rc = poll(&pfd, 1, timeoutMs);
    if (rc < 0) {
      if (errno == EINTR) continue;
      return false;
    }
    if (rc == 0) return false;
    return (pfd.revents & events) != 0;
  }
}

bool writeAllNonBlock(const int fd, const std::uint8_t* const data, const std::size_t len) noexcept {
  std::size_t written = 0U;
  while (written < len) {
    if (!waitFdReady(fd, POLLOUT, 2000)) return false;
    const ssize_t n = write(fd, data + written, len - written);
    if (n < 0) {
      if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) continue;
      return false;
    }
    if (n == 0) return false;
    written += static_cast<std::size_t>(n);
  }
  return true;
}

bool readTpmResponseNonBlock(
    const int fd,
    std::uint8_t* const outBuf,
    const std::size_t outCap,
    std::size_t* const outLen) noexcept {
  *outLen = 0U;
  std::size_t total = 0U;
  std::size_t expected = 10U;
  while (total < expected && total < outCap) {
    if (!waitFdReady(fd, POLLIN, 3000)) return false;
    const ssize_t n = read(fd, outBuf + total, outCap - total);
    if (n < 0) {
      if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK) continue;
      return false;
    }
    if (n == 0) break;
    total += static_cast<std::size_t>(n);
    if (total >= 10U) {
      const std::uint32_t respSize = tpm2::loadBe32(outBuf + 2U);
      if (respSize < 10U || respSize > outCap) return false;
      expected = static_cast<std::size_t>(respSize);
    }
  }
  if (total < 10U || total < expected) return false;
  *outLen = expected;
  return true;
}

bool submitLinuxTpmFrame(
    const int fd,
    const std::uint8_t* const cmd,
    const std::size_t cmdLen,
    std::uint8_t* const resp,
    const std::size_t respCap,
    std::size_t* const outRespLen) noexcept {
  if (!writeAllNonBlock(fd, cmd, cmdLen)) return false;
  return readTpmResponseNonBlock(fd, resp, respCap, outRespLen);
}

void flushLinuxTpmHandle(const int fd, const std::uint32_t handle) noexcept {
  if (fd < 0 || handle == 0U) return;
  std::uint8_t cmd[14]{};
  const std::size_t len = tpm2::buildFlushContextCmd(handle, cmd);
  std::uint8_t resp[64]{};
  std::size_t respLen = 0U;
  static_cast<void>(submitLinuxTpmFrame(fd, cmd, len, resp, sizeof(resp), &respLen));
}

int openVerifiedTpmCharDevice(int* const outErrno) noexcept {
  if (outErrno != nullptr) *outErrno = 0;
  const int fd = open("/dev/tpmrm0", O_RDWR | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW);
  if (fd < 0) {
    if (outErrno != nullptr) *outErrno = errno;
    return -1;
  }
  struct stat st{};
  if (fstat(fd, &st) != 0 || !S_ISCHR(st.st_mode)) {
    close(fd);
    if (outErrno != nullptr) *outErrno = ENODEV;
    return -1;
  }
  return fd;
}

bool probeLinuxTpm2Family(const int fd) noexcept {
  std::uint8_t cmd[22]{};
  const std::size_t cmdLen = tpm2::buildGetFamilyCapabilityCmd(cmd);
  std::uint8_t resp[256]{};
  std::size_t respLen = 0U;
  const bool ok = submitLinuxTpmFrame(fd, cmd, cmdLen, resp, sizeof(resp), &respLen)
      && tpm2::parseGetFamilyCapabilityResp(resp, respLen);
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
  ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));
  return ok;
}

bool readLinuxNvEkCertDer(
    const int fd,
    const std::uint32_t nvIndex,
    std::uint8_t* const outDer,
    const std::size_t outCap,
    std::size_t* const outDerLen) noexcept {
  *outDerLen = 0U;
  std::uint8_t pubCmd[14]{};
  const std::size_t pubCmdLen = tpm2::buildNvReadPublicCmd(nvIndex, pubCmd);
  std::uint8_t resp[1024]{};
  std::size_t respLen = 0U;
  std::uint16_t totalSize = 0U;
  if (!submitLinuxTpmFrame(fd, pubCmd, pubCmdLen, resp, sizeof(resp), &respLen)
      || !tpm2::parseNvReadPublicResp(resp, respLen, &totalSize)
      || totalSize > outCap) {
    return false;
  }
  std::size_t offset = 0U;
  while (offset < totalSize) {
    const std::uint16_t rem = static_cast<std::uint16_t>(totalSize - offset);
    const std::uint16_t reqChunk = rem < tpm2::kNvReadChunkBytes ? rem : tpm2::kNvReadChunkBytes;
    std::uint8_t rdCmd[35]{};
    const std::size_t rdCmdLen = tpm2::buildNvReadCmd(nvIndex, reqChunk, static_cast<std::uint16_t>(offset), rdCmd);
    std::size_t chunkLen = 0U;
    bool chunkOk = submitLinuxTpmFrame(fd, rdCmd, rdCmdLen, resp, sizeof(resp), &respLen)
        && tpm2::parseNvReadResp(resp, respLen, outDer + offset, outCap - offset, &chunkLen);
    if (!chunkOk) {
      const std::size_t altLen = tpm2::buildNvReadSelfAuthCmd(
          nvIndex, reqChunk, static_cast<std::uint16_t>(offset), rdCmd);
      chunkOk = submitLinuxTpmFrame(fd, rdCmd, altLen, resp, sizeof(resp), &respLen)
          && tpm2::parseNvReadResp(resp, respLen, outDer + offset, outCap - offset, &chunkLen);
    }
    if (!chunkOk || chunkLen == 0U) return false;
    offset += chunkLen;
  }
  if (offset < 4U || outDer[0] != 0x30U) return false;
  *outDerLen = offset;
  return true;
}

bool probeLinuxNvEkCertExists(const int fd, const std::uint32_t nvIndex) noexcept {
  std::uint8_t cmd[14]{};
  const std::size_t cmdLen = tpm2::buildNvReadPublicCmd(nvIndex, cmd);
  std::uint8_t resp[1024]{};
  std::size_t respLen = 0U;
  std::uint16_t dataSize = 0U;
  const bool ok = submitLinuxTpmFrame(fd, cmd, cmdLen, resp, sizeof(resp), &respLen)
      && tpm2::parseNvReadPublicResp(resp, respLen, &dataSize);
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
  ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));
  return ok;
}

#endif  // defined(__linux__)

}  // namespace

ofsn_status_t probe_platform_capabilities(PalCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalCapabilities{};
#if defined(__linux__)
  int openErr = 0;
  const int fd = openVerifiedTpmCharDevice(&openErr);
  if (fd < 0) {
    out->supported = false;
    out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_NONE;
    out->securityLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_NONE;
    out->tpmAvailable = false;
    out->teeAvailable = false;
    copyTruncated(
        out->detail,
        sizeof(out->detail),
        (openErr == EACCES || openErr == EPERM)
            ? "UNAVAILABLE: /dev/tpmrm0 permission denied (requires tss/root access)"
            : "UNAVAILABLE: /dev/tpmrm0 character device not present on this Linux host");
    return OFSN_OK;
  }

  const bool isTpm2 = probeLinuxTpm2Family(fd);
  const bool hasEkNv = isTpm2
      && (probeLinuxNvEkCertExists(fd, tpm2::kNvIndexEccEkCert)
          || probeLinuxNvEkCertExists(fd, tpm2::kNvIndexRsaEkCert));
  close(fd);

  if (isTpm2) {
    out->supported = true;
    out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_LINUX_TPM2_CHARDEV;
    out->securityLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_HARDWARE_TPM;
    out->tpmAvailable = true;
    out->teeAvailable = false;
    copyTruncated(
        out->detail,
        sizeof(out->detail),
        hasEkNv
            ? "Linux /dev/tpmrm0 TPM 2.0 device ready for real TPM2_Quote with EK NV certificate"
            : "Linux /dev/tpmrm0 TPM 2.0 device ready for real TPM2_Quote (EK NV certificate not provisioned)");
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
      "UNAVAILABLE: /dev/tpmrm0 did not respond with valid TPM 2.0 family capability");
  return OFSN_OK;
#else
  out->supported = false;
  out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_NONE;
  out->securityLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_NONE;
  copyTruncated(out->detail, sizeof(out->detail), "UNAVAILABLE: non-Linux host");
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t execute_platform_attestation(
    const PalAttestationInput& input,
    PalAttestationOutput* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalAttestationOutput{};

#if defined(__linux__)
  int openErr = 0;
  const int fd = openVerifiedTpmCharDevice(&openErr);
  if (fd < 0) return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE;
  if (!probeLinuxTpm2Family(fd)) {
    close(fd);
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE;
  }

  bool hasEkCert = false;
  {
    std::uint8_t ekDer[tpm2::kMaxNvCertBytes]{};
    std::size_t ekDerLen = 0U;
    if (readLinuxNvEkCertDer(fd, tpm2::kNvIndexEccEkCert, ekDer, sizeof(ekDer), &ekDerLen)
        || readLinuxNvEkCertDer(fd, tpm2::kNvIndexRsaEkCert, ekDer, sizeof(ekDer), &ekDerLen)) {
      std::size_t b64Len = 0U;
      if (tpm2::encodeCertDerToPem(ekDer, ekDerLen, out->certChainPem[0], sizeof(out->certChainPem[0]))
          && tpm2::encodeBase64(ekDer, ekDerLen, out->certChainDerBase64[0], sizeof(out->certChainDerBase64[0]), &b64Len)) {
        out->certChainCount = 1U;
        out->omitCertDerBase64 = (ekDerLen > 800U);
        hasEkCert = true;
      }
    }
    ofsl::runtime::l0::secure_zero(ekDer, sizeof(ekDer));
  }

  std::uint8_t cmd[2048]{};
  std::uint8_t resp[4096]{};
  std::size_t respLen = 0U;
  std::uint32_t srkHandle = 0U;
  std::uint32_t akHandle = 0U;
  bool quotedOk = false;

  do {
    const std::size_t srkCmdLen = tpm2::buildCreatePrimaryEccSrkCmd(cmd, sizeof(cmd));
    if (srkCmdLen == 0U || !submitLinuxTpmFrame(fd, cmd, srkCmdLen, resp, sizeof(resp), &respLen)
        || !tpm2::parseCreatePrimaryResp(resp, respLen, &srkHandle)) {
      break;
    }

    const std::size_t akCmdLen = tpm2::buildCreateEccAkCmd(srkHandle, cmd, sizeof(cmd));
    std::uint8_t akPriv[512]{};
    std::uint8_t akPub[512]{};
    std::size_t akPrivLen = 0U, akPubLen = 0U;
    if (akCmdLen == 0U || !submitLinuxTpmFrame(fd, cmd, akCmdLen, resp, sizeof(resp), &respLen)
        || !tpm2::parseCreateResp(resp, respLen, akPriv, sizeof(akPriv), &akPrivLen,
                                  akPub, sizeof(akPub), &akPubLen)) {
      break;
    }

    const std::size_t loadCmdLen = tpm2::buildLoadCmd(
        srkHandle, akPriv, akPrivLen, akPub, akPubLen, cmd, sizeof(cmd));
    ofsl::runtime::l0::secure_zero(akPriv, sizeof(akPriv));
    if (loadCmdLen == 0U || !submitLinuxTpmFrame(fd, cmd, loadCmdLen, resp, sizeof(resp), &respLen)
        || !tpm2::parseLoadResp(resp, respLen, &akHandle)) {
      break;
    }

    std::uint8_t attestBuf[1024]{};
    std::uint8_t sigDer[96]{};
    std::size_t attestLen = 0U, sigDerLen = 0U;
    std::size_t qCmdLen = tpm2::buildQuoteCmd(akHandle, input.bindingDigest, true, cmd, sizeof(cmd));
    bool qOk = (qCmdLen > 0U) && submitLinuxTpmFrame(fd, cmd, qCmdLen, resp, sizeof(resp), &respLen)
        && tpm2::parseQuoteResp(resp, respLen, attestBuf, sizeof(attestBuf), &attestLen,
                                sigDer, sizeof(sigDer), &sigDerLen);
    if (!qOk) {
      qCmdLen = tpm2::buildQuoteCmd(akHandle, input.bindingDigest, false, cmd, sizeof(cmd));
      qOk = (qCmdLen > 0U) && submitLinuxTpmFrame(fd, cmd, qCmdLen, resp, sizeof(resp), &respLen)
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

    out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_LINUX_TPM2_CHARDEV;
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

  if (akHandle != 0U) flushLinuxTpmHandle(fd, akHandle);
  if (srkHandle != 0U) flushLinuxTpmHandle(fd, srkHandle);
  close(fd);
  ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));

  if (!quotedOk) {
    ofsl::runtime::l0::secure_zero(out, sizeof(*out));
    return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_HARDWARE_FAILED;
  }
  return OFSN_OK;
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

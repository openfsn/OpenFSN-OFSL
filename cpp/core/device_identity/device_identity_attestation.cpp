// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// device_identity.verifyAttestation 离线真密码学防伪主入口：
// 串联四道防线与三项防伪锚点（Root CA 链验证、硬件不可导出证明、上下文绑定重算与真签名校验、
// 防回拨时间窗/防降级/热更新 CRL 吊销核验），零 CBOR/COSE 代码、零未授权 STL、零裸异常、无全局可变状态。
#include "device_identity_attestation.hpp"
#include "device_identity_attestation_codec.hpp"
#include "device_identity_attestation_proofs.hpp"

#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"

#include <botan/certstor.h>
#include <botan/ocsp.h>
#include <botan/pkix_enums.h>
#include <botan/x509cert.h>
#include <botan/x509path.h>

#include <chrono>
#include <cstddef>
#include <cstdint>
#include <utility>

namespace ofsl::device_identity {
namespace attest_detail {
namespace {

int hexCharToNibble(const char c) noexcept {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

void storeBe32(std::uint8_t out[4], const std::uint32_t v) noexcept {
  out[0] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
  out[1] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
  out[2] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  out[3] = static_cast<std::uint8_t>(v & 0xFFU);
}

void updateLenPrefixed(
    ofsl::runtime::InternalSha256& sha,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  std::uint8_t be[4]{};
  storeBe32(be, static_cast<std::uint32_t>(len));
  sha.update(be, 4U);
  if (len > 0U) sha.update(data, len);
}

void addUniqueReason(
    ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& reasons,
    const char* const code) {
  if (code == nullptr || reasons.size() >= 32U) return;
  for (const auto& existing : reasons) {
    if (existing == code) return;
  }
  reasons.emplace_back(code);
}

}  // namespace

void computeExpectedBindingDigest(
    const std::uint8_t* const nonceBytes,
    const std::size_t nonceLen,
    const char* const fpHexLower64,
    const char* const principalId,
    const std::size_t principalLen,
    const char* const appId,
    const std::size_t appLen,
    const std::uint32_t keyVersion,
    const char* const sessionContext,
    const std::size_t sessionLen,
    std::uint8_t outDigest[32],
    char outHex65[65]) noexcept {
  ofsl::runtime::InternalSha256 sha;
  sha.update(reinterpret_cast<const std::uint8_t*>(kBindingDomainPrefix), sizeof(kBindingDomainPrefix));
  updateLenPrefixed(sha, nonceBytes, nonceLen);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(fpHexLower64), 64U);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(principalId), principalLen);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(appId), appLen);
  std::uint8_t kvBe[4]{};
  storeBe32(kvBe, keyVersion);
  sha.update(kvBe, 4U);
  updateLenPrefixed(sha, reinterpret_cast<const std::uint8_t*>(sessionContext), sessionLen);
  sha.final(outDigest);

  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < 32U; ++i) {
    outHex65[i * 2U] = kHex[(outDigest[i] >> 4U) & 0x0FU];
    outHex65[i * 2U + 1U] = kHex[outDigest[i] & 0x0FU];
  }
  outHex65[64] = '\0';
}

bool isHexAsciiWhitespace(const char c) noexcept {
  return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

bool stripDelimitersToLowerHex(
    const char* const raw,
    const std::size_t rawLen,
    ofsl::ofstd::TextStorage& outCompact) {
  outCompact.clear();
  if (raw == nullptr || rawLen == 0U) return false;
  std::size_t i = 0U;
  while (i < rawLen && isHexAsciiWhitespace(raw[i])) ++i;
  if (i + 2U <= rawLen && raw[i] == '0' && (raw[i + 1U] == 'x' || raw[i + 1U] == 'X')) {
    i += 2U;
  }
  outCompact.reserve(rawLen - i);
  static constexpr char kHex[] = "0123456789abcdef";
  for (; i < rawLen; ++i) {
    const char c = raw[i];
    if (isHexAsciiWhitespace(c) || c == ':' || c == '-') continue;
    const int nib = hexCharToNibble(c);
    if (nib < 0) {
      outCompact.clear();
      return false;
    }
    outCompact.push_back(kHex[static_cast<std::size_t>(nib)]);
  }
  return !outCompact.empty();
}

bool normalizeSerialHexText(
    const char* const raw,
    const std::size_t rawLen,
    ofsl::ofstd::TextStorage& outNormalized) {
  outNormalized.clear();
  ofsl::ofstd::TextStorage compact;
  if (!stripDelimitersToLowerHex(raw, rawLen, compact)) return false;
  if ((compact.size() % 2U) != 0U) compact.insert(compact.begin(), '0');
  std::size_t start = 0U;
  while (start + 2U < compact.size() && compact[start] == '0' && compact[start + 1U] == '0') start += 2U;
  outNormalized.assign(compact.data() + start, compact.size() - start);
  return true;
}

bool normalizeSpkiSha256HexText(
    const char* const raw,
    const std::size_t rawLen,
    ofsl::ofstd::TextStorage& outNormalized) {
  outNormalized.clear();
  ofsl::ofstd::TextStorage compact;
  if (!stripDelimitersToLowerHex(raw, rawLen, compact)) return false;
  if ((compact.size() % 2U) != 0U || compact.size() != 64U) return false;
  outNormalized = std::move(compact);
  return true;
}

bool decodeHexToBytes(
    const char* const hex,
    const std::size_t hexLen,
    ofsl::ofstd::ValueStorage<std::uint8_t>& outBytes,
    ofsl::ofstd::TextStorage* const outLowerHex) {
  outBytes.clear();
  if (outLowerHex != nullptr) outLowerHex->clear();
  if (hex == nullptr || hexLen == 0U || (hexLen % 2U) != 0U) return false;
  const std::size_t byteLen = hexLen / 2U;
  outBytes.resize(byteLen);
  if (outLowerHex != nullptr) outLowerHex->reserve(hexLen);
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < byteLen; ++i) {
    const int hi = hexCharToNibble(hex[i * 2U]);
    const int lo = hexCharToNibble(hex[i * 2U + 1U]);
    if (hi < 0 || lo < 0) {
      outBytes.clear();
      if (outLowerHex != nullptr) outLowerHex->clear();
      return false;
    }
    outBytes[i] = static_cast<std::uint8_t>((hi << 4) | lo);
    if (outLowerHex != nullptr) {
      outLowerHex->push_back(kHex[static_cast<std::size_t>(hi)]);
      outLowerHex->push_back(kHex[static_cast<std::size_t>(lo)]);
    }
  }
  return true;
}

}  // namespace attest_detail

ofsn_status_t verifyAttestation(
    const std::uint8_t* const input,
    const std::uint64_t input_len,
    const std::uint8_t* const policy,
    const std::uint64_t policy_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && input_len != 0U) return OFSN_ERR_NULL_PTR;
  if (policy == nullptr && policy_len != 0U) return OFSN_ERR_NULL_PTR;

  ofsn_status_t finalStatus = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    AttestationVerificationInput parsedInput{};
    if (const ofsn_status_t s = attest_detail::parseAttestationInputJson(input, input_len, &parsedInput); s != OFSN_OK) {
      finalStatus = s;
      return;
    }
    AttestationVerificationPolicy parsedPolicy{};
    if (const ofsn_status_t s = attest_detail::parseAttestationPolicyJson(policy, policy_len, &parsedPolicy); s != OFSN_OK) {
      finalStatus = s;
      return;
    }

    AttestationVerificationResult result{};
    result.timeWindowValid = true;
    result.bindingsMatched = true;

    // 1. 时间防回拨与偏差窗校验（仅采信 policy.authoritativeNowUnixSec，禁用本地不可信时钟）。
    constexpr std::int64_t kMaxSafeEpochSec = 9'000'000'000LL;
    if (parsedPolicy.authoritativeNowUnixSec <= 0
        || parsedPolicy.authoritativeNowUnixSec > kMaxSafeEpochSec
        || parsedPolicy.minAcceptedTimestampUnixSec <= 0
        || parsedPolicy.authoritativeNowUnixSec < parsedPolicy.minAcceptedTimestampUnixSec
        || parsedInput.issuedAtUnixSec <= 0
        || parsedInput.issuedAtUnixSec < parsedPolicy.minAcceptedTimestampUnixSec) {
      result.timeWindowValid = false;
      attest_detail::addUniqueReason(result.reasons, "CLOCK_ROLLBACK_OR_SKEW");
    } else {
      const std::int64_t diff = parsedPolicy.authoritativeNowUnixSec >= parsedInput.issuedAtUnixSec
          ? (parsedPolicy.authoritativeNowUnixSec - parsedInput.issuedAtUnixSec)
          : (parsedInput.issuedAtUnixSec - parsedPolicy.authoritativeNowUnixSec);
      if (diff > static_cast<std::int64_t>(parsedPolicy.maxClockSkewSec)) {
        result.timeWindowValid = false;
        attest_detail::addUniqueReason(result.reasons, "CLOCK_ROLLBACK_OR_SKEW");
      }
    }

    // 2. 锚点 ③ 前置：会话上下文、挑战随机数与主体/应用/指纹常时间比对，并按策略期望值重算绑定摘要。
    if (parsedInput.schemaVersion != attest_detail::kSupportedAttestSchemaVersion) {
      result.bindingsMatched = false;
      attest_detail::addUniqueReason(result.reasons, "UNSUPPORTED_SCHEMA_VERSION");
    }

    ofsl::ofstd::ValueStorage<std::uint8_t> expectedNonceBytes, inputNonceBytes, expectedFpBytes, inputFpBytes;
    ofsl::ofstd::TextStorage expectedNonceLower, inputNonceLower, expectedFpLower, inputFpLower;
    const bool expectedNonceOk = attest_detail::decodeHexToBytes(
        parsedPolicy.expectedNonceHex.data(), parsedPolicy.expectedNonceHex.size(), expectedNonceBytes, &expectedNonceLower)
        && expectedNonceBytes.size() >= 16U
        && !attest_detail::bytesAllZero(expectedNonceBytes.data(), expectedNonceBytes.size());
    const bool inputNonceOk = attest_detail::decodeHexToBytes(
        parsedInput.nonceHex.data(), parsedInput.nonceHex.size(), inputNonceBytes, &inputNonceLower);
    const bool expectedFpOk = attest_detail::decodeHexToBytes(
        parsedPolicy.expectedFingerprintDigestHex.data(), parsedPolicy.expectedFingerprintDigestHex.size(),
        expectedFpBytes, &expectedFpLower) && expectedFpBytes.size() == 32U;
    const bool inputFpOk = attest_detail::decodeHexToBytes(
        parsedInput.fingerprintDigestHex.data(), parsedInput.fingerprintDigestHex.size(),
        inputFpBytes, &inputFpLower) && inputFpBytes.size() == 32U;

    if (!expectedNonceOk || !inputNonceOk || !attest_detail::ctEqualText(inputNonceLower, expectedNonceLower)
        || !expectedFpOk || !inputFpOk || !attest_detail::ctEqualText(inputFpLower, expectedFpLower)
        || parsedPolicy.expectedPrincipalId.empty()
        || !attest_detail::ctEqualText(parsedInput.principalId, parsedPolicy.expectedPrincipalId)
        || parsedPolicy.expectedAppId.empty()
        || !attest_detail::ctEqualText(parsedInput.appId, parsedPolicy.expectedAppId)
        || parsedPolicy.expectedSessionContext.empty()
        || !attest_detail::ctEqualText(parsedInput.sessionContext, parsedPolicy.expectedSessionContext)) {
      result.bindingsMatched = false;
      attest_detail::addUniqueReason(result.reasons, "SESSION_CONTEXT_MISMATCH");
    }

    if (parsedInput.keyVersion < 1U || parsedInput.keyVersion < parsedPolicy.minKeyVersion) {
      attest_detail::addUniqueReason(result.reasons, "SECURITY_LEVEL_OR_VERSION_DOWNGRADE");
    }

    std::uint8_t expectedBindingDigest[32]{};
    char expectedBindingDigestHex[65]{};
    if (expectedNonceOk && expectedFpOk) {
      attest_detail::computeExpectedBindingDigest(
          expectedNonceBytes.data(), expectedNonceBytes.size(),
          expectedFpLower.data(),
          parsedPolicy.expectedPrincipalId.data(), parsedPolicy.expectedPrincipalId.size(),
          parsedPolicy.expectedAppId.data(), parsedPolicy.expectedAppId.size(),
          parsedInput.keyVersion,
          parsedPolicy.expectedSessionContext.data(), parsedPolicy.expectedSessionContext.size(),
          expectedBindingDigest, expectedBindingDigestHex);
    }

    attest_detail::ParsedClaimsHints claimsHints{};
    if (!attest_detail::parseHardwareClaimsHints(parsedInput.hardwareClaimsJson, &claimsHints)) {
      result.bindingsMatched = false;
      attest_detail::addUniqueReason(result.reasons, "INVALID_HARDWARE_CLAIMS");
    } else if (claimsHints.hasBindingDigestHex) {
      ofsl::ofstd::ValueStorage<std::uint8_t> claimedDigest;
      if (!attest_detail::decodeHexToBytes(claimsHints.bindingDigestHex.data(), claimsHints.bindingDigestHex.size(), claimedDigest)
          || claimedDigest.size() != 32U
          || !ofsl::runtime::l0::ct_equal(claimedDigest.data(), expectedBindingDigest, 32U)) {
        result.bindingsMatched = false;
        attest_detail::addUniqueReason(result.reasons, "SESSION_CONTEXT_MISMATCH");
      }
    }

    // 3. 锚点 ①：受信任硬件厂商 Root CA 证书链 X.509 路径验证。
    ofsl::ofstd::ValueStorage<Botan::X509_Certificate> endCerts;
    bool certParseFailed = false;
    if (!parsedInput.certificateChainPem.empty()) {
      endCerts.reserve(parsedInput.certificateChainPem.size());
      for (const auto& pem : parsedInput.certificateChainPem) {
        Botan::X509_Certificate cert;
        if (!attest_detail::parseBotanCertFromBytes(reinterpret_cast<const std::uint8_t*>(pem.data()), pem.size(), cert)) {
          certParseFailed = true;
          break;
        }
        endCerts.push_back(std::move(cert));
      }
    } else if (!parsedInput.certificateChainDerBase64.empty()) {
      endCerts.reserve(parsedInput.certificateChainDerBase64.size());
      for (const auto& b64 : parsedInput.certificateChainDerBase64) {
        Botan::X509_Certificate cert;
        if (!attest_detail::parseBotanCertFromDerBase64(b64, cert)) {
          certParseFailed = true;
          break;
        }
        endCerts.push_back(std::move(cert));
      }
    }

    if (!endCerts.empty()) {
      const Botan::X509_Certificate& leaf = endCerts[0];
      result.leafSubject = leaf.subject_dn().to_string();
      ofsl::ofstd::TextStorage serialNorm;
      if (attest_detail::formatCertSerialNormalized(leaf, serialNorm)) result.leafSerialHex = std::move(serialNorm);
      const auto& leafSpki = leaf.subject_public_key_info();
      ofsl::ofstd::TextStorage leafSpkiHex;
      attest_detail::computeSha256Hex(leafSpki.data(), leafSpki.size(), leafSpkiHex);
      result.leafSpkiSha256Hex = std::move(leafSpkiHex);
    }

    Botan::Certificate_Store_In_Memory trustStore;
    bool trustStoreValid = true;
    if (parsedPolicy.trustedRootCaPems.empty()) {
      trustStoreValid = false;
      attest_detail::addUniqueReason(result.reasons, "TRUST_ANCHOR_MISSING");
    } else {
      for (const auto& rootPem : parsedPolicy.trustedRootCaPems) {
        Botan::X509_Certificate rootCert;
        if (!attest_detail::parseBotanCertFromBytes(reinterpret_cast<const std::uint8_t*>(rootPem.data()), rootPem.size(), rootCert)) {
          trustStoreValid = false;
          attest_detail::addUniqueReason(result.reasons, "UNTRUSTED_ROOT_CA");
          break;
        }
        trustStore.add_certificate(rootCert);
      }
    }

    ofsl::ofstd::ValueStorage<Botan::X509_Certificate> validatedPathCerts;
    if (certParseFailed || endCerts.empty()) {
      attest_detail::addUniqueReason(result.reasons, "UNTRUSTED_ROOT_CA");
    } else if (trustStoreValid) {
      const std::int64_t safeNow = parsedPolicy.authoritativeNowUnixSec > 0 ? parsedPolicy.authoritativeNowUnixSec : 1LL;
      const auto verifyTime = std::chrono::system_clock::time_point(std::chrono::seconds(safeNow));
      const Botan::Path_Validation_Restrictions restrictions(false, 110U);
      const ofsl::ofstd::ValueStorage<ofsl::ofstd::Optional<Botan::OCSP::Response>> noOcsp;
      const auto pathResult = Botan::x509_path_validate(
          endCerts, restrictions, trustStore, "", Botan::Usage_Type::UNSPECIFIED,
          verifyTime, std::chrono::milliseconds(0), noOcsp);

      const Botan::X509_Certificate& leafCert = endCerts[0];
      const auto ku = leafCert.constraints();
      const bool leafCanSign = ku.empty() || ku.includes(Botan::Key_Constraints::DigitalSignature);

      if (pathResult.successful_validation() && !leafCert.is_CA_cert() && leafCanSign
          && pathResult.cert_path().size() >= 2U) {
        result.chainVerified = true;
        validatedPathCerts = pathResult.cert_path();
      } else {
        result.chainVerified = false;
        const auto code = pathResult.result();
        if (code == Botan::Certificate_Status_Code::CERT_HAS_EXPIRED
            || code == Botan::Certificate_Status_Code::CERT_NOT_YET_VALID
            || code == Botan::Certificate_Status_Code::TRUSTED_CERT_HAS_EXPIRED
            || code == Botan::Certificate_Status_Code::TRUSTED_CERT_NOT_YET_VALID) {
          result.timeWindowValid = false;
          attest_detail::addUniqueReason(result.reasons, "CLOCK_ROLLBACK_OR_SKEW");
        } else {
          attest_detail::addUniqueReason(result.reasons, "UNTRUSTED_ROOT_CA");
        }
      }
    }

    // 4. 热更新 CRL（序列号与 SPKI SHA-256）全链核验（畸形条目严格 fail-closed 拒绝）。
    const auto& certsForRev = !validatedPathCerts.empty() ? validatedPathCerts : endCerts;
    const auto revStatus = attest_detail::checkRevocationAgainstPolicy(certsForRev, parsedPolicy);
    if (revStatus == attest_detail::RevocationCheckStatus::MalformedPolicyList) {
      result.revocationChecked = false;
      attest_detail::addUniqueReason(result.reasons, "REVOCATION_LIST_MALFORMED");
    } else if (revStatus == attest_detail::RevocationCheckStatus::Revoked) {
      result.revocationChecked = false;
      attest_detail::addUniqueReason(result.reasons, "CERTIFICATE_REVOKED");
    } else if (!certsForRev.empty()) {
      result.revocationChecked = true;
    }

    // 5. 锚点 ②（硬件不可导出证明）与锚点 ③（叶证书公钥真密码学验签）。
    AttestationVerificationLevel provenLevel = AttestationVerificationLevel::NONE;
    if (!endCerts.empty()) {
      const Botan::X509_Certificate& leafCert = endCerts[0];
      attest_detail::AndroidAttestationProof androidProof{};
      attest_detail::inspectAndroidKeyAttestationExtension(leafCert, expectedBindingDigest, &androidProof);

      ofsl::ofstd::ValueStorage<std::uint8_t> sigBytes, quoteBytes;
      const bool sigDecoded = attest_detail::decodeHexToBytes(
          parsedInput.signatureHex.data(), parsedInput.signatureHex.size(), sigBytes);
      const bool hasQuote = parsedInput.hardwareQuoteHex.has_value()
          && !parsedInput.hardwareQuoteHex->empty()
          && attest_detail::decodeHexToBytes(
              parsedInput.hardwareQuoteHex->data(), parsedInput.hardwareQuoteHex->size(), quoteBytes);

      if (androidProof.extensionPresent) {
        if (!androidProof.parseValid) {
          attest_detail::addUniqueReason(result.reasons, "NON_EXPORTABLE_PROOF_INVALID");
        } else if (androidProof.softwareRejected) {
          attest_detail::addUniqueReason(result.reasons, "SOFTWARE_ATTESTATION_REJECTED");
        } else if (!androidProof.securityLevelValid) {
          attest_detail::addUniqueReason(result.reasons, "NON_EXPORTABLE_PROOF_INVALID");
        } else {
          if (!androidProof.challengeMatched) {
            result.bindingsMatched = false;
            attest_detail::addUniqueReason(result.reasons, "SESSION_CONTEXT_MISMATCH");
          }
          if (!androidProof.originGeneratedInHardware) {
            attest_detail::addUniqueReason(result.reasons, "NON_EXPORTABLE_PROOF_MISSING");
          }
          if (!androidProof.rootOfTrustPresent || !androidProof.rootOfTrustVerified) {
            attest_detail::addUniqueReason(result.reasons, "ROOT_OF_TRUST_UNVERIFIED");
          }
          if (androidProof.challengeMatched
              && androidProof.originGeneratedInHardware
              && androidProof.rootOfTrustVerified) {
            provenLevel = androidProof.provenLevel;
          }
        }
        if (sigDecoded && expectedNonceOk && expectedFpOk) {
          result.signatureVerified = attest_detail::verifyLeafCryptographicSignature(
              leafCert, parsedInput.signatureAlgorithm, expectedBindingDigest, sizeof(expectedBindingDigest),
              sigBytes.data(), sigBytes.size());
        }
        if (!result.signatureVerified) attest_detail::addUniqueReason(result.reasons, "SIGNATURE_INVALID");
      } else if (hasQuote) {
        attest_detail::TpmAttestationProof tpmProof{};
        attest_detail::inspectTpm2AttestPayload(quoteBytes.data(), quoteBytes.size(), expectedBindingDigest, claimsHints, &tpmProof);
        if (!tpmProof.structureValid) {
          attest_detail::addUniqueReason(result.reasons, "NON_EXPORTABLE_PROOF_INVALID");
        } else {
          if (!tpmProof.extraDataMatched) {
            result.bindingsMatched = false;
            attest_detail::addUniqueReason(result.reasons, "SESSION_CONTEXT_MISMATCH");
          }
          if (!tpmProof.tpmtPublicPresent) {
            attest_detail::addUniqueReason(result.reasons, "NON_EXPORTABLE_PROOF_INVALID");
          } else if (!tpmProof.tpmtPublicNameMatched || !tpmProof.nonExportableAttrsValid) {
            attest_detail::addUniqueReason(result.reasons, "NON_EXPORTABLE_PROOF_INVALID");
          } else if (tpmProof.extraDataMatched) {
            provenLevel = AttestationVerificationLevel::HARDWARE_TPM;
          }
        }
        if (sigDecoded) {
          result.signatureVerified = attest_detail::verifyLeafCryptographicSignature(
              leafCert, parsedInput.signatureAlgorithm, quoteBytes.data(), quoteBytes.size(),
              sigBytes.data(), sigBytes.size());
        }
        if (!result.signatureVerified) attest_detail::addUniqueReason(result.reasons, "SIGNATURE_INVALID");
      } else {
        if (static_cast<std::int32_t>(parsedInput.attestationLevel)
            <= static_cast<std::int32_t>(AttestationVerificationLevel::SOFTWARE)) {
          attest_detail::addUniqueReason(result.reasons, "SOFTWARE_ATTESTATION_REJECTED");
        } else {
          attest_detail::addUniqueReason(result.reasons, "NON_EXPORTABLE_PROOF_MISSING");
        }
        if (sigDecoded && expectedNonceOk && expectedFpOk) {
          result.signatureVerified = attest_detail::verifyLeafCryptographicSignature(
              leafCert, parsedInput.signatureAlgorithm, expectedBindingDigest, sizeof(expectedBindingDigest),
              sigBytes.data(), sigBytes.size());
        }
        if (!result.signatureVerified) attest_detail::addUniqueReason(result.reasons, "SIGNATURE_INVALID");
      }
    }

    // 6. 防安全等级降级与最终裁决。
    const std::int32_t minReqLevel =
        static_cast<std::int32_t>(parsedPolicy.minSecurityLevel)
            >= static_cast<std::int32_t>(AttestationVerificationLevel::TRUSTED_ENVIRONMENT)
        ? static_cast<std::int32_t>(parsedPolicy.minSecurityLevel)
        : static_cast<std::int32_t>(AttestationVerificationLevel::TRUSTED_ENVIRONMENT);
    if (static_cast<std::int32_t>(parsedInput.attestationLevel)
        <= static_cast<std::int32_t>(AttestationVerificationLevel::SOFTWARE)) {
      attest_detail::addUniqueReason(result.reasons, "SOFTWARE_ATTESTATION_REJECTED");
    } else if (static_cast<std::int32_t>(parsedInput.attestationLevel) < minReqLevel
        || (provenLevel != AttestationVerificationLevel::NONE
            && static_cast<std::int32_t>(provenLevel) < minReqLevel)) {
      attest_detail::addUniqueReason(result.reasons, "SECURITY_LEVEL_OR_VERSION_DOWNGRADE");
    }

    result.valid = result.chainVerified
        && result.signatureVerified
        && result.revocationChecked
        && result.timeWindowValid
        && result.bindingsMatched
        && static_cast<std::int32_t>(provenLevel) >= minReqLevel
        && result.reasons.empty();
    result.verifiedLevel = result.valid ? provenLevel : AttestationVerificationLevel::NONE;

    ofsl::runtime::l0::secure_zero(expectedBindingDigest, sizeof(expectedBindingDigest));
    ofsl::runtime::l0::secure_zero(expectedBindingDigestHex, sizeof(expectedBindingDigestHex));
    finalStatus = attest_detail::encodeAttestationResultJson(result, out_buf, out_cap, out_len);
  });

  return exSt == OFSN_OK ? finalStatus : exSt;
}

}  // namespace ofsl::device_identity

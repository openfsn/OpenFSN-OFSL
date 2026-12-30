// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// device_identity.verifyAttestation 硬件不可导出证明（Android KeyDescription ASN.1 与 TPM 2.0 TPMS_ATTEST）
// 与密码学验签/吊销核验内部辅助头（零 CBOR 依赖、零未授权 STL、零裸异常关键字）。
#ifndef OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_PROOFS_HPP_
#define OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_PROOFS_HPP_

#include "device_identity_attestation.hpp"
#include "device_identity_attestation_codec.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <botan/asn1_obj.h>
#include <botan/base64.h>
#include <botan/ber_dec.h>
#include <botan/data_src.h>
#include <botan/hash.h>
#include <botan/pk_keys.h>
#include <botan/pkix_types.h>
#include <botan/pubkey.h>
#include <botan/secmem.h>
#include <botan/x509cert.h>

#include <cstddef>
#include <cstdint>
#include <memory>
#include <utility>

namespace ofsl::device_identity::attest_detail {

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

inline bool bytesAllZero(const std::uint8_t* const data, const std::size_t len) noexcept {
  std::uint8_t acc = 0U;
  for (std::size_t i = 0U; i < len; ++i) acc |= data[i];
  return acc == 0U;
}

inline bool ctEqualText(const ofsl::ofstd::TextStorage& a, const ofsl::ofstd::TextStorage& b) noexcept {
  if (a.size() != b.size()) return false;
  if (a.empty()) return true;
  return ofsl::runtime::l0::ct_equal(a.data(), b.data(), a.size());
}

inline void bytesToLowerHex(
    const std::uint8_t* const data,
    const std::size_t len,
    ofsl::ofstd::TextStorage& out) {
  static constexpr char kHex[] = "0123456789abcdef";
  out.clear();
  out.reserve(len * 2U);
  for (std::size_t i = 0U; i < len; ++i) {
    out.push_back(kHex[(data[i] >> 4U) & 0x0FU]);
    out.push_back(kHex[data[i] & 0x0FU]);
  }
}

inline void computeSha256Hex(
    const std::uint8_t* const data,
    const std::size_t len,
    ofsl::ofstd::TextStorage& outHex) {
  ofsl::runtime::InternalSha256 sha;
  sha.update(data, len);
  char buf[65]{};
  sha.finalHex(buf);
  outHex.assign(buf, 64U);
  ofsl::runtime::l0::secure_zero(buf, sizeof(buf));
}

inline bool formatCertSerialNormalized(
    const Botan::X509_Certificate& cert,
    ofsl::ofstd::TextStorage& outHex) {
  const auto& raw = cert.serial_number();
  ofsl::ofstd::TextStorage tmp;
  bytesToLowerHex(raw.data(), raw.size(), tmp);
  return normalizeSerialHexText(tmp.data(), tmp.size(), outHex);
}

inline bool parseBotanCertFromBytes(
    const std::uint8_t* const data,
    const std::size_t len,
    Botan::X509_Certificate& outCert) noexcept {
  if (data == nullptr || len == 0U || len > OFSN_LIMIT_X509_MAX_CERT_BYTES_HARD_MAX) return false;
  bool parsed = false;
  const ofsn_status_t st = ofsl::runtime::invokeWithExceptionStatus([&]() {
    Botan::DataSource_Memory src(data, len);
    outCert = Botan::X509_Certificate(src);
    parsed = true;
  });
  return st == OFSN_OK && parsed;
}

inline bool parseBotanCertFromDerBase64(
    const ofsl::ofstd::TextStorage& b64,
    Botan::X509_Certificate& outCert) noexcept {
  if (b64.empty() || b64.size() > OFSN_LIMIT_X509_MAX_CERT_BYTES_HARD_MAX * 2U) return false;
  bool parsed = false;
  const ofsn_status_t st = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const Botan::secure_vector<std::uint8_t> der = Botan::base64_decode(b64.data(), b64.size(), true);
    if (der.empty() || der.size() > OFSN_LIMIT_X509_MAX_CERT_BYTES_HARD_MAX) return;
    Botan::DataSource_Memory src(der.data(), der.size());
    outCert = Botan::X509_Certificate(src);
    parsed = true;
  });
  return st == OFSN_OK && parsed;
}

struct SignatureScheme final {
  bool valid = false;
  const char* expectedAlgo = nullptr;
  std::size_t minKeyBits = 0U;
  std::size_t exactKeyBits = 0U;
  const char* botanPadding = nullptr;
  bool isEcdsa = false;
  std::size_t p1363SigBytes = 0U;
};

inline SignatureScheme resolveSignatureScheme(const ofsl::ofstd::TextStorage& algName) noexcept {
  if (algName == "ECDSA_P256_SHA256" || algName == "ES256") {
    return {true, "ECDSA", 256U, 256U, "SHA-256", true, 64U};
  }
  if (algName == "ECDSA_P384_SHA384" || algName == "ES384") {
    return {true, "ECDSA", 384U, 384U, "SHA-384", true, 96U};
  }
  if (algName == "RSA_PSS_SHA256" || algName == "PS256") {
    return {true, "RSA", 2048U, 0U, "PSS(SHA-256,MGF1,32)", false, 0U};
  }
  if (algName == "RSA_PSS_SHA384" || algName == "PS384") {
    return {true, "RSA", 2048U, 0U, "PSS(SHA-384,MGF1,48)", false, 0U};
  }
  if (algName == "RSA_PKCS1_SHA256" || algName == "RS256") {
    return {true, "RSA", 2048U, 0U, "PKCS1v15(SHA-256)", false, 0U};
  }
  if (algName == "RSA_PKCS1_SHA384" || algName == "RS384") {
    return {true, "RSA", 2048U, 0U, "PKCS1v15(SHA-384)", false, 0U};
  }
  if (algName == "ED25519" || algName == "EdDSA") {
    return {true, "Ed25519", 255U, 0U, "Pure", false, 0U};
  }
  return SignatureScheme{};
}

// 使用叶证书公钥与 Botan::PK_Verifier 执行真实密码学验签。
inline bool verifyLeafCryptographicSignature(
    const Botan::X509_Certificate& leafCert,
    const ofsl::ofstd::TextStorage& sigAlgorithm,
    const std::uint8_t* const msgData,
    const std::size_t msgLen,
    const std::uint8_t* const sigData,
    const std::size_t sigLen) noexcept {
  if (msgData == nullptr || msgLen == 0U || sigData == nullptr || sigLen == 0U) return false;
  const SignatureScheme scheme = resolveSignatureScheme(sigAlgorithm);
  if (!scheme.valid) return false;

  bool verified = false;
  const ofsn_status_t st = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::unique_ptr<Botan::Public_Key> pubKey = leafCert.subject_public_key();
    if (!pubKey || pubKey->algo_name() != scheme.expectedAlgo) return;
    const std::size_t keyBits = pubKey->key_length();
    if (keyBits < scheme.minKeyBits) return;
    if (scheme.exactKeyBits != 0U && keyBits != scheme.exactKeyBits) return;

    if (scheme.isEcdsa) {
      if (sigLen == scheme.p1363SigBytes) {
        Botan::PK_Verifier stdVerifier(*pubKey, scheme.botanPadding, Botan::Signature_Format::Standard);
        if (stdVerifier.verify_message(msgData, msgLen, sigData, sigLen)) {
          verified = true;
          return;
        }
      }
      if (sigLen >= 8U && sigData[0] == 0x30U) {
        Botan::PK_Verifier derVerifier(*pubKey, scheme.botanPadding, Botan::Signature_Format::DerSequence);
        verified = derVerifier.verify_message(msgData, msgLen, sigData, sigLen);
      }
      return;
    }

    Botan::PK_Verifier verifier(*pubKey, scheme.botanPadding, Botan::Signature_Format::Standard);
    verified = verifier.verify_message(msgData, msgLen, sigData, sigLen);
  });
  return st == OFSN_OK && verified;
}

struct AndroidAttestationProof final {
  bool extensionPresent = false;
  bool parseValid = false;
  bool softwareRejected = false;
  bool securityLevelValid = false;
  bool challengeMatched = false;
  bool originGeneratedInHardware = false;
  bool rootOfTrustPresent = false;
  bool rootOfTrustVerified = false;
  AttestationVerificationLevel provenLevel = AttestationVerificationLevel::NONE;
};

// 使用 Botan::BER_Decoder 解析 Android KeyDescription ASN.1 DER 扩展 (OID 1.3.6.1.4.1.11129.2.1.17)，
// 强制核验安全等级仅属于 {1=TEE, 2=STRONGBOX}、origin=GENERATED 及 [704] rootOfTrust（deviceLocked && VERIFIED）。
inline void inspectAndroidKeyAttestationExtension(
    const Botan::X509_Certificate& leafCert,
    const std::uint8_t expectedBindingDigest[32],
    AndroidAttestationProof* const out) noexcept {
  *out = AndroidAttestationProof{};
  const ofsn_status_t st = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const Botan::OID attOid(kAndroidKeyAttestationOid);
    const Botan::Extensions& exts = leafCert.v3_extensions();
    if (!exts.extension_set(attOid)) return;
    out->extensionPresent = true;

    const auto rawBits = exts.get_extension_bits(attOid);
    if (rawBits.empty() || rawBits.size() > 65'536U) return;

    Botan::BER_Decoder root(rawBits.data(), rawBits.size());
    Botan::BER_Decoder seq = root.start_sequence();

    std::size_t attestationVersion = 0U;
    std::uint32_t attestationSecLevel = 0U;
    std::size_t keymasterVersion = 0U;
    std::uint32_t keymasterSecLevel = 0U;
    Botan::secure_vector<std::uint8_t> challenge;
    Botan::secure_vector<std::uint8_t> uniqueId;

    seq.decode(attestationVersion);
    seq.decode_integer_type<std::uint32_t>(
        attestationSecLevel, Botan::ASN1_Type::Enumerated, Botan::ASN1_Class::Universal);
    seq.decode(keymasterVersion);
    seq.decode_integer_type<std::uint32_t>(
        keymasterSecLevel, Botan::ASN1_Type::Enumerated, Botan::ASN1_Class::Universal);
    seq.decode(challenge, Botan::ASN1_Type::OctetString);
    seq.decode(uniqueId, Botan::ASN1_Type::OctetString);

    Botan::BER_Decoder swSeq = seq.start_sequence();
    while (swSeq.more_items()) (void)swSeq.get_next_object();
    swSeq.end_cons();

    bool foundOrigin = false;
    std::size_t originValue = 999U;
    bool foundRootOfTrust = false;
    bool rootOfTrustOk = false;
    Botan::BER_Decoder teeSeq = seq.start_sequence();
    while (teeSeq.more_items()) {
      const Botan::BER_Object item = teeSeq.get_next_object();
      if (item.is_a(Botan::ASN1_Type(kAndroidKmTagOrigin), Botan::ASN1_Class::ExplicitContextSpecific)) {
        if (foundOrigin) return;
        Botan::BER_Decoder inner(item.bits(), item.length());
        inner.decode(originValue).verify_end();
        foundOrigin = true;
      } else if (item.is_a(Botan::ASN1_Type(kAndroidKmTagRootOfTrust), Botan::ASN1_Class::ExplicitContextSpecific)) {
        if (foundRootOfTrust) return;
        Botan::BER_Decoder rotWrap(item.bits(), item.length());
        Botan::BER_Decoder rotSeq = rotWrap.start_sequence();
        Botan::secure_vector<std::uint8_t> verifiedBootKey;
        bool deviceLocked = false;
        std::uint32_t verifiedBootState = 999U;
        rotSeq.decode(verifiedBootKey, Botan::ASN1_Type::OctetString);
        rotSeq.decode(deviceLocked);
        rotSeq.decode_integer_type<std::uint32_t>(
            verifiedBootState, Botan::ASN1_Type::Enumerated, Botan::ASN1_Class::Universal);
        // 兼容 Keymaster 4+ 可选尾部字段（如 verifiedBootHash）。
        while (rotSeq.more_items()) (void)rotSeq.get_next_object();
        rotSeq.end_cons();
        rotWrap.verify_end();
        foundRootOfTrust = true;
        rootOfTrustOk = (!verifiedBootKey.empty()
            && deviceLocked
            && verifiedBootState == kAndroidVerifiedBootStateVerified);
      }
    }
    teeSeq.end_cons();
    seq.end_cons();
    root.verify_end();

    out->parseValid = true;
    if (attestationSecLevel == kAndroidSecurityLevelSoftware
        || keymasterSecLevel == kAndroidSecurityLevelSoftware) {
      out->softwareRejected = true;
      return;
    }
    const bool attLvlOk = (attestationSecLevel == kAndroidSecurityLevelTee
        || attestationSecLevel == kAndroidSecurityLevelStrongBox);
    const bool kmLvlOk = (keymasterSecLevel == kAndroidSecurityLevelTee
        || keymasterSecLevel == kAndroidSecurityLevelStrongBox);
    if (!attLvlOk || !kmLvlOk) {
      out->securityLevelValid = false;
      return;
    }
    out->securityLevelValid = true;
    if (challenge.size() == 32U
        && ofsl::runtime::l0::ct_equal(challenge.data(), expectedBindingDigest, 32U)) {
      out->challengeMatched = true;
    }
    if (foundOrigin && originValue == kAndroidKmOriginGenerated) {
      out->originGeneratedInHardware = true;
    }
    out->rootOfTrustPresent = foundRootOfTrust;
    out->rootOfTrustVerified = foundRootOfTrust && rootOfTrustOk;
    if (out->challengeMatched && out->originGeneratedInHardware && out->rootOfTrustVerified) {
      if (attestationSecLevel == kAndroidSecurityLevelStrongBox
          && keymasterSecLevel == kAndroidSecurityLevelStrongBox) {
        out->provenLevel = AttestationVerificationLevel::STRONGBOX_SE;
      } else {
        out->provenLevel = AttestationVerificationLevel::TRUSTED_ENVIRONMENT;
      }
    }
  });
  if (st != OFSN_OK) out->parseValid = false;
}

struct TpmAttestationProof final {
  bool structureValid = false;
  bool extraDataMatched = false;
  bool qualifiedSignerValid = false;
  bool tpmtPublicPresent = false;
  bool tpmtPublicNameMatched = false;
  bool nonExportableAttrsValid = false;
};

// 严格按 TCG TPM 2.0 Part 2 二进制布局解析受叶证书验签的 TPMS_ATTEST (TPM_ST_ATTEST_CERTIFY)
// 与原始 TPMT_PUBLIC，实时计算 Name = nameAlg || Hash(TPMT_PUBLIC) 并常时间比对 TPMS_CERTIFY_INFO.name，
// 再从受密码学绑定的 TPMT_PUBLIC 字节第 4..7 位强验 fixedTPM | fixedParent | sensitiveDataOrigin。
inline void inspectTpm2AttestPayload(
    const std::uint8_t* const quoteBytes,
    const std::size_t quoteLen,
    const std::uint8_t expectedBindingDigest[32],
    const ParsedClaimsHints& claims,
    TpmAttestationProof* const out) noexcept {
  *out = TpmAttestationProof{};
  if (quoteBytes == nullptr || quoteLen < 43U || quoteLen > 16'384U) return;

  std::size_t off = 0U;
  // 1. magic (4B) 与 type (2B == TPM_ST_ATTEST_CERTIFY 0x8017；严禁对未绑定 TPMT_PUBLIC 的 QUOTE 放行)
  const std::uint32_t magic = loadBe32(quoteBytes + off);
  off += 4U;
  const std::uint16_t type = loadBe16(quoteBytes + off);
  off += 2U;
  if (magic != kTpmGeneratedMagic || type != kTpmStAttestCertify) return;

  // 2. qualifiedSigner (TPM2B_NAME: 2B len + bytes, len > 0 且非全零)
  if (off + 2U > quoteLen) return;
  const std::uint16_t signerLen = loadBe16(quoteBytes + off);
  off += 2U;
  if (signerLen == 0U || off + signerLen > quoteLen) return;
  out->qualifiedSignerValid = !bytesAllZero(quoteBytes + off, signerLen);
  off += signerLen;

  // 3. extraData (TPM2B_DATA: 2B len + bytes == expectedBindingDigest)
  if (off + 2U > quoteLen) return;
  const std::uint16_t extraLen = loadBe16(quoteBytes + off);
  off += 2U;
  if (off + extraLen > quoteLen) return;
  if (extraLen == 32U && ofsl::runtime::l0::ct_equal(quoteBytes + off, expectedBindingDigest, 32U)) {
    out->extraDataMatched = true;
  }
  off += extraLen;

  // 4. clockInfo (17B: clock 8B + resetCount 4B + restartCount 4B + safe 1B) + firmwareVersion (8B)
  if (off + 25U > quoteLen) return;
  off += 25U;

  // 5. attested.certify.name (TPM2B_NAME: 2B len + nameBytes)
  if (off + 2U > quoteLen) return;
  const std::uint16_t certifyNameLen = loadBe16(quoteBytes + off);
  off += 2U;
  if (certifyNameLen < 2U || off + certifyNameLen > quoteLen) return;
  const std::uint8_t* const certifyNamePtr = quoteBytes + off;
  off += certifyNameLen;

  // 6. attested.certify.qualifiedName (TPM2B_NAME: 2B len + qnBytes)
  if (off + 2U > quoteLen) return;
  const std::uint16_t certifyQnLen = loadBe16(quoteBytes + off);
  off += 2U;
  if (certifyQnLen == 0U || off + certifyQnLen > quoteLen) return;
  off += certifyQnLen;

  // 7. 严格校验刚好消费完无剩余尾部字节
  if (off != quoteLen) return;
  out->structureValid = true;

  // 8. 解析待验 TPMT_PUBLIC 原始二进制结构（绝不采信任何未签名 JSON 属性）
  if (!claims.hasTpmtPublicHex || claims.tpmtPublicHex.empty()) return;
  out->tpmtPublicPresent = true;

  ofsl::ofstd::ValueStorage<std::uint8_t> tpmtPublicBytes;
  if (!decodeHexToBytes(claims.tpmtPublicHex.data(), claims.tpmtPublicHex.size(), tpmtPublicBytes)) {
    return;
  }
  // TPMT_PUBLIC 至少 14 字节：type(2B) + nameAlg(2B) + objectAttributes(4B) + authPolicy(2B len + bytes) + params/unique
  if (tpmtPublicBytes.size() < 14U) return;
  const std::uint16_t nameAlg = loadBe16(tpmtPublicBytes.data() + 2U);
  const std::uint32_t objectAttributes = loadBe32(tpmtPublicBytes.data() + 4U);
  const std::uint16_t authPolicyLen = loadBe16(tpmtPublicBytes.data() + 8U);
  if (10U + static_cast<std::size_t>(authPolicyLen) > tpmtPublicBytes.size()) return;

  const char* hashAlgoName = nullptr;
  std::size_t expectedDigestLen = 0U;
  if (nameAlg == kTpmAlgSha256) {
    hashAlgoName = "SHA-256";
    expectedDigestLen = 32U;
  } else if (nameAlg == kTpmAlgSha384) {
    hashAlgoName = "SHA-384";
    expectedDigestLen = 48U;
  } else {
    return;
  }
  const std::size_t expectedNameLen = 2U + expectedDigestLen;
  if (static_cast<std::size_t>(certifyNameLen) != expectedNameLen) return;

  bool nameMatched = false;
  const ofsn_status_t hashSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::unique_ptr<Botan::HashFunction> hasher = Botan::HashFunction::create(hashAlgoName);
    if (!hasher || hasher->output_length() != expectedDigestLen) return;
    hasher->update(tpmtPublicBytes.data(), tpmtPublicBytes.size());
    std::uint8_t expectedName[50]{};
    expectedName[0] = static_cast<std::uint8_t>((nameAlg >> 8U) & 0xFFU);
    expectedName[1] = static_cast<std::uint8_t>(nameAlg & 0xFFU);
    hasher->final(expectedName + 2U);
    nameMatched = ofsl::runtime::l0::ct_equal(certifyNamePtr, expectedName, expectedNameLen);
    ofsl::runtime::l0::secure_zero(expectedName, sizeof(expectedName));
  });
  if (hashSt != OFSN_OK || !nameMatched) return;

  out->tpmtPublicNameMatched = true;
  const bool attrsOk = ((objectAttributes & kTpmaRequiredNonExportableMask) == kTpmaRequiredNonExportableMask);
  out->nonExportableAttrsValid = out->qualifiedSignerValid && attrsOk;
}

enum class RevocationCheckStatus : std::uint8_t {
  Clean = 0U,
  Revoked = 1U,
  MalformedPolicyList = 2U,
};

// 针对全证书链逐张核验热更新 CRL 序列号与 SPKI SHA-256 指纹；任何畸形条目 fail-closed 拒绝。
inline RevocationCheckStatus checkRevocationAgainstPolicy(
    const ofsl::ofstd::ValueStorage<Botan::X509_Certificate>& certs,
    const AttestationVerificationPolicy& policy) {
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> revokedSerials;
  revokedSerials.reserve(policy.revokedSerialHexList.size());
  for (const auto& rawSer : policy.revokedSerialHexList) {
    ofsl::ofstd::TextStorage norm;
    if (!normalizeSerialHexText(rawSer.data(), rawSer.size(), norm)) {
      return RevocationCheckStatus::MalformedPolicyList;
    }
    revokedSerials.push_back(std::move(norm));
  }

  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> revokedSpkis;
  revokedSpkis.reserve(policy.revokedSpkiSha256HexList.size());
  for (const auto& rawSpki : policy.revokedSpkiSha256HexList) {
    ofsl::ofstd::TextStorage lowerHex;
    if (!normalizeSpkiSha256HexText(rawSpki.data(), rawSpki.size(), lowerHex)) {
      return RevocationCheckStatus::MalformedPolicyList;
    }
    revokedSpkis.push_back(std::move(lowerHex));
  }

  for (const auto& cert : certs) {
    ofsl::ofstd::TextStorage certSerial;
    if (!formatCertSerialNormalized(cert, certSerial)) {
      return RevocationCheckStatus::MalformedPolicyList;
    }
    for (const auto& rev : revokedSerials) {
      if (ctEqualText(certSerial, rev)) return RevocationCheckStatus::Revoked;
    }
    const auto& spkiBytes = cert.subject_public_key_info();
    ofsl::ofstd::TextStorage spkiHex;
    computeSha256Hex(spkiBytes.data(), spkiBytes.size(), spkiHex);
    for (const auto& rev : revokedSpkis) {
      if (ctEqualText(spkiHex, rev)) return RevocationCheckStatus::Revoked;
    }
  }
  return RevocationCheckStatus::Clean;
}

}  // namespace ofsl::device_identity::attest_detail

#endif  // OPENFSN_OFSL_CPP_CORE_DEVICE_IDENTITY_DEVICE_IDENTITY_ATTESTATION_PROOFS_HPP_

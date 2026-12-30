// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_x509 纯内存 X.509/PKI（解析、SPKI Pin、私钥匹配、链校验、CSR、签发与 PEM/DER 互转）封装。

#include "crypto_x509_internal.hpp"

#include <botan/asn1_obj.h>
#include <botan/base64.h>
#include <botan/bigint.h>
#include <botan/certstor.h>
#include <botan/data_src.h>
#include <botan/exceptn.h>
#include <botan/hash.h>
#include <botan/hex.h>
#include <botan/mem_ops.h>
#include <botan/ocsp.h>
#include <botan/pem.h>
#include <botan/pk_keys.h>
#include <botan/pkcs10.h>
#include <botan/pkcs8.h>
#include <botan/pkix_enums.h>
#include <botan/pkix_types.h>
#include <botan/pubkey.h>
#include <botan/x509_ca.h>
#include <botan/x509_crl.h>
#include <botan/x509_ext.h>
#include <botan/x509_key.h>
#include <botan/x509_obj.h>
#include <botan/x509cert.h>
#include <botan/x509path.h>
#include <botan/x509self.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::crypto_x509 {
namespace {

using detail::kMaxX509ChainDepth;
using detail::kMaxX509Crls;
using detail::kMaxX509InputBytes;
using detail::kMaxX509Intermediates;
using detail::kMaxX509OcspResponses;
using detail::kMaxX509TrustAnchors;
using detail::kMaxX509ValidDays;

struct ResolvedVerifyUsage final {
  std::string name;
  Botan::Usage_Type botanUsage = Botan::Usage_Type::TLS_SERVER_AUTH;
  const char* ekuOid = "PKIX.ServerAuth";
  bool requiresHostname = true;
};

bool resolveVerifyUsage(std::string_view usageName, ResolvedVerifyUsage* outUsage) {
  if (usageName == "tlsServer") {
    *outUsage = {"tlsServer", Botan::Usage_Type::TLS_SERVER_AUTH, "PKIX.ServerAuth", true};
    return true;
  }
  if (usageName == "tlsClient") {
    *outUsage = {"tlsClient", Botan::Usage_Type::TLS_CLIENT_AUTH, "PKIX.ClientAuth", false};
    return true;
  }
  if (usageName == "codeSigning") {
    *outUsage = {"codeSigning", Botan::Usage_Type::UNSPECIFIED, "PKIX.CodeSigning", false};
    return true;
  }
  if (usageName == "emailProtection") {
    *outUsage = {"emailProtection", Botan::Usage_Type::UNSPECIFIED, "PKIX.EmailProtection", false};
    return true;
  }
  if (usageName == "ocspSigning") {
    *outUsage = {"ocspSigning", Botan::Usage_Type::OCSP_RESPONDER, "PKIX.OCSPSigning", false};
    return true;
  }
  return false;
}

bool leafMatchesResolvedUsage(const Botan::X509_Certificate& leafCert,
                              const ResolvedVerifyUsage& usage) {
  if (!leafCert.allowed_extended_usage(usage.ekuOid)) {
    return false;
  }
  const auto ku = leafCert.constraints();
  if (ku.empty()) return true;
  if (usage.name == "codeSigning") {
    return ku.includes(Botan::Key_Constraints::DigitalSignature);
  }
  if (usage.name == "emailProtection") {
    return ku.includes(Botan::Key_Constraints::DigitalSignature)
        || ku.includes(Botan::Key_Constraints::KeyEncipherment)
        || ku.includes(Botan::Key_Constraints::KeyAgreement);
  }
  return true;
}

ofsn_status_t parseCertificate(std::span<const std::uint8_t> bytes,
                               Botan::X509_Certificate* outCert) {
  if (bytes.empty()) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
  if (bytes.size() > kMaxX509InputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    Botan::DataSource_Memory source(bytes);
    *outCert = Botan::X509_Certificate(source);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
  }
}

ofsn_status_t parsePrivateKey(std::span<const std::uint8_t> bytes,
                              std::unique_ptr<Botan::Private_Key>* outKey) {
  if (bytes.empty()) return OFSN_CRYPTO_X509_ERR_INVALID_KEY;
  if (bytes.size() > kMaxX509InputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  try {
    Botan::DataSource_Memory source(bytes);
    auto key = Botan::PKCS8::load_key(source);
    if (!key || !key->check_key(detail::threadRng(), false)) {
      return OFSN_CRYPTO_X509_ERR_INVALID_KEY;
    }
    *outKey = std::move(key);
    return OFSN_OK;
  } catch (const Botan::Exception&) {
    return OFSN_CRYPTO_X509_ERR_INVALID_KEY;
  }
}

std::vector<std::uint8_t> sha256Bytes(std::span<const std::uint8_t> input) {
  auto hash = Botan::HashFunction::create_or_throw("SHA-256");
  if (!input.empty()) hash->update(input);
  return hash->final_stdvec();
}

std::string sha256HexLower(std::span<const std::uint8_t> input) {
  return Botan::hex_encode(sha256Bytes(input), false);
}

bool constantTimeEqualBytes(std::span<const std::uint8_t> a,
                            std::span<const std::uint8_t> b) noexcept {
  if (a.size() != b.size()) return false;
  if (a.empty()) return true;
  return Botan::constant_time_compare(a.data(), b.data(), a.size());
}

bool constantTimeEqualStrings(std::string_view a, std::string_view b) noexcept {
  if (a.size() != b.size()) return false;
  if (a.empty()) return true;
  return Botan::constant_time_compare(
      reinterpret_cast<const std::uint8_t*>(a.data()),
      reinterpret_cast<const std::uint8_t*>(b.data()),
      a.size());
}

std::string formatIpv4(std::uint32_t ip) {
  return std::to_string((ip >> 24U) & 0xFFU) + "." +
         std::to_string((ip >> 16U) & 0xFFU) + "." +
         std::to_string((ip >> 8U) & 0xFFU) + "." +
         std::to_string(ip & 0xFFU);
}

bool parseIpv4(std::string_view text, std::uint32_t* outIp) noexcept {
  if (text.empty() || text.size() > 15U) return false;
  std::uint32_t parts[4] = {0U, 0U, 0U, 0U};
  std::size_t partIdx = 0U;
  std::size_t pos = 0U;
  while (partIdx < 4U) {
    if (pos >= text.size()) return false;
    const std::size_t dot = text.find('.', pos);
    const std::string_view seg = (dot == std::string_view::npos)
        ? text.substr(pos)
        : text.substr(pos, dot - pos);
    if (seg.empty() || seg.size() > 3U) return false;
    if (seg.size() > 1U && seg[0] == '0') return false;
    std::uint32_t val = 0U;
    for (const char ch : seg) {
      if (ch < '0' || ch > '9') return false;
      val = val * 10U + static_cast<std::uint32_t>(ch - '0');
    }
    if (val > 255U) return false;
    parts[partIdx++] = val;
    if (dot == std::string_view::npos) {
      if (partIdx != 4U) return false;
      break;
    }
    pos = dot + 1U;
  }
  *outIp = (parts[0] << 24U) | (parts[1] << 16U) | (parts[2] << 8U) | parts[3];
  return true;
}

std::vector<std::string> collectKeyUsageNames(const Botan::X509_Certificate& cert) {
  std::vector<std::string> out;
  const auto ku = cert.constraints();
  if (ku.empty()) return out;
  struct FlagName {
    Botan::Key_Constraints::Bits bit;
    const char* name;
  };
  constexpr FlagName kFlags[] = {
      {Botan::Key_Constraints::DigitalSignature, "digitalSignature"},
      {Botan::Key_Constraints::NonRepudiation, "nonRepudiation"},
      {Botan::Key_Constraints::KeyEncipherment, "keyEncipherment"},
      {Botan::Key_Constraints::DataEncipherment, "dataEncipherment"},
      {Botan::Key_Constraints::KeyAgreement, "keyAgreement"},
      {Botan::Key_Constraints::KeyCertSign, "keyCertSign"},
      {Botan::Key_Constraints::CrlSign, "cRLSign"},
      {Botan::Key_Constraints::EncipherOnly, "encipherOnly"},
      {Botan::Key_Constraints::DecipherOnly, "decipherOnly"},
  };
  for (const auto& entry : kFlags) {
    if (ku.includes(entry.bit)) out.emplace_back(entry.name);
  }
  return out;
}

std::string resolveSigningHashForKey(const Botan::Private_Key& key) {
  const std::string algo = key.algo_name();
  if (algo == "ECDSA") {
    if (key.key_length() >= 512U) return "SHA-512";
    if (key.key_length() >= 384U) return "SHA-384";
    return "SHA-256";
  }
  return "";
}

bool isValidPemLabel(std::string_view label) noexcept {
  if (label.empty() || label.size() > 64U) return false;
  if (label.front() == ' ' || label.back() == ' ' ||
      label.front() == '-' || label.back() == '-') {
    return false;
  }
  if (label.find("--") != std::string_view::npos) return false;
  for (const char ch : label) {
    const bool ok = (ch >= 'A' && ch <= 'Z') ||
                    (ch >= 'a' && ch <= 'z') ||
                    (ch >= '0' && ch <= '9') ||
                    ch == ' ' || ch == '-';
    if (!ok) return false;
  }
  return true;
}

bool hasValidDnFields(std::string_view commonName,
                      const std::optional<std::string>& organization,
                      const std::optional<std::string>& country) noexcept {
  if (commonName.empty() || commonName.find('\0') != std::string::npos) return false;
  if (organization.has_value() && organization->find('\0') != std::string::npos) return false;
  if (country.has_value() && country->find('\0') != std::string::npos) return false;
  return true;
}

ofsn_status_t buildSanExtension(const std::vector<std::string>& dnsNames,
                                const std::vector<std::string>& ipAddresses,
                                Botan::Extensions* extensions) {
  if (dnsNames.empty() && ipAddresses.empty()) return OFSN_OK;
  Botan::AlternativeName alt;
  for (const auto& dns : dnsNames) {
    if (dns.empty() || dns.find('\0') != std::string::npos) return OFSN_ERR_INVALID_ARG;
    alt.add_dns(dns);
  }
  for (const auto& ipStr : ipAddresses) {
    std::uint32_t ipv4 = 0U;
    if (!parseIpv4(ipStr, &ipv4)) return OFSN_ERR_INVALID_ARG;
    alt.add_ipv4_address(ipv4);
  }
  extensions->replace(std::make_unique<Botan::Cert_Extension::Subject_Alternative_Name>(alt));
  return OFSN_OK;
}

Botan::X509_DN buildDistinguishedName(std::string_view commonName,
                                      const std::optional<std::string>& organization,
                                      const std::optional<std::string>& country) {
  Botan::X509_DN dn;
  dn.add_attribute("X520.CommonName", commonName);
  if (organization.has_value() && !organization->empty()) {
    dn.add_attribute("X520.Organization", *organization);
  }
  if (country.has_value() && !country->empty()) {
    dn.add_attribute("X520.Country", *country);
  }
  return dn;
}

bool parsePositiveHexSerial(std::string_view serialHex, Botan::BigInt* outSerial) {
  if (serialHex.empty() || serialHex.size() > 40U || (serialHex.size() % 2U) != 0U) {
    return false;
  }
  for (const char ch : serialHex) {
    const bool hexChar = (ch >= '0' && ch <= '9') ||
                         (ch >= 'a' && ch <= 'f') ||
                         (ch >= 'A' && ch <= 'F');
    if (!hexChar) return false;
  }
  std::vector<std::uint8_t> raw = Botan::hex_decode(serialHex);
  if (raw.empty()) return false;
  if (raw.size() == 20U && (raw[0] & 0x80U) != 0U) {
    // DER 正整数最高位为 1 时须补 0x00，20 字节会溢出为 21 octets，违反 RFC 5280 20-octet 上限。
    return false;
  }
  *outSerial = Botan::BigInt::from_bytes(raw);
  return outSerial->is_positive() && !outSerial->is_zero();
}

Botan::Key_Constraints resolveLeafKeyConstraints(const Botan::Public_Key& pubKey) {
  Botan::Key_Constraints ku(Botan::Key_Constraints::None);
  if (pubKey.supports_operation(Botan::PublicKeyOperation::Signature)) {
    ku |= Botan::Key_Constraints::DigitalSignature;
  }
  if (pubKey.supports_operation(Botan::PublicKeyOperation::Encryption) ||
      pubKey.supports_operation(Botan::PublicKeyOperation::KeyEncapsulation)) {
    ku |= Botan::Key_Constraints::KeyEncipherment;
  }
  if (pubKey.supports_operation(Botan::PublicKeyOperation::KeyAgreement)) {
    ku |= Botan::Key_Constraints::KeyAgreement;
  }
  return ku;
}

}  // namespace

ofsn_status_t x509Parse(
    const ofsn_context_t*,
    const std::uint8_t* cert_input,
    std::uint64_t cert_input_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> certSpan;
    if (const auto s = detail::checkInputSpan(cert_input, cert_input_len, &certSpan); s != OFSN_OK) return s;

    Botan::X509_Certificate cert;
    if (const auto s = parseCertificate(certSpan, &cert); s != OFSN_OK) return s;

    const auto& spki = cert.subject_public_key_info();
    const auto spkiHash = sha256Bytes(spki);

    X509CertInfo info{};
    info.subjectDn = cert.subject_dn().to_string();
    info.issuerDn = cert.issuer_dn().to_string();
    info.serialHex = Botan::hex_encode(cert.serial_number(), false);
    info.notBeforeEpochSec = static_cast<std::int64_t>(cert.not_before().time_since_epoch());
    info.notAfterEpochSec = static_cast<std::int64_t>(cert.not_after().time_since_epoch());

    const auto& san = cert.subject_alt_name();
    info.dnsNames.assign(san.dns().begin(), san.dns().end());
    for (const std::uint32_t ipv4 : san.ipv4_address()) {
      info.ipAddresses.push_back(formatIpv4(ipv4));
    }

    info.isCa = cert.is_CA_cert();
    if (info.isCa && cert.path_limit() < Botan::Cert_Extension::NO_CERT_PATH_LIMIT) {
      info.pathLen = static_cast<std::int32_t>(cert.path_limit());
    } else {
      info.pathLen = -1;
    }

    info.keyUsage = collectKeyUsageNames(cert);
    for (const auto& oid : cert.extended_key_usage()) {
      info.extKeyUsage.push_back(oid.to_formatted_string());
    }

    info.fingerprintSha256Hex = sha256HexLower(cert.BER_encode());
    info.spkiSha256Hex = Botan::hex_encode(spkiHash, false);
    info.spkiSha256Base64 = Botan::base64_encode(spkiHash);
    try {
      const auto pub = cert.subject_public_key();
      info.publicKeyAlgorithm = pub->algo_name();
    } catch (const Botan::Exception&) {
      info.publicKeyAlgorithm = cert.subject_public_key_algo().oid().to_formatted_string();
    }
    info.publicKeyDer = spki;

    return detail::encodeX509CertInfoResult(info, out_buf, out_cap, out_len);
  });
}

ofsn_status_t x509ComputeSpkiPin(
    const ofsn_context_t*,
    const std::uint8_t* cert_input,
    std::uint64_t cert_input_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> certSpan;
    if (const auto s = detail::checkInputSpan(cert_input, cert_input_len, &certSpan); s != OFSN_OK) return s;

    Botan::X509_Certificate cert;
    if (const auto s = parseCertificate(certSpan, &cert); s != OFSN_OK) return s;

    const auto spkiHash = sha256Bytes(cert.subject_public_key_info());
    X509SpkiPin pin{};
    pin.sha256Hex = Botan::hex_encode(spkiHash, false);
    pin.sha256Base64 = Botan::base64_encode(spkiHash);
    pin.sha256Bytes = spkiHash;
    return detail::encodeX509SpkiPinResult(pin, out_buf, out_cap, out_len);
  });
}

ofsn_status_t x509CheckPrivateKey(
    const ofsn_context_t*,
    const std::uint8_t* cert_input,
    std::uint64_t cert_input_len,
    const std::uint8_t* private_key_input,
    std::uint64_t private_key_input_len,
    std::int32_t* out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> certSpan;
    std::span<const std::uint8_t> keySpan;
    if (const auto s = detail::checkInputSpan(cert_input, cert_input_len, &certSpan); s != OFSN_OK) return s;
    if (const auto s = detail::checkInputSpan(private_key_input, private_key_input_len, &keySpan); s != OFSN_OK) {
      return s;
    }

    Botan::X509_Certificate cert;
    if (const auto s = parseCertificate(certSpan, &cert); s != OFSN_OK) return s;

    std::unique_ptr<Botan::Private_Key> privKey;
    if (const auto s = parsePrivateKey(keySpan, &privKey); s != OFSN_OK) return s;

    const auto& certSpki = cert.subject_public_key_info();
    const auto keySpki = privKey->subject_public_key();
    const bool spkiMatched = constantTimeEqualBytes(certSpki, keySpki);
    const bool keyValid = spkiMatched && privKey->check_key(detail::threadRng(), false);
    *out_value = keyValid ? 1 : 0;
    return OFSN_OK;
  });
}

ofsn_status_t x509VerifyChain(
    const ofsn_context_t*,
    const std::uint8_t* leaf_input,
    std::uint64_t leaf_input_len,
    const std::uint8_t* intermediates,
    std::uint64_t intermediates_len,
    const std::uint8_t* trust_anchors,
    std::uint64_t trust_anchors_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> leafSpan;
    if (const auto s = detail::checkInputSpan(leaf_input, leaf_input_len, &leafSpan); s != OFSN_OK) return s;
    if (intermediates == nullptr && intermediates_len != 0ULL) return OFSN_ERR_NULL_PTR;
    if (trust_anchors == nullptr && trust_anchors_len != 0ULL) return OFSN_ERR_NULL_PTR;
    if (options == nullptr && options_len != 0ULL) return OFSN_ERR_NULL_PTR;

    std::vector<std::vector<std::uint8_t>> interBytes;
    std::vector<std::vector<std::uint8_t>> anchorBytes;
    std::optional<X509VerifyOptions> opts;
    if (const auto s = detail::decodeCertList(intermediates, intermediates_len, false, &interBytes); s != OFSN_OK) {
      return s;
    }
    if (const auto s = detail::decodeCertList(trust_anchors, trust_anchors_len, true, &anchorBytes); s != OFSN_OK) {
      return s;
    }
    if (const auto s = detail::decodeVerifyOptions(options, options_len, &opts); s != OFSN_OK) {
      return s;
    }

    if (interBytes.size() > kMaxX509Intermediates ||
        anchorBytes.empty() || anchorBytes.size() > kMaxX509TrustAnchors) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::uint32_t maxDepth = kMaxX509ChainDepth;
    std::string hostname;
    auto verifyTime = std::chrono::system_clock::now();
    std::vector<std::string> expectedPins;
    ResolvedVerifyUsage resolvedUsage{};
    std::vector<std::string> crlPems;
    std::vector<std::vector<std::uint8_t>> rawOcspResponses;
    bool requireRevocationInfo = false;
    if (opts.has_value()) {
      if (opts->maxChainDepth.has_value()) {
        if (*opts->maxChainDepth == 0U || *opts->maxChainDepth > kMaxX509ChainDepth) {
          return OFSN_ERR_INVALID_ARG;
        }
        maxDepth = *opts->maxChainDepth;
      }
      if (opts->usage.has_value()) {
        if (!resolveVerifyUsage(*opts->usage, &resolvedUsage)) {
          return OFSN_ERR_INVALID_ARG;
        }
      }
      if (opts->hostname.has_value()) {
        if (opts->hostname->empty() || opts->hostname->find('\0') != std::string::npos) {
          return OFSN_ERR_INVALID_ARG;
        }
        hostname = *opts->hostname;
      }
      if (opts->verificationTimeEpochSec.has_value()) {
        constexpr std::int64_t kMaxSafeEpochSec = 9000000000LL;
        const std::int64_t chronoMaxSec = std::chrono::duration_cast<std::chrono::seconds>(
            std::chrono::system_clock::time_point::max().time_since_epoch()).count();
        const std::int64_t maxEpochSec = std::min(kMaxSafeEpochSec, chronoMaxSec);
        if (*opts->verificationTimeEpochSec < 0LL || *opts->verificationTimeEpochSec > maxEpochSec) {
          return OFSN_ERR_INVALID_ARG;
        }
        verifyTime = std::chrono::system_clock::time_point(
            std::chrono::seconds(*opts->verificationTimeEpochSec));
      }
      expectedPins = opts->expectedSpkiPinsBase64;
      crlPems = opts->crlPems;
      rawOcspResponses = opts->ocspResponses;
      requireRevocationInfo = opts->requireRevocationInfo;
    }

    if (resolvedUsage.requiresHostname && hostname.empty()) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (crlPems.size() > kMaxX509Crls || rawOcspResponses.size() > kMaxX509OcspResponses) {
      return OFSN_ERR_INVALID_ARG;
    }

    Botan::X509_Certificate leafCert;
    if (const auto s = parseCertificate(leafSpan, &leafCert); s != OFSN_OK) return s;

    std::vector<Botan::X509_Certificate> endCerts;
    endCerts.reserve(1U + interBytes.size());
    endCerts.push_back(leafCert);
    for (const auto& bytes : interBytes) {
      Botan::X509_Certificate cert;
      if (const auto s = parseCertificate(bytes, &cert); s != OFSN_OK) return s;
      endCerts.push_back(std::move(cert));
    }

    // 严禁访问操作系统证书存储，仅使用纯内存 Certificate_Store_In_Memory（含离线 CRL）。
    Botan::Certificate_Store_In_Memory trustStore;
    for (const auto& bytes : anchorBytes) {
      Botan::X509_Certificate cert;
      if (const auto s = parseCertificate(bytes, &cert); s != OFSN_OK) return s;
      trustStore.add_certificate(cert);
    }

    for (const auto& crlPem : crlPems) {
      if (crlPem.empty() || crlPem.size() > kMaxX509InputBytes) {
        return OFSN_ERR_INVALID_ARG;
      }
      try {
        Botan::DataSource_Memory crlSource(
            reinterpret_cast<const std::uint8_t*>(crlPem.data()), crlPem.size());
        Botan::X509_CRL crl(crlSource);
        trustStore.add_crl(crl);
      } catch (const Botan::Exception&) {
        return OFSN_ERR_INVALID_ARG;
      }
    }

    std::vector<std::optional<Botan::OCSP::Response>> ocspResps;
    ocspResps.reserve(rawOcspResponses.size());
    for (const auto& rawOcsp : rawOcspResponses) {
      if (rawOcsp.empty() || rawOcsp.size() > kMaxX509InputBytes) {
        return OFSN_ERR_INVALID_ARG;
      }
      try {
        Botan::OCSP::Response resp(rawOcsp);
        if (resp.status() != Botan::OCSP::Response_Status_Code::Successful) {
          return OFSN_ERR_INVALID_ARG;
        }
        ocspResps.emplace_back(std::move(resp));
      } catch (const Botan::Exception&) {
        return OFSN_ERR_INVALID_ARG;
      }
    }

    const Botan::Path_Validation_Restrictions restrictions(requireRevocationInfo, 110U);
    const auto pathResult = Botan::x509_path_validate(
        endCerts,
        restrictions,
        trustStore,
        hostname,
        resolvedUsage.botanUsage,
        verifyTime,
        std::chrono::milliseconds(0),
        ocspResps);

    X509VerifyResult out{};
    out.leafFingerprintSha256Hex = sha256HexLower(leafCert.BER_encode());
    out.chainLength = static_cast<std::uint32_t>(pathResult.cert_path().size());
    out.valid = pathResult.successful_validation();
    out.statusCode = out.valid ? "VERIFIED" : pathResult.result_string();

    if (out.valid && !leafMatchesResolvedUsage(leafCert, resolvedUsage)) {
      out.valid = false;
      out.statusCode = "CERT_USAGE_MISMATCH";
    }

    if (out.valid && requireRevocationInfo && crlPems.empty() && ocspResps.empty()) {
      out.valid = false;
      out.statusCode = "REVOCATION_INFO_MISSING";
    }

    if (out.valid && out.chainLength > maxDepth) {
      out.valid = false;
      out.statusCode = "CERT_CHAIN_TOO_LONG";
    }

    if (out.valid && !expectedPins.empty()) {
      bool pinMatched = false;
      for (const auto& certInPath : pathResult.cert_path()) {
        const std::string certPinB64 = Botan::base64_encode(
            sha256Bytes(certInPath.subject_public_key_info()));
        for (const auto& expectedPin : expectedPins) {
          if (!expectedPin.empty() && constantTimeEqualStrings(certPinB64, expectedPin)) {
            pinMatched = true;
            break;
          }
        }
        if (pinMatched) break;
      }
      out.matchedSpkiPin = pinMatched;
      if (!pinMatched) {
        out.valid = false;
        out.statusCode = "SPKI_PIN_MISMATCH";
      }
    }

    return detail::encodeX509VerifyResultDto(out, out_buf, out_cap, out_len);
  });
}

ofsn_status_t x509CreateCsr(
    const ofsn_context_t*,
    const std::uint8_t* private_key_input,
    std::uint64_t private_key_input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> keySpan;
    if (const auto s = detail::checkInputSpan(private_key_input, private_key_input_len, &keySpan); s != OFSN_OK) {
      return s;
    }
    if (options == nullptr && options_len != 0ULL) return OFSN_ERR_NULL_PTR;

    X509CsrOptions csrOpts{};
    if (const auto s = detail::decodeCsrOptions(options, options_len, &csrOpts); s != OFSN_OK) return s;
    if (!hasValidDnFields(csrOpts.commonName, csrOpts.organization, csrOpts.country)) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::unique_ptr<Botan::Private_Key> privKey;
    if (const auto s = parsePrivateKey(keySpan, &privKey); s != OFSN_OK) return s;

    const auto subjectDn = buildDistinguishedName(
        csrOpts.commonName, csrOpts.organization, csrOpts.country);
    Botan::Extensions extensions;
    if (const auto s = buildSanExtension(csrOpts.dnsNames, csrOpts.ipAddresses, &extensions);
        s != OFSN_OK) {
      return s;
    }
    const auto ku = resolveLeafKeyConstraints(*privKey);
    if (!ku.empty()) {
      extensions.add_new(std::make_unique<Botan::Cert_Extension::Key_Usage>(ku));
    }

    const std::string hashFn = resolveSigningHashForKey(*privKey);
    const auto csr = Botan::PKCS10_Request::create(
        *privKey, subjectDn, extensions, hashFn, detail::threadRng());
    const std::string pem = csr.PEM_encode();
    if (out_buf == nullptr && out_cap == 0ULL) {
      *out_len = static_cast<std::uint64_t>(pem.size() + 32ULL);
      return OFSN_OK;
    }
    return detail::writeStringOutput(pem, out_buf, out_cap, out_len);
  });
}

ofsn_status_t x509SignCertificate(
    const ofsn_context_t*,
    const std::uint8_t* subject_public_key_or_csr,
    std::uint64_t subject_public_key_or_csr_len,
    const std::uint8_t* issuer_cert_input,
    std::uint64_t issuer_cert_input_len,
    const std::uint8_t* issuer_private_key_input,
    std::uint64_t issuer_private_key_input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> subjSpan;
    std::span<const std::uint8_t> issuerKeySpan;
    if (const auto s = detail::checkInputSpan(
            subject_public_key_or_csr, subject_public_key_or_csr_len, &subjSpan);
        s != OFSN_OK) {
      return s;
    }
    if (const auto s = detail::checkInputSpan(
            issuer_private_key_input, issuer_private_key_input_len, &issuerKeySpan);
        s != OFSN_OK) {
      return s;
    }
    if (issuer_cert_input == nullptr && issuer_cert_input_len != 0ULL) return OFSN_ERR_NULL_PTR;
    if (options == nullptr && options_len != 0ULL) return OFSN_ERR_NULL_PTR;

    if (subjSpan.empty()) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
    if (subjSpan.size() > kMaxX509InputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

    std::optional<std::vector<std::uint8_t>> issuerCertOpt;
    X509SignOptions signOpts{};
    if (const auto s = detail::decodeOptionalCertBytes(issuer_cert_input, issuer_cert_input_len, &issuerCertOpt);
        s != OFSN_OK) {
      return s;
    }
    if (const auto s = detail::decodeSignOptions(options, options_len, &signOpts); s != OFSN_OK) return s;
    if (!hasValidDnFields(signOpts.commonName, signOpts.organization, signOpts.country) ||
        signOpts.validDays == 0U || signOpts.validDays > kMaxX509ValidDays ||
        signOpts.pathLen < -1 || (!signOpts.isCa && signOpts.pathLen != -1)) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::unique_ptr<Botan::Private_Key> issuerPrivKey;
    if (const auto s = parsePrivateKey(issuerKeySpan, &issuerPrivKey); s != OFSN_OK) return s;

    std::unique_ptr<Botan::Public_Key> subjectPubKey;
    std::vector<std::uint8_t> subjectSpki;
    try {
      Botan::DataSource_Memory csrSrc(subjSpan);
      Botan::PKCS10_Request req(csrSrc);
      subjectPubKey = req.subject_public_key();
      if (!req.check_signature(*subjectPubKey)) {
        return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
      }
      subjectSpki = subjectPubKey->subject_public_key();
    } catch (const Botan::Exception&) {
      try {
        Botan::DataSource_Memory keySrc(subjSpan);
        subjectPubKey = Botan::X509::load_key(keySrc);
        if (!subjectPubKey) return OFSN_CRYPTO_X509_ERR_INVALID_KEY;
        subjectSpki = subjectPubKey->subject_public_key();
      } catch (const Botan::Exception&) {
        return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
      }
    }

    Botan::BigInt serial;
    if (signOpts.serialHex.has_value() && !signOpts.serialHex->empty()) {
      if (!parsePositiveHexSerial(*signOpts.serialHex, &serial)) return OFSN_ERR_INVALID_ARG;
    } else {
      serial = Botan::BigInt(detail::threadRng(), 127U);
      serial.set_bit(126U);
    }

    const auto subjectDn = buildDistinguishedName(
        signOpts.commonName, signOpts.organization, signOpts.country);
    Botan::Extensions extensions;
    const std::size_t pathLimit = signOpts.isCa
        ? (signOpts.pathLen >= 0 ? static_cast<std::size_t>(signOpts.pathLen)
                                 : Botan::Cert_Extension::NO_CERT_PATH_LIMIT)
        : 0U;
    extensions.add_new(std::make_unique<Botan::Cert_Extension::Basic_Constraints>(signOpts.isCa, pathLimit), true);

    const auto ku = signOpts.isCa
        ? Botan::Key_Constraints::ca_constraints()
        : resolveLeafKeyConstraints(*subjectPubKey);
    if (!ku.empty()) {
      extensions.add_new(std::make_unique<Botan::Cert_Extension::Key_Usage>(ku), true);
    }

    if (const auto s = buildSanExtension(signOpts.dnsNames, signOpts.ipAddresses, &extensions);
        s != OFSN_OK) {
      return s;
    }

    auto skid = std::make_unique<Botan::Cert_Extension::Subject_Key_ID>(subjectSpki, "SHA-256");
    const auto skidBytes = skid->get_key_id();
    extensions.add_new(std::move(skid));

    const auto now = std::chrono::system_clock::now();
    const Botan::X509_Time notBefore(now);
    const Botan::X509_Time notAfter(now + std::chrono::hours(24ULL * signOpts.validDays));
    const std::string hashFn = resolveSigningHashForKey(*issuerPrivKey);
    auto signer = Botan::X509_Object::choose_sig_format(*issuerPrivKey, detail::threadRng(), hashFn, "");

    if (!issuerCertOpt.has_value()) {
      if (!constantTimeEqualBytes(subjectSpki, issuerPrivKey->subject_public_key())) {
        return OFSN_CRYPTO_X509_ERR_INVALID_KEY;
      }
      extensions.add_new(std::make_unique<Botan::Cert_Extension::Authority_Key_ID>(skidBytes));
      const auto cert = Botan::X509_CA::make_cert(
          *signer,
          detail::threadRng(),
          serial,
          signer->algorithm_identifier(),
          subjectSpki,
          notBefore,
          notAfter,
          subjectDn,
          subjectDn,
          extensions);
      const std::string pem = cert.PEM_encode();
      if (out_buf == nullptr && out_cap == 0ULL) {
        *out_len = static_cast<std::uint64_t>(pem.size() + 32ULL);
        return OFSN_OK;
      }
      return detail::writeStringOutput(pem, out_buf, out_cap, out_len);
    }

    if (issuerCertOpt->empty()) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
    Botan::X509_Certificate issuerCert;
    if (const auto s = parseCertificate(*issuerCertOpt, &issuerCert); s != OFSN_OK) return s;
    if (!issuerCert.is_CA_cert()) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
    if (signOpts.isCa) {
      const std::uint32_t issuerLimit = issuerCert.path_limit();
      if (issuerLimit == 0U) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
      if (issuerLimit != static_cast<std::uint32_t>(Botan::Cert_Extension::NO_CERT_PATH_LIMIT) &&
          issuerLimit < std::numeric_limits<std::uint32_t>::max()) {
        if (signOpts.pathLen < 0 || static_cast<std::uint32_t>(signOpts.pathLen) >= issuerLimit) {
          return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
        }
      }
    }
    if (!constantTimeEqualBytes(issuerCert.subject_public_key_info(), issuerPrivKey->subject_public_key())) {
      return OFSN_CRYPTO_X509_ERR_INVALID_KEY;
    }

    const auto akid = issuerCert.subject_key_id().empty()
        ? sha256Bytes(issuerCert.subject_public_key_info())
        : issuerCert.subject_key_id();
    extensions.add_new(std::make_unique<Botan::Cert_Extension::Authority_Key_ID>(akid));

    const auto cert = Botan::X509_CA::make_cert(
        *signer,
        detail::threadRng(),
        serial,
        signer->algorithm_identifier(),
        subjectSpki,
        notBefore,
        notAfter,
        issuerCert.subject_dn(),
        subjectDn,
        extensions);
    const std::string pem = cert.PEM_encode();
    if (out_buf == nullptr && out_cap == 0ULL) {
      *out_len = static_cast<std::uint64_t>(pem.size() + 32ULL);
      return OFSN_OK;
    }
    return detail::writeStringOutput(pem, out_buf, out_cap, out_len);
  });
}

ofsn_status_t x509PemToDer(
    const ofsn_context_t*,
    const char* pem,
    std::uint64_t pem_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::string_view pemView;
    if (const auto s = detail::checkUtf8Arg(pem, pem_len, &pemView); s != OFSN_OK) return s;
    if (pemView.empty()) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
    if (pemView.size() > kMaxX509InputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    try {
      std::string label;
      const auto der = Botan::PEM_Code::decode(pemView, label);
      if (der.empty()) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
      return detail::writeBytesOutput(der, out_buf, out_cap, out_len);
    } catch (const Botan::Exception&) {
      return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
    }
  });
}

ofsn_status_t x509DerToPem(
    const ofsn_context_t*,
    const std::uint8_t* der,
    std::uint64_t der_len,
    const char* label,
    std::uint64_t label_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = detail::checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) return s;
  return detail::runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> derSpan;
    std::string_view labelView;
    if (const auto s = detail::checkInputSpan(der, der_len, &derSpan); s != OFSN_OK) return s;
    if (const auto s = detail::checkUtf8Arg(label, label_len, &labelView); s != OFSN_OK) return s;
    if (derSpan.empty()) return OFSN_CRYPTO_X509_ERR_INVALID_CERTIFICATE;
    if (derSpan.size() > kMaxX509InputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (!isValidPemLabel(labelView)) return OFSN_ERR_INVALID_ARG;

    const std::string pem = Botan::PEM_Code::encode(derSpan.data(), derSpan.size(), labelView);
    return detail::writeStringOutput(pem, out_buf, out_cap, out_len);
  });
}

}  // namespace ofsl::crypto_x509

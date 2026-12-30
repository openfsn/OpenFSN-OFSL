// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_X509_CRYPTO_X509_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_X509_CRYPTO_X509_CORE_H_

// crypto_x509 Core 对外值类型与生成 C ABI 锚点声明；三端共用 Botan 3.7.1，零公开第三方符号。

#include "ofsn_crypto_x509.h"

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::crypto_x509 {

// X.509 证书解析结构化信息。
struct X509CertInfo final {
  std::string subjectDn;
  std::string issuerDn;
  std::string serialHex;
  std::int64_t notBeforeEpochSec = 0;
  std::int64_t notAfterEpochSec = 0;
  std::vector<std::string> dnsNames;
  std::vector<std::string> ipAddresses;
  bool isCa = false;
  std::int32_t pathLen = -1;
  std::vector<std::string> keyUsage;
  std::vector<std::string> extKeyUsage;
  std::string fingerprintSha256Hex;
  std::string spkiSha256Hex;
  std::string spkiSha256Base64;
  std::string publicKeyAlgorithm;
  std::vector<std::uint8_t> publicKeyDer;
};

// X.509 SPKI SHA-256 指纹 Pin。
struct X509SpkiPin final {
  std::string sha256Hex;
  std::string sha256Base64;
  std::vector<std::uint8_t> sha256Bytes;
};

// X.509 证书链校验选项。
struct X509VerifyOptions final {
  std::optional<std::string> hostname;
  std::optional<std::int64_t> verificationTimeEpochSec;
  std::optional<std::uint32_t> maxChainDepth;
  std::vector<std::string> expectedSpkiPinsBase64;
  std::optional<std::string> usage;
  std::vector<std::string> crlPems;
  std::vector<std::vector<std::uint8_t>> ocspResponses;
  bool requireRevocationInfo = false;
};

// X.509 证书链校验结果。
struct X509VerifyResult final {
  bool valid = false;
  std::string statusCode;
  bool matchedSpkiPin = false;
  std::uint32_t chainLength = 0;
  std::string leafFingerprintSha256Hex;
};

// X.509 PKCS#10 CSR 参数。
struct X509CsrOptions final {
  std::string commonName;
  std::optional<std::string> organization;
  std::optional<std::string> country;
  std::vector<std::string> dnsNames;
  std::vector<std::string> ipAddresses;
};

// X.509 证书签发参数。
struct X509SignOptions final {
  std::string commonName;
  std::optional<std::string> organization;
  std::optional<std::string> country;
  std::optional<std::string> serialHex;
  std::uint32_t validDays = 365;
  bool isCa = false;
  std::int32_t pathLen = -1;
  std::vector<std::string> dnsNames;
  std::vector<std::string> ipAddresses;
};

ofsn_status_t x509Parse(
    const ofsn_context_t* context,
    const std::uint8_t* cert_input,
    std::uint64_t cert_input_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t x509ComputeSpkiPin(
    const ofsn_context_t* context,
    const std::uint8_t* cert_input,
    std::uint64_t cert_input_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t x509CheckPrivateKey(
    const ofsn_context_t* context,
    const std::uint8_t* cert_input,
    std::uint64_t cert_input_len,
    const std::uint8_t* private_key_input,
    std::uint64_t private_key_input_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t x509VerifyChain(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t x509CreateCsr(
    const ofsn_context_t* context,
    const std::uint8_t* private_key_input,
    std::uint64_t private_key_input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t x509SignCertificate(
    const ofsn_context_t* context,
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
    std::uint64_t* out_len) noexcept;

ofsn_status_t x509PemToDer(
    const ofsn_context_t* context,
    const char* pem,
    std::uint64_t pem_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t x509DerToPem(
    const ofsn_context_t* context,
    const std::uint8_t* der,
    std::uint64_t der_len,
    const char* label,
    std::uint64_t label_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::crypto_x509

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_X509_CRYPTO_X509_CORE_H_

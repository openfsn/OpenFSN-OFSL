// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_x509 编解码、RNG 桥接、缓冲区输出与 Botan 异常映射基础设施。

#include "crypto_x509_internal.hpp"

#include "ofsn_random.h"
#include "ofsn_utf8.h"

#include <botan/exceptn.h>

#include <cstring>
#include <limits>
#include <new>
#include <stdexcept>

namespace ofsl::crypto_x509::detail {
namespace {

constexpr std::uint64_t kDefaultJsonOutputBudgetBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kCertListJsonBudgetBytes = 48ULL * 1024ULL * 1024ULL;
constexpr std::uint32_t kMaxJsonDepth = 64U;
constexpr std::uint64_t kMaxJsonNodes = 65536ULL;

ofsl::ofstd::JsonBudget defaultEncodeBudget() noexcept {
  return {kDefaultJsonOutputBudgetBytes, kDefaultJsonOutputBudgetBytes, kMaxJsonDepth, kMaxJsonNodes};
}

ofsl::ofstd::JsonBudget smallDecodeBudget() noexcept {
  return {1048576ULL, 1048576ULL, kMaxJsonDepth, kMaxJsonNodes};
}

bool fitsSizeT(std::uint64_t len) noexcept {
  return len <= static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());
}

}  // namespace

bool OfslX509Rng::accepts_input() const {
  return false;
}

std::string OfslX509Rng::name() const {
  return "OFSL-X509-RNG";
}

void OfslX509Rng::clear() {}

bool OfslX509Rng::is_seeded() const {
  return true;
}

void OfslX509Rng::fill_bytes_with_input(std::span<std::uint8_t> output,
                                        std::span<const std::uint8_t>) {
  if (!output.empty() &&
      ofsn_random_fill(output.data(), static_cast<std::uint64_t>(output.size())) != OFSN_OK) {
    throw std::runtime_error("csprng unavailable");
  }
}

OfslX509Rng& threadRng() noexcept {
  thread_local OfslX509Rng rng;
  return rng;
}

ofsn_status_t checkInputSpan(const std::uint8_t* ptr,
                             std::uint64_t len,
                             std::span<const std::uint8_t>* outSpan) noexcept {
  if (outSpan == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outSpan = std::span<const std::uint8_t>(ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkUtf8Arg(const char* ptr,
                           std::uint64_t len,
                           std::string_view* outView) noexcept {
  if (outView == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(ptr), len)) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outView = std::string_view(ptr == nullptr ? "" : ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkOutputArgs(const std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

ofsn_status_t writeBytesOutput(std::span<const std::uint8_t> bytes,
                               std::uint8_t* outBuf,
                               std::uint64_t outCap,
                               std::uint64_t* outLen) noexcept {
  if (const auto status = checkOutputArgs(outBuf, outCap, outLen); status != OFSN_OK) {
    return status;
  }
  *outLen = static_cast<std::uint64_t>(bytes.size());
  if (outBuf == nullptr && outCap == 0ULL) {
    return OFSN_OK;
  }
  if (outCap < bytes.size()) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (!bytes.empty()) {
    std::memcpy(outBuf, bytes.data(), bytes.size());
  }
  return OFSN_OK;
}

ofsn_status_t writeStringOutput(std::string_view text,
                                std::uint8_t* outBuf,
                                std::uint64_t outCap,
                                std::uint64_t* outLen) noexcept {
  const auto* ptr = reinterpret_cast<const std::uint8_t*>(text.data());
  return writeBytesOutput(std::span<const std::uint8_t>(ptr, text.size()), outBuf, outCap, outLen);
}

ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept {
  if (dynamic_cast<const Botan::Lookup_Error*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Not_Implemented*>(&ex) != nullptr) {
    return OFSN_ERR_NOT_SUPPORTED;
  }
  if (dynamic_cast<const Botan::Invalid_Key_Length*>(&ex) != nullptr) {
    return OFSN_CRYPTO_X509_ERR_INVALID_KEY;
  }
  if (dynamic_cast<const Botan::Invalid_IV_Length*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Invalid_Argument*>(&ex) != nullptr ||
      dynamic_cast<const std::invalid_argument*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Decoding_Error*>(&ex) != nullptr) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t encodeX509CertInfoResult(const X509CertInfo& info,
                                       std::uint8_t* outBuf,
                                       std::uint64_t outCap,
                                       std::uint64_t* outLen) noexcept {
  return generatedCanonicalEncodeX509CertInfo(info, outBuf, outCap, outLen, defaultEncodeBudget());
}

ofsn_status_t encodeX509SpkiPinResult(const X509SpkiPin& pin,
                                      std::uint8_t* outBuf,
                                      std::uint64_t outCap,
                                      std::uint64_t* outLen) noexcept {
  return generatedCanonicalEncodeX509SpkiPin(pin, outBuf, outCap, outLen, defaultEncodeBudget());
}

ofsn_status_t encodeX509VerifyResultDto(const X509VerifyResult& result,
                                        std::uint8_t* outBuf,
                                        std::uint64_t outCap,
                                        std::uint64_t* outLen) noexcept {
  return generatedCanonicalEncodeX509VerifyResult(
      result, outBuf, outCap, outLen, defaultEncodeBudget());
}

ofsn_status_t decodeVerifyOptions(const std::uint8_t* raw,
                                  std::uint64_t len,
                                  std::optional<X509VerifyOptions>* out) noexcept {
  return generatedCanonicalDecodeOptionalX509VerifyOptions(raw, len, out, smallDecodeBudget());
}

ofsn_status_t decodeCsrOptions(const std::uint8_t* raw,
                               std::uint64_t len,
                               X509CsrOptions* out) noexcept {
  return generatedCanonicalDecodeX509CsrOptions(raw, len, out, smallDecodeBudget());
}

ofsn_status_t decodeSignOptions(const std::uint8_t* raw,
                                std::uint64_t len,
                                X509SignOptions* out) noexcept {
  return generatedCanonicalDecodeX509SignOptions(raw, len, out, smallDecodeBudget());
}

ofsn_status_t decodeOptionalCertBytes(const std::uint8_t* raw,
                                      std::uint64_t len,
                                      std::optional<std::vector<std::uint8_t>>* out) noexcept {
  const ofsl::ofstd::JsonBudget budget{
      2ULL * 1024ULL * 1024ULL, 2ULL * 1024ULL * 1024ULL, kMaxJsonDepth, kMaxJsonNodes};
  return generatedCanonicalDecodeX509SignCertificateIssuerCertInput(raw, len, out, budget);
}

ofsn_status_t decodeCertList(const std::uint8_t* raw,
                             std::uint64_t len,
                             bool isTrustAnchors,
                             std::vector<std::vector<std::uint8_t>>* out) noexcept {
  const ofsl::ofstd::JsonBudget budget{
      kCertListJsonBudgetBytes, 2ULL * 1024ULL * 1024ULL, kMaxJsonDepth, kMaxJsonNodes};
  if (isTrustAnchors) {
    return generatedCanonicalDecodeX509VerifyChainTrustAnchors(raw, len, out, budget);
  }
  return generatedCanonicalDecodeX509VerifyChainIntermediates(raw, len, out, budget);
}

}  // namespace ofsl::crypto_x509::detail

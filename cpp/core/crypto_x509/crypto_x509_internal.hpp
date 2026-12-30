// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_X509_CRYPTO_X509_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_X509_CRYPTO_X509_INTERNAL_HPP_

// crypto_x509 Core 内部共享基础设施：RNG 桥接、Canonical JSON 编解码转发与异常映射。

#include "crypto_x509_core.h"
#include "../ofstd/ofstd_canonical_json.h"
#include "../../runtime/ofsn_security_limits.h"

#include <botan/rng.h>

#include <cstdint>
#include <exception>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::crypto_x509 {

ofsn_status_t generatedCanonicalEncodeX509CertInfo(
    const X509CertInfo& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalEncodeX509SpkiPin(
    const X509SpkiPin& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalEncodeX509VerifyResult(
    const X509VerifyResult& input,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeOptionalX509VerifyOptions(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::optional<X509VerifyOptions>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeX509CsrOptions(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    X509CsrOptions* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeX509SignOptions(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    X509SignOptions* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeX509SignCertificateIssuerCertInput(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::optional<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeX509VerifyChainIntermediates(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::vector<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeX509VerifyChainTrustAnchors(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::vector<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace detail {

inline constexpr std::uint64_t kMaxX509InputBytes = OFSN_LIMIT_X509_MAX_CERT_BYTES_HARD_MAX;
inline constexpr std::size_t kMaxX509Intermediates = 16U;
inline constexpr std::size_t kMaxX509TrustAnchors = 32U;
inline constexpr std::size_t kMaxX509Crls = 32U;
inline constexpr std::size_t kMaxX509OcspResponses = 16U;
inline constexpr std::uint32_t kMaxX509ChainDepth =
    static_cast<std::uint32_t>(OFSN_LIMIT_X509_MAX_CHAIN_DEPTH_HARD_MAX);
inline constexpr std::uint32_t kMaxX509ValidDays = 36500U;

class OfslX509Rng final : public Botan::RandomNumberGenerator {
public:
  bool accepts_input() const override;
  std::string name() const override;
  void clear() override;
  bool is_seeded() const override;

protected:
  void fill_bytes_with_input(std::span<std::uint8_t> output,
                             std::span<const std::uint8_t> input) override;
};

OfslX509Rng& threadRng() noexcept;

ofsn_status_t checkInputSpan(const std::uint8_t* ptr,
                             std::uint64_t len,
                             std::span<const std::uint8_t>* outSpan) noexcept;
ofsn_status_t checkUtf8Arg(const char* ptr,
                           std::uint64_t len,
                           std::string_view* outView) noexcept;
ofsn_status_t checkOutputArgs(const std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              const std::uint64_t* outLen) noexcept;

ofsn_status_t writeBytesOutput(std::span<const std::uint8_t> bytes,
                               std::uint8_t* outBuf,
                               std::uint64_t outCap,
                               std::uint64_t* outLen) noexcept;

ofsn_status_t writeStringOutput(std::string_view text,
                                std::uint8_t* outBuf,
                                std::uint64_t outCap,
                                std::uint64_t* outLen) noexcept;

ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept;

template <typename Fn>
ofsn_status_t runNoexcept(Fn&& fn) noexcept {
  try {
    return fn();
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::exception& ex) {
    return mapExceptionToStatus(ex);
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t encodeX509CertInfoResult(const X509CertInfo& info,
                                       std::uint8_t* outBuf,
                                       std::uint64_t outCap,
                                       std::uint64_t* outLen) noexcept;

ofsn_status_t encodeX509SpkiPinResult(const X509SpkiPin& pin,
                                      std::uint8_t* outBuf,
                                      std::uint64_t outCap,
                                      std::uint64_t* outLen) noexcept;

ofsn_status_t encodeX509VerifyResultDto(const X509VerifyResult& result,
                                        std::uint8_t* outBuf,
                                        std::uint64_t outCap,
                                        std::uint64_t* outLen) noexcept;

ofsn_status_t decodeVerifyOptions(const std::uint8_t* raw,
                                  std::uint64_t len,
                                  std::optional<X509VerifyOptions>* out) noexcept;

ofsn_status_t decodeCsrOptions(const std::uint8_t* raw,
                               std::uint64_t len,
                               X509CsrOptions* out) noexcept;

ofsn_status_t decodeSignOptions(const std::uint8_t* raw,
                                std::uint64_t len,
                                X509SignOptions* out) noexcept;

ofsn_status_t decodeOptionalCertBytes(const std::uint8_t* raw,
                                      std::uint64_t len,
                                      std::optional<std::vector<std::uint8_t>>* out) noexcept;

ofsn_status_t decodeCertList(const std::uint8_t* raw,
                             std::uint64_t len,
                             bool isTrustAnchors,
                             std::vector<std::vector<std::uint8_t>>* out) noexcept;

}  // namespace detail
}  // namespace ofsl::crypto_x509

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_X509_CRYPTO_X509_INTERNAL_HPP_

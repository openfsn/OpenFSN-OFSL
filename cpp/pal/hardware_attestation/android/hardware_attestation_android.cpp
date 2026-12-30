// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// Android Key Attestation 硬件证明 PAL：诚实上报需 KeyStore JNI 原生桥接的降级状态，绝不伪造软件假证明。
#include "../hardware_attestation_pal.hpp"
#include "../../../c_api/ofsn_hardware_attestation.h"

#include <cstring>

namespace ofsl::pal::hardware_attestation {

ofsn_status_t probe_platform_capabilities(PalCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalCapabilities{};
  out->supported = false;
  out->providerKind = OFSN_HARDWARE_ATTESTATION_ATTESTATION_PROVIDER_KIND_ANDROID_KEY_ATTESTATION;
  out->securityLevel = OFSN_HARDWARE_ATTESTATION_ATTESTATION_SECURITY_LEVEL_NONE;
  out->tpmAvailable = false;
  out->teeAvailable = false;
  static constexpr char kMsg[] =
      "DEGRADED: Android KeyStore attestation requires native JNI host bridge";
  std::memcpy(out->detail, kMsg, sizeof(kMsg));
  return OFSN_OK;
}

ofsn_status_t execute_platform_attestation(
    const PalAttestationInput& input,
    PalAttestationOutput* const out) noexcept {
  (void)input;
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalAttestationOutput{};
  return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE;
}

ofsn_status_t query_capabilities_json(
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  (void)out_buf;
  (void)out_cap;
  if (out_len != nullptr) *out_len = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t generate_attestation_json(
    const std::uint8_t* const request_json,
    const std::uint64_t request_json_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  (void)request_json;
  (void)request_json_len;
  (void)out_buf;
  (void)out_cap;
  if (out_len != nullptr) *out_len = 0U;
  return OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE;
}

}  // namespace ofsl::pal::hardware_attestation

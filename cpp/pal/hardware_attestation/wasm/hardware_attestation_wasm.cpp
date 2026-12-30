// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave2-hardware-attestation
// Web/WASM 硬件证明 PAL 兜底实现：浏览器沙箱禁止直接访问硬件 TPM/TEE，固定返回 OFSN_ERR_NOT_SUPPORTED (-5)。
#include "../hardware_attestation_pal.hpp"

namespace ofsl::pal::hardware_attestation {

ofsn_status_t probe_platform_capabilities(PalCapabilities* const out) noexcept {
  if (out != nullptr) *out = PalCapabilities{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t execute_platform_attestation(
    const PalAttestationInput& input,
    PalAttestationOutput* const out) noexcept {
  (void)input;
  if (out != nullptr) *out = PalAttestationOutput{};
  return OFSN_ERR_NOT_SUPPORTED;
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
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::pal::hardware_attestation

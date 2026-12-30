// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// WASM 设备生物识别 PAL：浏览器端未接入 WebAuthn 平台认证器桥接时诚实上报 UNAVAILABLE，绝不伪造强认证。
#include "../device_biometrics_pal.hpp"
#include "../../../c_api/ofsn_device_biometrics.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::pal::device_biometrics {
namespace {

void copyText(char* const dst, const std::size_t cap, const char* const src) noexcept {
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

}  // namespace

ofsn_status_t probe_capabilities(PalBiometricCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalBiometricCapabilities{};
  out->available = false;
  out->enrolled = false;
  out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_WEBAUTHN_PLATFORM;
  out->authLevel = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_UNAVAILABLE;
  out->hardwareKeySignSupported = false;
  out->webAuthnBridge = false;
  out->interactiveSession = false;
  copyText(
      out->detail,
      sizeof(out->detail),
      "UNAVAILABLE: WebAuthn platform authenticator bridge not attached in WebAssembly runtime");
  return OFSN_OK;
}

ofsn_status_t execute_authenticate_and_sign(
    const PalBiometricAuthRequest& req,
    PalBiometricAuthResult* const out) noexcept {
  if (out == nullptr || req.bindingDigest == nullptr || req.bindingDigestLen != 32U) {
    return OFSN_ERR_INVALID_ARG;
  }
  *out = PalBiometricAuthResult{};
  return OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE;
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

ofsn_status_t authenticate_and_sign_json(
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
  return OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE;
}

}  // namespace ofsl::pal::device_biometrics

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// Linux 设备生物识别 PAL：以零新依赖只读探测 /dev/tpmrm0、DBus system bus 与 fprintd 路径及桌面会话状态；
// 无真实物理生物识别认证会话时诚实拒绝，绝不伪造 BIOMETRIC_STRONG。
#include "../device_biometrics_pal.hpp"
#include "../../../c_api/ofsn_device_biometrics.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#if defined(__linux__)
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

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

#if defined(__linux__)
bool probeLinuxTpmCharDevice() noexcept {
  const int fd = open("/dev/tpmrm0", O_RDONLY | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW);
  if (fd < 0) return false;
  struct stat st{};
  const bool ok = (fstat(fd, &st) == 0) && S_ISCHR(st.st_mode);
  close(fd);
  return ok;
}

bool pathExistsReadOnly(const char* const path) noexcept {
  struct stat st{};
  return stat(path, &st) == 0;
}

bool isLinuxInteractiveSession() noexcept {
  const char* const display = std::getenv("DISPLAY");
  const char* const wayland = std::getenv("WAYLAND_DISPLAY");
  return (display != nullptr && display[0] != '\0')
      || (wayland != nullptr && wayland[0] != '\0');
}
#endif

}  // namespace

ofsn_status_t probe_capabilities(PalBiometricCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalBiometricCapabilities{};
#if defined(__linux__)
  const bool tpmOk = probeLinuxTpmCharDevice();
  const bool dbusSocket = pathExistsReadOnly("/run/dbus/system_bus_socket");
  const bool fprintdBin = pathExistsReadOnly("/usr/libexec/fprintd")
      || pathExistsReadOnly("/usr/sbin/fprintd")
      || pathExistsReadOnly("/usr/lib/fprintd/fprintd");
  const bool interactive = isLinuxInteractiveSession();

  out->available = false;
  out->enrolled = false;
  out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_NONE;
  out->authLevel = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_UNAVAILABLE;
  out->hardwareKeySignSupported = false;
  out->webAuthnBridge = false;
  out->interactiveSession = interactive;
  std::snprintf(
      out->detail,
      sizeof(out->detail),
      "UNAVAILABLE: Linux biometric hardware sign channel inactive (tpmrm0=%s, dbus=%s, fprintd=%s, interactive=%s)",
      tpmOk ? "true" : "false",
      dbusSocket ? "true" : "false",
      fprintdBin ? "true" : "false",
      interactive ? "true" : "false");
  return OFSN_OK;
#else
  out->available = false;
  out->enrolled = false;
  out->biometricKind = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_KIND_NONE;
  out->authLevel = OFSN_DEVICE_BIOMETRICS_BIOMETRIC_AUTH_LEVEL_UNAVAILABLE;
  copyText(out->detail, sizeof(out->detail), "UNAVAILABLE: non-Linux host");
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t execute_authenticate_and_sign(
    const PalBiometricAuthRequest& req,
    PalBiometricAuthResult* const out) noexcept {
  if (out == nullptr || req.bindingDigest == nullptr || req.bindingDigestLen != 32U) {
    return OFSN_ERR_INVALID_ARG;
  }
  *out = PalBiometricAuthResult{};
#if defined(__linux__)
  if (!isLinuxInteractiveSession()) {
    return OFSN_DEVICE_BIOMETRICS_ERR_HEADLESS_SESSION;
  }
  return OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE;
#else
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

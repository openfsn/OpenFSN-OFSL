// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// Android 不可导出硬件密钥库 PAL：诚实上报降级能力，由进程内不可导出强隔离密钥槽提供受控托管。
#include "../hardware_keystore_pal.hpp"
#include "../../../c_api/ofsn_hardware_keystore.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <ctime>

namespace ofsl::pal::hardware_keystore {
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

ofsn_status_t probe_keystore_capabilities(PalKeystoreCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalKeystoreCapabilities{};
  out->platformProviderAvailable = false;
  out->osKeystoreAvailable = false;
  out->hardwareBacked = false;
  out->protectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_SOFTWARE_ISOLATED;
  copyText(out->storageClass, sizeof(out->storageClass), "ANDROID_DEGRADED_NON_EXPORTABLE");
  copyText(
      out->detail,
      sizeof(out->detail),
      "DEGRADED: Android Keystore StrongBox/TEE JNI bridge unavailable; process-isolated non-exportable store active");
  return OFSN_OK;
}

ofsn_status_t probe_keystore_protection_level(std::int32_t* const out_level) noexcept {
  if (out_level == nullptr) return OFSN_ERR_NULL_PTR;
  PalKeystoreCapabilities caps{};
  const ofsn_status_t st = probe_keystore_capabilities(&caps);
  *out_level = caps.protectionLevel;
  return st;
}

std::int64_t current_unix_seconds() noexcept {
  const std::time_t now = std::time(nullptr);
  return now > 0 ? static_cast<std::int64_t>(now) : 0;
}

ofsn_status_t pal_owner_cleanup() noexcept {
  return OFSN_OK;
}

}  // namespace ofsl::pal::hardware_keystore

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// macOS 不可导出硬件密钥库 PAL：诚实上报降级能力，由 Core 进程内不可导出强隔离密钥槽提供受控托管。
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
  copyText(out->storageClass, sizeof(out->storageClass), "MACOS_DEGRADED_NON_EXPORTABLE");
  copyText(
      out->detail,
      sizeof(out->detail),
      "DEGRADED: macOS Secure Enclave bridge unavailable; process-isolated non-exportable store active (hardwareBacked=false)");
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

ofsn_status_t pal_generate_key(
    const PalGenerateKeyRequest& req,
    PalKeyHandle* const out_handle,
    PalKeyMetadata* const out_meta) noexcept {
  static_cast<void>(req);
  if (out_handle != nullptr) out_handle->opaque = nullptr;
  if (out_meta != nullptr) *out_meta = PalKeyMetadata{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t pal_open_key(
    const char* const alias,
    const std::size_t alias_len,
    const char* const principal_id,
    const std::size_t principal_id_len,
    PalKeyHandle* const out_handle,
    PalKeyMetadata* const out_meta) noexcept {
  static_cast<void>(alias);
  static_cast<void>(alias_len);
  static_cast<void>(principal_id);
  static_cast<void>(principal_id_len);
  if (out_handle != nullptr) out_handle->opaque = nullptr;
  if (out_meta != nullptr) *out_meta = PalKeyMetadata{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t pal_get_public_info(
    const PalKeyHandle& handle,
    PalKeyMetadata* const out_meta) noexcept {
  static_cast<void>(handle);
  if (out_meta != nullptr) *out_meta = PalKeyMetadata{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t pal_sign(
    const PalKeyHandle& handle,
    const std::uint8_t* const payload,
    const std::size_t payload_len,
    std::uint8_t* const out_sig,
    const std::size_t out_sig_cap,
    std::size_t* const out_sig_len,
    std::uint64_t* const out_new_sign_counter) noexcept {
  static_cast<void>(handle);
  static_cast<void>(payload);
  static_cast<void>(payload_len);
  static_cast<void>(out_sig);
  static_cast<void>(out_sig_cap);
  if (out_sig_len != nullptr) *out_sig_len = 0U;
  if (out_new_sign_counter != nullptr) *out_new_sign_counter = 0U;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t pal_delete_key(
    const char* const alias,
    const std::size_t alias_len,
    const char* const principal_id,
    const std::size_t principal_id_len,
    bool* const out_deleted) noexcept {
  static_cast<void>(alias);
  static_cast<void>(alias_len);
  static_cast<void>(principal_id);
  static_cast<void>(principal_id_len);
  if (out_deleted != nullptr) *out_deleted = false;
  return OFSN_ERR_NOT_SUPPORTED;
}

void pal_close_key(PalKeyHandle* const handle) noexcept {
  if (handle != nullptr) handle->opaque = nullptr;
}

}  // namespace ofsl::pal::hardware_keystore

// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1c-linux-mobile-pal
// WASM 宿主扩展硬件采集 PAL：按六维合同对全部新增硬件画像、完整性、指纹与标识接口返回不支持，严禁推断浏览器指纹。

#include "../hardware_extended_pal.hpp"

namespace ofsl::hardware::pal {

void registerAndroidIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}
void registerIosIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}

ofsn_status_t queryPlatformHardwareInventory(RawHardwareInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareInventory{};
  out->source = kHostSourceWeb;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t queryPlatformHardwareDeepInventory(RawHardwareDeepInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareDeepInventory{};
  out->source = kHostSourceWeb;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t queryPlatformIntegritySignals(RawIntegritySignals* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawIntegritySignals{};
  out->source = kHostSourceWeb;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t collectPlatformFingerprintSignals(
    const RawFingerprintRequest&,
    RawFingerprintCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceWeb;
  out->entryCount = 0u;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t collectPlatformRawIdentifiers(
    const RawIdentifierRequest&,
    RawIdentifierCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceWeb;
  out->outcomeCount = 0u;
  out->itemCount = 0u;
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::hardware::pal

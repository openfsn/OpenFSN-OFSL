// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Web/WASM 平台外设只读脱敏枚举 PAL：浏览器沙箱禁止枚举宿主机外设，全 5 方法显式返回 OFSN_ERR_NOT_SUPPORTED（-5）。
#include "../hardware_peripherals_pal.hpp"

namespace ofsl::pal::hardware_peripherals {

ofsn_status_t query_hid_usb(RawHidUsbList* out_list) noexcept {
  if (out_list != nullptr) *out_list = RawHidUsbList{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t query_audio_endpoints(RawAudioEndpointList* out_list) noexcept {
  if (out_list != nullptr) *out_list = RawAudioEndpointList{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t query_video_devices(RawVideoDeviceList* out_list) noexcept {
  if (out_list != nullptr) *out_list = RawVideoDeviceList{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t query_sensors(RawSensorList* out_list) noexcept {
  if (out_list != nullptr) *out_list = RawSensorList{};
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t query_peripheral_summary(RawPeripheralSummary* out_summary) noexcept {
  if (out_summary != nullptr) *out_summary = RawPeripheralSummary{};
  return OFSN_ERR_NOT_SUPPORTED;
}

}  // namespace ofsl::pal::hardware_peripherals

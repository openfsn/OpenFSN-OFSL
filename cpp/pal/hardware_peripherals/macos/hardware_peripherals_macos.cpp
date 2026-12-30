// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// macOS 平台外设只读脱敏枚举 PAL：未接入 IOKit/CoreAudio/AVFoundation 原生桥接时诚实返回 degraded 只读空摘要。
#include "../hardware_peripherals_pal.hpp"

namespace ofsl::pal::hardware_peripherals {

ofsn_status_t query_hid_usb(RawHidUsbList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawHidUsbList{};
  return OFSN_OK;
}

ofsn_status_t query_audio_endpoints(RawAudioEndpointList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawAudioEndpointList{};
  return OFSN_OK;
}

ofsn_status_t query_video_devices(RawVideoDeviceList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawVideoDeviceList{};
  return OFSN_OK;
}

ofsn_status_t query_sensors(RawSensorList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawSensorList{};
  return OFSN_OK;
}

ofsn_status_t query_peripheral_summary(RawPeripheralSummary* out_summary) noexcept {
  if (out_summary == nullptr) return OFSN_ERR_NULL_PTR;
  *out_summary = RawPeripheralSummary{};
  return OFSN_OK;
}

}  // namespace ofsl::pal::hardware_peripherals

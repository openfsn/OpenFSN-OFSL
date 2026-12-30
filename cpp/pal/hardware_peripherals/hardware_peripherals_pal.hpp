// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// 宿主机外设静态只读脱敏枚举平台抽象层内部头文件（由 6 宿主平台独立实现，零未授权 STL 与零异常）。
#ifndef OFSL_PAL_HARDWARE_PERIPHERALS_PAL_HPP
#define OFSL_PAL_HARDWARE_PERIPHERALS_PAL_HPP

#include <cstddef>
#include <cstdint>

#include "ofsn_status.h"

namespace ofsl::pal::hardware_peripherals {

inline constexpr std::size_t kMaxPeripheralItems = 128U;
inline constexpr std::size_t kMaxSummaryItems = 64U;

struct RawHidUsbDevice final {
  char deviceClass[48]{};
  std::int32_t busKind = 6;  // 1=USB, 2=HID, 3=BLUETOOTH, 4=PCI, 5=VIRTUAL, 6=UNKNOWN
  bool hasVendorId = false;
  char vendorId[16]{};
  bool hasProductId = false;
  char productId[16]{};
  bool hasManufacturer = false;
  char manufacturer[128]{};
  bool hasProductName = false;
  char productName[128]{};
  bool hasInterfaceNumber = false;
  std::uint32_t interfaceNumber = 0U;
  bool isComposite = false;
};

struct RawHidUsbList final {
  RawHidUsbDevice items[kMaxPeripheralItems]{};
  std::size_t count = 0U;
  std::uint64_t totalCount = 0U;
  bool truncated = false;
};

struct RawAudioEndpoint final {
  char endpointKey[64]{};
  char name[128]{};
  std::int32_t direction = 2;  // 1=INPUT, 2=OUTPUT, 3=DUPLEX
  bool isDefault = false;
  bool hasSampleRateHz = false;
  std::uint32_t sampleRateHz = 0U;
  bool hasChannelCount = false;
  std::uint32_t channelCount = 0U;
  char state[32]{};
};

struct RawAudioEndpointList final {
  RawAudioEndpoint items[kMaxPeripheralItems]{};
  std::size_t count = 0U;
  std::uint64_t totalCount = 0U;
  bool truncated = false;
};

struct RawVideoCaptureDevice final {
  char deviceKey[64]{};
  char name[128]{};
  bool hasManufacturer = false;
  char manufacturer[128]{};
  bool hasMaxWidthPixels = false;
  std::uint32_t maxWidthPixels = 0U;
  bool hasMaxHeightPixels = false;
  std::uint32_t maxHeightPixels = 0U;
  bool hasMaxFps = false;
  std::uint32_t maxFps = 0U;
  bool hasIntegrated = false;
  bool integrated = false;
};

struct RawVideoDeviceList final {
  RawVideoCaptureDevice items[kMaxPeripheralItems]{};
  std::size_t count = 0U;
  std::uint64_t totalCount = 0U;
  bool truncated = false;
};

struct RawSensorInfo final {
  char sensorKey[64]{};
  char name[128]{};
  std::int32_t kind = 8;  // 1..8 对应 SensorKind 枚举
  bool hasVendor = false;
  char vendor[128]{};
  bool hasMinDelayUs = false;
  std::uint32_t minDelayUs = 0U;
  bool available = true;
};

struct RawSensorList final {
  RawSensorInfo items[kMaxPeripheralItems]{};
  std::size_t count = 0U;
  std::uint64_t totalCount = 0U;
  bool truncated = false;
};

struct RawBluetoothAdapter final {
  bool present = false;
  bool hasPowered = false;
  bool powered = false;
  bool hasName = false;
  char name[128]{};
  bool hasLowEnergySupported = false;
  bool lowEnergySupported = false;
};

struct RawPrinterSummary final {
  char name[128]{};
  bool isDefault = false;
  bool isNetwork = false;
  char state[32]{};
};

struct RawExternalStorage final {
  bool hasLabel = false;
  char label[128]{};
  bool hasBusType = false;
  char busType[32]{};
  bool hasCapacityBytes = false;
  std::uint64_t capacityBytes = 0U;
  bool removable = true;
  bool hasReadOnly = false;
  bool readOnly = false;
};

struct RawPeripheralSummary final {
  RawBluetoothAdapter bluetoothAdapters[kMaxSummaryItems]{};
  std::size_t bluetoothCount = 0U;
  RawPrinterSummary printers[kMaxSummaryItems]{};
  std::size_t printerCount = 0U;
  RawExternalStorage externalStorage[kMaxSummaryItems]{};
  std::size_t storageCount = 0U;
  bool truncated = false;
};

ofsn_status_t query_hid_usb(RawHidUsbList* out_list) noexcept;
ofsn_status_t query_audio_endpoints(RawAudioEndpointList* out_list) noexcept;
ofsn_status_t query_video_devices(RawVideoDeviceList* out_list) noexcept;
ofsn_status_t query_sensors(RawSensorList* out_list) noexcept;
ofsn_status_t query_peripheral_summary(RawPeripheralSummary* out_summary) noexcept;

}  // namespace ofsl::pal::hardware_peripherals

#endif  // OFSL_PAL_HARDWARE_PERIPHERALS_PAL_HPP

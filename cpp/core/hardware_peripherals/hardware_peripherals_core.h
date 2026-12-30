// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// hardware_peripherals Core 公开契约类型与 C ABI 锚点声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_PERIPHERALS_HARDWARE_PERIPHERALS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_PERIPHERALS_HARDWARE_PERIPHERALS_CORE_H_

#include "../../c_api/ofsn_hardware_peripherals.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::hardware_peripherals {

// 外设总线类型枚举（与 hardware_peripherals.ofsl.ts 冻结值一一对应）。
enum class PeripheralBusKind : std::int32_t {
  USB = 1,
  HID = 2,
  BLUETOOTH = 3,
  PCI = 4,
  VIRTUAL = 5,
  UNKNOWN = 6,
};

// 音频端点方向枚举。
enum class AudioEndpointDirection : std::int32_t {
  INPUT = 1,
  OUTPUT = 2,
  DUPLEX = 3,
};

// 物理传感器类别枚举。
enum class SensorKind : std::int32_t {
  ACCELEROMETER = 1,
  GYROSCOPE = 2,
  MAGNETOMETER = 3,
  AMBIENT_LIGHT = 4,
  PROXIMITY = 5,
  TEMPERATURE = 6,
  BAROMETER = 7,
  OTHER = 8,
};

// HID 与 USB 外设非敏感只读摘要（P012）。
struct HidUsbDeviceInfo final {
  ofsl::ofstd::TextStorage deviceClass;
  PeripheralBusKind busKind = PeripheralBusKind::UNKNOWN;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> vendorId;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> productId;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> manufacturer;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> productName;
  ofsl::ofstd::Optional<std::uint32_t> interfaceNumber;
  bool isComposite = false;
};

struct HidUsbDeviceListResult final {
  ofsl::ofstd::ValueStorage<HidUsbDeviceInfo> items;
  bool truncated = false;
  std::uint64_t totalCount = 0ULL;
};

// 音频输入/输出端点只读描述（P013）。
struct AudioEndpointInfo final {
  ofsl::ofstd::TextStorage endpointKey;
  ofsl::ofstd::TextStorage name;
  AudioEndpointDirection direction = AudioEndpointDirection::OUTPUT;
  bool isDefault = false;
  ofsl::ofstd::Optional<std::uint32_t> sampleRateHz;
  ofsl::ofstd::Optional<std::uint32_t> channelCount;
  ofsl::ofstd::TextStorage state;
};

struct AudioEndpointListResult final {
  ofsl::ofstd::ValueStorage<AudioEndpointInfo> items;
  bool truncated = false;
  std::uint64_t totalCount = 0ULL;
};

// 视频采集设备只读描述（P014）。
struct VideoCaptureDeviceInfo final {
  ofsl::ofstd::TextStorage deviceKey;
  ofsl::ofstd::TextStorage name;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> manufacturer;
  ofsl::ofstd::Optional<std::uint32_t> maxWidthPixels;
  ofsl::ofstd::Optional<std::uint32_t> maxHeightPixels;
  ofsl::ofstd::Optional<std::uint32_t> maxFps;
  ofsl::ofstd::Optional<bool> integrated;
};

struct VideoCaptureDeviceListResult final {
  ofsl::ofstd::ValueStorage<VideoCaptureDeviceInfo> items;
  bool truncated = false;
  std::uint64_t totalCount = 0ULL;
};

// 物理传感器只读描述（P015）。
struct SensorInfo final {
  ofsl::ofstd::TextStorage sensorKey;
  ofsl::ofstd::TextStorage name;
  SensorKind kind = SensorKind::OTHER;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> vendor;
  ofsl::ofstd::Optional<std::uint32_t> minDelayUs;
  bool available = false;
};

struct SensorListResult final {
  ofsl::ofstd::ValueStorage<SensorInfo> items;
  bool truncated = false;
  std::uint64_t totalCount = 0ULL;
};

// 蓝牙适配器、打印机与外置存储脱敏只读摘要（P016）。
struct BluetoothAdapterSummary final {
  bool present = false;
  ofsl::ofstd::Optional<bool> powered;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> name;
  ofsl::ofstd::Optional<bool> lowEnergySupported;
};

struct PrinterSummary final {
  ofsl::ofstd::TextStorage name;
  bool isDefault = false;
  bool isNetwork = false;
  ofsl::ofstd::TextStorage state;
};

struct ExternalStorageSummary final {
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> label;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> busType;
  ofsl::ofstd::Optional<std::uint64_t> capacityBytes;
  bool removable = false;
  ofsl::ofstd::Optional<bool> readOnly;
};

struct PeripheralSummaryResult final {
  ofsl::ofstd::ValueStorage<BluetoothAdapterSummary> bluetoothAdapters;
  ofsl::ofstd::ValueStorage<PrinterSummary> printers;
  ofsl::ofstd::ValueStorage<ExternalStorageSummary> externalStorage;
  bool truncated = false;
};

ofsn_status_t listHidAndUsb(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t listAudioEndpoints(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t listVideoCaptureDevices(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t listSensors(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t listPeripheralSummary(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::hardware_peripherals

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_PERIPHERALS_HARDWARE_PERIPHERALS_CORE_H_

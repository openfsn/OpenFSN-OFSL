// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
/**
 * 宿主机外设静态只读脱敏枚举契约单元（P012–P016：HID/USB、音频端点、视频采集、传感器、蓝牙/打印机/外置存储摘要；严禁打开采集流或暴露原始硬件序列号）。
 * @ofsl.file.module ofsl.hardware_peripherals
 * @ofsl.file.idlModule hardware_peripherals
 * @ofsl.file.generated_core_anchor_namespace ofsl::hardware_peripherals
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"hardware.peripherals.read","kind":"assignable_action"}
 * @ofsl.error PERIPHERALS_UNAVAILABLE 1
 * @ofsl.error ENUMERATION_FAILED 2
 */

/**
 * 外设总线类型枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.PeripheralBusKind
 */
export const enum PeripheralBusKind {
  USB = 1,
  HID = 2,
  BLUETOOTH = 3,
  PCI = 4,
  VIRTUAL = 5,
  UNKNOWN = 6,
}

/**
 * 音频端点方向枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.AudioEndpointDirection
 */
export const enum AudioEndpointDirection {
  INPUT = 1,
  OUTPUT = 2,
  DUPLEX = 3,
}

/**
 * 物理传感器类别枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.SensorKind
 */
export const enum SensorKind {
  ACCELEROMETER = 1,
  GYROSCOPE = 2,
  MAGNETOMETER = 3,
  AMBIENT_LIGHT = 4,
  PROXIMITY = 5,
  TEMPERATURE = 6,
  BAROMETER = 7,
  OTHER = 8,
}

/**
 * HID 与 USB 外设非敏感只读摘要（P012，严禁包含原始硬件序列号）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.HidUsbDeviceInfo
 */
export interface HidUsbDeviceInfo {
  deviceClass: string;
  busKind: PeripheralBusKind;
  vendorId: string | null;
  productId: string | null;
  manufacturer: string | null;
  productName: string | null;
  interfaceNumber: uint32 | null;
  isComposite: boolean;
}

/**
 * HID 与 USB 设备列表结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.HidUsbDeviceListResult
 */
export interface HidUsbDeviceListResult {
  items: HidUsbDeviceInfo[];
  truncated: boolean;
  totalCount: uint64;
}

/**
 * 音频输入/输出端点只读描述（P013，严禁打开音频采集流）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.AudioEndpointInfo
 */
export interface AudioEndpointInfo {
  endpointKey: string;
  name: string;
  direction: AudioEndpointDirection;
  isDefault: boolean;
  sampleRateHz: uint32 | null;
  channelCount: uint32 | null;
  state: string;
}

/**
 * 音频端点列表结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.AudioEndpointListResult
 */
export interface AudioEndpointListResult {
  items: AudioEndpointInfo[];
  truncated: boolean;
  totalCount: uint64;
}

/**
 * 视频采集设备只读描述（P014，严禁打开摄像头采集流）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.VideoCaptureDeviceInfo
 */
export interface VideoCaptureDeviceInfo {
  deviceKey: string;
  name: string;
  manufacturer: string | null;
  maxWidthPixels: uint32 | null;
  maxHeightPixels: uint32 | null;
  maxFps: uint32 | null;
  integrated: boolean | null;
}

/**
 * 视频采集设备列表结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.VideoCaptureDeviceListResult
 */
export interface VideoCaptureDeviceListResult {
  items: VideoCaptureDeviceInfo[];
  truncated: boolean;
  totalCount: uint64;
}

/**
 * 物理传感器只读描述（P015，仅描述不订阅采样）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.SensorInfo
 */
export interface SensorInfo {
  sensorKey: string;
  name: string;
  kind: SensorKind;
  vendor: string | null;
  minDelayUs: uint32 | null;
  available: boolean;
}

/**
 * 传感器列表结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.SensorListResult
 */
export interface SensorListResult {
  items: SensorInfo[];
  truncated: boolean;
  totalCount: uint64;
}

/**
 * 蓝牙适配器脱敏只读摘要（不含 MAC 地址）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.BluetoothAdapterSummary
 */
export interface BluetoothAdapterSummary {
  present: boolean;
  powered: boolean | null;
  name: string | null;
  lowEnergySupported: boolean | null;
}

/**
 * 打印机脱敏只读摘要。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.PrinterSummary
 */
export interface PrinterSummary {
  name: string;
  isDefault: boolean;
  isNetwork: boolean;
  state: string;
}

/**
 * 外置存储设备脱敏只读摘要（严禁包含磁盘序列号）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.ExternalStorageSummary
 */
export interface ExternalStorageSummary {
  label: string | null;
  busType: string | null;
  capacityBytes: uint64 | null;
  removable: boolean;
  readOnly: boolean | null;
}

/**
 * 蓝牙、打印机与外置存储聚合只读脱敏摘要（P016）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware_peripherals.PeripheralSummaryResult
 */
export interface PeripheralSummaryResult {
  bluetoothAdapters: BluetoothAdapterSummary[];
  printers: PrinterSummary[];
  externalStorage: ExternalStorageSummary[];
  truncated: boolean;
}

/**
 * 宿主机外设只读脱敏枚举服务（P012–P016，Web 端编译期显式不支持）。
 * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 外设枚举依赖 IOKit/CoreAudio/AVFoundation 桥接，未接入桥接时返回降级只读摘要" android=degraded android_reason="Android 外设枚举受移动沙箱与 JNI 桥接约束，未接入桥接时返回降级只读摘要" ios=degraded ios_reason="iOS 沙箱严格限制 USB/HID 与系统外设枚举，仅提供受限降级摘要" web=unsupported web_reason="浏览器安全沙箱禁止无授权静默枚举宿主机外设列表，WASM PAL 返回不支持"
 */
export default abstract class HardwarePeripherals {
  /**
   * 枚举 HID 与 USB 外设脱敏只读信息（P012，严禁返回原始硬件序列号）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_peripherals.HardwarePeripherals
   * @ofsl.public_subject peripheral_hid_usb
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_peripheral_hid_usb_list
   * @ofsl.public_method listHidAndUsb
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS IOKit USB/HID 枚举待原生桥接完善，未接入时返回降级空集合" android=degraded android_reason="Android UsbManager 需宿主 JNI 桥接，未接入时返回降级空集合" ios=degraded ios_reason="iOS 沙箱禁止枚举底层 USB/HID 总线设备" web=unsupported web_reason="浏览器沙箱禁止直接枚举宿主机 HID 与 USB 外设"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.peripherals.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PERIPHERALS_UNAVAILABLE,ENUMERATION_FAILED
   */
  abstract listHidAndUsb(): HidUsbDeviceListResult;

  /**
   * 枚举宿主机音频输入/输出端点只读描述（P013，绝不开启录音或播放流）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_peripherals.HardwarePeripherals
   * @ofsl.public_subject peripheral_audio_endpoints
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_peripheral_audio_endpoints_list
   * @ofsl.public_method listAudioEndpoints
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS CoreAudio 端点枚举待原生桥接完善，未接入时返回降级空集合" android=degraded android_reason="Android AudioManager 端点枚举需宿主 JNI 桥接" ios=degraded ios_reason="iOS AVAudioSession 路由摘要需宿主桥接" web=unsupported web_reason="浏览器沙箱禁止在无媒体授权下枚举宿主机音频硬件端点"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.peripherals.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PERIPHERALS_UNAVAILABLE,ENUMERATION_FAILED
   */
  abstract listAudioEndpoints(): AudioEndpointListResult;

  /**
   * 枚举视频采集设备只读描述（P014，绝不打开摄像头采集流）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_peripherals.HardwarePeripherals
   * @ofsl.public_subject peripheral_video_devices
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_peripheral_video_devices_list
   * @ofsl.public_method listVideoCaptureDevices
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS AVFoundation 设备列表待原生桥接完善，未接入时返回降级空集合" android=degraded android_reason="Android CameraManager 需宿主 JNI 桥接" ios=degraded ios_reason="iOS 摄像头设备摘要需宿主桥接" web=unsupported web_reason="浏览器沙箱禁止在无相机授权下枚举宿主机视频采集设备"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.peripherals.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PERIPHERALS_UNAVAILABLE,ENUMERATION_FAILED
   */
  abstract listVideoCaptureDevices(): VideoCaptureDeviceListResult;

  /**
   * 枚举宿主机物理传感器只读描述（P015，仅描述不开启采样订阅）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_peripherals.HardwarePeripherals
   * @ofsl.public_subject peripheral_sensors
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_peripheral_sensors_list
   * @ofsl.public_method listSensors
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 传感器枚举待 IOKit 桥接完善，未接入时返回降级空集合" android=degraded android_reason="Android SensorManager 需宿主 JNI 桥接" ios=degraded ios_reason="iOS CoreMotion 传感器可用性需宿主桥接" web=unsupported web_reason="浏览器沙箱禁止枚举宿主机物理传感器硬件清单"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.peripherals.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PERIPHERALS_UNAVAILABLE,ENUMERATION_FAILED
   */
  abstract listSensors(): SensorListResult;

  /**
   * 聚合枚举蓝牙适配器、打印机与外置存储的只读脱敏摘要（P016，严禁含原始序列号或 MAC）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware_peripherals.HardwarePeripherals
   * @ofsl.public_subject peripheral_summary
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_peripheral_summary_list
   * @ofsl.public_method listPeripheralSummary
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 蓝牙/打印机/外置存储摘要待原生桥接完善，未接入时返回降级摘要" android=degraded android_reason="Android 蓝牙与外置存储摘要需宿主 JNI 桥接" ios=degraded ios_reason="iOS 沙箱限制系统打印机与外置存储硬件摘要枚举" web=unsupported web_reason="浏览器沙箱禁止枚举宿主机蓝牙、打印机与外置存储硬件摘要"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.peripherals.read
   * @ofsl.authorization_route legacy_literal
   * @ofsl.throws PERIPHERALS_UNAVAILABLE,ENUMERATION_FAILED
   */
  abstract listPeripheralSummary(): PeripheralSummaryResult;
}

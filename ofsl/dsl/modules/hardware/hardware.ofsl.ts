// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
/**
 * @ofsl.file.module ofsl.hardware
 * @ofsl.file.idlModule hardware
 * @ofsl.file.generated_core_anchor_namespace ofsl::hardware
 * @ofsl.file.version 2.2.0
 * @ofsl.permission_definition {"id":"hardware.cpu.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"hardware.fingerprint.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"hardware.identifier.raw.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"hardware.integrity.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"hardware.inventory.deep.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"hardware.inventory.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"hardware.power.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"hardware.ram.read","kind":"assignable_action"}
 */

import type {
  DeviceCategory,
  ListOptions,
  PlatformQueryMeta,
  QueryOptions,
} from '../platform/platform.ofsl-types';

/**
 * 参与设备指纹派生的硬件分量类别（数值按 RFC-0057 冻结，仅追加不重排）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareComponentKind
 */
export const enum HardwareComponentKind {
  TPM_EK_DIGEST = 1,
  SYSTEM_SERIAL = 2,
  MAINBOARD_SERIAL = 3,
  DISK_SERIAL = 4,
  PERMANENT_MAC = 5,
  APP_SCOPED_ID = 6,
  OS_MACHINE_ID = 7,
  CPU_SIGNATURE = 8,
  PCI_TOPOLOGY = 9,
  EDID_PANEL = 10,
}

/**
 * 设备指纹整体置信度等级。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.FingerprintConfidence
 */
export const enum FingerprintConfidence {
  LOW = 1,
  MEDIUM = 2,
  HIGH = 3,
}

/**
 * 单个硬件信号经 Layer 0/1 过滤与 scopeSalt HMAC 脱敏后的摘要条目（不含任何原始序列号或 MAC）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareComponentDigest
 */
export interface HardwareComponentDigest {
  kind: HardwareComponentKind;
  digestHex: string;
  weight: uint32;
  uniqueSignal: boolean;
  degraded: boolean;
  sourceTag: string;
}

/**
 * 设备指纹脱敏快照，跨 @openfsn/ofsl-hardware 与 @openfsn/ofsl-device-identity 纯值传递。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareFingerprintSnapshot
 */
export interface HardwareFingerprintSnapshot {
  schemaVersion: string;
  blacklistVersion: string;
  confidence: FingerprintConfidence;
  insufficientEntropy: boolean;
  uniqueSignalCount: uint32;
  totalWeight: uint32;
  tpmAvailable: boolean;
  tpmRateLimited: boolean;
  componentDigests: HardwareComponentDigest[];
}

/**
 * 受控原始设备标识符类别（P024 闭集）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.IdentifierKind
 */
export const enum IdentifierKind {
  ANDROID_ID = 1,
  APPLE_IDFV = 2,
  OS_MACHINE_ID = 3,
  SYSTEM_SERIAL = 4,
  MAINBOARD_SERIAL = 5,
  DISK_SERIAL = 6,
  NETWORK_MAC = 7,
}

/**
 * 受控原始设备标识符的系统采集来源（对齐 platform/plan/0002 冻结编号）。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.IdentifierSource
 */
export const enum IdentifierSource {
  ANDROID_SETTINGS = 1,
  APPLE_UIDEVICE = 2,
  WINDOWS_MACHINE_GUID = 3,
  LINUX_MACHINE_ID = 4,
  SMBIOS_SYSTEM = 5,
  LINUX_DMI_SYSTEM = 6,
  MAC_IOREG_SYSTEM = 7,
  SMBIOS_BOARD = 8,
  LINUX_DMI_BOARD = 9,
  WINDOWS_STORAGE = 10,
  LINUX_SYSFS_DISK = 11,
  MAC_IOKIT_DISK = 12,
  NETWORK_ASSIGNED = 13,
}

/**
 * 设备标识符的作用域语义。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.IdentifierScope
 */
export const enum IdentifierScope {
  KEY_USER_DEVICE = 1,
  VENDOR_DEVICE = 2,
  OS_INSTALLATION = 3,
  SYSTEM = 4,
  MAINBOARD = 5,
  DISK = 6,
  NETWORK_INTERFACE = 7,
}

/**
 * 设备标识符的稳定性分级。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.IdentifierStability
 */
export const enum IdentifierStability {
  APPLICATION_SCOPED = 1,
  OS_INSTALLATION = 2,
  HARDWARE_ASSIGNED = 3,
  MUTABLE = 4,
  UNKNOWN = 5,
}

/**
 * 可能导致设备标识符发生变化的重置条件枚举。
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.IdentifierResetCondition
 */
export const enum IdentifierResetCondition {
  FACTORY_RESET = 1,
  SIGNING_KEY_CHANGE = 2,
  VENDOR_APPS_REMOVED = 3,
  OS_REINSTALL = 4,
  OS_RECONFIGURED = 5,
  HARDWARE_REPLACED = 6,
  FIRMWARE_CHANGED = 7,
  ADDRESS_RANDOMIZED = 8,
  ADMIN_CHANGED = 9,
  UNKNOWN = 10,
}

/**
 * RAM.info 的规范化内存容量快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.RAMInfo
 */
export interface RAMInfo {
  installedBytes: uint64 | null;
  usableBytes: uint64 | null;
  availableBytes: uint64 | null;
  swapTotalBytes: uint64 | null;
  swapFreeBytes: uint64 | null;
}

/**
 * RAM.info 的公开结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.RAMInfoResult
 */
export interface RAMInfoResult {
  meta: PlatformQueryMeta;
  data: RAMInfo;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.CPUInfo
 */
export interface CPUInfo {
  manufacturer: string | null;
  model: string | null;
  architecture: string | null;
  physicalCores: uint32 | null;
  logicalProcessors: uint32 | null;
  baseFrequencyHz: uint64 | null;
  maxFrequencyHz: uint64 | null;
  caches: CPUCache[] | null;
  instructionSets: string[] | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.CPUCache
 */
export interface CPUCache {
  level: uint32 | null;
  sizeBytes: uint64 | null;
  lineBytes: uint32 | null;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.CPUListResult
 */
export interface CPUListResult {
  meta: PlatformQueryMeta;
  items: CPUInfo[];
  truncated: boolean;
  totalCount: uint64 | null;
}

/**
 * 电源与电池状态快照。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.PowerInfo
 */
export interface PowerInfo {
  acOnline: boolean | null;
  batteryPresent: boolean;
  batteryPercent: uint32 | null;
  charging: boolean | null;
  powerSource: string;
}

/**
 * 单个物理电池硬件详细只读指标（P018，严禁包含电池原始序列号）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.BatteryInfo
 */
export interface BatteryInfo {
  id: string;
  present: boolean;
  charging: boolean;
  levelPercent: uint32 | null;
  designCapacityMwh: uint32 | null;
  fullChargeCapacityMwh: uint32 | null;
  cycleCount: uint32 | null;
  healthPercent: uint32 | null;
}

/**
 * 机器与主板平台概要（不含任何序列号或唯一硬件标识）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.MachineSummary
 */
export interface MachineSummary {
  manufacturer: string | null;
  model: string | null;
  productName: string | null;
  hostArchitecture: string | null;
  formFactor: string | null;
  virtualizationState: string | null;
}

/**
 * 固件与 BIOS 概要（不含原始设备路径、固件 blob 或序列号）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.FirmwareSummary
 */
export interface FirmwareSummary {
  vendor: string | null;
  version: string | null;
  releaseDate: string | null;
  bootMode: string | null;
}

/**
 * 磁盘设备非敏感概要（严禁暴露磁盘序列号）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.DiskSummary
 */
export interface DiskSummary {
  manufacturer: string | null;
  model: string | null;
  busType: string | null;
  mediaType: string | null;
  capacityBytes: uint64 | null;
  logicalBlockBytes: uint32 | null;
  physicalBlockBytes: uint32 | null;
  removable: boolean | null;
}

/**
 * 图形处理器概要信息。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.GpuSummary
 */
export interface GpuSummary {
  manufacturer: string | null;
  model: string | null;
  vendorCode: string | null;
  productCode: string | null;
  driverVersion: string | null;
  dedicatedMemoryBytes: uint64 | null;
  sharedMemoryLimitBytes: uint64 | null;
  integrated: boolean | null;
}

/**
 * 显示器概要信息。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.DisplaySummary
 */
export interface DisplaySummary {
  name: string | null;
  manufacturer: string | null;
  model: string | null;
  widthPixels: uint32 | null;
  heightPixels: uint32 | null;
  refreshRateHz: float64 | null;
  scaleFactor: float64 | null;
  widthMillimeters: uint32 | null;
  heightMillimeters: uint32 | null;
  primary: boolean | null;
}

/**
 * 网络适配器非敏感概要（严禁暴露 MAC 地址）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.NetworkAdapterSummary
 */
export interface NetworkAdapterSummary {
  name: string | null;
  description: string | null;
  manufacturer: string | null;
  model: string | null;
  interfaceKind: string | null;
  driverVersion: string | null;
  mtuBytes: uint32 | null;
  linkSpeedBps: uint64 | null;
  operationalState: string | null;
  virtualAdapter: boolean | null;
}

/**
 * 宿主机基础硬件画像聚合快照（严禁包含任何序列号或 MAC 地址）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareInventory
 */
export interface HardwareInventory {
  machine: MachineSummary;
  firmware: FirmwareSummary;
  ram: RAMInfo;
  cpus: CPUInfo[];
  disks: DiskSummary[];
  gpus: GpuSummary[];
  displays: DisplaySummary[];
  networkAdapters: NetworkAdapterSummary[];
  power: PowerInfo | null;
}

/**
 * Hardware.inventory 的公开结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareInventoryResult
 */
export interface HardwareInventoryResult {
  meta: PlatformQueryMeta;
  data: HardwareInventory;
}

/**
 * PCIe 拓扑设备非敏感摘要（不含序列号）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.PcieDeviceSummary
 */
export interface PcieDeviceSummary {
  busAddress: string | null;
  vendorId: string | null;
  deviceId: string | null;
  subsystemVendorId: string | null;
  subsystemDeviceId: string | null;
  classCode: string | null;
  revision: string | null;
  description: string | null;
}

/**
 * EDID 显示面板物理特征摘要（不含面板原始序列号）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.EdidPanelSummary
 */
export interface EdidPanelSummary {
  connectorName: string | null;
  manufacturerId: string | null;
  productCode: string | null;
  manufactureYear: uint32 | null;
  manufactureWeek: uint32 | null;
  widthMillimeters: uint32 | null;
  heightMillimeters: uint32 | null;
  preferredWidthPixels: uint32 | null;
  preferredHeightPixels: uint32 | null;
}

/**
 * 宿主机深度硬件拓扑画像（PCIe 与 EDID 摘要，严禁包含任何序列号或 MAC 地址）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareDeepInventory
 */
export interface HardwareDeepInventory {
  pcieDevices: PcieDeviceSummary[];
  edidPanels: EdidPanelSummary[];
  sessionHeadless: boolean;
}

/**
 * Hardware.inventoryDeep 的公开结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareDeepInventoryResult
 */
export interface HardwareDeepInventoryResult {
  meta: PlatformQueryMeta;
  data: HardwareDeepInventory;
}

/**
 * HW-L2 运行环境完整性与反篡改观测信号（区分物理宿主机 HVCI/WSL2 与真实 VM）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareIntegritySignals
 */
export interface HardwareIntegritySignals {
  hypervisorPresent: boolean | null;
  virtualMachineDetected: boolean | null;
  hostVirtualizationEnabled: boolean | null;
  virtualizationVendor: string | null;
  debuggerAttached: boolean | null;
  secureBootEnabled: boolean | null;
  hvciEnabled: boolean | null;
  testSigningEnabled: boolean | null;
  codeIntegrityEnforced: boolean | null;
  preloadInjectionDetected: boolean | null;
  rootOrJailbreakDetected: boolean | null;
  suspiciousSignals: string[];
}

/**
 * Hardware.integritySignals 的公开结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareIntegrityResult
 */
export interface HardwareIntegrityResult {
  meta: PlatformQueryMeta;
  data: HardwareIntegritySignals;
}

/**
 * 设备指纹采集选项（强约束 maxAgeMs 必须为 0）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareFingerprintOptions
 */
export interface HardwareFingerprintOptions {
  maxAgeMs: uint32;
  includeTpm: boolean;
  includeDeepSignals: boolean;
}

/**
 * Hardware.fingerprint 的公开结果（仅暴露脱敏摘要快照）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.HardwareFingerprintResult
 */
export interface HardwareFingerprintResult {
  meta: PlatformQueryMeta;
  data: HardwareFingerprintSnapshot;
}

/**
 * 受控原始设备标识符条目（P024，仅在显式授权的宿主边界内使用）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.IdentifierInfo
 */
export interface IdentifierInfo {
  kind: IdentifierKind;
  value: string | null;
  subjectCategory: DeviceCategory | null;
  source: IdentifierSource | null;
  scope: IdentifierScope | null;
  resetConditions: IdentifierResetCondition[] | null;
  stability: IdentifierStability | null;
  observationKey: string;
}

/**
 * Identifier.list 的公开结果。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner hardware.IdentifierListResult
 */
export interface IdentifierListResult {
  meta: PlatformQueryMeta;
  items: IdentifierInfo[];
  truncated: boolean;
  totalCount: uint64 | null;
}

/**
 * 宿主硬件信息画像、完整性信号、脱敏指纹与受控标识符契约单元（HW-L0..L3）。
 * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 端基础采集与指纹受支持，电源与部分深度字段当前降级或不支持" web=degraded web_reason="浏览器端不支持硬件画像、完整性、指纹、标识与电源采集，RAM 仅返空摘要" android=degraded android_reason="Android 端仅支持受限内存/CPU/SSAID 摘要，不支持深度 PCIe 与原始序列号" ios=degraded ios_reason="iOS 沙箱仅支持受限摘要与 IDFV，不支持深度拓扑、电源与原始序列号"
 */
export default abstract class Hardware {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.RAM
   * @ofsl.public_subject ram
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_ram_info
   * @ofsl.public_method info
   * @ofsl.target_support windows=supported linux=supported macos=supported web=degraded web_reason="浏览器端无法可靠读取宿主物理 RAM 与交换区容量，返回空字段摘要" android=degraded android_reason="Android 无宿主桥接时仅返回 sysinfo 总内存，可用与物理容量字段保持空" ios=degraded ios_reason="iOS 沙箱限制下不暴露宿主物理内存细节，未接入桥接时返回空字段摘要"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.ram.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract ramInfo(query: QueryOptions | null): RAMInfoResult;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.CPU
   * @ofsl.public_subject cpu
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_cpu_list
   * @ofsl.public_method list
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器端禁止推断宿主物理 CPU 列表，WASM PAL 返回不支持" android=supported ios=degraded ios_reason="iOS 沙箱仅通过 sysctl 返回受限处理器摘要字段"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.cpu.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract cpuList(options: ListOptions | null): CPUListResult;

  /**
   * 读取当前系统电源与电池状态快照（ac/battery/unknown）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.Power
   * @ofsl.public_subject power
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_power_info
   * @ofsl.public_method info
   * @ofsl.target_support windows=supported linux=supported macos=unsupported macos_reason="macOS 尚未接入 IOKit 电源状态采集 PAL，当前返回不支持" web=unsupported web_reason="浏览器沙箱不支持可靠获取系统电源与电池状态" android=unsupported android_reason="Android 电源与电池状态需宿主 BatteryManager JNI 桥接，未接入时返回不支持" ios=unsupported ios_reason="iOS 电源与电池状态需宿主 UIDevice/IOKit 桥接，未接入时返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.power.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract powerInfo(): PowerInfo;

  /**
   * 枚举系统各物理电池容量、充放电、循环次数与健康度指标（P018，复用 hardware.power.read 权限，Web 端不支持）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.Power
   * @ofsl.public_subject battery
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_battery_list
   * @ofsl.public_method listBatteries
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS IOKit 多电池详细指标待原生桥接完善，未接入时返回降级摘要" android=degraded android_reason="Android 电池健康与容量指标需宿主 BatteryManager JNI 桥接，未接入时返回降级摘要" ios=degraded ios_reason="iOS 沙箱仅提供受限电量摘要，未接入桥接时返回降级摘要" web=unsupported web_reason="浏览器沙箱禁止采集多电池硬件健康与容量指标，WASM PAL 返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.power.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract batteryList(): BatteryInfo[];

  /**
   * 采集宿主机基础硬件画像聚合快照（不含任何序列号或 MAC 地址）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.Hardware
   * @ofsl.public_subject hardware_inventory
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_hardware_inventory_query
   * @ofsl.public_method inventory
   * @ofsl.target_support windows=supported linux=supported macos=supported android=degraded android_reason="Android 端仅提供受限设备概要、内存与网络摘要，不含磁盘/固件物理详情" ios=degraded ios_reason="iOS 沙箱仅提供受限型号与内存摘要，不支持底层磁盘与固件画像" web=unsupported web_reason="浏览器沙箱禁止采集宿主机完整硬件画像，WASM PAL 返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.inventory.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract inventory(query: QueryOptions | null): HardwareInventoryResult;

  /**
   * 采集宿主机深度 PCIe 与 EDID 拓扑画像（不含任何序列号或 MAC 地址）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.Hardware
   * @ofsl.public_subject hardware_inventory_deep
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_hardware_inventory_deep_query
   * @ofsl.public_method inventoryDeep
   * @ofsl.target_support windows=supported linux=supported macos=degraded macos_reason="macOS 端仅支持受限 IOKit PCIe 与显示拓扑摘要，不保证全部深度字段" android=unsupported android_reason="Android 移动沙箱不支持 PCIe 总线与 EDID 面板深度拓扑枚举" ios=unsupported ios_reason="iOS 沙箱不支持 PCIe 总线与 EDID 面板深度拓扑枚举" web=unsupported web_reason="浏览器沙箱禁止访问宿主 PCIe 与 EDID 深度硬件拓扑，WASM PAL 返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.inventory.deep.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract inventoryDeep(query: QueryOptions | null): HardwareDeepInventoryResult;

  /**
   * 采集 HW-L2 运行环境完整性与反篡改观测信号。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.Hardware
   * @ofsl.public_subject hardware_integrity
   * @ofsl.public_verb inspect
   * @ofsl.c_symbol ofsn_hardware_integrity_inspect
   * @ofsl.public_method integritySignals
   * @ofsl.target_support windows=supported linux=supported macos=supported android=degraded android_reason="Android 端提供受限 Build 与 root/调试状态检测，无固件级 Secure Boot/HVCI 信号" ios=degraded ios_reason="iOS 沙箱仅提供受限调试与越狱环境检测，无固件级完整性信号" web=unsupported web_reason="浏览器沙箱无法可靠检测宿主虚拟化、调试器与内核完整性信号，WASM PAL 返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.integrity.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract integritySignals(query: QueryOptions | null): HardwareIntegrityResult;

  /**
   * 结合调用方注入的高熵 scopeSalt 派生脱敏设备指纹快照（原始序列号不出模块）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.Hardware
   * @ofsl.public_subject hardware_fingerprint
   * @ofsl.public_verb derive
   * @ofsl.c_symbol ofsn_hardware_fingerprint_derive
   * @ofsl.public_method fingerprint
   * @ofsl.target_support windows=supported linux=supported macos=supported android=degraded android_reason="Android 端仅基于应用域 SSAID 与受限特征派生摘要，无硬件序列号与 TPM EK" ios=degraded ios_reason="iOS 端仅基于 IDFV 与受限设备型号派生摘要，无硬件序列号与 TPM EK" web=unsupported web_reason="浏览器端禁止生成跨站点硬件设备指纹，WASM PAL 返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.fingerprint.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract fingerprint(scopeSalt: bytes, options: HardwareFingerprintOptions | null): HardwareFingerprintResult;

  /**
   * 在显式高敏授权边界下按指定类别枚举受控原始设备标识符（P024，强制 maxAgeMs=0）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner hardware.Identifier
   * @ofsl.public_subject identifier
   * @ofsl.public_verb list
   * @ofsl.c_symbol ofsn_identifier_list
   * @ofsl.public_method list
   * @ofsl.target_support windows=supported linux=supported macos=supported android=degraded android_reason="Android 沙箱仅允许应用域 ANDROID_ID，拒绝原始硬件序列号与永久 MAC" ios=degraded ios_reason="iOS 沙箱仅允许厂商域 APPLE_IDFV，拒绝原始硬件序列号与 MAC" web=unsupported web_reason="浏览器沙箱禁止访问宿主原始设备标识符，WASM PAL 返回不支持"
   * @ofsl.thread_safe true
   * @ofsl.requires hardware.identifier.raw.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract identifierList(kinds: IdentifierKind[], options: ListOptions | null): IdentifierListResult;
}

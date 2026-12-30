// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
#ifndef OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_CORE_H_

// WHY：生成器固定从该稳定路径接入 hardware Core，覆盖既有 RAM/CPU/Power 与 v2.21 扩展 HW-L0..L3 契约。
#include "ram_info_core.h"
#include "cpu_list_core.h"
#include "../../runtime/ofsn_context.h"

#include <cstdint>

namespace ofsl::hardware {

namespace detail {

// 通过已有查询结果字段类型推导序列与文本载体，避免在本头直接书写未授权容器标识。
template <typename Container, typename NewValue>
struct RebindSequence;

template <
    template <typename, typename> typename Seq,
    typename OldValue,
    template <typename> typename Alloc,
    typename NewValue>
struct RebindSequence<Seq<OldValue, Alloc<OldValue>>, NewValue> {
  using type = Seq<NewValue, Alloc<NewValue>>;
};

template <typename Opt, typename NewValue>
struct RebindOptional;

template <template <typename> typename Opt, typename OldValue, typename NewValue>
struct RebindOptional<Opt<OldValue>, NewValue> {
  using type = Opt<NewValue>;
};

template <typename T>
using CoreList = typename RebindSequence<decltype(PlatformQueryMeta::issues), T>::type;
template <typename T>
using CoreOptional = typename RebindOptional<decltype(pal::CPUCacheObservation::level), T>::type;
using CoreText = decltype(FieldIssue::field);

}  // namespace detail

enum class HardwareComponentKind : std::int32_t {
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
};

enum class FingerprintConfidence : std::int32_t {
  LOW = 1,
  MEDIUM = 2,
  HIGH = 3,
};

enum class IdentifierKind : std::int32_t {
  ANDROID_ID = 1,
  APPLE_IDFV = 2,
  OS_MACHINE_ID = 3,
  SYSTEM_SERIAL = 4,
  MAINBOARD_SERIAL = 5,
  DISK_SERIAL = 6,
  NETWORK_MAC = 7,
};

enum class IdentifierSource : std::int32_t {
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
};

enum class IdentifierScope : std::int32_t {
  KEY_USER_DEVICE = 1,
  VENDOR_DEVICE = 2,
  OS_INSTALLATION = 3,
  SYSTEM = 4,
  MAINBOARD = 5,
  DISK = 6,
  NETWORK_INTERFACE = 7,
};

enum class IdentifierStability : std::int32_t {
  APPLICATION_SCOPED = 1,
  OS_INSTALLATION = 2,
  HARDWARE_ASSIGNED = 3,
  MUTABLE = 4,
  UNKNOWN = 5,
};

enum class IdentifierResetCondition : std::int32_t {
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
};

struct PowerInfo final {
  ofsl::ofstd::CanonicalJsonValue acOnline;
  bool batteryPresent = false;
  decltype(pal::CPUCacheObservation::level) batteryPercent;
  ofsl::ofstd::CanonicalJsonValue charging;
  detail::CoreText powerSource;
};

// 单个物理电池硬件详细只读指标（P018，不含电池原始序列号）。
struct BatteryInfo final {
  detail::CoreText id;
  bool present = false;
  bool charging = false;
  ofsl::ofstd::CanonicalJsonValue levelPercent;
  ofsl::ofstd::CanonicalJsonValue designCapacityMwh;
  ofsl::ofstd::CanonicalJsonValue fullChargeCapacityMwh;
  ofsl::ofstd::CanonicalJsonValue cycleCount;
  ofsl::ofstd::CanonicalJsonValue healthPercent;
};

struct MachineSummary final {
  ofsl::ofstd::CanonicalJsonValue manufacturer;
  ofsl::ofstd::CanonicalJsonValue model;
  ofsl::ofstd::CanonicalJsonValue productName;
  ofsl::ofstd::CanonicalJsonValue hostArchitecture;
  ofsl::ofstd::CanonicalJsonValue formFactor;
  ofsl::ofstd::CanonicalJsonValue virtualizationState;
};

struct FirmwareSummary final {
  ofsl::ofstd::CanonicalJsonValue vendor;
  ofsl::ofstd::CanonicalJsonValue version;
  ofsl::ofstd::CanonicalJsonValue releaseDate;
  ofsl::ofstd::CanonicalJsonValue bootMode;
};

struct DiskSummary final {
  ofsl::ofstd::CanonicalJsonValue manufacturer;
  ofsl::ofstd::CanonicalJsonValue model;
  ofsl::ofstd::CanonicalJsonValue busType;
  ofsl::ofstd::CanonicalJsonValue mediaType;
  ofsl::ofstd::CanonicalJsonValue capacityBytes;
  ofsl::ofstd::CanonicalJsonValue logicalBlockBytes;
  ofsl::ofstd::CanonicalJsonValue physicalBlockBytes;
  ofsl::ofstd::CanonicalJsonValue removable;
};

struct GpuSummary final {
  ofsl::ofstd::CanonicalJsonValue manufacturer;
  ofsl::ofstd::CanonicalJsonValue model;
  ofsl::ofstd::CanonicalJsonValue vendorCode;
  ofsl::ofstd::CanonicalJsonValue productCode;
  ofsl::ofstd::CanonicalJsonValue driverVersion;
  ofsl::ofstd::CanonicalJsonValue dedicatedMemoryBytes;
  ofsl::ofstd::CanonicalJsonValue sharedMemoryLimitBytes;
  ofsl::ofstd::CanonicalJsonValue integrated;
};

struct DisplaySummary final {
  ofsl::ofstd::CanonicalJsonValue name;
  ofsl::ofstd::CanonicalJsonValue manufacturer;
  ofsl::ofstd::CanonicalJsonValue model;
  ofsl::ofstd::CanonicalJsonValue widthPixels;
  ofsl::ofstd::CanonicalJsonValue heightPixels;
  ofsl::ofstd::CanonicalJsonValue refreshRateHz;
  ofsl::ofstd::CanonicalJsonValue scaleFactor;
  ofsl::ofstd::CanonicalJsonValue widthMillimeters;
  ofsl::ofstd::CanonicalJsonValue heightMillimeters;
  ofsl::ofstd::CanonicalJsonValue primary;
};

struct NetworkAdapterSummary final {
  ofsl::ofstd::CanonicalJsonValue name;
  ofsl::ofstd::CanonicalJsonValue description;
  ofsl::ofstd::CanonicalJsonValue manufacturer;
  ofsl::ofstd::CanonicalJsonValue model;
  ofsl::ofstd::CanonicalJsonValue interfaceKind;
  ofsl::ofstd::CanonicalJsonValue driverVersion;
  ofsl::ofstd::CanonicalJsonValue mtuBytes;
  ofsl::ofstd::CanonicalJsonValue linkSpeedBps;
  ofsl::ofstd::CanonicalJsonValue operationalState;
  ofsl::ofstd::CanonicalJsonValue virtualAdapter;
};

struct HardwareInventory final {
  MachineSummary machine;
  FirmwareSummary firmware;
  RAMInfo ram;
  detail::CoreList<CPUInfo> cpus;
  detail::CoreList<DiskSummary> disks;
  detail::CoreList<GpuSummary> gpus;
  detail::CoreList<DisplaySummary> displays;
  detail::CoreList<NetworkAdapterSummary> networkAdapters;
  ofsl::ofstd::CanonicalJsonValue power;
};

struct HardwareInventoryResult final {
  PlatformQueryMeta meta;
  HardwareInventory data;
};

struct PcieDeviceSummary final {
  ofsl::ofstd::CanonicalJsonValue busAddress;
  ofsl::ofstd::CanonicalJsonValue vendorId;
  ofsl::ofstd::CanonicalJsonValue deviceId;
  ofsl::ofstd::CanonicalJsonValue subsystemVendorId;
  ofsl::ofstd::CanonicalJsonValue subsystemDeviceId;
  ofsl::ofstd::CanonicalJsonValue classCode;
  ofsl::ofstd::CanonicalJsonValue revision;
  ofsl::ofstd::CanonicalJsonValue description;
};

struct EdidPanelSummary final {
  ofsl::ofstd::CanonicalJsonValue connectorName;
  ofsl::ofstd::CanonicalJsonValue manufacturerId;
  ofsl::ofstd::CanonicalJsonValue productCode;
  ofsl::ofstd::CanonicalJsonValue manufactureYear;
  ofsl::ofstd::CanonicalJsonValue manufactureWeek;
  ofsl::ofstd::CanonicalJsonValue widthMillimeters;
  ofsl::ofstd::CanonicalJsonValue heightMillimeters;
  ofsl::ofstd::CanonicalJsonValue preferredWidthPixels;
  ofsl::ofstd::CanonicalJsonValue preferredHeightPixels;
};

struct HardwareDeepInventory final {
  detail::CoreList<PcieDeviceSummary> pcieDevices;
  detail::CoreList<EdidPanelSummary> edidPanels;
  bool sessionHeadless = false;
};

struct HardwareDeepInventoryResult final {
  PlatformQueryMeta meta;
  HardwareDeepInventory data;
};

struct HardwareIntegritySignals final {
  ofsl::ofstd::CanonicalJsonValue hypervisorPresent;
  ofsl::ofstd::CanonicalJsonValue virtualMachineDetected;
  ofsl::ofstd::CanonicalJsonValue hostVirtualizationEnabled;
  ofsl::ofstd::CanonicalJsonValue virtualizationVendor;
  ofsl::ofstd::CanonicalJsonValue debuggerAttached;
  ofsl::ofstd::CanonicalJsonValue secureBootEnabled;
  ofsl::ofstd::CanonicalJsonValue hvciEnabled;
  ofsl::ofstd::CanonicalJsonValue testSigningEnabled;
  ofsl::ofstd::CanonicalJsonValue codeIntegrityEnforced;
  ofsl::ofstd::CanonicalJsonValue preloadInjectionDetected;
  ofsl::ofstd::CanonicalJsonValue rootOrJailbreakDetected;
  detail::CoreList<detail::CoreText> suspiciousSignals;
};

struct HardwareIntegrityResult final {
  PlatformQueryMeta meta;
  HardwareIntegritySignals data;
};

struct HardwareFingerprintOptions final {
  std::uint32_t maxAgeMs = 0;
  bool includeTpm = true;
  bool includeDeepSignals = false;
};

struct HardwareComponentDigest final {
  HardwareComponentKind kind = HardwareComponentKind::TPM_EK_DIGEST;
  detail::CoreText digestHex;
  std::uint32_t weight = 0;
  bool uniqueSignal = false;
  bool degraded = false;
  detail::CoreText sourceTag;
};

struct HardwareFingerprintSnapshot final {
  detail::CoreText schemaVersion;
  detail::CoreText blacklistVersion;
  FingerprintConfidence confidence = FingerprintConfidence::LOW;
  bool insufficientEntropy = true;
  std::uint32_t uniqueSignalCount = 0;
  std::uint32_t totalWeight = 0;
  bool tpmAvailable = false;
  bool tpmRateLimited = false;
  detail::CoreList<HardwareComponentDigest> componentDigests;
};

struct HardwareFingerprintResult final {
  PlatformQueryMeta meta;
  HardwareFingerprintSnapshot data;
};

struct IdentifierInfo final {
  IdentifierKind kind = IdentifierKind::OS_MACHINE_ID;
  ofsl::ofstd::CanonicalJsonValue value;
  ofsl::ofstd::CanonicalJsonValue subjectCategory;
  ofsl::ofstd::CanonicalJsonValue source;
  ofsl::ofstd::CanonicalJsonValue scope;
  detail::CoreOptional<detail::CoreList<IdentifierResetCondition>> resetConditions;
  ofsl::ofstd::CanonicalJsonValue stability;
  detail::CoreText observationKey;
};

struct IdentifierListResult final {
  PlatformQueryMeta meta;
  detail::CoreList<IdentifierInfo> items;
  bool truncated = false;
  ofsl::ofstd::CanonicalJsonValue totalCount;
};

ofsn_status_t ramInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t cpuList(
    const ofsn_context_t* auth,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t powerInfo(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t batteryList(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t inventory(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t inventoryDeep(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t integritySignals(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t fingerprint(
    const ofsn_context_t* auth,
    const std::uint8_t* scope_salt,
    std::uint64_t scope_salt_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t identifierList(
    const ofsn_context_t* auth,
    const std::uint8_t* kinds,
    std::uint64_t kinds_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::hardware

#endif  // OPENFSN_OFSL_CPP_CORE_HARDWARE_HARDWARE_CORE_H_

// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_EXTENDED_PAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_EXTENDED_PAL_HPP_

// 硬件扩展采集、完整性信号、脱敏指纹原始信号与受控标识符六端 PAL 抽象接口（零 STL、零异常）。

#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::hardware::pal {

// 宿主观测来源编号（与 platform.Source 闭集严格一致）。
inline constexpr std::int32_t kHostSourceWindows = 1;
inline constexpr std::int32_t kHostSourceLinux = 2;
inline constexpr std::int32_t kHostSourceMacos = 3;
inline constexpr std::int32_t kHostSourceIos = 4;
inline constexpr std::int32_t kHostSourceAndroid = 5;
inline constexpr std::int32_t kHostSourceWeb = 6;
inline constexpr std::int32_t kHostSourceUnknown = 7;

// FieldIssue 原因与严重级别枚举数值（与 platform.IssueReason / IssueSeverity 严格一致）。
inline constexpr std::int32_t kIssueReasonUnsupported = 1;
inline constexpr std::int32_t kIssueReasonPermissionRequired = 2;
inline constexpr std::int32_t kIssueReasonRedacted = 3;
inline constexpr std::int32_t kIssueReasonOsError = 4;
inline constexpr std::int32_t kIssueReasonPartial = 5;
inline constexpr std::int32_t kIssueReasonStaleRejected = 6;
inline constexpr std::int32_t kIssueReasonInvalidSource = 7;

inline constexpr std::int32_t kIssueSeverityInfo = 1;
inline constexpr std::int32_t kIssueSeverityWarning = 2;
inline constexpr std::int32_t kIssueSeverityError = 3;

// 受控标识符来源编号（对齐 platform/plan/0002 与 hardware.ofsl-types.ts）。
inline constexpr std::int32_t kIdSourceAndroidSettings = 1;
inline constexpr std::int32_t kIdSourceAppleUiDevice = 2;
inline constexpr std::int32_t kIdSourceWindowsMachineGuid = 3;
inline constexpr std::int32_t kIdSourceLinuxMachineId = 4;
inline constexpr std::int32_t kIdSourceSmbiosSystem = 5;
inline constexpr std::int32_t kIdSourceLinuxDmiSystem = 6;
inline constexpr std::int32_t kIdSourceMacIoregSystem = 7;
inline constexpr std::int32_t kIdSourceSmbiosBoard = 8;
inline constexpr std::int32_t kIdSourceLinuxDmiBoard = 9;
inline constexpr std::int32_t kIdSourceWindowsStorage = 10;
inline constexpr std::int32_t kIdSourceLinuxSysfsDisk = 11;
inline constexpr std::int32_t kIdSourceMacIokitDisk = 12;
inline constexpr std::int32_t kIdSourceNetworkAssigned = 13;

// 定长采集上限，确保零动态容器分配且边界确定。
inline constexpr std::size_t kMaxPalIssues = 32u;
inline constexpr std::size_t kMaxPalDisks = 16u;
inline constexpr std::size_t kMaxPalGpus = 8u;
inline constexpr std::size_t kMaxPalDisplays = 8u;
inline constexpr std::size_t kMaxPalNetAdapters = 16u;
inline constexpr std::size_t kMaxPalPcieDevices = 64u;
inline constexpr std::size_t kMaxPalEdidPanels = 8u;
inline constexpr std::size_t kMaxPalSuspiciousSignals = 16u;
inline constexpr std::size_t kMaxPalFingerprintSignals = 16u;
inline constexpr std::size_t kMaxPalIdentifierKinds = 32u;
inline constexpr std::size_t kMaxPalIdentifierItems = 64u;

// 定长字符串工具：去除首尾 ASCII 控制与空白并安全拷贝。
template <std::size_t N>
inline bool copyTrimmedText(char (&dst)[N], const char* src, std::size_t srcLen) noexcept {
  dst[0] = '\0';
  if (src == nullptr || srcLen == 0u) return false;
  std::size_t start = 0u;
  while (start < srcLen && static_cast<unsigned char>(src[start]) <= 0x20u) ++start;
  std::size_t end = srcLen;
  while (end > start && static_cast<unsigned char>(src[end - 1u]) <= 0x20u) --end;
  const std::size_t len = end - start;
  if (len == 0u) return false;
  const std::size_t copyLen = len < (N - 1u) ? len : (N - 1u);
  std::memcpy(dst, src + start, copyLen);
  dst[copyLen] = '\0';
  return true;
}

template <std::size_t N>
inline bool copyTrimmedCStr(char (&dst)[N], const char* src) noexcept {
  if (src == nullptr) {
    dst[0] = '\0';
    return false;
  }
  return copyTrimmedText(dst, src, std::strlen(src));
}

struct PalFieldIssue final {
  char field[64]{};
  std::int32_t code = 0;
  std::int32_t reason = kIssueReasonUnsupported;
  std::int32_t severity = kIssueSeverityWarning;
  char message[160]{};
};

struct PalIssueList final {
  PalFieldIssue items[kMaxPalIssues]{};
  std::size_t count = 0u;

  void append(
      const char* field,
      std::int32_t code,
      std::int32_t reason,
      std::int32_t severity,
      const char* message) noexcept {
    if (count >= kMaxPalIssues) return;
    PalFieldIssue& slot = items[count];
    copyTrimmedCStr(slot.field, field != nullptr ? field : "hardware");
    slot.code = code;
    slot.reason = reason;
    slot.severity = severity;
    copyTrimmedCStr(slot.message, message != nullptr ? message : "字段观测降级");
    ++count;
  }
};

struct RawMachineSummary final {
  bool hasManufacturer = false;
  char manufacturer[128]{};
  bool hasModel = false;
  char model[128]{};
  bool hasProductName = false;
  char productName[128]{};
  bool hasHostArchitecture = false;
  char hostArchitecture[32]{};
  bool hasFormFactor = false;
  char formFactor[32]{};
  bool hasVirtualizationState = false;
  char virtualizationState[32]{};
};

struct RawFirmwareSummary final {
  bool hasVendor = false;
  char vendor[128]{};
  bool hasVersion = false;
  char version[128]{};
  bool hasReleaseDate = false;
  char releaseDate[64]{};
  bool hasBootMode = false;
  char bootMode[32]{};
};

// 磁盘非敏感概要（严禁承载磁盘序列号）。
struct RawDiskSummary final {
  bool hasManufacturer = false;
  char manufacturer[128]{};
  bool hasModel = false;
  char model[128]{};
  bool hasBusType = false;
  char busType[32]{};
  bool hasMediaType = false;
  char mediaType[32]{};
  bool hasCapacityBytes = false;
  std::uint64_t capacityBytes = 0u;
  bool hasLogicalBlockBytes = false;
  std::uint32_t logicalBlockBytes = 0u;
  bool hasPhysicalBlockBytes = false;
  std::uint32_t physicalBlockBytes = 0u;
  bool hasRemovable = false;
  bool removable = false;
};

struct RawGpuSummary final {
  bool hasManufacturer = false;
  char manufacturer[128]{};
  bool hasModel = false;
  char model[128]{};
  bool hasVendorCode = false;
  char vendorCode[16]{};
  bool hasProductCode = false;
  char productCode[16]{};
  bool hasDriverVersion = false;
  char driverVersion[64]{};
  bool hasDedicatedMemoryBytes = false;
  std::uint64_t dedicatedMemoryBytes = 0u;
  bool hasSharedMemoryLimitBytes = false;
  std::uint64_t sharedMemoryLimitBytes = 0u;
  bool hasIntegrated = false;
  bool integrated = false;
};

struct RawDisplaySummary final {
  bool hasName = false;
  char name[128]{};
  bool hasManufacturer = false;
  char manufacturer[64]{};
  bool hasModel = false;
  char model[128]{};
  bool hasWidthPixels = false;
  std::uint32_t widthPixels = 0u;
  bool hasHeightPixels = false;
  std::uint32_t heightPixels = 0u;
  bool hasRefreshRateHz = false;
  double refreshRateHz = 0.0;
  bool hasScaleFactor = false;
  double scaleFactor = 0.0;
  bool hasWidthMillimeters = false;
  std::uint32_t widthMillimeters = 0u;
  bool hasHeightMillimeters = false;
  std::uint32_t heightMillimeters = 0u;
  bool hasPrimary = false;
  bool primary = false;
};

// 网卡非敏感概要（严禁承载 MAC 地址）。
struct RawNetworkAdapterSummary final {
  bool hasName = false;
  char name[128]{};
  bool hasDescription = false;
  char description[160]{};
  bool hasManufacturer = false;
  char manufacturer[128]{};
  bool hasModel = false;
  char model[128]{};
  bool hasInterfaceKind = false;
  char interfaceKind[32]{};
  bool hasDriverVersion = false;
  char driverVersion[64]{};
  bool hasMtuBytes = false;
  std::uint32_t mtuBytes = 0u;
  bool hasLinkSpeedBps = false;
  std::uint64_t linkSpeedBps = 0u;
  bool hasOperationalState = false;
  char operationalState[32]{};
  bool hasVirtualAdapter = false;
  bool virtualAdapter = false;
};

struct RawHardwareInventory final {
  std::int32_t source = kHostSourceUnknown;
  RawMachineSummary machine{};
  RawFirmwareSummary firmware{};
  RawDiskSummary disks[kMaxPalDisks]{};
  std::size_t diskCount = 0u;
  RawGpuSummary gpus[kMaxPalGpus]{};
  std::size_t gpuCount = 0u;
  RawDisplaySummary displays[kMaxPalDisplays]{};
  std::size_t displayCount = 0u;
  RawNetworkAdapterSummary networkAdapters[kMaxPalNetAdapters]{};
  std::size_t networkAdapterCount = 0u;
  PalIssueList issues{};
};

struct RawPcieDeviceSummary final {
  bool hasBusAddress = false;
  char busAddress[48]{};
  bool hasVendorId = false;
  char vendorId[16]{};
  bool hasDeviceId = false;
  char deviceId[16]{};
  bool hasSubsystemVendorId = false;
  char subsystemVendorId[16]{};
  bool hasSubsystemDeviceId = false;
  char subsystemDeviceId[16]{};
  bool hasClassCode = false;
  char classCode[16]{};
  bool hasRevision = false;
  char revision[16]{};
  bool hasDescription = false;
  char description[160]{};
};

struct RawEdidPanelSummary final {
  bool hasConnectorName = false;
  char connectorName[64]{};
  bool hasManufacturerId = false;
  char manufacturerId[16]{};
  bool hasProductCode = false;
  char productCode[16]{};
  bool hasManufactureYear = false;
  std::uint32_t manufactureYear = 0u;
  bool hasManufactureWeek = false;
  std::uint32_t manufactureWeek = 0u;
  bool hasWidthMillimeters = false;
  std::uint32_t widthMillimeters = 0u;
  bool hasHeightMillimeters = false;
  std::uint32_t heightMillimeters = 0u;
  bool hasPreferredWidthPixels = false;
  std::uint32_t preferredWidthPixels = 0u;
  bool hasPreferredHeightPixels = false;
  std::uint32_t preferredHeightPixels = 0u;
};

struct RawHardwareDeepInventory final {
  std::int32_t source = kHostSourceUnknown;
  RawPcieDeviceSummary pcieDevices[kMaxPalPcieDevices]{};
  std::size_t pcieDeviceCount = 0u;
  RawEdidPanelSummary edidPanels[kMaxPalEdidPanels]{};
  std::size_t edidPanelCount = 0u;
  bool sessionHeadless = false;
  PalIssueList issues{};
};

struct RawIntegritySignals final {
  std::int32_t source = kHostSourceUnknown;
  bool hasHypervisorPresent = false;
  bool hypervisorPresent = false;
  bool hasVirtualMachineDetected = false;
  bool virtualMachineDetected = false;
  bool hasHostVirtualizationEnabled = false;
  bool hostVirtualizationEnabled = false;
  bool hasVirtualizationVendor = false;
  char virtualizationVendor[64]{};
  bool hasDebuggerAttached = false;
  bool debuggerAttached = false;
  bool hasSecureBootEnabled = false;
  bool secureBootEnabled = false;
  bool hasHvciEnabled = false;
  bool hvciEnabled = false;
  bool hasTestSigningEnabled = false;
  bool testSigningEnabled = false;
  bool hasCodeIntegrityEnforced = false;
  bool codeIntegrityEnforced = false;
  bool hasPreloadInjectionDetected = false;
  bool preloadInjectionDetected = false;
  bool hasRootOrJailbreakDetected = false;
  bool rootOrJailbreakDetected = false;
  char suspiciousSignals[kMaxPalSuspiciousSignals][64]{};
  std::size_t suspiciousSignalCount = 0u;
  PalIssueList issues{};

  void addSuspiciousSignal(const char* tag) noexcept {
    if (tag == nullptr || suspiciousSignalCount >= kMaxPalSuspiciousSignals) return;
    if (copyTrimmedCStr(suspiciousSignals[suspiciousSignalCount], tag)) {
      ++suspiciousSignalCount;
    }
  }
};

struct RawFingerprintRequest final {
  bool includeTpm = true;
  bool includeDeepSignals = false;
  // Android 端严格合规开关：仅当宿主完成明确隐私披露并显式置 true 时才允许查询 Widevine MediaDrm。
  bool allowAndroidMediaDrmAfterDisclosure = false;
  std::uint64_t nowMs = 0u;
};

struct RawFingerprintSignalEntry final {
  std::int32_t kind = 0;
  char value[512]{};
  std::size_t valueLen = 0u;
  char sourceTag[64]{};
  bool degraded = false;
  bool isVirtualOrRandom = false;
};

// 原始硬件信号采集缓冲：析构自动执行安全清零，严禁原始序列号/MAC 残留内存。
struct RawFingerprintCollection final {
  std::int32_t source = kHostSourceUnknown;
  RawFingerprintSignalEntry entries[kMaxPalFingerprintSignals]{};
  std::size_t entryCount = 0u;
  bool tpmAvailable = false;
  bool tpmRateLimited = false;
  PalIssueList issues{};

  ~RawFingerprintCollection() noexcept {
    ofsl::runtime::l0::secure_zero(entries, sizeof(entries));
  }

  bool addSignal(
      std::int32_t kind,
      const char* val,
      std::size_t valLen,
      const char* srcTag,
      bool isDegraded,
      bool isVirtualOrRnd) noexcept {
    // 禁止将随机/虚拟/扩展坞信号写入固定 16 槽位，防止挤占有效硬件信号。
    if (isVirtualOrRnd) return false;
    if (entryCount >= kMaxPalFingerprintSignals || val == nullptr || valLen == 0u) return false;
    RawFingerprintSignalEntry& slot = entries[entryCount];
    slot.kind = kind;
    const std::size_t copyLen = valLen < (sizeof(slot.value) - 1u) ? valLen : (sizeof(slot.value) - 1u);
    std::memcpy(slot.value, val, copyLen);
    slot.value[copyLen] = '\0';
    slot.valueLen = copyLen;
    copyTrimmedCStr(slot.sourceTag, srcTag != nullptr ? srcTag : "unknown");
    slot.degraded = isDegraded;
    slot.isVirtualOrRandom = isVirtualOrRnd;
    ++entryCount;
    return true;
  }
};

struct RawIdentifierRequest final {
  std::int32_t kinds[kMaxPalIdentifierKinds]{};
  std::size_t kindCount = 0u;
};

struct RawIdentifierKindOutcome final {
  std::int32_t kind = 0;
  ofsn_status_t status = OFSN_ERR_NOT_SUPPORTED;
};

struct RawIdentifierItem final {
  std::int32_t kind = 0;
  bool hasValue = false;
  char value[256]{};
  std::size_t valueLen = 0u;
  std::int32_t source = 0;
};

// 受控原始标识符采集缓冲：析构自动执行安全清零。
struct RawIdentifierCollection final {
  std::int32_t source = kHostSourceUnknown;
  RawIdentifierKindOutcome outcomes[kMaxPalIdentifierKinds]{};
  std::size_t outcomeCount = 0u;
  RawIdentifierItem items[kMaxPalIdentifierItems]{};
  std::size_t itemCount = 0u;
  PalIssueList issues{};

  ~RawIdentifierCollection() noexcept {
    ofsl::runtime::l0::secure_zero(items, sizeof(items));
  }

  void setOutcome(std::int32_t kind, ofsn_status_t st) noexcept {
    if (outcomeCount >= kMaxPalIdentifierKinds) return;
    outcomes[outcomeCount].kind = kind;
    outcomes[outcomeCount].status = st;
    ++outcomeCount;
  }

  bool addItem(
      std::int32_t kind,
      bool hasVal,
      const char* val,
      std::size_t valLen,
      std::int32_t idSource) noexcept {
    if (itemCount >= kMaxPalIdentifierItems) return false;
    RawIdentifierItem& slot = items[itemCount];
    slot.kind = kind;
    slot.hasValue = hasVal && val != nullptr && valLen > 0u;
    slot.source = idSource;
    if (slot.hasValue) {
      const std::size_t copyLen = valLen < (sizeof(slot.value) - 1u) ? valLen : (sizeof(slot.value) - 1u);
      std::memcpy(slot.value, val, copyLen);
      slot.value[copyLen] = '\0';
      slot.valueLen = copyLen;
    } else {
      slot.value[0] = '\0';
      slot.valueLen = 0u;
    }
    ++itemCount;
    return true;
  }
};

// Android/iOS 薄桥接回调签名：未注册时按平台安全降级为 UNAVAILABLE，绝不越权读取禁止字段。
using MobileIdentifierBridgeFn = ofsn_status_t (*)(
    std::int32_t channelTag,
    char* outBuf,
    std::size_t outCap,
    std::size_t* outLen) noexcept;

inline constexpr std::int32_t kBridgeChannelAndroidSsaid = 1;
inline constexpr std::int32_t kBridgeChannelAndroidMediaDrm = 2;
inline constexpr std::int32_t kBridgeChannelIosIdfv = 3;

void registerAndroidIdentifierBridge(MobileIdentifierBridgeFn fn) noexcept;
void registerIosIdentifierBridge(MobileIdentifierBridgeFn fn) noexcept;

ofsn_status_t queryPlatformHardwareInventory(RawHardwareInventory* out) noexcept;
ofsn_status_t queryPlatformHardwareDeepInventory(RawHardwareDeepInventory* out) noexcept;
ofsn_status_t queryPlatformIntegritySignals(RawIntegritySignals* out) noexcept;
ofsn_status_t collectPlatformFingerprintSignals(
    const RawFingerprintRequest& req,
    RawFingerprintCollection* out) noexcept;
ofsn_status_t collectPlatformRawIdentifiers(
    const RawIdentifierRequest& req,
    RawIdentifierCollection* out) noexcept;

}  // namespace ofsl::hardware::pal

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_EXTENDED_PAL_HPP_

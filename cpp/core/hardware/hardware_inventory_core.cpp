// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// hardware 扩展画像与完整性信号 Core：实现 Hardware.inventory / inventoryDeep / integritySignals（零 STL、零异常）。

#include "hardware_core.h"
#include "hardware_json_common.h"

#include "../../pal/hardware/cpu_list_provider.hpp"
#include "../../pal/hardware/hardware_extended_pal.hpp"
#include "../../pal/hardware/power_info_pal.hpp"
#include "../../pal/hardware/ram_info_provider.hpp"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::hardware {
namespace {

using ext_detail::JsonWriter;

constexpr std::int32_t kVisPublic = 1;
constexpr std::int32_t kVisUnavailable = 4;
constexpr std::int32_t kCovComplete = 1;
constexpr std::int32_t kCovPartial = 2;

bool appendCpuInfoJson(JsonWriter& w, const pal::CPUInfoObservation& cpu) noexcept {
  bool ok = w.appendLit("{\"architecture\":");
  ok = ok && (cpu.architecture.has_value()
                  ? w.appendJsonString(cpu.architecture->data(), cpu.architecture->size())
                  : w.appendLit("null"));
  ok = ok && w.appendLit(",\"baseFrequencyHz\":")
      && (cpu.baseFrequencyHz.has_value() ? w.appendUInt64(*cpu.baseFrequencyHz) : w.appendLit("null"));
  ok = ok && w.appendLit(",\"caches\":");
  if (!cpu.caches.has_value()) {
    ok = ok && w.appendLit("null");
  } else {
    ok = ok && w.appendChar('[');
    std::size_t idx = 0u;
    for (const auto& cache : *cpu.caches) {
      if (idx++ > 0u) ok = ok && w.appendChar(',');
      ok = ok && w.appendLit("{\"level\":")
          && (cache.level.has_value() ? w.appendUInt32(*cache.level) : w.appendLit("null"))
          && w.appendLit(",\"lineBytes\":")
          && (cache.lineBytes.has_value() ? w.appendUInt32(*cache.lineBytes) : w.appendLit("null"))
          && w.appendLit(",\"sizeBytes\":")
          && (cache.sizeBytes.has_value() ? w.appendUInt64(*cache.sizeBytes) : w.appendLit("null"))
          && w.appendChar('}');
    }
    ok = ok && w.appendChar(']');
  }
  ok = ok && w.appendLit(",\"instructionSets\":");
  if (!cpu.instructionSets.has_value()) {
    ok = ok && w.appendLit("null");
  } else {
    ok = ok && w.appendChar('[');
    std::size_t idx = 0u;
    for (const auto& isa : *cpu.instructionSets) {
      if (idx++ > 0u) ok = ok && w.appendChar(',');
      ok = ok && w.appendJsonString(isa.data(), isa.size());
    }
    ok = ok && w.appendChar(']');
  }
  ok = ok && w.appendLit(",\"logicalProcessors\":")
      && (cpu.logicalProcessors.has_value() ? w.appendUInt32(*cpu.logicalProcessors) : w.appendLit("null"))
      && w.appendLit(",\"manufacturer\":")
      && (cpu.manufacturer.has_value()
              ? w.appendJsonString(cpu.manufacturer->data(), cpu.manufacturer->size())
              : w.appendLit("null"))
      && w.appendLit(",\"maxFrequencyHz\":")
      && (cpu.maxFrequencyHz.has_value() ? w.appendUInt64(*cpu.maxFrequencyHz) : w.appendLit("null"))
      && w.appendLit(",\"model\":")
      && (cpu.model.has_value() ? w.appendJsonString(cpu.model->data(), cpu.model->size()) : w.appendLit("null"))
      && w.appendLit(",\"physicalCores\":")
      && (cpu.physicalCores.has_value() ? w.appendUInt32(*cpu.physicalCores) : w.appendLit("null"))
      && w.appendChar('}');
  return ok;
}

bool appendDiskJson(JsonWriter& w, const pal::RawDiskSummary& d) noexcept {
  return w.appendLit("{\"busType\":") && w.appendOptionalCStr(d.hasBusType, d.busType)
      && w.appendLit(",\"capacityBytes\":") && w.appendOptionalUInt64(d.hasCapacityBytes, d.capacityBytes)
      && w.appendLit(",\"logicalBlockBytes\":") && w.appendOptionalUInt32(d.hasLogicalBlockBytes, d.logicalBlockBytes)
      && w.appendLit(",\"manufacturer\":") && w.appendOptionalCStr(d.hasManufacturer, d.manufacturer)
      && w.appendLit(",\"mediaType\":") && w.appendOptionalCStr(d.hasMediaType, d.mediaType)
      && w.appendLit(",\"model\":") && w.appendOptionalCStr(d.hasModel, d.model)
      && w.appendLit(",\"physicalBlockBytes\":") && w.appendOptionalUInt32(d.hasPhysicalBlockBytes, d.physicalBlockBytes)
      && w.appendLit(",\"removable\":") && w.appendOptionalBool(d.hasRemovable, d.removable)
      && w.appendChar('}');
}

bool appendDisplayJson(JsonWriter& w, const pal::RawDisplaySummary& disp) noexcept {
  return w.appendLit("{\"heightMillimeters\":") && w.appendOptionalUInt32(disp.hasHeightMillimeters, disp.heightMillimeters)
      && w.appendLit(",\"heightPixels\":") && w.appendOptionalUInt32(disp.hasHeightPixels, disp.heightPixels)
      && w.appendLit(",\"manufacturer\":") && w.appendOptionalCStr(disp.hasManufacturer, disp.manufacturer)
      && w.appendLit(",\"model\":") && w.appendOptionalCStr(disp.hasModel, disp.model)
      && w.appendLit(",\"name\":") && w.appendOptionalCStr(disp.hasName, disp.name)
      && w.appendLit(",\"primary\":") && w.appendOptionalBool(disp.hasPrimary, disp.primary)
      && w.appendLit(",\"refreshRateHz\":") && w.appendOptionalFloat64(disp.hasRefreshRateHz, disp.refreshRateHz)
      && w.appendLit(",\"scaleFactor\":") && w.appendOptionalFloat64(disp.hasScaleFactor, disp.scaleFactor)
      && w.appendLit(",\"widthMillimeters\":") && w.appendOptionalUInt32(disp.hasWidthMillimeters, disp.widthMillimeters)
      && w.appendLit(",\"widthPixels\":") && w.appendOptionalUInt32(disp.hasWidthPixels, disp.widthPixels)
      && w.appendChar('}');
}

bool appendGpuJson(JsonWriter& w, const pal::RawGpuSummary& g) noexcept {
  return w.appendLit("{\"dedicatedMemoryBytes\":") && w.appendOptionalUInt64(g.hasDedicatedMemoryBytes, g.dedicatedMemoryBytes)
      && w.appendLit(",\"driverVersion\":") && w.appendOptionalCStr(g.hasDriverVersion, g.driverVersion)
      && w.appendLit(",\"integrated\":") && w.appendOptionalBool(g.hasIntegrated, g.integrated)
      && w.appendLit(",\"manufacturer\":") && w.appendOptionalCStr(g.hasManufacturer, g.manufacturer)
      && w.appendLit(",\"model\":") && w.appendOptionalCStr(g.hasModel, g.model)
      && w.appendLit(",\"productCode\":") && w.appendOptionalCStr(g.hasProductCode, g.productCode)
      && w.appendLit(",\"sharedMemoryLimitBytes\":") && w.appendOptionalUInt64(g.hasSharedMemoryLimitBytes, g.sharedMemoryLimitBytes)
      && w.appendLit(",\"vendorCode\":") && w.appendOptionalCStr(g.hasVendorCode, g.vendorCode)
      && w.appendChar('}');
}

bool appendNetworkAdapterJson(JsonWriter& w, const pal::RawNetworkAdapterSummary& n) noexcept {
  return w.appendLit("{\"description\":") && w.appendOptionalCStr(n.hasDescription, n.description)
      && w.appendLit(",\"driverVersion\":") && w.appendOptionalCStr(n.hasDriverVersion, n.driverVersion)
      && w.appendLit(",\"interfaceKind\":") && w.appendOptionalCStr(n.hasInterfaceKind, n.interfaceKind)
      && w.appendLit(",\"linkSpeedBps\":") && w.appendOptionalUInt64(n.hasLinkSpeedBps, n.linkSpeedBps)
      && w.appendLit(",\"manufacturer\":") && w.appendOptionalCStr(n.hasManufacturer, n.manufacturer)
      && w.appendLit(",\"model\":") && w.appendOptionalCStr(n.hasModel, n.model)
      && w.appendLit(",\"mtuBytes\":") && w.appendOptionalUInt32(n.hasMtuBytes, n.mtuBytes)
      && w.appendLit(",\"name\":") && w.appendOptionalCStr(n.hasName, n.name)
      && w.appendLit(",\"operationalState\":") && w.appendOptionalCStr(n.hasOperationalState, n.operationalState)
      && w.appendLit(",\"virtualAdapter\":") && w.appendOptionalBool(n.hasVirtualAdapter, n.virtualAdapter)
      && w.appendChar('}');
}

bool appendPowerJson(JsonWriter& w, bool hasPower, const pal::RawPowerInfo& p) noexcept {
  if (!hasPower) return w.appendLit("null");
  return w.appendLit("{\"acOnline\":") && w.appendOptionalBool(p.hasAcOnline, p.acOnline)
      && w.appendLit(",\"batteryPercent\":") && w.appendOptionalUInt32(p.hasBatteryPercent, p.batteryPercent)
      && w.appendLit(",\"batteryPresent\":") && w.appendBool(p.batteryPresent)
      && w.appendLit(",\"charging\":") && w.appendOptionalBool(p.hasCharging, p.charging)
      && w.appendLit(",\"powerSource\":") && w.appendJsonString(p.powerSource, p.powerSourceLen)
      && w.appendChar('}');
}

bool appendRamJson(JsonWriter& w, const pal::RAMInfo& r) noexcept {
  const bool hasInstalled = r.installedBytes.has_value();
  const bool hasUsable = r.usableBytes.has_value()
      && (!hasInstalled || *r.usableBytes <= *r.installedBytes);
  const bool hasAvail = r.availableBytes.has_value()
      && (!hasUsable || *r.availableBytes <= *r.usableBytes);
  const bool hasSwapTotal = r.swapTotalBytes.has_value();
  const bool hasSwapFree = r.swapFreeBytes.has_value()
      && (!hasSwapTotal || *r.swapFreeBytes <= *r.swapTotalBytes);
  return w.appendLit("{\"availableBytes\":") && w.appendOptionalUInt64(hasAvail, hasAvail ? *r.availableBytes : 0u)
      && w.appendLit(",\"installedBytes\":") && w.appendOptionalUInt64(hasInstalled, hasInstalled ? *r.installedBytes : 0u)
      && w.appendLit(",\"swapFreeBytes\":") && w.appendOptionalUInt64(hasSwapFree, hasSwapFree ? *r.swapFreeBytes : 0u)
      && w.appendLit(",\"swapTotalBytes\":") && w.appendOptionalUInt64(hasSwapTotal, hasSwapTotal ? *r.swapTotalBytes : 0u)
      && w.appendLit(",\"usableBytes\":") && w.appendOptionalUInt64(hasUsable, hasUsable ? *r.usableBytes : 0u)
      && w.appendChar('}');
}

bool hasAnyInventoryData(
    const pal::RawHardwareInventory& inv,
    const pal::RAMInfo& ram,
    const pal::CPUListObservation& cpus,
    bool hasPower) noexcept {
  return inv.machine.hasManufacturer || inv.machine.hasModel || inv.machine.hasProductName
      || inv.machine.hasHostArchitecture || inv.firmware.hasVendor || inv.firmware.hasVersion
      || inv.diskCount > 0u || inv.gpuCount > 0u || inv.displayCount > 0u
      || inv.networkAdapterCount > 0u || !cpus.items.empty()
      || ram.installedBytes.has_value() || ram.usableBytes.has_value()
      || ram.availableBytes.has_value() || hasPower;
}

bool hasAnyIntegritySignal(const pal::RawIntegritySignals& sig) noexcept {
  return sig.hasHypervisorPresent || sig.hasVirtualMachineDetected
      || sig.hasHostVirtualizationEnabled || sig.hasVirtualizationVendor
      || sig.hasDebuggerAttached || sig.hasSecureBootEnabled
      || sig.hasHvciEnabled || sig.hasTestSigningEnabled
      || sig.hasCodeIntegrityEnforced || sig.hasPreloadInjectionDetected
      || sig.hasRootOrJailbreakDetected || sig.suspiciousSignalCount > 0u;
}

}  // namespace

ofsn_status_t inventory(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0u;
  if (out_buf == nullptr && out_cap != 0u) return OFSN_ERR_NULL_PTR;

  std::uint32_t maxAgeMs = 0u;
  const ofsn_status_t optSt = ext_detail::parseOptionalQueryOptions(query, query_len, &maxAgeMs);
  if (optSt != OFSN_OK) return optSt;

  char observedUtc[25]{};
  const ofsn_status_t clkSt = ext_detail::getObservedUtc(observedUtc);
  if (clkSt != OFSN_OK) return clkSt;

  pal::RawHardwareInventory inv{};
  const ofsn_status_t palSt = pal::queryPlatformHardwareInventory(&inv);
  if (palSt != OFSN_OK) return palSt;

  pal::RAMInfoObservation ramObs{};
  if (pal::defaultRAMInfoProvider().collect(&ramObs) != OFSN_OK) {
    inv.issues.append("ram", OFSN_ERR_NOT_SUPPORTED, pal::kIssueReasonUnsupported, pal::kIssueSeverityWarning, "RAM 快照不可用");
  }

  pal::CPUListObservation cpuObs{};
  if (pal::defaultCPUListProvider().collect(&cpuObs) != OFSN_OK) {
    inv.issues.append("cpus", OFSN_ERR_NOT_SUPPORTED, pal::kIssueReasonUnsupported, pal::kIssueSeverityWarning, "CPU 列表快照不可用");
  }

  pal::RawPowerInfo rawPower{};
  const bool hasPower = (pal::queryPlatformPowerInfo(&rawPower) == OFSN_OK);

  const std::int32_t visibility = hasAnyInventoryData(inv, ramObs.data, cpuObs, hasPower)
      ? kVisPublic : kVisUnavailable;
  const std::int32_t coverage = inv.issues.count == 0u ? kCovComplete : kCovPartial;

  // 严格按 UTF-8 字典序输出 HardwareInventoryResult（data, meta）与各子结构体字段。
  JsonWriter w;
  bool ok = w.appendLit("{\"data\":{\"cpus\":[");
  std::size_t cpuIdx = 0u;
  for (const auto& cpu : cpuObs.items) {
    if (cpuIdx++ > 0u) ok = ok && w.appendChar(',');
    ok = ok && appendCpuInfoJson(w, cpu);
  }
  ok = ok && w.appendLit("],\"disks\":[");
  for (std::size_t i = 0u; i < inv.diskCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    ok = ok && appendDiskJson(w, inv.disks[i]);
  }
  ok = ok && w.appendLit("],\"displays\":[");
  for (std::size_t i = 0u; i < inv.displayCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    ok = ok && appendDisplayJson(w, inv.displays[i]);
  }
  ok = ok && w.appendLit("],\"firmware\":{\"bootMode\":")
      && w.appendOptionalCStr(inv.firmware.hasBootMode, inv.firmware.bootMode)
      && w.appendLit(",\"releaseDate\":") && w.appendOptionalCStr(inv.firmware.hasReleaseDate, inv.firmware.releaseDate)
      && w.appendLit(",\"vendor\":") && w.appendOptionalCStr(inv.firmware.hasVendor, inv.firmware.vendor)
      && w.appendLit(",\"version\":") && w.appendOptionalCStr(inv.firmware.hasVersion, inv.firmware.version)
      && w.appendLit("},\"gpus\":[");
  for (std::size_t i = 0u; i < inv.gpuCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    ok = ok && appendGpuJson(w, inv.gpus[i]);
  }
  ok = ok && w.appendLit("],\"machine\":{\"formFactor\":")
      && w.appendOptionalCStr(inv.machine.hasFormFactor, inv.machine.formFactor)
      && w.appendLit(",\"hostArchitecture\":") && w.appendOptionalCStr(inv.machine.hasHostArchitecture, inv.machine.hostArchitecture)
      && w.appendLit(",\"manufacturer\":") && w.appendOptionalCStr(inv.machine.hasManufacturer, inv.machine.manufacturer)
      && w.appendLit(",\"model\":") && w.appendOptionalCStr(inv.machine.hasModel, inv.machine.model)
      && w.appendLit(",\"productName\":") && w.appendOptionalCStr(inv.machine.hasProductName, inv.machine.productName)
      && w.appendLit(",\"virtualizationState\":") && w.appendOptionalCStr(inv.machine.hasVirtualizationState, inv.machine.virtualizationState)
      && w.appendLit("},\"networkAdapters\":[");
  for (std::size_t i = 0u; i < inv.networkAdapterCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    ok = ok && appendNetworkAdapterJson(w, inv.networkAdapters[i]);
  }
  ok = ok && w.appendLit("],\"power\":") && appendPowerJson(w, hasPower, rawPower)
      && w.appendLit(",\"ram\":") && appendRamJson(w, ramObs.data)
      && w.appendLit("},\"meta\":")
      && ext_detail::appendPlatformQueryMeta(w, inv.source, visibility, observedUtc, coverage, inv.issues)
      && w.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return ext_detail::writeJsonOutput(w, out_buf, out_cap, out_len);
}

ofsn_status_t inventoryDeep(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0u;
  if (out_buf == nullptr && out_cap != 0u) return OFSN_ERR_NULL_PTR;

  std::uint32_t maxAgeMs = 0u;
  const ofsn_status_t optSt = ext_detail::parseOptionalQueryOptions(query, query_len, &maxAgeMs);
  if (optSt != OFSN_OK) return optSt;

  char observedUtc[25]{};
  const ofsn_status_t clkSt = ext_detail::getObservedUtc(observedUtc);
  if (clkSt != OFSN_OK) return clkSt;

  pal::RawHardwareDeepInventory deep{};
  const ofsn_status_t palSt = pal::queryPlatformHardwareDeepInventory(&deep);
  if (palSt != OFSN_OK) return palSt;

  const std::int32_t visibility =
      (deep.pcieDeviceCount > 0u || deep.edidPanelCount > 0u || deep.sessionHeadless)
          ? kVisPublic : kVisUnavailable;
  const std::int32_t coverage = deep.issues.count == 0u ? kCovComplete : kCovPartial;

  // 严格按 UTF-8 字典序输出：edidPanels, pcieDevices, sessionHeadless。
  JsonWriter w;
  bool ok = w.appendLit("{\"data\":{\"edidPanels\":[");
  for (std::size_t i = 0u; i < deep.edidPanelCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    const pal::RawEdidPanelSummary& e = deep.edidPanels[i];
    ok = ok && w.appendLit("{\"connectorName\":") && w.appendOptionalCStr(e.hasConnectorName, e.connectorName)
        && w.appendLit(",\"heightMillimeters\":") && w.appendOptionalUInt32(e.hasHeightMillimeters, e.heightMillimeters)
        && w.appendLit(",\"manufactureWeek\":") && w.appendOptionalUInt32(e.hasManufactureWeek, e.manufactureWeek)
        && w.appendLit(",\"manufactureYear\":") && w.appendOptionalUInt32(e.hasManufactureYear, e.manufactureYear)
        && w.appendLit(",\"manufacturerId\":") && w.appendOptionalCStr(e.hasManufacturerId, e.manufacturerId)
        && w.appendLit(",\"preferredHeightPixels\":") && w.appendOptionalUInt32(e.hasPreferredHeightPixels, e.preferredHeightPixels)
        && w.appendLit(",\"preferredWidthPixels\":") && w.appendOptionalUInt32(e.hasPreferredWidthPixels, e.preferredWidthPixels)
        && w.appendLit(",\"productCode\":") && w.appendOptionalCStr(e.hasProductCode, e.productCode)
        && w.appendLit(",\"widthMillimeters\":") && w.appendOptionalUInt32(e.hasWidthMillimeters, e.widthMillimeters)
        && w.appendChar('}');
  }
  ok = ok && w.appendLit("],\"pcieDevices\":[");
  for (std::size_t i = 0u; i < deep.pcieDeviceCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    const pal::RawPcieDeviceSummary& p = deep.pcieDevices[i];
    ok = ok && w.appendLit("{\"busAddress\":") && w.appendOptionalCStr(p.hasBusAddress, p.busAddress)
        && w.appendLit(",\"classCode\":") && w.appendOptionalCStr(p.hasClassCode, p.classCode)
        && w.appendLit(",\"description\":") && w.appendOptionalCStr(p.hasDescription, p.description)
        && w.appendLit(",\"deviceId\":") && w.appendOptionalCStr(p.hasDeviceId, p.deviceId)
        && w.appendLit(",\"revision\":") && w.appendOptionalCStr(p.hasRevision, p.revision)
        && w.appendLit(",\"subsystemDeviceId\":") && w.appendOptionalCStr(p.hasSubsystemDeviceId, p.subsystemDeviceId)
        && w.appendLit(",\"subsystemVendorId\":") && w.appendOptionalCStr(p.hasSubsystemVendorId, p.subsystemVendorId)
        && w.appendLit(",\"vendorId\":") && w.appendOptionalCStr(p.hasVendorId, p.vendorId)
        && w.appendChar('}');
  }
  ok = ok && w.appendLit("],\"sessionHeadless\":") && w.appendBool(deep.sessionHeadless)
      && w.appendLit("},\"meta\":")
      && ext_detail::appendPlatformQueryMeta(w, deep.source, visibility, observedUtc, coverage, deep.issues)
      && w.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return ext_detail::writeJsonOutput(w, out_buf, out_cap, out_len);
}

ofsn_status_t integritySignals(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0u;
  if (out_buf == nullptr && out_cap != 0u) return OFSN_ERR_NULL_PTR;

  std::uint32_t maxAgeMs = 0u;
  const ofsn_status_t optSt = ext_detail::parseOptionalQueryOptions(query, query_len, &maxAgeMs);
  if (optSt != OFSN_OK) return optSt;

  char observedUtc[25]{};
  const ofsn_status_t clkSt = ext_detail::getObservedUtc(observedUtc);
  if (clkSt != OFSN_OK) return clkSt;

  pal::RawIntegritySignals sig{};
  const ofsn_status_t palSt = pal::queryPlatformIntegritySignals(&sig);
  if (palSt != OFSN_OK) return palSt;

  const std::int32_t visibility = hasAnyIntegritySignal(sig) ? kVisPublic : kVisUnavailable;
  const std::int32_t coverage = sig.issues.count == 0u ? kCovComplete : kCovPartial;

  // 严格按 UTF-8 字典序输出 HardwareIntegritySignals。
  JsonWriter w;
  bool ok = w.appendLit("{\"data\":{\"codeIntegrityEnforced\":")
      && w.appendOptionalBool(sig.hasCodeIntegrityEnforced, sig.codeIntegrityEnforced)
      && w.appendLit(",\"debuggerAttached\":")
      && w.appendOptionalBool(sig.hasDebuggerAttached, sig.debuggerAttached)
      && w.appendLit(",\"hostVirtualizationEnabled\":")
      && w.appendOptionalBool(sig.hasHostVirtualizationEnabled, sig.hostVirtualizationEnabled)
      && w.appendLit(",\"hvciEnabled\":")
      && w.appendOptionalBool(sig.hasHvciEnabled, sig.hvciEnabled)
      && w.appendLit(",\"hypervisorPresent\":")
      && w.appendOptionalBool(sig.hasHypervisorPresent, sig.hypervisorPresent)
      && w.appendLit(",\"preloadInjectionDetected\":")
      && w.appendOptionalBool(sig.hasPreloadInjectionDetected, sig.preloadInjectionDetected)
      && w.appendLit(",\"rootOrJailbreakDetected\":")
      && w.appendOptionalBool(sig.hasRootOrJailbreakDetected, sig.rootOrJailbreakDetected)
      && w.appendLit(",\"secureBootEnabled\":")
      && w.appendOptionalBool(sig.hasSecureBootEnabled, sig.secureBootEnabled)
      && w.appendLit(",\"suspiciousSignals\":[");
  for (std::size_t i = 0u; i < sig.suspiciousSignalCount; ++i) {
    if (i > 0u) ok = ok && w.appendChar(',');
    ok = ok && w.appendJsonCStr(sig.suspiciousSignals[i]);
  }
  ok = ok && w.appendLit("],\"testSigningEnabled\":")
      && w.appendOptionalBool(sig.hasTestSigningEnabled, sig.testSigningEnabled)
      && w.appendLit(",\"virtualMachineDetected\":")
      && w.appendOptionalBool(sig.hasVirtualMachineDetected, sig.virtualMachineDetected)
      && w.appendLit(",\"virtualizationVendor\":")
      && w.appendOptionalCStr(sig.hasVirtualizationVendor, sig.virtualizationVendor)
      && w.appendLit("},\"meta\":")
      && ext_detail::appendPlatformQueryMeta(w, sig.source, visibility, observedUtc, coverage, sig.issues)
      && w.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return ext_detail::writeJsonOutput(w, out_buf, out_cap, out_len);
}

}  // namespace ofsl::hardware

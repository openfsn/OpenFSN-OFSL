// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1b-win-macos-pal
// Windows 扩展硬件画像与完整性信号 PAL：SMBIOS / CPUID 防误封 / 磁盘 / 网卡 / Session 0 降级 DXGI-EDID / PCIe。

#include "../hardware_extended_pal.hpp"
#include "../hardware_identity_l0.hpp"
#include "../hardware_smbios_edid_tpm.hpp"
#include "../../../runtime/ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <mutex>
#include <new>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <iphlpapi.h>
#include <setupapi.h>
#include <winioctl.h>
#include <dxgi.h>
#if defined(_M_X64) || defined(_M_IX86) || defined(__x86_64__) || defined(__i386__)
#include <intrin.h>
#endif
#endif

namespace ofsl::hardware::pal {

namespace win_detail {

#if defined(_WIN32)

struct WinVirtProbe final {
  bool hypervisorPresent = false;
  bool virtualMachineDetected = false;
  bool hostVirtualizationEnabled = false;
  bool hasVendor = false;
  char vendor[64]{};
  char cpuSignature[96]{};
};

std::mutex& hardwareQueryMutex() noexcept {
  static std::mutex m;
  return m;
}

bool wideToUtf8(const wchar_t* wide, char* out, std::size_t outCap) noexcept {
  if (out == nullptr || outCap == 0u) return false;
  out[0] = '\0';
  if (wide == nullptr || wide[0] == L'\0') return false;
  const int n = WideCharToMultiByte(
      CP_UTF8, 0, wide, -1, out, static_cast<int>(outCap), nullptr, nullptr);
  if (n <= 1) {
    out[0] = '\0';
    return false;
  }
  out[outCap - 1u] = '\0';
  return true;
}

bool readRegDword(HKEY root, const wchar_t* subKey, const wchar_t* valueName, std::uint32_t* outVal) noexcept {
  HKEY hKey = nullptr;
  if (RegOpenKeyExW(root, subKey, 0, KEY_READ | KEY_WOW64_64KEY, &hKey) != ERROR_SUCCESS) {
    return false;
  }
  DWORD type = 0;
  DWORD data = 0;
  DWORD cb = sizeof(data);
  const LONG rc = RegQueryValueExW(
      hKey, valueName, nullptr, &type, reinterpret_cast<LPBYTE>(&data), &cb);
  RegCloseKey(hKey);
  if (rc != ERROR_SUCCESS || type != REG_DWORD || cb != sizeof(data)) return false;
  *outVal = static_cast<std::uint32_t>(data);
  return true;
}

bool readRegStringUtf8(
    HKEY root,
    const wchar_t* subKey,
    const wchar_t* valueName,
    char* out,
    std::size_t outCap) noexcept {
  if (out == nullptr || outCap == 0u) return false;
  out[0] = '\0';
  HKEY hKey = nullptr;
  if (RegOpenKeyExW(root, subKey, 0, KEY_READ | KEY_WOW64_64KEY, &hKey) != ERROR_SUCCESS) {
    return false;
  }
  wchar_t wbuf[256]{};
  DWORD type = 0;
  DWORD cb = static_cast<DWORD>(sizeof(wbuf) - sizeof(wchar_t));
  const LONG rc = RegQueryValueExW(
      hKey, valueName, nullptr, &type, reinterpret_cast<LPBYTE>(wbuf), &cb);
  RegCloseKey(hKey);
  bool ok = false;
  if (rc == ERROR_SUCCESS && (type == REG_SZ || type == REG_EXPAND_SZ) && cb >= sizeof(wchar_t)) {
    wbuf[255] = L'\0';
    ok = wideToUtf8(wbuf, out, outCap);
  }
  ofsl::runtime::l0::secure_zero(wbuf, sizeof(wbuf));
  return ok;
}

bool readWindowsSmbios(proto::SmbiosParsedInfo* out) noexcept {
  if (out == nullptr) return false;
  std::lock_guard<std::mutex> lock(hardwareQueryMutex());
  const UINT needed = GetSystemFirmwareTable('RSMB', 0, nullptr, 0);
  if (needed < 12u || needed > proto::kMaxSmbiosInputBytes) return false;
  auto* raw = new (std::nothrow) std::uint8_t[needed];
  if (raw == nullptr) return false;
  const UINT got = GetSystemFirmwareTable('RSMB', 0, raw, needed);
  bool ok = false;
  if (got >= 12u && got <= needed) {
    ok = (proto::parseRawSmbiosTable(raw, got, out) == OFSN_OK && out->valid);
  }
  ofsl::runtime::l0::secure_zero(raw, needed);
  delete[] raw;
  return ok;
}

bool isExplicitGuestHypervisorSignature(const char* hvVendor) noexcept {
  if (hvVendor == nullptr || hvVendor[0] == '\0') return false;
  return std::strncmp(hvVendor, "VMwareVMware", 12u) == 0
      || std::strncmp(hvVendor, "KVMKVMKVM", 9u) == 0
      || std::strncmp(hvVendor, "VBoxVBoxVBox", 12u) == 0
      || std::strncmp(hvVendor, "XenVMMXenVMM", 12u) == 0
      || std::strncmp(hvVendor, "prl hyperv", 10u) == 0
      || std::strncmp(hvVendor, "bhyve bhyve", 11u) == 0
      || std::strncmp(hvVendor, "TCGTCGTCGTCG", 12u) == 0;
}

bool hasAnySubstr(const char* s, const char* const* list, std::size_t n) noexcept {
  for (std::size_t i = 0u; i < n; ++i) {
    if (std::strstr(s, list[i]) != nullptr) return true;
  }
  return false;
}

bool containsVirtualKeyword(const char* s) noexcept {
  if (s == nullptr || s[0] == '\0') return false;
  char low[128]{};
  std::size_t n = 0u;
  for (; s[n] != '\0' && n + 1u < sizeof(low); ++n) {
    const unsigned char c = static_cast<unsigned char>(s[n]);
    low[n] = (c >= 'A' && c <= 'Z') ? static_cast<char>(c - 'A' + 'a') : static_cast<char>(c);
  }
  low[n] = '\0';
  return std::strstr(low, "virtual") != nullptr || std::strstr(low, "hyper-v") != nullptr;
}

// Hyper-V Guest 交叉核验：非 Root Partition 且非已知物理 OEM 时，须存在非虚拟 PCIe 物理根设备且无微软虚拟主板特征。
bool hasPhysicalWindowsHardwareEvidence(const proto::SmbiosParsedInfo& smbios) noexcept {
  if (smbios.valid && (containsVirtualKeyword(smbios.boardManufacturer)
          || containsVirtualKeyword(smbios.boardProduct) || containsVirtualKeyword(smbios.systemProduct))) {
    return false;
  }
  HDEVINFO hInfo = SetupDiGetClassDevsW(nullptr, L"PCI", nullptr, DIGCF_PRESENT | DIGCF_ALLCLASSES);
  if (hInfo == INVALID_HANDLE_VALUE) return false;
  static constexpr const char* kVirtVen[] = {"VEN_1414", "VEN_15AD", "VEN_1AF4", "VEN_1B36", "VEN_80EE", "VEN_5853"};
  static constexpr const char* kLegacyDev[] = {"DEV_7190", "DEV_7191", "DEV_7192", "DEV_7110", "DEV_7111", "DEV_7113"};
  static constexpr const char* kPhysVen[] = {"VEN_8086", "VEN_1022", "VEN_10DE", "VEN_10EC", "VEN_144D", "VEN_14C3", "VEN_17CB", "VEN_14E4"};
  std::size_t physCnt = 0u;
  bool seenVirt = false;
  SP_DEVINFO_DATA devData{};
  devData.cbSize = sizeof(devData);
  for (DWORD idx = 0u; idx < 128u && SetupDiEnumDeviceInfo(hInfo, idx, &devData) != FALSE; ++idx) {
    wchar_t wId[256]{};
    char id[256]{};
    if (SetupDiGetDeviceInstanceIdW(hInfo, &devData, wId, 255u, nullptr) == FALSE || !wideToUtf8(wId, id, sizeof(id))) continue;
    if (hasAnySubstr(id, kVirtVen, 6u)) { seenVirt = true; break; }
    if (std::strstr(id, "VEN_8086") != nullptr && hasAnySubstr(id, kLegacyDev, 6u)) continue;
    if (hasAnySubstr(id, kPhysVen, 8u)) ++physCnt;
  }
  SetupDiDestroyDeviceInfoList(hInfo);
  return !seenVirt && physCnt >= 2u;
}

void inspectWindowsCpuidAndVirtualization(
    const proto::SmbiosParsedInfo& smbios,
    WinVirtProbe* out) noexcept {
  *out = WinVirtProbe{};
  bool hypervisorBit = false;
  bool isHyperVRootPartition = false;
  char hvVendor[16]{};

#if defined(_M_X64) || defined(_M_IX86) || defined(__x86_64__) || defined(__i386__)
  int regs[4]{};
  __cpuid(regs, 0);
  char cpuVendor[13]{};
  std::memcpy(cpuVendor + 0, &regs[1], 4u);
  std::memcpy(cpuVendor + 4, &regs[3], 4u);
  std::memcpy(cpuVendor + 8, &regs[2], 4u);
  cpuVendor[12] = '\0';

  int leaf1[4]{};
  __cpuid(leaf1, 1);
  hypervisorBit = (static_cast<std::uint32_t>(leaf1[2]) & (1u << 31u)) != 0u;
  std::snprintf(
      out->cpuSignature,
      sizeof(out->cpuSignature),
      "%s|%08x|%08x|%08x",
      cpuVendor,
      static_cast<unsigned>(leaf1[0]),
      static_cast<unsigned>(leaf1[2] & ~(1u << 31u)),
      static_cast<unsigned>(leaf1[3]));

  if (hypervisorBit) {
    int hvLeaf0[4]{};
    __cpuid(hvLeaf0, 0x40000000);
    const std::uint32_t maxHvLeaf = static_cast<std::uint32_t>(hvLeaf0[0]);
    std::memcpy(hvVendor + 0, &hvLeaf0[1], 4u);
    std::memcpy(hvVendor + 4, &hvLeaf0[2], 4u);
    std::memcpy(hvVendor + 8, &hvLeaf0[3], 4u);
    hvVendor[12] = '\0';
    if (std::strcmp(hvVendor, "Microsoft Hv") == 0 && maxHvLeaf >= 0x40000003u) {
      int hvLeaf3[4]{};
      __cpuid(hvLeaf3, 0x40000003);
      // Hyper-V Root Partition（物理宿主机启用 Hyper-V/WSL2/HVCI）置位 CreatePartitions (EBX bit 0)。
      isHyperVRootPartition = (static_cast<std::uint32_t>(hvLeaf3[1]) & 0x1u) != 0u;
    }
  }
#else
  copyTrimmedCStr(out->cpuSignature, "windows_non_x86");
#endif

  const bool smbiosVm = smbios.valid && (
      proto::isKnownVmSmbiosVendor(smbios.systemManufacturer, smbios.systemProduct)
      || proto::isKnownVmSmbiosVendor(smbios.boardManufacturer, smbios.boardProduct));
  const bool smbiosPhysicalOem = smbios.valid && (
      proto::isKnownPhysicalOemVendor(smbios.systemManufacturer)
      || proto::isKnownPhysicalOemVendor(smbios.boardManufacturer));
  const bool explicitGuestHv = isExplicitGuestHypervisorSignature(hvVendor);

  out->hypervisorPresent = hypervisorBit || smbiosVm;
  if (hvVendor[0] != '\0') {
    out->hasVendor = copyTrimmedCStr(out->vendor, hvVendor);
  } else if (smbiosVm && smbios.systemManufacturer[0] != '\0') {
    out->hasVendor = copyTrimmedCStr(out->vendor, smbios.systemManufacturer);
  }

  // 防误封：开启 WSL2/Hyper-V/HVCI 物理宿主机禁判 VM；非 Root 非 OEM 的 Microsoft Hv 交叉核验物理 PCIe。
  if (smbiosVm || (explicitGuestHv && !isHyperVRootPartition)) {
    out->virtualMachineDetected = true;
    out->hostVirtualizationEnabled = false;
  } else if (hypervisorBit) {
    const bool isHostVirt = isHyperVRootPartition || (smbiosPhysicalOem && !smbiosVm)
        || (std::strcmp(hvVendor, "Microsoft Hv") == 0 && hasPhysicalWindowsHardwareEvidence(smbios));
    out->virtualMachineDetected = !isHostVirt;
    out->hostVirtualizationEnabled = isHostVirt;
  } else {
    out->virtualMachineDetected = false;
    out->hostVirtualizationEnabled = false;
  }
}

bool isWindowsSession0() noexcept {
  DWORD sessionId = 0;
  if (ProcessIdToSessionId(GetCurrentProcessId(), &sessionId) == FALSE) {
    return false;
  }
  return sessionId == 0u;
}

const char* windowsHostArch() noexcept {
  SYSTEM_INFO si{};
  GetNativeSystemInfo(&si);
  switch (si.wProcessorArchitecture) {
    case PROCESSOR_ARCHITECTURE_AMD64: return "X64";
    case PROCESSOR_ARCHITECTURE_INTEL: return "X86";
    case PROCESSOR_ARCHITECTURE_ARM64: return "ARM64";
    case PROCESSOR_ARCHITECTURE_ARM: return "ARM";
    default: return "UNKNOWN";
  }
}

const char* storageBusTypeName(STORAGE_BUS_TYPE busType) noexcept {
  switch (busType) {
    case BusTypeNvme: return "NVME";
    case BusTypeSata: return "SATA";
    case BusTypeScsi: return "SCSI";
    case BusTypeSas: return "SAS";
    case BusTypeUsb: return "USB";
    case BusTypeAta: return "ATA";
    case BusTypeAtapi: return "ATAPI";
    case BusTypeSd: return "SD";
    case BusTypeMmc: return "MMC";
    case BusTypeVirtual:
    case BusTypeFileBackedVirtual: return "VIRTUAL";
    case BusTypeSpaces: return "STORAGE_SPACES";
    default: return "UNKNOWN";
  }
}

void collectWindowsEdidPanels(
    RawEdidPanelSummary* panels,
    std::size_t maxPanels,
    std::size_t* outCount) noexcept {
  *outCount = 0u;
  HKEY displayRoot = nullptr;
  if (RegOpenKeyExW(
          HKEY_LOCAL_MACHINE,
          L"SYSTEM\\CurrentControlSet\\Enum\\DISPLAY",
          0,
          KEY_READ | KEY_WOW64_64KEY,
          &displayRoot) != ERROR_SUCCESS) {
    return;
  }
  wchar_t modelKeyName[128]{};
  for (DWORD mIdx = 0u; *outCount < maxPanels; ++mIdx) {
    DWORD mLen = 127u;
    if (RegEnumKeyExW(displayRoot, mIdx, modelKeyName, &mLen, nullptr, nullptr, nullptr, nullptr) != ERROR_SUCCESS) {
      break;
    }
    HKEY modelKey = nullptr;
    if (RegOpenKeyExW(displayRoot, modelKeyName, 0, KEY_READ | KEY_WOW64_64KEY, &modelKey) != ERROR_SUCCESS) {
      continue;
    }
    wchar_t instName[128]{};
    for (DWORD iIdx = 0u; *outCount < maxPanels; ++iIdx) {
      DWORD iLen = 127u;
      if (RegEnumKeyExW(modelKey, iIdx, instName, &iLen, nullptr, nullptr, nullptr, nullptr) != ERROR_SUCCESS) {
        break;
      }
      HKEY instKey = nullptr;
      if (RegOpenKeyExW(modelKey, instName, 0, KEY_READ | KEY_WOW64_64KEY, &instKey) != ERROR_SUCCESS) {
        continue;
      }
      HKEY paramKey = nullptr;
      if (RegOpenKeyExW(instKey, L"Device Parameters", 0, KEY_READ | KEY_WOW64_64KEY, &paramKey) == ERROR_SUCCESS) {
        std::uint8_t edidBuf[512]{};
        DWORD type = 0;
        DWORD cb = sizeof(edidBuf);
        if (RegQueryValueExW(paramKey, L"EDID", nullptr, &type, edidBuf, &cb) == ERROR_SUCCESS
            && type == REG_BINARY && cb >= 128u) {
          proto::EdidParsedPanel parsed{};
          if (proto::parseEdidBlock(edidBuf, cb, &parsed) == OFSN_OK && parsed.valid) {
            RawEdidPanelSummary& dst = panels[*outCount];
            char connUtf8[64]{};
            if (wideToUtf8(modelKeyName, connUtf8, sizeof(connUtf8))) {
              dst.hasConnectorName = copyTrimmedCStr(dst.connectorName, connUtf8);
            }
            if (parsed.manufacturerCode[0] != '\0') {
              dst.hasManufacturerId = copyTrimmedCStr(dst.manufacturerId, parsed.manufacturerCode);
            }
            if (parsed.productCode != 0u) {
              char prodHex[16]{};
              std::snprintf(prodHex, sizeof(prodHex), "0x%04X", static_cast<unsigned>(parsed.productCode));
              dst.hasProductCode = copyTrimmedCStr(dst.productCode, prodHex);
            }
            if (parsed.manufactureYear != 0u) {
              dst.hasManufactureYear = true;
              dst.manufactureYear = static_cast<std::uint32_t>(parsed.manufactureYear);
            }
            if (parsed.widthCm > 0u) {
              dst.hasWidthMillimeters = true;
              dst.widthMillimeters = parsed.widthCm * 10u;
            }
            if (parsed.heightCm > 0u) {
              dst.hasHeightMillimeters = true;
              dst.heightMillimeters = parsed.heightCm * 10u;
            }
            if (parsed.preferredWidthPx > 0u) {
              dst.hasPreferredWidthPixels = true;
              dst.preferredWidthPixels = parsed.preferredWidthPx;
            }
            if (parsed.preferredHeightPx > 0u) {
              dst.hasPreferredHeightPixels = true;
              dst.preferredHeightPixels = parsed.preferredHeightPx;
            }
            ++(*outCount);
          }
        }
        ofsl::runtime::l0::secure_zero(edidBuf, sizeof(edidBuf));
        RegCloseKey(paramKey);
      }
      RegCloseKey(instKey);
    }
    RegCloseKey(modelKey);
  }
  RegCloseKey(displayRoot);
}

void extractHexTokenAfter(const char* src, const char* prefix, std::size_t digits, char* dst, std::size_t dstCap, bool* hasOut) noexcept {
  *hasOut = false;
  if (dst == nullptr || dstCap <= digits + 2u) return;
  const char* p = std::strstr(src, prefix);
  if (p == nullptr) return;
  p += std::strlen(prefix);
  if (std::strlen(p) < digits) return;
  dst[0] = '0';
  dst[1] = 'x';
  for (std::size_t i = 0u; i < digits; ++i) {
    const char c = p[i];
    const bool isHex = (c >= '0' && c <= '9') || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f');
    if (!isHex) {
      dst[0] = '\0';
      return;
    }
    dst[2u + i] = (c >= 'a' && c <= 'f') ? static_cast<char>(c - 'a' + 'A') : c;
  }
  dst[2u + digits] = '\0';
  *hasOut = true;
}

void collectWindowsPcieDevices(
    RawPcieDeviceSummary* outDevs,
    std::size_t maxDevs,
    std::size_t* outCount) noexcept {
  *outCount = 0u;
  HDEVINFO hInfo = SetupDiGetClassDevsW(nullptr, L"PCI", nullptr, DIGCF_PRESENT | DIGCF_ALLCLASSES);
  if (hInfo == INVALID_HANDLE_VALUE) return;

  SP_DEVINFO_DATA devData{};
  devData.cbSize = sizeof(devData);
  for (DWORD idx = 0u; *outCount < maxDevs && SetupDiEnumDeviceInfo(hInfo, idx, &devData) != FALSE; ++idx) {
    wchar_t instIdW[256]{};
    if (SetupDiGetDeviceInstanceIdW(hInfo, &devData, instIdW, 255u, nullptr) == FALSE) continue;
    char instId[256]{};
    if (!wideToUtf8(instIdW, instId, sizeof(instId))) continue;
    RawPcieDeviceSummary& dst = outDevs[*outCount];
    extractHexTokenAfter(instId, "VEN_", 4u, dst.vendorId, sizeof(dst.vendorId), &dst.hasVendorId);
    extractHexTokenAfter(instId, "DEV_", 4u, dst.deviceId, sizeof(dst.deviceId), &dst.hasDeviceId);
    extractHexTokenAfter(instId, "REV_", 2u, dst.revision, sizeof(dst.revision), &dst.hasRevision);
    const char* subsys = std::strstr(instId, "SUBSYS_");
    if (subsys != nullptr && std::strlen(subsys + 7u) >= 8u) {
      char subDev[16]{};
      char subVen[16]{};
      std::snprintf(subDev, sizeof(subDev), "0x%.4s", subsys + 7u);
      std::snprintf(subVen, sizeof(subVen), "0x%.4s", subsys + 11u);
      dst.hasSubsystemDeviceId = copyTrimmedCStr(dst.subsystemDeviceId, subDev);
      dst.hasSubsystemVendorId = copyTrimmedCStr(dst.subsystemVendorId, subVen);
    }

    DWORD busNum = 0;
    DWORD addr = 0;
    if (SetupDiGetDeviceRegistryPropertyW(
            hInfo, &devData, SPDRP_BUSNUMBER, nullptr,
            reinterpret_cast<PBYTE>(&busNum), sizeof(busNum), nullptr) != FALSE
        && SetupDiGetDeviceRegistryPropertyW(
               hInfo, &devData, SPDRP_ADDRESS, nullptr,
               reinterpret_cast<PBYTE>(&addr), sizeof(addr), nullptr) != FALSE) {
      char busStr[48]{};
      std::snprintf(
          busStr,
          sizeof(busStr),
          "0000:%02x:%02x.%u",
          static_cast<unsigned>(busNum & 0xFFu),
          static_cast<unsigned>((addr >> 16u) & 0x1Fu),
          static_cast<unsigned>(addr & 0x07u));
      dst.hasBusAddress = copyTrimmedCStr(dst.busAddress, busStr);
    }

    wchar_t descW[160]{};
    if (SetupDiGetDeviceRegistryPropertyW(
            hInfo, &devData, SPDRP_DEVICEDESC, nullptr,
            reinterpret_cast<PBYTE>(descW), sizeof(descW) - sizeof(wchar_t), nullptr) != FALSE) {
      char desc[160]{};
      if (wideToUtf8(descW, desc, sizeof(desc))) {
        dst.hasDescription = copyTrimmedCStr(dst.description, desc);
      }
    }
    ++(*outCount);
  }
  SetupDiDestroyDeviceInfoList(hInfo);
}

#endif  // defined(_WIN32)

}  // namespace win_detail

namespace {

#if defined(_WIN32)

void collectWindowsDisksSummary(RawHardwareInventory* out) noexcept {
  for (unsigned driveIdx = 0u; driveIdx < 8u && out->diskCount < kMaxPalDisks; ++driveIdx) {
    wchar_t devPath[32]{};
    std::swprintf(devPath, 32u, L"\\\\.\\PhysicalDrive%u", driveIdx);
    HANDLE h = CreateFileW(
        devPath, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
    if (h == INVALID_HANDLE_VALUE) continue;

    STORAGE_PROPERTY_QUERY query{};
    query.PropertyId = StorageDeviceProperty;
    query.QueryType = PropertyStandardQuery;
    std::uint8_t buf[1024]{};
    DWORD bytesRet = 0;
    if (DeviceIoControl(
            h, IOCTL_STORAGE_QUERY_PROPERTY, &query, sizeof(query),
            buf, sizeof(buf), &bytesRet, nullptr) != FALSE
        && bytesRet >= sizeof(STORAGE_DEVICE_DESCRIPTOR)) {
      const auto* desc = reinterpret_cast<const STORAGE_DEVICE_DESCRIPTOR*>(buf);
      RawDiskSummary& d = out->disks[out->diskCount];
      auto copyBoundedDiskField = [&](auto& dst, DWORD offset) noexcept -> bool {
        if (offset == 0u || offset >= bytesRet) return false;
        const char* rawStr = reinterpret_cast<const char*>(buf + offset);
        const std::size_t maxLen = static_cast<std::size_t>(bytesRet - offset);
        const std::size_t actualLen = ::strnlen(rawStr, maxLen);
        return copyTrimmedText(dst, rawStr, actualLen);
      };
      d.hasManufacturer = copyBoundedDiskField(d.manufacturer, desc->VendorIdOffset);
      d.hasModel = copyBoundedDiskField(d.model, desc->ProductIdOffset);
      d.hasBusType = copyTrimmedCStr(d.busType, win_detail::storageBusTypeName(desc->BusType));
      d.hasRemovable = true;
      d.removable = (desc->RemovableMedia != FALSE);

      GET_LENGTH_INFORMATION lenInfo{};
      DWORD lenRet = 0;
      if (DeviceIoControl(
              h, IOCTL_DISK_GET_LENGTH_INFO, nullptr, 0,
              &lenInfo, sizeof(lenInfo), &lenRet, nullptr) != FALSE
          && lenInfo.Length.QuadPart > 0) {
        d.hasCapacityBytes = true;
        d.capacityBytes = static_cast<std::uint64_t>(lenInfo.Length.QuadPart);
      }
      ++out->diskCount;
    }
    // 响应缓冲区中可能含 SerialNumberOffset，离开前立刻安全擦除。
    ofsl::runtime::l0::secure_zero(buf, sizeof(buf));
    CloseHandle(h);
  }
}

void collectWindowsGpusViaDxgi(RawHardwareInventory* out) noexcept {
  HMODULE hDxgi = LoadLibraryExW(L"dxgi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (hDxgi == nullptr) {
    out->issues.append(
        "gpus",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "dxgi.dll 在 System32 不可用，已跳过 GPU 枚举");
    return;
  }
  using CreateDxgiFactory1Fn = HRESULT(WINAPI*)(REFIID, void**);
  const auto createFactory = reinterpret_cast<CreateDxgiFactory1Fn>(
      GetProcAddress(hDxgi, "CreateDXGIFactory1"));
  if (createFactory != nullptr) {
    // 显式 IID_IDXGIFactory1 常量，避免不同工具链对 __uuidof 或 dxguid.lib 的隐式依赖。
    static constexpr GUID kIidDxgiFactory1 = {
        0x770aae78u, 0xf26fu, 0x4dbau, {0xa8u, 0x29u, 0x25u, 0x3cu, 0x83u, 0xd1u, 0xb3u, 0x87u}};
    IDXGIFactory1* factory = nullptr;
    if (SUCCEEDED(createFactory(kIidDxgiFactory1, reinterpret_cast<void**>(&factory))) && factory != nullptr) {
      for (UINT idx = 0u; out->gpuCount < kMaxPalGpus; ++idx) {
        IDXGIAdapter1* adapter = nullptr;
        if (FAILED(factory->EnumAdapters1(idx, &adapter)) || adapter == nullptr) break;
        DXGI_ADAPTER_DESC1 desc{};
        if (SUCCEEDED(adapter->GetDesc1(&desc))) {
          if ((desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) == 0u) {
            RawGpuSummary& g = out->gpus[out->gpuCount];
            char modelUtf8[128]{};
            if (win_detail::wideToUtf8(desc.Description, modelUtf8, sizeof(modelUtf8))) {
              g.hasModel = copyTrimmedCStr(g.model, modelUtf8);
            }
            char vHex[16]{};
            char pHex[16]{};
            std::snprintf(vHex, sizeof(vHex), "0x%04X", static_cast<unsigned>(desc.VendorId));
            std::snprintf(pHex, sizeof(pHex), "0x%04X", static_cast<unsigned>(desc.DeviceId));
            g.hasVendorCode = copyTrimmedCStr(g.vendorCode, vHex);
            g.hasProductCode = copyTrimmedCStr(g.productCode, pHex);
            g.hasDedicatedMemoryBytes = true;
            g.dedicatedMemoryBytes = static_cast<std::uint64_t>(desc.DedicatedVideoMemory);
            g.hasSharedMemoryLimitBytes = true;
            g.sharedMemoryLimitBytes = static_cast<std::uint64_t>(desc.SharedSystemMemory);
            g.hasIntegrated = true;
            g.integrated = (desc.DedicatedVideoMemory < (512ull * 1024ull * 1024ull));
            ++out->gpuCount;
          }
        }
        adapter->Release();
      }
      factory->Release();
    }
  }
  FreeLibrary(hDxgi);
}

void collectWindowsDisplays(RawHardwareInventory* out) noexcept {
  // 动态加载 System32\user32.dll，避免在 Session 0 服务进程静态引入 user32 导入表。
  HMODULE hUser32 = LoadLibraryExW(L"user32.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (hUser32 == nullptr) return;
  using EnumDisplayDevicesWFn = BOOL(WINAPI*)(LPCWSTR, DWORD, PDISPLAY_DEVICEW, DWORD);
  using EnumDisplaySettingsWFn = BOOL(WINAPI*)(LPCWSTR, DWORD, DEVMODEW*);
  const auto enumDevices = reinterpret_cast<EnumDisplayDevicesWFn>(
      GetProcAddress(hUser32, "EnumDisplayDevicesW"));
  const auto enumSettings = reinterpret_cast<EnumDisplaySettingsWFn>(
      GetProcAddress(hUser32, "EnumDisplaySettingsW"));
  if (enumDevices != nullptr && enumSettings != nullptr) {
    DISPLAY_DEVICEW dd{};
    dd.cb = sizeof(dd);
    for (DWORD idx = 0u; out->displayCount < kMaxPalDisplays && enumDevices(nullptr, idx, &dd, 0) != FALSE; ++idx) {
      if ((dd.StateFlags & DISPLAY_DEVICE_ACTIVE) == 0u) continue;
      DEVMODEW dm{};
      dm.dmSize = sizeof(dm);
      if (enumSettings(dd.DeviceName, ENUM_CURRENT_SETTINGS, &dm) == FALSE) continue;
      RawDisplaySummary& disp = out->displays[out->displayCount];
      char nameUtf8[128]{};
      if (win_detail::wideToUtf8(dd.DeviceName, nameUtf8, sizeof(nameUtf8))) {
        disp.hasName = copyTrimmedCStr(disp.name, nameUtf8);
      }
      char modelUtf8[128]{};
      if (win_detail::wideToUtf8(dd.DeviceString, modelUtf8, sizeof(modelUtf8))) {
        disp.hasModel = copyTrimmedCStr(disp.model, modelUtf8);
      }
      if (dm.dmPelsWidth > 0u) {
        disp.hasWidthPixels = true;
        disp.widthPixels = static_cast<std::uint32_t>(dm.dmPelsWidth);
      }
      if (dm.dmPelsHeight > 0u) {
        disp.hasHeightPixels = true;
        disp.heightPixels = static_cast<std::uint32_t>(dm.dmPelsHeight);
      }
      if (dm.dmDisplayFrequency > 0u) {
        disp.hasRefreshRateHz = true;
        disp.refreshRateHz = static_cast<double>(dm.dmDisplayFrequency);
      }
      disp.hasPrimary = true;
      disp.primary = (dd.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE) != 0u;
      ++out->displayCount;
    }
  }
  FreeLibrary(hUser32);
}

void collectWindowsNetworkAdaptersSummary(RawHardwareInventory* out) noexcept {
  ULONG bufLen = 32'768u;
  std::size_t allocLen = static_cast<std::size_t>(bufLen);
  auto* raw = new (std::nothrow) std::uint8_t[allocLen];
  if (raw == nullptr) return;
  ULONG rc = GetAdaptersAddresses(
      AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST, nullptr,
      reinterpret_cast<PIP_ADAPTER_ADDRESSES>(raw), &bufLen);
  if (rc == ERROR_BUFFER_OVERFLOW && bufLen <= 1'048'576u) {
    ofsl::runtime::l0::secure_zero(raw, allocLen);
    delete[] raw;
    const std::size_t nextLen = static_cast<std::size_t>(bufLen);
    raw = new (std::nothrow) std::uint8_t[nextLen];
    if (raw == nullptr) return;
    allocLen = nextLen;
    rc = GetAdaptersAddresses(
        AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST, nullptr,
        reinterpret_cast<PIP_ADAPTER_ADDRESSES>(raw), &bufLen);
  }
  if (rc == NO_ERROR) {
    for (auto* cur = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(raw);
         cur != nullptr && out->networkAdapterCount < kMaxPalNetAdapters;
         cur = cur->Next) {
      if (cur->IfType == IF_TYPE_SOFTWARE_LOOPBACK) continue;
      RawNetworkAdapterSummary& n = out->networkAdapters[out->networkAdapterCount];
      char buf[160]{};
      if (win_detail::wideToUtf8(cur->FriendlyName, buf, sizeof(buf))) {
        n.hasName = copyTrimmedCStr(n.name, buf);
      }
      if (win_detail::wideToUtf8(cur->Description, buf, sizeof(buf))) {
        n.hasDescription = copyTrimmedCStr(n.description, buf);
      }
      const char* kind = "OTHER";
      if (cur->IfType == IF_TYPE_ETHERNET_CSMACD) kind = "ETHERNET";
      else if (cur->IfType == IF_TYPE_IEEE80211) kind = "WIFI";
      else if (cur->IfType == IF_TYPE_TUNNEL) kind = "TUNNEL";
      n.hasInterfaceKind = copyTrimmedCStr(n.interfaceKind, kind);
      if (cur->Mtu > 0u) {
        n.hasMtuBytes = true;
        n.mtuBytes = static_cast<std::uint32_t>(cur->Mtu);
      }
      if (cur->TransmitLinkSpeed > 0u && cur->TransmitLinkSpeed != ~0ull) {
        n.hasLinkSpeedBps = true;
        n.linkSpeedBps = static_cast<std::uint64_t>(cur->TransmitLinkSpeed);
      }
      n.hasOperationalState = copyTrimmedCStr(
          n.operationalState, cur->OperStatus == IfOperStatusUp ? "UP" : "DOWN");
      const bool isVirt = (cur->IfType == IF_TYPE_TUNNEL)
          || (n.hasDescription && (
              std::strstr(n.description, "Virtual") != nullptr
              || std::strstr(n.description, "Hyper-V") != nullptr
              || std::strstr(n.description, "TAP-") != nullptr
              || std::strstr(n.description, "Loopback") != nullptr));
      n.hasVirtualAdapter = true;
      n.virtualAdapter = isVirt;
      ++out->networkAdapterCount;
    }
  }
  ofsl::runtime::l0::secure_zero(raw, allocLen);
  delete[] raw;
}

#endif  // defined(_WIN32)

}  // namespace

void registerAndroidIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}
void registerIosIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}

ofsn_status_t queryPlatformHardwareInventory(RawHardwareInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareInventory{};
  out->source = kHostSourceWindows;

#if defined(_WIN32)
  proto::SmbiosParsedInfo smbios{};
  const bool hasSmbios = win_detail::readWindowsSmbios(&smbios);
  win_detail::WinVirtProbe virt{};
  win_detail::inspectWindowsCpuidAndVirtualization(smbios, &virt);

  out->machine.hasHostArchitecture = copyTrimmedCStr(out->machine.hostArchitecture, win_detail::windowsHostArch());
  if (hasSmbios) {
    out->machine.hasManufacturer = copyTrimmedCStr(out->machine.manufacturer, smbios.systemManufacturer);
    out->machine.hasModel = copyTrimmedCStr(out->machine.model, smbios.systemProduct);
    out->machine.hasProductName = copyTrimmedCStr(out->machine.productName, smbios.systemProduct);
    out->firmware.hasVendor = copyTrimmedCStr(out->firmware.vendor, smbios.biosVendor);
    out->firmware.hasVersion = copyTrimmedCStr(out->firmware.version, smbios.biosVersion);
    out->firmware.hasReleaseDate = copyTrimmedCStr(out->firmware.releaseDate, smbios.biosReleaseDate);
  } else {
    out->issues.append(
        "machine",
        OFSN_ERR_INTERNAL,
        kIssueReasonOsError,
        kIssueSeverityWarning,
        "GetSystemFirmwareTable SMBIOS 不可用，机器与固件概要已降级");
  }

  FIRMWARE_TYPE fwType = FirmwareTypeUnknown;
  if (GetFirmwareType(&fwType) != FALSE) {
    const char* bootStr = fwType == FirmwareTypeUefi ? "UEFI"
        : (fwType == FirmwareTypeBios ? "BIOS" : "UNKNOWN");
    out->firmware.hasBootMode = copyTrimmedCStr(out->firmware.bootMode, bootStr);
  }
  out->machine.hasVirtualizationState = copyTrimmedCStr(
      out->machine.virtualizationState,
      virt.virtualMachineDetected ? "VIRTUAL_MACHINE"
          : (virt.hostVirtualizationEnabled ? "HOST_HYPERVISOR" : "PHYSICAL"));

  collectWindowsDisksSummary(out);
  collectWindowsNetworkAdaptersSummary(out);

  if (win_detail::isWindowsSession0()) {
    out->issues.append(
        "displays",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "Windows Session 0 无交互式桌面，跳过 DXGI 与显示器枚举");
  } else {
    collectWindowsGpusViaDxgi(out);
    collectWindowsDisplays(out);
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t queryPlatformHardwareDeepInventory(RawHardwareDeepInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareDeepInventory{};
  out->source = kHostSourceWindows;

#if defined(_WIN32)
  win_detail::collectWindowsPcieDevices(out->pcieDevices, kMaxPalPcieDevices, &out->pcieDeviceCount);
  const bool session0 = win_detail::isWindowsSession0();
  out->sessionHeadless = session0;
  if (session0) {
    out->issues.append(
        "edidPanels",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "Windows Session 0 无交互式桌面，已跳过 EDID 面板采集");
  } else {
    win_detail::collectWindowsEdidPanels(out->edidPanels, kMaxPalEdidPanels, &out->edidPanelCount);
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t queryPlatformIntegritySignals(RawIntegritySignals* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawIntegritySignals{};
  out->source = kHostSourceWindows;

#if defined(_WIN32)
  proto::SmbiosParsedInfo smbios{};
  win_detail::readWindowsSmbios(&smbios);
  win_detail::WinVirtProbe virt{};
  win_detail::inspectWindowsCpuidAndVirtualization(smbios, &virt);

  out->hasHypervisorPresent = true;
  out->hypervisorPresent = virt.hypervisorPresent;
  out->hasVirtualMachineDetected = true;
  out->virtualMachineDetected = virt.virtualMachineDetected;
  out->hasHostVirtualizationEnabled = true;
  out->hostVirtualizationEnabled = virt.hostVirtualizationEnabled;
  if (virt.hasVendor) {
    out->hasVirtualizationVendor = copyTrimmedCStr(out->virtualizationVendor, virt.vendor);
  }
  if (virt.virtualMachineDetected) {
    out->addSuspiciousSignal("guest_vm_detected");
  }

  const bool dbg = (IsDebuggerPresent() != FALSE);
  out->hasDebuggerAttached = true;
  out->debuggerAttached = dbg;
  if (dbg) out->addSuspiciousSignal("debugger_present");

  std::uint32_t secureBoot = 0u;
  if (win_detail::readRegDword(
          HKEY_LOCAL_MACHINE,
          L"SYSTEM\\CurrentControlSet\\Control\\SecureBoot\\State",
          L"UEFISecureBootEnabled",
          &secureBoot)) {
    out->hasSecureBootEnabled = true;
    out->secureBootEnabled = (secureBoot == 1u);
  }

  std::uint32_t hvci = 0u;
  if (win_detail::readRegDword(
          HKEY_LOCAL_MACHINE,
          L"SYSTEM\\CurrentControlSet\\Control\\DeviceGuard\\Scenarios\\HypervisorEnforcedCodeIntegrity",
          L"Enabled",
          &hvci)) {
    out->hasHvciEnabled = true;
    out->hvciEnabled = (hvci == 1u);
  }

  // 动态加载 System32 ntdll.dll 查询 SystemCodeIntegrityInformation (0x67) 检测 Test-Signing。
  HMODULE hNt = LoadLibraryExW(L"ntdll.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (hNt != nullptr) {
    struct SystemCodeIntegrityInfo {
      ULONG length;
      ULONG options;
    };
    using NtQuerySysInfoFn = LONG(WINAPI*)(ULONG, PVOID, ULONG, PULONG);
    const auto queryFn = reinterpret_cast<NtQuerySysInfoFn>(
        GetProcAddress(hNt, "NtQuerySystemInformation"));
    if (queryFn != nullptr) {
      SystemCodeIntegrityInfo ci{};
      ci.length = sizeof(ci);
      ULONG retLen = 0;
      if (queryFn(0x67u, &ci, sizeof(ci), &retLen) == 0) {
        const bool ciEnabled = (ci.options & 0x01u) != 0u;
        const bool testSign = (ci.options & 0x02u) != 0u;
        out->hasCodeIntegrityEnforced = true;
        out->codeIntegrityEnforced = ciEnabled;
        out->hasTestSigningEnabled = true;
        out->testSigningEnabled = testSign;
        if (testSign) out->addSuspiciousSignal("windows_test_signing");
      }
    }
    FreeLibrary(hNt);
  }

  char appInit[128]{};
  const bool hasAppInit = win_detail::readRegStringUtf8(
      HKEY_LOCAL_MACHINE,
      L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Windows",
      L"AppInit_DLLs",
      appInit,
      sizeof(appInit));
  out->hasPreloadInjectionDetected = true;
  out->preloadInjectionDetected = hasAppInit;
  if (hasAppInit) out->addSuspiciousSignal("appinit_dlls_configured");

  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::hardware::pal

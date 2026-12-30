// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1b-win-macos-pal
// Windows 脱敏指纹原始信号与受控标识符 PAL：方案 A System32 Tbs.dll TPM 2.0 EK、永久 MAC、磁盘序列号与 MachineGuid。

#include "../hardware_extended_pal.hpp"
#include "../hardware_identity_l0.hpp"
#include "../hardware_smbios_edid_tpm.hpp"
#include "../../../runtime/ofsn_internal_sha256.hpp"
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
#include <winioctl.h>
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
std::mutex& hardwareQueryMutex() noexcept;
bool wideToUtf8(const wchar_t* wide, char* out, std::size_t outCap) noexcept;
bool readRegStringUtf8(HKEY root, const wchar_t* subKey, const wchar_t* valueName, char* out, std::size_t outCap) noexcept;
bool readWindowsSmbios(proto::SmbiosParsedInfo* out) noexcept;
void inspectWindowsCpuidAndVirtualization(const proto::SmbiosParsedInfo& smbios, WinVirtProbe* out) noexcept;
bool isWindowsSession0() noexcept;
void collectWindowsEdidPanels(RawEdidPanelSummary* panels, std::size_t maxPanels, std::size_t* outCount) noexcept;
void collectWindowsPcieDevices(RawPcieDeviceSummary* outDevs, std::size_t maxDevs, std::size_t* outCount) noexcept;
#endif
}  // namespace win_detail

namespace {

#if defined(_WIN32)

// 标准 Win32 TBS ABI 定义（动态加载 System32\tbs.dll，零外部静态库依赖）。
struct WinTbsContextParams2 final {
  std::uint32_t version = 2u;
  std::uint32_t flags = 0x04u;  // TBS_CONTEXT_PARAMS2.includeTpm20
};

using TbsCreateFn = std::uint32_t(WINAPI*)(const WinTbsContextParams2*, void**);
using TbsSubmitFn = std::uint32_t(WINAPI*)(void*, std::uint32_t, std::uint32_t, const std::uint8_t*, std::uint32_t, std::uint8_t*, std::uint32_t*);
using TbsCloseFn = std::uint32_t(WINAPI*)(void*);

bool submitTpmEkRead(
    void* tbsCtx,
    TbsSubmitFn submitFn,
    std::uint32_t handle,
    char outHex65[65]) noexcept {
  std::uint8_t cmd[14]{};
  const std::size_t cmdLen = proto::buildTpm2ReadPublicCommand(handle, cmd);
  if (cmdLen == 0u) return false;

  std::uint8_t resp[2048]{};
  std::uint32_t respLen = static_cast<std::uint32_t>(sizeof(resp));
  const std::uint32_t tbsRc = submitFn(
      tbsCtx, 0u, 200u, cmd, static_cast<std::uint32_t>(cmdLen), resp, &respLen);
  bool ok = false;
  if (tbsRc == 0u && respLen >= 10u && respLen <= sizeof(resp)) {
    std::uint32_t tpmRc = 0u;
    ok = (proto::parseTpm2ReadPublicResponseAndHashEk(resp, respLen, outHex65, &tpmRc) == OFSN_OK);
  }
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
  ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));
  return ok;
}

void collectWindowsTpmEk(const RawFingerprintRequest& req, RawFingerprintCollection* out) noexcept {
  std::lock_guard<std::mutex> lock(win_detail::hardwareQueryMutex());
  const ofsn_status_t rateSt = l0::acquireTpmRateLimitSlot(req.nowMs);
  if (rateSt == OFSN_ERR_BUSY) {
    out->tpmRateLimited = true;
    out->issues.append(
        "tpm",
        OFSN_ERR_BUSY,
        kIssueReasonOsError,
        kIssueSeverityWarning,
        "TPM 2.0 采样触发每分钟限流已降级，其余硬件信号照常输出");
    return;
  }

  HMODULE hTbs = LoadLibraryExW(L"tbs.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (hTbs == nullptr) {
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "System32 tbs.dll 不可用，TPM 2.0 EK 信号已降级");
    return;
  }

  const auto createFn = reinterpret_cast<TbsCreateFn>(GetProcAddress(hTbs, "Tbsi_Context_Create"));
  const auto submitFn = reinterpret_cast<TbsSubmitFn>(GetProcAddress(hTbs, "Tbsip_Submit_Command"));
  const auto closeFn = reinterpret_cast<TbsCloseFn>(GetProcAddress(hTbs, "Tbsip_Context_Close"));
  if (createFn == nullptr || submitFn == nullptr || closeFn == nullptr) {
    FreeLibrary(hTbs);
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "tbs.dll 缺少 TBS 2.0 入口符号，已降级");
    return;
  }

  WinTbsContextParams2 params{};
  void* tbsCtx = nullptr;
  const std::uint32_t openRc = createFn(&params, &tbsCtx);
  if (openRc != 0u || tbsCtx == nullptr) {
    FreeLibrary(hTbs);
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "无法打开 Windows TBS TPM 2.0 上下文，已降级");
    return;
  }

  char ekHex[65]{};
  bool gotEk = submitTpmEkRead(tbsCtx, submitFn, proto::kTpmEkRsaHandle, ekHex);
  if (!gotEk) {
    gotEk = submitTpmEkRead(tbsCtx, submitFn, proto::kTpmEkEccHandle, ekHex);
  }
  closeFn(tbsCtx);
  FreeLibrary(hTbs);

  if (gotEk) {
    out->tpmAvailable = true;
    out->addSignal(
        static_cast<std::int32_t>(l0::ComponentKind::TPM_EK_DIGEST),
        ekHex,
        64u,
        "windows_tbs_tpm2_ek",
        false,
        false);
  } else {
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "未从 TPM 2.0 持久化 EK 槽位读取到有效公钥，已降级");
  }
  ofsl::runtime::l0::secure_zero(ekHex, sizeof(ekHex));
}

bool queryPermanentMacByNdis(const char* adapterGuid, std::uint8_t outMac[6]) noexcept {
  if (adapterGuid == nullptr || adapterGuid[0] == '\0') return false;
  wchar_t devPath[128]{};
  wchar_t guidW[96]{};
  const int wn = MultiByteToWideChar(CP_UTF8, 0, adapterGuid, -1, guidW, 95);
  if (wn <= 1) return false;
  std::swprintf(devPath, 128u, L"\\\\.\\%ls", guidW);
  HANDLE h = CreateFileW(
      devPath, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;

  // IOCTL_NDIS_QUERY_GLOBAL_STATS = 0x00170002, OID_802_3_PERMANENT_ADDRESS = 0x01010101
  const DWORD oid = 0x01010101u;
  std::uint8_t macBuf[8]{};
  DWORD retLen = 0;
  const BOOL ok = DeviceIoControl(
      h, 0x00170002u, const_cast<DWORD*>(&oid), sizeof(oid),
      macBuf, sizeof(macBuf), &retLen, nullptr);
  CloseHandle(h);
  if (ok != FALSE && retLen == 6u) {
    std::memcpy(outMac, macBuf, 6u);
    ofsl::runtime::l0::secure_zero(macBuf, sizeof(macBuf));
    return true;
  }
  ofsl::runtime::l0::secure_zero(macBuf, sizeof(macBuf));
  return false;
}

bool readWindowsDiskSerial(unsigned driveIdx, char* outSerial, std::size_t outCap) noexcept {
  outSerial[0] = '\0';
  wchar_t devPath[32]{};
  std::swprintf(devPath, 32u, L"\\\\.\\PhysicalDrive%u", driveIdx);
  HANDLE h = CreateFileW(
      devPath, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;

  STORAGE_PROPERTY_QUERY query{};
  query.PropertyId = StorageDeviceProperty;
  query.QueryType = PropertyStandardQuery;
  std::uint8_t buf[1024]{};
  DWORD bytesRet = 0;
  bool found = false;
  if (DeviceIoControl(
          h, IOCTL_STORAGE_QUERY_PROPERTY, &query, sizeof(query),
          buf, sizeof(buf), &bytesRet, nullptr) != FALSE
      && bytesRet >= sizeof(STORAGE_DEVICE_DESCRIPTOR)) {
    const auto* desc = reinterpret_cast<const STORAGE_DEVICE_DESCRIPTOR*>(buf);
    if (desc->SerialNumberOffset > 0u && desc->SerialNumberOffset < bytesRet) {
      const char* rawSer = reinterpret_cast<const char*>(buf + desc->SerialNumberOffset);
      const std::size_t maxLen = bytesRet - desc->SerialNumberOffset;
      std::size_t actualLen = 0u;
      while (actualLen < maxLen && rawSer[actualLen] != '\0') ++actualLen;
      if (actualLen > 0u) {
        std::size_t start = 0u;
        while (start < actualLen && static_cast<unsigned char>(rawSer[start]) <= 0x20u) ++start;
        std::size_t end = actualLen;
        while (end > start && static_cast<unsigned char>(rawSer[end - 1u]) <= 0x20u) --end;
        const std::size_t trimmed = end - start;
        if (trimmed > 0u) {
          const std::size_t cp = trimmed < (outCap - 1u) ? trimmed : (outCap - 1u);
          std::memcpy(outSerial, rawSer + start, cp);
          outSerial[cp] = '\0';
          found = true;
        }
      }
    }
  }
  ofsl::runtime::l0::secure_zero(buf, sizeof(buf));
  CloseHandle(h);
  return found;
}

void hashTopologyToHex(const std::uint8_t* data, std::size_t len, char outHex65[65]) noexcept {
  ofsl::runtime::InternalSha256 sha;
  sha.update(data, len);
  sha.finalHex(outHex65);
}

#endif  // defined(_WIN32)

}  // namespace

ofsn_status_t collectPlatformFingerprintSignals(
    const RawFingerprintRequest& req,
    RawFingerprintCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceWindows;
  out->entryCount = 0u;
  out->tpmAvailable = false;
  out->tpmRateLimited = false;

#if defined(_WIN32)
  if (req.includeTpm) {
    collectWindowsTpmEk(req, out);
  }

  proto::SmbiosParsedInfo smbios{};
  if (win_detail::readWindowsSmbios(&smbios)) {
    if (smbios.systemSerial[0] != '\0') {
      out->addSignal(
          static_cast<std::int32_t>(l0::ComponentKind::SYSTEM_SERIAL),
          smbios.systemSerial,
          std::strlen(smbios.systemSerial),
          "windows_smbios_type1",
          false,
          false);
    }
    if (smbios.boardSerial[0] != '\0') {
      out->addSignal(
          static_cast<std::int32_t>(l0::ComponentKind::MAINBOARD_SERIAL),
          smbios.boardSerial,
          std::strlen(smbios.boardSerial),
          "windows_smbios_type2",
          false,
          false);
    }
  } else {
    out->issues.append(
        "smbios",
        OFSN_ERR_INTERNAL,
        kIssueReasonOsError,
        kIssueSeverityWarning,
        "Windows SMBIOS 原始表读取不可用");
  }

  // 主物理磁盘序列号（PhysicalDrive0..7 取首个非空有效序列号）。
  for (unsigned dIdx = 0u; dIdx < 8u; ++dIdx) {
    char diskSer[128]{};
    if (readWindowsDiskSerial(dIdx, diskSer, sizeof(diskSer))) {
      const bool added = !l0::isOemPlaceholder(diskSer, std::strlen(diskSer));
      if (added) {
        out->addSignal(
            static_cast<std::int32_t>(l0::ComponentKind::DISK_SERIAL),
            diskSer,
            std::strlen(diskSer),
            "windows_storage_ioctl",
            false,
            false);
      }
      ofsl::runtime::l0::secure_zero(diskSer, sizeof(diskSer));
      if (added) break;
    }
    ofsl::runtime::l0::secure_zero(diskSer, sizeof(diskSer));
  }

  // 永久 MAC：优先 NDIS OID_802_3_PERMANENT_ADDRESS，无法打开时回退物理地址；随机/虚拟/扩展坞 MAC 直接跳过不占槽位。
  ULONG bufLen = 32'768u;
  std::size_t allocLen = static_cast<std::size_t>(bufLen);
  auto* rawNet = new (std::nothrow) std::uint8_t[allocLen];
  if (rawNet != nullptr) {
    ULONG rc = GetAdaptersAddresses(
        AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST, nullptr,
        reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawNet), &bufLen);
    if (rc == ERROR_BUFFER_OVERFLOW && bufLen <= 1'048'576u) {
      ofsl::runtime::l0::secure_zero(rawNet, allocLen);
      delete[] rawNet;
      const std::size_t nextLen = static_cast<std::size_t>(bufLen);
      rawNet = new (std::nothrow) std::uint8_t[nextLen];
      if (rawNet != nullptr) {
        allocLen = nextLen;
        rc = GetAdaptersAddresses(
            AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST, nullptr,
            reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawNet), &bufLen);
      }
    }
    if (rawNet != nullptr && rc == NO_ERROR) {
      for (auto* cur = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawNet); cur != nullptr; cur = cur->Next) {
        if (cur->IfType == IF_TYPE_SOFTWARE_LOOPBACK || cur->IfType == IF_TYPE_TUNNEL) continue;
        std::uint8_t mac6[6]{};
        bool fromNdis = queryPermanentMacByNdis(cur->AdapterName, mac6);
        bool hasMac = fromNdis;
        if (!hasMac && cur->PhysicalAddressLength == 6u) {
          std::memcpy(mac6, cur->PhysicalAddress, 6u);
          hasMac = true;
        }
        if (!hasMac) continue;
        char descUtf8[160]{};
        win_detail::wideToUtf8(cur->Description, descUtf8, sizeof(descUtf8));
        const bool isRndOrDock = l0::isRandomOrDockMac(mac6, descUtf8, std::strlen(descUtf8));
        if (isRndOrDock) {
          ofsl::runtime::l0::secure_zero(mac6, sizeof(mac6));
          continue;
        }
        char macStr[18]{};
        if (l0::formatNormalizedMac(mac6, macStr)) {
          out->addSignal(
              static_cast<std::int32_t>(l0::ComponentKind::PERMANENT_MAC),
              macStr,
              17u,
              fromNdis ? "windows_ndis_permanent_mac" : "windows_adapter_mac",
              !fromNdis,
              false);
          ofsl::runtime::l0::secure_zero(macStr, sizeof(macStr));
          ofsl::runtime::l0::secure_zero(mac6, sizeof(mac6));
          break;
        }
        ofsl::runtime::l0::secure_zero(mac6, sizeof(mac6));
      }
    }
    if (rawNet != nullptr) {
      ofsl::runtime::l0::secure_zero(rawNet, allocLen);
      delete[] rawNet;
    }
  }

  // OS_MACHINE_ID（低权重非唯一辅助信号）。
  char machineGuid[128]{};
  if (win_detail::readRegStringUtf8(
          HKEY_LOCAL_MACHINE,
          L"SOFTWARE\\Microsoft\\Cryptography",
          L"MachineGuid",
          machineGuid,
          sizeof(machineGuid))) {
    out->addSignal(
        static_cast<std::int32_t>(l0::ComponentKind::OS_MACHINE_ID),
        machineGuid,
        std::strlen(machineGuid),
        "windows_machine_guid",
        false,
        false);
  }
  ofsl::runtime::l0::secure_zero(machineGuid, sizeof(machineGuid));

  // CPU_SIGNATURE（CPUID 静态特征签名）。
  win_detail::WinVirtProbe virt{};
  win_detail::inspectWindowsCpuidAndVirtualization(smbios, &virt);
  if (virt.cpuSignature[0] != '\0') {
    out->addSignal(
        static_cast<std::int32_t>(l0::ComponentKind::CPU_SIGNATURE),
        virt.cpuSignature,
        std::strlen(virt.cpuSignature),
        "windows_cpuid",
        false,
        false);
  }

  if (req.includeDeepSignals) {
    // PCI_TOPOLOGY 稳定摘要。
    RawPcieDeviceSummary pcieDevs[kMaxPalPcieDevices]{};
    std::size_t pcieCount = 0u;
    win_detail::collectWindowsPcieDevices(pcieDevs, kMaxPalPcieDevices, &pcieCount);
    if (pcieCount > 0u) {
      char acc[1024]{};
      std::size_t accLen = 0u;
      for (std::size_t i = 0u; i < pcieCount && accLen + 24u < sizeof(acc); ++i) {
        const int n = std::snprintf(
            acc + accLen,
            sizeof(acc) - accLen,
            "%s:%s;",
            pcieDevs[i].hasVendorId ? pcieDevs[i].vendorId : "",
            pcieDevs[i].hasDeviceId ? pcieDevs[i].deviceId : "");
        if (n > 0) {
          const std::size_t rem = sizeof(acc) - accLen - 1u;
          accLen += static_cast<std::size_t>(n) < rem ? static_cast<std::size_t>(n) : rem;
        }
      }
      char pciHex[65]{};
      hashTopologyToHex(reinterpret_cast<const std::uint8_t*>(acc), accLen, pciHex);
      out->addSignal(
          static_cast<std::int32_t>(l0::ComponentKind::PCI_TOPOLOGY),
          pciHex,
          64u,
          "windows_setupapi_pci",
          false,
          false);
    }

    // EDID_PANEL（Session 0 跳过并记 issue，绝不阻断）。
    if (win_detail::isWindowsSession0()) {
      out->issues.append(
          "edid",
          OFSN_ERR_NOT_SUPPORTED,
          kIssueReasonUnsupported,
          kIssueSeverityWarning,
          "Windows Session 0 跳过 EDID 指纹辅助信号");
    } else {
      RawEdidPanelSummary panels[kMaxPalEdidPanels]{};
      std::size_t panelCount = 0u;
      win_detail::collectWindowsEdidPanels(panels, kMaxPalEdidPanels, &panelCount);
      if (panelCount > 0u) {
        char edidDesc[256]{};
        const int n = std::snprintf(
            edidDesc,
            sizeof(edidDesc),
            "%s|%s|%ux%u|%ux%u",
            panels[0].hasManufacturerId ? panels[0].manufacturerId : "",
            panels[0].hasProductCode ? panels[0].productCode : "",
            static_cast<unsigned>(panels[0].preferredWidthPixels),
            static_cast<unsigned>(panels[0].preferredHeightPixels),
            static_cast<unsigned>(panels[0].widthMillimeters),
            static_cast<unsigned>(panels[0].heightMillimeters));
        if (n > 0) {
          out->addSignal(
              static_cast<std::int32_t>(l0::ComponentKind::EDID_PANEL),
              edidDesc,
              static_cast<std::size_t>(n) < sizeof(edidDesc) ? static_cast<std::size_t>(n) : (sizeof(edidDesc) - 1u),
              "windows_reg_edid",
              false,
              false);
        }
      }
    }
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t collectPlatformRawIdentifiers(
    const RawIdentifierRequest& req,
    RawIdentifierCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceWindows;
  out->outcomeCount = 0u;
  out->itemCount = 0u;

#if defined(_WIN32)
  proto::SmbiosParsedInfo smbios{};
  bool smbiosLoaded = false;
  bool smbiosOk = false;
  auto ensureSmbios = [&]() noexcept -> bool {
    if (!smbiosLoaded) {
      smbiosLoaded = true;
      smbiosOk = win_detail::readWindowsSmbios(&smbios);
    }
    return smbiosOk;
  };

  for (std::size_t i = 0u; i < req.kindCount; ++i) {
    const std::int32_t kind = req.kinds[i];
    if (kind == 1 || kind == 2) {
      // ANDROID_ID / APPLE_IDFV 仅归属移动平台。
      out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
    } else if (kind == 3) {
      // OS_MACHINE_ID -> Windows MachineGuid。
      char guid[128]{};
      const bool ok = win_detail::readRegStringUtf8(
          HKEY_LOCAL_MACHINE,
          L"SOFTWARE\\Microsoft\\Cryptography",
          L"MachineGuid",
          guid,
          sizeof(guid));
      out->setOutcome(kind, OFSN_OK);
      out->addItem(kind, ok, guid, ok ? std::strlen(guid) : 0u, kIdSourceWindowsMachineGuid);
      ofsl::runtime::l0::secure_zero(guid, sizeof(guid));
    } else if (kind == 4) {
      // SYSTEM_SERIAL -> SMBIOS Type 1。
      const bool ok = ensureSmbios();
      out->setOutcome(kind, OFSN_OK);
      const bool hasVal = ok && smbios.systemSerial[0] != '\0';
      out->addItem(kind, hasVal, smbios.systemSerial, hasVal ? std::strlen(smbios.systemSerial) : 0u, kIdSourceSmbiosSystem);
    } else if (kind == 5) {
      // MAINBOARD_SERIAL -> SMBIOS Type 2（严禁回退 SYSTEM_SERIAL）。
      const bool ok = ensureSmbios();
      out->setOutcome(kind, OFSN_OK);
      const bool hasVal = ok && smbios.boardSerial[0] != '\0';
      out->addItem(kind, hasVal, smbios.boardSerial, hasVal ? std::strlen(smbios.boardSerial) : 0u, kIdSourceSmbiosBoard);
    } else if (kind == 6) {
      // DISK_SERIAL -> Windows PhysicalDrive StorageDeviceProperty。
      out->setOutcome(kind, OFSN_OK);
      for (unsigned dIdx = 0u; dIdx < 8u; ++dIdx) {
        char ser[128]{};
        if (readWindowsDiskSerial(dIdx, ser, sizeof(ser))) {
          out->addItem(kind, true, ser, std::strlen(ser), kIdSourceWindowsStorage);
        }
        ofsl::runtime::l0::secure_zero(ser, sizeof(ser));
      }
    } else if (kind == 7) {
      // NETWORK_MAC -> 当前适配器已分配 MAC。
      out->setOutcome(kind, OFSN_OK);
      ULONG bufLen = 32'768u;
      std::size_t allocLen = static_cast<std::size_t>(bufLen);
      auto* rawNet = new (std::nothrow) std::uint8_t[allocLen];
      if (rawNet != nullptr) {
        ULONG rc = GetAdaptersAddresses(
            AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST, nullptr,
            reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawNet), &bufLen);
        if (rc == ERROR_BUFFER_OVERFLOW && bufLen <= 1'048'576u) {
          ofsl::runtime::l0::secure_zero(rawNet, allocLen);
          delete[] rawNet;
          const std::size_t nextLen = static_cast<std::size_t>(bufLen);
          rawNet = new (std::nothrow) std::uint8_t[nextLen];
          if (rawNet != nullptr) {
            allocLen = nextLen;
            rc = GetAdaptersAddresses(
                AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST, nullptr,
                reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawNet), &bufLen);
          }
        }
        if (rawNet != nullptr && rc == NO_ERROR) {
          for (auto* cur = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(rawNet); cur != nullptr; cur = cur->Next) {
            if (cur->IfType == IF_TYPE_SOFTWARE_LOOPBACK || cur->PhysicalAddressLength != 6u) continue;
            char macStr[18]{};
            if (l0::formatNormalizedMac(cur->PhysicalAddress, macStr)) {
              out->addItem(kind, true, macStr, 17u, kIdSourceNetworkAssigned);
              ofsl::runtime::l0::secure_zero(macStr, sizeof(macStr));
            }
          }
        }
        if (rawNet != nullptr) {
          ofsl::runtime::l0::secure_zero(rawNet, allocLen);
          delete[] rawNet;
        }
      }
    } else {
      out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
    }
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::hardware::pal

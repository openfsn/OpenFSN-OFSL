// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1b-win-macos-pal
// macOS 扩展硬件采集 PAL：使用 sysctlbyname / getifaddrs / DYLD / P_TRACED，不依赖未链接的新外部框架，TPM EK 显式不支持。

#include "../hardware_extended_pal.hpp"
#include "../hardware_identity_l0.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#if defined(__APPLE__)
#include <ifaddrs.h>
#include <net/if.h>
#include <net/if_dl.h>
#include <sys/sysctl.h>
#include <sys/types.h>
#include <unistd.h>
#endif

namespace ofsl::hardware::pal {
namespace {

#if defined(__APPLE__)
bool readSysctlString(const char* name, char* out, std::size_t outCap) noexcept {
  out[0] = '\0';
  std::size_t sz = outCap;
  if (sysctlbyname(name, out, &sz, nullptr, 0u) != 0 || sz == 0u) {
    out[0] = '\0';
    return false;
  }
  out[sz < outCap ? sz : (outCap - 1u)] = '\0';
  return out[0] != '\0';
}

bool readSysctlInt32(const char* name, std::int32_t* outVal) noexcept {
  std::int32_t val = 0;
  std::size_t sz = sizeof(val);
  if (sysctlbyname(name, &val, &sz, nullptr, 0u) != 0) return false;
  *outVal = val;
  return true;
}

bool detectMacDebugger() noexcept {
  int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, static_cast<int>(getpid())};
  struct kinfo_proc info{};
  std::size_t sz = sizeof(info);
  if (sysctl(mib, 4u, &info, &sz, nullptr, 0u) != 0) return false;
  return (info.kp_proc.p_flag & P_TRACED) != 0;
}
#endif

const char* currentMacArch() noexcept {
#if defined(__aarch64__) || defined(__arm64__)
  return "ARM64";
#elif defined(__x86_64__)
  return "X64";
#else
  return "UNKNOWN";
#endif
}

}  // namespace

void registerAndroidIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}
void registerIosIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}

ofsn_status_t queryPlatformHardwareInventory(RawHardwareInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareInventory{};
  out->source = kHostSourceMacos;
  out->machine.hasManufacturer = copyTrimmedCStr(out->machine.manufacturer, "Apple");
  out->machine.hasHostArchitecture = copyTrimmedCStr(out->machine.hostArchitecture, currentMacArch());
  out->firmware.hasBootMode = copyTrimmedCStr(out->firmware.bootMode, "UEFI");

#if defined(__APPLE__)
  char model[128]{};
  if (readSysctlString("hw.model", model, sizeof(model))) {
    out->machine.hasModel = copyTrimmedCStr(out->machine.model, model);
    out->machine.hasProductName = copyTrimmedCStr(out->machine.productName, model);
    if (std::strstr(model, "MacBook") != nullptr) {
      out->machine.hasFormFactor = copyTrimmedCStr(out->machine.formFactor, "LAPTOP");
    } else {
      out->machine.hasFormFactor = copyTrimmedCStr(out->machine.formFactor, "DESKTOP");
    }
  }
  std::int32_t hvPresent = 0;
  if (readSysctlInt32("kern.hv_vmm_present", &hvPresent)) {
    out->machine.hasVirtualizationState = copyTrimmedCStr(
        out->machine.virtualizationState, hvPresent != 0 ? "VIRTUAL_MACHINE" : "PHYSICAL");
  }

  // 通过标准 POSIX getifaddrs 枚举网卡非敏感概要（严禁暴露 MAC）。
  struct ifaddrs* ifList = nullptr;
  if (getifaddrs(&ifList) == 0 && ifList != nullptr) {
    for (struct ifaddrs* cur = ifList; cur != nullptr && out->networkAdapterCount < kMaxPalNetAdapters; cur = cur->ifa_next) {
      if (cur->ifa_addr == nullptr || cur->ifa_addr->sa_family != AF_LINK) continue;
      if ((cur->ifa_flags & IFF_LOOPBACK) != 0u) continue;
      RawNetworkAdapterSummary& slot = out->networkAdapters[out->networkAdapterCount];
      slot.hasName = copyTrimmedCStr(slot.name, cur->ifa_name);
      slot.hasOperationalState = copyTrimmedCStr(
          slot.operationalState, (cur->ifa_flags & IFF_UP) != 0u ? "UP" : "DOWN");
      const bool isVirt = (cur->ifa_name != nullptr)
          && (std::strncmp(cur->ifa_name, "utun", 4u) == 0
              || std::strncmp(cur->ifa_name, "awdl", 4u) == 0
              || std::strncmp(cur->ifa_name, "bridge", 6u) == 0
              || std::strncmp(cur->ifa_name, "llw", 3u) == 0);
      slot.hasVirtualAdapter = true;
      slot.virtualAdapter = isVirt;
      ++out->networkAdapterCount;
    }
    freeifaddrs(ifList);
  }
#endif

  out->issues.append(
      "disks",
      OFSN_ERR_NOT_SUPPORTED,
      kIssueReasonUnsupported,
      kIssueSeverityWarning,
      "macOS 轻量化基线未链接 IOKit 框架，磁盘/GPU/显示详情按降级口径返回");
  return OFSN_OK;
}

ofsn_status_t queryPlatformHardwareDeepInventory(RawHardwareDeepInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareDeepInventory{};
  out->source = kHostSourceMacos;
  out->sessionHeadless = false;
  out->issues.append(
      "pcieDevices",
      OFSN_ERR_NOT_SUPPORTED,
      kIssueReasonUnsupported,
      kIssueSeverityWarning,
      "macOS 端受限深度 PCIe 与 EDID 拓扑当前按降级口径返回空集合");
  return OFSN_OK;
}

ofsn_status_t queryPlatformIntegritySignals(RawIntegritySignals* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawIntegritySignals{};
  out->source = kHostSourceMacos;

#if defined(__APPLE__)
  std::int32_t hvPresent = 0;
  if (readSysctlInt32("kern.hv_vmm_present", &hvPresent)) {
    const bool inVmm = (hvPresent != 0);
    out->hasHypervisorPresent = true;
    out->hypervisorPresent = inVmm;
    out->hasVirtualMachineDetected = true;
    out->virtualMachineDetected = inVmm;
    out->hasHostVirtualizationEnabled = true;
    out->hostVirtualizationEnabled = false;
    if (inVmm) {
      out->hasVirtualizationVendor = copyTrimmedCStr(out->virtualizationVendor, "AppleHV");
      out->addSuspiciousSignal("macos_hv_vmm_present");
    }
  }
  const bool traced = detectMacDebugger();
  out->hasDebuggerAttached = true;
  out->debuggerAttached = traced;
  if (traced) out->addSuspiciousSignal("p_traced_debugger");
#endif

  const char* dyldInsert = std::getenv("DYLD_INSERT_LIBRARIES");
  const bool preload = (dyldInsert != nullptr && dyldInsert[0] != '\0');
  out->hasPreloadInjectionDetected = true;
  out->preloadInjectionDetected = preload;
  if (preload) out->addSuspiciousSignal("dyld_insert_libraries");

  // SIP（csrutil）与固件级 Secure Boot 不可在不调用子进程/私有 API 下可靠读取，按契约保持 null 并记 issue。
  out->issues.append(
      "codeIntegrityEnforced",
      OFSN_ERR_NOT_SUPPORTED,
      kIssueReasonUnsupported,
      kIssueSeverityInfo,
      "macOS SIP 状态不通过子进程探测，按契约保持 null");
  return OFSN_OK;
}

ofsn_status_t collectPlatformFingerprintSignals(
    const RawFingerprintRequest& req,
    RawFingerprintCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceMacos;
  out->entryCount = 0u;
  out->tpmAvailable = false;
  out->tpmRateLimited = false;

  if (req.includeTpm) {
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "macOS 端不提供 TPM 2.0 EK 通道，显式标记不支持");
  }

#if defined(__APPLE__)
  char model[128]{};
  char brand[128]{};
  readSysctlString("hw.model", model, sizeof(model));
  readSysctlString("machdep.cpu.brand_string", brand, sizeof(brand));
  char cpuSig[300]{};
  const int n = std::snprintf(
      cpuSig, sizeof(cpuSig), "macos|%s|%s|%s",
      currentMacArch(),
      model[0] != '\0' ? model : "unknown",
      brand[0] != '\0' ? brand : "unknown");
  if (n > 0) {
    const std::size_t len = static_cast<std::size_t>(n) < sizeof(cpuSig) ? static_cast<std::size_t>(n) : (sizeof(cpuSig) - 1u);
    out->addSignal(static_cast<std::int32_t>(l0::ComponentKind::CPU_SIGNATURE), cpuSig, len, "macos_sysctl_cpu", false, false);
  }
  ofsl::runtime::l0::secure_zero(cpuSig, sizeof(cpuSig));

  // 采集非随机/非虚拟以太网 MAC 作为唯一候选信号（若为随机或扩展坞 MAC 则由 Layer 0 过滤）。
  struct ifaddrs* ifList = nullptr;
  if (getifaddrs(&ifList) == 0 && ifList != nullptr) {
    for (struct ifaddrs* cur = ifList; cur != nullptr; cur = cur->ifa_next) {
      if (cur->ifa_addr == nullptr || cur->ifa_addr->sa_family != AF_LINK) continue;
      if ((cur->ifa_flags & IFF_LOOPBACK) != 0u) continue;
      const auto* sdl = reinterpret_cast<const struct sockaddr_dl*>(cur->ifa_addr);
      if (sdl->sdl_alen != 6u) continue;
      const auto* mac = reinterpret_cast<const std::uint8_t*>(LLADDR(sdl));
      const char* ifName = cur->ifa_name != nullptr ? cur->ifa_name : "";
      const bool skipMac = l0::isRandomOrDockMac(mac, ifName, std::strlen(ifName));
      if (skipMac) continue;
      char macStr[18]{};
      if (l0::formatNormalizedMac(mac, macStr)) {
        out->addSignal(
            static_cast<std::int32_t>(l0::ComponentKind::PERMANENT_MAC),
            macStr,
            17u,
            "macos_link_mac",
            false,
            false);
        ofsl::runtime::l0::secure_zero(macStr, sizeof(macStr));
        break;
      }
    }
    freeifaddrs(ifList);
  }
#endif
  return OFSN_OK;
}

ofsn_status_t collectPlatformRawIdentifiers(
    const RawIdentifierRequest& req,
    RawIdentifierCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceMacos;
  out->outcomeCount = 0u;
  out->itemCount = 0u;

  for (std::size_t i = 0u; i < req.kindCount; ++i) {
    const std::int32_t kind = req.kinds[i];
    if (kind == 7) {
      // NETWORK_MAC：采集当前系统网络接口已分配 MAC。
#if defined(__APPLE__)
      struct ifaddrs* ifList = nullptr;
      if (getifaddrs(&ifList) == 0 && ifList != nullptr) {
        out->setOutcome(kind, OFSN_OK);
        for (struct ifaddrs* cur = ifList; cur != nullptr; cur = cur->ifa_next) {
          if (cur->ifa_addr == nullptr || cur->ifa_addr->sa_family != AF_LINK) continue;
          if ((cur->ifa_flags & IFF_LOOPBACK) != 0u) continue;
          const auto* sdl = reinterpret_cast<const struct sockaddr_dl*>(cur->ifa_addr);
          if (sdl->sdl_alen != 6u) continue;
          const auto* mac = reinterpret_cast<const std::uint8_t*>(LLADDR(sdl));
          char macStr[18]{};
          if (l0::formatNormalizedMac(mac, macStr)) {
            out->addItem(kind, true, macStr, 17u, kIdSourceNetworkAssigned);
            ofsl::runtime::l0::secure_zero(macStr, sizeof(macStr));
          }
        }
        freeifaddrs(ifList);
      } else {
        out->setOutcome(kind, OFSN_ERR_INTERNAL);
      }
#else
      out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
#endif
    } else {
      // macOS 未链接 IOKit 框架，SYSTEM_SERIAL/MAINBOARD_SERIAL/DISK_SERIAL/OS_MACHINE_ID 等显式报不支持，不回退他类。
      out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::hardware::pal

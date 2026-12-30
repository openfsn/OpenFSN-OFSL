// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1c-linux-mobile-pal
// iOS 扩展硬件采集 PAL：仅允许公开 sysctl hw.machine、调试/DYLD 信号与厂商域 IDFV 薄桥接，严禁读取硬件序列号/MAC，TPM EK 显式不支持。

#include "../hardware_extended_pal.hpp"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#if defined(__APPLE__)
#include <sys/sysctl.h>
#include <sys/types.h>
#include <unistd.h>
#endif

namespace ofsl::hardware::pal {
namespace {

std::atomic<MobileIdentifierBridgeFn> g_iosBridge{nullptr};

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

bool detectAppleDebugger() noexcept {
  int mib[4] = {CTL_KERN, KERN_PROC, KERN_PROC_PID, static_cast<int>(getpid())};
  struct kinfo_proc info{};
  std::size_t sz = sizeof(info);
  if (sysctl(mib, 4u, &info, &sz, nullptr, 0u) != 0) return false;
  return (info.kp_proc.p_flag & P_TRACED) != 0;
}
#endif

const char* currentIosArch() noexcept {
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

void registerIosIdentifierBridge(MobileIdentifierBridgeFn fn) noexcept {
  g_iosBridge.store(fn, std::memory_order_release);
}

ofsn_status_t queryPlatformHardwareInventory(RawHardwareInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareInventory{};
  out->source = kHostSourceIos;
  out->machine.hasManufacturer = copyTrimmedCStr(out->machine.manufacturer, "Apple");
  out->machine.hasHostArchitecture = copyTrimmedCStr(out->machine.hostArchitecture, currentIosArch());
  out->machine.hasFormFactor = copyTrimmedCStr(out->machine.formFactor, "PHONE");

#if defined(__APPLE__)
  char hwMachine[128]{};
  if (readSysctlString("hw.machine", hwMachine, sizeof(hwMachine))) {
    out->machine.hasModel = copyTrimmedCStr(out->machine.model, hwMachine);
    out->machine.hasProductName = copyTrimmedCStr(out->machine.productName, hwMachine);
    if (std::strncmp(hwMachine, "iPad", 4u) == 0) {
      out->machine.hasFormFactor = copyTrimmedCStr(out->machine.formFactor, "TABLET");
    }
  }
#endif
  out->issues.append(
      "firmware",
      OFSN_ERR_NOT_SUPPORTED,
      kIssueReasonUnsupported,
      kIssueSeverityWarning,
      "iOS 沙箱不支持底层固件、磁盘与 PCIe 详情采集");
  return OFSN_OK;
}

ofsn_status_t queryPlatformHardwareDeepInventory(RawHardwareDeepInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareDeepInventory{};
  out->source = kHostSourceIos;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t queryPlatformIntegritySignals(RawIntegritySignals* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawIntegritySignals{};
  out->source = kHostSourceIos;

#if defined(__APPLE__)
  const bool traced = detectAppleDebugger();
  out->hasDebuggerAttached = true;
  out->debuggerAttached = traced;
  if (traced) out->addSuspiciousSignal("p_traced_debugger");
#endif

  const char* dyldInsert = std::getenv("DYLD_INSERT_LIBRARIES");
  const bool preload = (dyldInsert != nullptr && dyldInsert[0] != '\0');
  out->hasPreloadInjectionDetected = true;
  out->preloadInjectionDetected = preload;
  if (preload) out->addSuspiciousSignal("dyld_insert_libraries");

  out->issues.append(
      "secureBootEnabled",
      OFSN_ERR_NOT_SUPPORTED,
      kIssueReasonUnsupported,
      kIssueSeverityInfo,
      "iOS 沙箱不暴露内核级完整性策略标志");
  return OFSN_OK;
}

ofsn_status_t collectPlatformFingerprintSignals(
    const RawFingerprintRequest& req,
    RawFingerprintCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceIos;
  out->entryCount = 0u;
  out->tpmAvailable = false;
  out->tpmRateLimited = false;

  if (req.includeTpm) {
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "iOS 端不提供 TPM 2.0 EK 原始命令通道");
  }

  // 仅通过受控薄桥接采集厂商域 IDFV，严禁读取任何硬件序列号或 MAC。
  const MobileIdentifierBridgeFn bridge = g_iosBridge.load(std::memory_order_acquire);
  bool gotIdfv = false;
  if (bridge != nullptr) {
    char idfvBuf[128]{};
    std::size_t idfvLen = 0u;
    if (bridge(kBridgeChannelIosIdfv, idfvBuf, sizeof(idfvBuf), &idfvLen) == OFSN_OK
        && idfvLen > 0u
        && idfvLen <= sizeof(idfvBuf)) {
      out->addSignal(6, idfvBuf, idfvLen, "ios_idfv", false, false);
      gotIdfv = true;
    }
    ofsl::runtime::l0::secure_zero(idfvBuf, sizeof(idfvBuf));
  }
  if (!gotIdfv) {
    out->issues.append(
        "appScopedId",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "iOS 宿主尚未注册 IDFV 薄桥接，已安全降级");
  }

  char hwMachine[128]{};
#if defined(__APPLE__)
  readSysctlString("hw.machine", hwMachine, sizeof(hwMachine));
#endif
  char modelSig[192]{};
  const int n = std::snprintf(
      modelSig,
      sizeof(modelSig),
      "ios|%s|%s",
      currentIosArch(),
      hwMachine[0] != '\0' ? hwMachine : "unknown");
  if (n > 0) {
    const std::size_t len = static_cast<std::size_t>(n) < sizeof(modelSig) ? static_cast<std::size_t>(n) : (sizeof(modelSig) - 1u);
    out->addSignal(8, modelSig, len, "ios_hw_machine", true, false);
  }
  ofsl::runtime::l0::secure_zero(modelSig, sizeof(modelSig));
  return OFSN_OK;
}

ofsn_status_t collectPlatformRawIdentifiers(
    const RawIdentifierRequest& req,
    RawIdentifierCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceIos;
  out->outcomeCount = 0u;
  out->itemCount = 0u;

  const MobileIdentifierBridgeFn bridge = g_iosBridge.load(std::memory_order_acquire);
  for (std::size_t i = 0u; i < req.kindCount; ++i) {
    const std::int32_t kind = req.kinds[i];
    if (kind == 2) {
      // APPLE_IDFV（UIDevice.identifierForVendor）。
      if (bridge == nullptr) {
        out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
        out->issues.append(
            "selector:APPLE_IDFV",
            OFSN_ERR_NOT_SUPPORTED,
            kIssueReasonUnsupported,
            kIssueSeverityWarning,
            "iOS 宿主尚未注册 APPLE_IDFV 薄桥接");
        continue;
      }
      char idfvBuf[128]{};
      std::size_t idfvLen = 0u;
      const ofsn_status_t st = bridge(kBridgeChannelIosIdfv, idfvBuf, sizeof(idfvBuf), &idfvLen);
      if (st == OFSN_OK && idfvLen <= sizeof(idfvBuf)) {
        out->setOutcome(kind, OFSN_OK);
        out->addItem(kind, idfvLen > 0u, idfvBuf, idfvLen, kIdSourceAppleUiDevice);
      } else {
        const ofsn_status_t errSt = (st == OFSN_OK) ? OFSN_ERR_INTERNAL : st;
        out->setOutcome(kind, errSt);
        out->issues.append(
            "selector:APPLE_IDFV",
            errSt,
            errSt == OFSN_ERR_PERMISSION_DENIED ? kIssueReasonPermissionRequired : kIssueReasonUnsupported,
            kIssueSeverityWarning,
            "APPLE_IDFV 桥接采集不可用");
      }
      ofsl::runtime::l0::secure_zero(idfvBuf, sizeof(idfvBuf));
    } else {
      // iOS 沙箱严禁读取原始硬件序列号、MAC、OS_MACHINE_ID 或 ANDROID_ID。
      out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::hardware::pal

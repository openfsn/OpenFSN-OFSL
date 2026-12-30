// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1c-linux-mobile-pal
// Android 扩展硬件采集 PAL：仅采集公开 Build 属性、调试/root 信号与薄 JNI 桥接（SSAID / 披露后反欺诈 MediaDrm），绝不读取 IMEI/硬件序列号/广告 ID。

#include "../hardware_extended_pal.hpp"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#if defined(__ANDROID__) || defined(__linux__)
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

#if defined(__ANDROID__)
#include <sys/system_properties.h>
#endif

namespace ofsl::hardware::pal {
namespace {

std::atomic<MobileIdentifierBridgeFn> g_androidBridge{nullptr};

#if defined(__ANDROID__)
bool readSystemProperty(const char* key, char* out, std::size_t outCap) noexcept {
  out[0] = '\0';
  if (key == nullptr || outCap == 0u) return false;
  char raw[PROP_VALUE_MAX + 1]{};
  const int len = __system_property_get(key, raw);
  if (len <= 0) return false;
  const std::size_t copyLen = static_cast<std::size_t>(len) < (outCap - 1u)
      ? static_cast<std::size_t>(len) : (outCap - 1u);
  std::memcpy(out, raw, copyLen);
  out[copyLen] = '\0';
  return copyLen > 0u;
}
#endif

#if defined(__ANDROID__) || defined(__linux__)
bool detectTracerPidNonZero() noexcept {
  const int fd = open("/proc/self/status", O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  char buf[2048]{};
  const ssize_t n = read(fd, buf, sizeof(buf) - 1u);
  close(fd);
  if (n <= 0) return false;
  buf[n] = '\0';
  const char* p = std::strstr(buf, "TracerPid:");
  if (p == nullptr) return false;
  p += 10;
  while (*p == ' ' || *p == '\t') ++p;
  return *p >= '1' && *p <= '9';
}

bool pathExists(const char* path) noexcept {
  struct stat st{};
  return stat(path, &st) == 0;
}
#endif

const char* currentAndroidArch() noexcept {
#if defined(__aarch64__)
  return "ARM64";
#elif defined(__arm__)
  return "ARM";
#elif defined(__x86_64__)
  return "X64";
#elif defined(__i386__)
  return "X86";
#else
  return "UNKNOWN";
#endif
}

}  // namespace

void registerAndroidIdentifierBridge(MobileIdentifierBridgeFn fn) noexcept {
  g_androidBridge.store(fn, std::memory_order_release);
}

void registerIosIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}

ofsn_status_t queryPlatformHardwareInventory(RawHardwareInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareInventory{};
  out->source = kHostSourceAndroid;
  out->machine.hasHostArchitecture = copyTrimmedCStr(out->machine.hostArchitecture, currentAndroidArch());
  out->machine.hasFormFactor = copyTrimmedCStr(out->machine.formFactor, "PHONE");

#if defined(__ANDROID__)
  char prop[128]{};
  if (readSystemProperty("ro.product.manufacturer", prop, sizeof(prop))) {
    out->machine.hasManufacturer = copyTrimmedCStr(out->machine.manufacturer, prop);
  }
  if (readSystemProperty("ro.product.model", prop, sizeof(prop))) {
    out->machine.hasModel = copyTrimmedCStr(out->machine.model, prop);
  }
  if (readSystemProperty("ro.product.device", prop, sizeof(prop))) {
    out->machine.hasProductName = copyTrimmedCStr(out->machine.productName, prop);
  }
#endif
  out->issues.append(
      "firmware",
      OFSN_ERR_NOT_SUPPORTED,
      kIssueReasonUnsupported,
      kIssueSeverityWarning,
      "Android 移动沙箱不支持底层固件、磁盘与 PCIe 详情采集");
  return OFSN_OK;
}

ofsn_status_t queryPlatformHardwareDeepInventory(RawHardwareDeepInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareDeepInventory{};
  out->source = kHostSourceAndroid;
  return OFSN_ERR_NOT_SUPPORTED;
}

ofsn_status_t queryPlatformIntegritySignals(RawIntegritySignals* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawIntegritySignals{};
  out->source = kHostSourceAndroid;

#if defined(__ANDROID__) || defined(__linux__)
  const bool traced = detectTracerPidNonZero();
  out->hasDebuggerAttached = true;
  out->debuggerAttached = traced;
  if (traced) out->addSuspiciousSignal("tracer_pid_nonzero");

  const char* ldPreload = std::getenv("LD_PRELOAD");
  const bool preload = (ldPreload != nullptr && ldPreload[0] != '\0');
  out->hasPreloadInjectionDetected = true;
  out->preloadInjectionDetected = preload;
  if (preload) out->addSuspiciousSignal("ld_preload_set");

  bool rooted = pathExists("/system/xbin/su")
      || pathExists("/system/bin/su")
      || pathExists("/sbin/su")
      || pathExists("/su/bin/su")
      || pathExists("/system/app/Superuser.apk");
#if defined(__ANDROID__)
  char buildTags[128]{};
  if (readSystemProperty("ro.build.tags", buildTags, sizeof(buildTags))) {
    if (std::strstr(buildTags, "test-keys") != nullptr) {
      rooted = true;
      out->addSuspiciousSignal("android_test_keys");
    }
  }
#endif
  out->hasRootOrJailbreakDetected = true;
  out->rootOrJailbreakDetected = rooted;
  if (rooted) out->addSuspiciousSignal("android_su_indicator");
#endif

  out->issues.append(
      "secureBootEnabled",
      OFSN_ERR_NOT_SUPPORTED,
      kIssueReasonUnsupported,
      kIssueSeverityInfo,
      "Android 沙箱无桌面级 Secure Boot / HVCI 固件观测接口");
  return OFSN_OK;
}

ofsn_status_t collectPlatformFingerprintSignals(
    const RawFingerprintRequest& req,
    RawFingerprintCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceAndroid;
  out->entryCount = 0u;
  out->tpmAvailable = false;
  out->tpmRateLimited = false;

  if (req.includeTpm) {
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "Android 端不提供 TPM 2.0 EK 原始命令通道");
  }

  // 仅通过受控薄 JNI 桥接采集应用+签名隔离的 SSAID（以及仅在显式隐私披露后的反欺诈 MediaDrm）。
  const MobileIdentifierBridgeFn bridge = g_androidBridge.load(std::memory_order_acquire);
  bool gotAppScoped = false;
  if (bridge != nullptr) {
    char idBuf[256]{};
    std::size_t idLen = 0u;
    if (bridge(kBridgeChannelAndroidSsaid, idBuf, sizeof(idBuf), &idLen) == OFSN_OK
        && idLen > 0u
        && idLen <= sizeof(idBuf)) {
      out->addSignal(6, idBuf, idLen, "android_ssaid", false, false);
      gotAppScoped = true;
    }
    ofsl::runtime::l0::secure_zero(idBuf, sizeof(idBuf));

    // 严格合规闸门：仅当调用方显式声明已完成隐私披露（allowAndroidMediaDrmAfterDisclosure == true）才查询 MediaDrm。
    if (req.allowAndroidMediaDrmAfterDisclosure) {
      idLen = 0u;
      if (bridge(kBridgeChannelAndroidMediaDrm, idBuf, sizeof(idBuf), &idLen) == OFSN_OK
          && idLen > 0u
          && idLen <= sizeof(idBuf)) {
        out->addSignal(6, idBuf, idLen, "android_mediadrm_antifraud", false, false);
        gotAppScoped = true;
      }
      ofsl::runtime::l0::secure_zero(idBuf, sizeof(idBuf));
    }
  }
  if (!gotAppScoped) {
    out->issues.append(
        "appScopedId",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "Android 宿主尚未注册 SSAID JNI 薄桥接，已安全降级");
  }

  // 公开设备型号与架构组合仅作为非唯一低权重辅助信号（绝不读取 IMEI/硬件序列号/广告 ID）。
  char cpuSig[192]{};
#if defined(__ANDROID__)
  char mfr[64]{};
  char model[64]{};
  readSystemProperty("ro.product.manufacturer", mfr, sizeof(mfr));
  readSystemProperty("ro.product.model", model, sizeof(model));
  const int n = std::snprintf(cpuSig, sizeof(cpuSig), "android|%s|%s|%s", currentAndroidArch(), mfr, model);
#else
  const int n = std::snprintf(cpuSig, sizeof(cpuSig), "android|%s", currentAndroidArch());
#endif
  if (n > 0) {
    const std::size_t len = static_cast<std::size_t>(n) < sizeof(cpuSig) ? static_cast<std::size_t>(n) : (sizeof(cpuSig) - 1u);
    out->addSignal(8, cpuSig, len, "android_build_arch", true, false);
  }
  ofsl::runtime::l0::secure_zero(cpuSig, sizeof(cpuSig));
  return OFSN_OK;
}

ofsn_status_t collectPlatformRawIdentifiers(
    const RawIdentifierRequest& req,
    RawIdentifierCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceAndroid;
  out->outcomeCount = 0u;
  out->itemCount = 0u;

  const MobileIdentifierBridgeFn bridge = g_androidBridge.load(std::memory_order_acquire);
  for (std::size_t i = 0u; i < req.kindCount; ++i) {
    const std::int32_t kind = req.kinds[i];
    if (kind == 1) {
      // ANDROID_ID（Settings.Secure.ANDROID_ID SSAID，应用+签名隔离）。
      if (bridge == nullptr) {
        out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
        out->issues.append(
            "selector:ANDROID_ID",
            OFSN_ERR_NOT_SUPPORTED,
            kIssueReasonUnsupported,
            kIssueSeverityWarning,
            "Android 宿主尚未注册 ANDROID_ID 薄桥接");
        continue;
      }
      char idBuf[256]{};
      std::size_t idLen = 0u;
      const ofsn_status_t st = bridge(kBridgeChannelAndroidSsaid, idBuf, sizeof(idBuf), &idLen);
      if (st == OFSN_OK && idLen <= sizeof(idBuf)) {
        out->setOutcome(kind, OFSN_OK);
        out->addItem(kind, idLen > 0u, idBuf, idLen, kIdSourceAndroidSettings);
      } else {
        const ofsn_status_t errSt = (st == OFSN_OK) ? OFSN_ERR_INTERNAL : st;
        out->setOutcome(kind, errSt);
        out->issues.append(
            "selector:ANDROID_ID",
            errSt,
            errSt == OFSN_ERR_PERMISSION_DENIED ? kIssueReasonPermissionRequired : kIssueReasonUnsupported,
            kIssueSeverityWarning,
            "ANDROID_ID 桥接采集不可用");
      }
      ofsl::runtime::l0::secure_zero(idBuf, sizeof(idBuf));
    } else {
      // Android 沙箱严禁读取原始硬件序列号、永久 MAC、OS_MACHINE_ID 或 APPLE_IDFV。
      out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::hardware::pal

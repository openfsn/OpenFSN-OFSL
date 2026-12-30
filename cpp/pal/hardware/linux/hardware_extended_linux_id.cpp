// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1c-linux-mobile-pal
// Linux 脱敏指纹原始信号与受控标识符 PAL：方案 A 直连 /dev/tpmrm0、ETHTOOL_GPERMADDR、sysfs/udev 磁盘序列号与 /etc/machine-id 降级。

#include "../hardware_extended_pal.hpp"
#include "../hardware_identity_l0.hpp"
#include "../hardware_smbios_edid_tpm.hpp"
#include "../../../runtime/ofsn_internal_sha256.hpp"
#include "../../../runtime/ofsn_l0_security.hpp"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>

#if defined(__linux__)
#include <dirent.h>
#include <fcntl.h>
#include <linux/ethtool.h>
#include <linux/sockios.h>
#include <net/if.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

namespace ofsl::hardware::pal {

namespace linux_detail {
#if defined(__linux__)
struct LinuxVirtProbe final {
  bool hypervisorPresent = false;
  bool virtualMachineDetected = false;
  bool hostVirtualizationEnabled = false;
  bool hasVendor = false;
  char vendor[64]{};
  char cpuSignature[96]{};
};
bool readSmallFileTrimmed(const char* path, char* outBuf, std::size_t outCap, int* outErrno = nullptr) noexcept;
bool readLinuxDmiOrSmbios(proto::SmbiosParsedInfo* out, bool* outSerialPermissionDenied = nullptr) noexcept;
void inspectLinuxCpuidAndVirtualization(const proto::SmbiosParsedInfo& smbios, LinuxVirtProbe* out) noexcept;
void collectLinuxPcieDevices(RawPcieDeviceSummary* outDevs, std::size_t maxDevs, std::size_t* outCount) noexcept;
void collectLinuxEdidPanels(RawEdidPanelSummary* panels, std::size_t maxPanels, std::size_t* outCount) noexcept;
#endif
}  // namespace linux_detail

namespace {

#if defined(__linux__)

std::mutex& linuxTpmMutex() noexcept {
  static std::mutex m;
  return m;
}

bool writeAllFd(int fd, const std::uint8_t* data, std::size_t len) noexcept {
  std::size_t written = 0u;
  while (written < len) {
    const ssize_t n = write(fd, data + written, len - written);
    if (n < 0) {
      if (errno == EINTR) continue;
      return false;
    }
    if (n == 0) return false;
    written += static_cast<std::size_t>(n);
  }
  return true;
}

bool readTpmResponseFrame(int fd, std::uint8_t* outBuf, std::size_t outCap, std::size_t* outLen) noexcept {
  *outLen = 0u;
  std::size_t total = 0u;
  std::size_t expected = 10u;
  while (total < expected && total < outCap) {
    const ssize_t n = read(fd, outBuf + total, outCap - total);
    if (n < 0) {
      if (errno == EINTR) continue;
      return false;
    }
    if (n == 0) break;
    total += static_cast<std::size_t>(n);
    if (total >= 10u) {
      const std::uint32_t respSize = (static_cast<std::uint32_t>(outBuf[2]) << 24u)
          | (static_cast<std::uint32_t>(outBuf[3]) << 16u)
          | (static_cast<std::uint32_t>(outBuf[4]) << 8u)
          | static_cast<std::uint32_t>(outBuf[5]);
      if (respSize < 10u || respSize > outCap) return false;
      expected = static_cast<std::size_t>(respSize);
    }
  }
  if (total < 10u || total < expected) return false;
  *outLen = expected;
  return true;
}

bool submitLinuxTpmEkRead(int fd, std::uint32_t handle, char outHex65[65]) noexcept {
  std::uint8_t cmd[14]{};
  const std::size_t cmdLen = proto::buildTpm2ReadPublicCommand(handle, cmd);
  if (cmdLen == 0u || !writeAllFd(fd, cmd, cmdLen)) {
    ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));
    return false;
  }
  ofsl::runtime::l0::secure_zero(cmd, sizeof(cmd));

  std::uint8_t resp[2048]{};
  std::size_t respLen = 0u;
  bool ok = false;
  if (readTpmResponseFrame(fd, resp, sizeof(resp), &respLen)) {
    std::uint32_t tpmRc = 0u;
    ok = (proto::parseTpm2ReadPublicResponseAndHashEk(resp, respLen, outHex65, &tpmRc) == OFSN_OK);
  }
  ofsl::runtime::l0::secure_zero(resp, sizeof(resp));
  return ok;
}

void collectLinuxTpmEk(const RawFingerprintRequest& req, RawFingerprintCollection* out) noexcept {
  std::lock_guard<std::mutex> lock(linuxTpmMutex());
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

  const int fd = open("/dev/tpmrm0", O_RDWR | O_CLOEXEC);
  if (fd < 0) {
    const int err = errno;
    if (err == EACCES || err == EPERM) {
      out->issues.append(
          "tpm",
          OFSN_ERR_PERMISSION_DENIED,
          kIssueReasonPermissionRequired,
          kIssueSeverityWarning,
          "/dev/tpmrm0 非特权访问受限（0660 root:tss 基线），已正常降级");
    } else {
      out->issues.append(
          "tpm",
          OFSN_ERR_NOT_SUPPORTED,
          kIssueReasonUnsupported,
          kIssueSeverityWarning,
          "当前 Linux 环境未挂载 /dev/tpmrm0 设备，已正常降级");
    }
    return;
  }

  char ekHex[65]{};
  bool gotEk = submitLinuxTpmEkRead(fd, proto::kTpmEkRsaHandle, ekHex);
  if (!gotEk) {
    gotEk = submitLinuxTpmEkRead(fd, proto::kTpmEkEccHandle, ekHex);
  }
  close(fd);

  if (gotEk) {
    out->tpmAvailable = true;
    out->addSignal(
        static_cast<std::int32_t>(l0::ComponentKind::TPM_EK_DIGEST),
        ekHex,
        64u,
        "linux_tpmrm0_ek",
        false,
        false);
  } else {
    out->issues.append(
        "tpm",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "/dev/tpmrm0 未返回有效 EK 公钥，已降级");
  }
  ofsl::runtime::l0::secure_zero(ekHex, sizeof(ekHex));
}

bool parseMacText(const char* text, std::uint8_t outMac[6]) noexcept {
  if (text == nullptr || std::strlen(text) < 17u) return false;
  auto hexVal = [](char c) noexcept -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  for (std::size_t i = 0u; i < 6u; ++i) {
    const int hi = hexVal(text[i * 3u]);
    const int lo = hexVal(text[i * 3u + 1u]);
    if (hi < 0 || lo < 0) return false;
    if (i < 5u && text[i * 3u + 2u] != ':' && text[i * 3u + 2u] != '-') return false;
    outMac[i] = static_cast<std::uint8_t>((hi << 4) | lo);
  }
  return true;
}

bool queryLinuxPermanentMac(const char* ifName, std::uint8_t outMac[6]) noexcept {
  const int sock = socket(AF_INET, SOCK_DGRAM | SOCK_CLOEXEC, 0);
  if (sock < 0) return false;
  struct ifreq ifr{};
  const std::size_t ifLen = std::strlen(ifName);
  if (ifLen == 0u || ifLen >= sizeof(ifr.ifr_name)) {
    close(sock);
    return false;
  }
  std::memcpy(ifr.ifr_name, ifName, ifLen + 1u);
  alignas(struct ethtool_perm_addr) std::uint8_t rawPerm[sizeof(struct ethtool_perm_addr) + 32u]{};
  auto* perm = reinterpret_cast<struct ethtool_perm_addr*>(rawPerm);
  perm->cmd = ETHTOOL_GPERMADDR;
  perm->size = 32u;
  ifr.ifr_data = reinterpret_cast<char*>(perm);
  const int rc = ioctl(sock, SIOCETHTOOL, &ifr);
  close(sock);
  if (rc == 0 && perm->size == 6u) {
    std::memcpy(outMac, perm->data, 6u);
    ofsl::runtime::l0::secure_zero(rawPerm, sizeof(rawPerm));
    return true;
  }
  ofsl::runtime::l0::secure_zero(rawPerm, sizeof(rawPerm));
  return false;
}

bool readLinuxUdevDiskSerial(const char* devName, char* outSerial, std::size_t outCap) noexcept {
  char devPath[512]{};
  char majMin[64]{};
  std::snprintf(devPath, sizeof(devPath), "/sys/block/%s/dev", devName);
  if (!linux_detail::readSmallFileTrimmed(devPath, majMin, sizeof(majMin))) return false;

  char udevPath[256]{};
  std::snprintf(udevPath, sizeof(udevPath), "/run/udev/data/b%s", majMin);
  const int fd = open(udevPath, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  char buf[4096]{};
  const ssize_t n = read(fd, buf, sizeof(buf) - 1u);
  close(fd);
  if (n <= 0) return false;
  buf[n] = '\0';

  const char* key = std::strstr(buf, "E:ID_SERIAL_SHORT=");
  if (key == nullptr) {
    ofsl::runtime::l0::secure_zero(buf, sizeof(buf));
    return false;
  }
  key += 18;
  const char* end = std::strchr(key, '\n');
  const std::size_t len = end != nullptr ? static_cast<std::size_t>(end - key) : std::strlen(key);
  const std::size_t cp = len < (outCap - 1u) ? len : (outCap - 1u);
  std::memcpy(outSerial, key, cp);
  outSerial[cp] = '\0';
  ofsl::runtime::l0::secure_zero(buf, sizeof(buf));
  return cp > 0u;
}

bool isVirtualBlock(const char* name) noexcept {
  return std::strncmp(name, "loop", 4u) == 0
      || std::strncmp(name, "ram", 3u) == 0
      || std::strncmp(name, "dm-", 3u) == 0
      || std::strncmp(name, "sr", 2u) == 0
      || std::strncmp(name, "zram", 4u) == 0;
}

void hashBytesHex(const std::uint8_t* data, std::size_t len, char outHex65[65]) noexcept {
  ofsl::runtime::InternalSha256 sha;
  sha.update(data, len);
  sha.finalHex(outHex65);
}

// 从 /dev/disk/by-id 提取非分区磁盘序列号作为 sysfs/udev 不可读时的回退来源。
bool readLinuxDiskByIdSerial(char* outSerial, std::size_t outCap) noexcept {
  outSerial[0] = '\0';
  DIR* dir = opendir("/dev/disk/by-id");
  if (dir == nullptr) return false;
  bool found = false;
  struct dirent* ent = nullptr;
  while ((ent = readdir(dir)) != nullptr) {
    const char* name = ent->d_name;
    if (name[0] == '.' || std::strstr(name, "-part") != nullptr) continue;
    if (std::strncmp(name, "ata-", 4u) != 0
        && std::strncmp(name, "nvme-", 5u) != 0
        && std::strncmp(name, "scsi-", 5u) != 0) {
      continue;
    }
    const char* underscore = std::strrchr(name, '_');
    if (underscore == nullptr || underscore[1] == '\0') continue;
    const char* candidate = underscore + 1;
    const std::size_t len = std::strlen(candidate);
    if (len >= 4u && !l0::isOemPlaceholder(candidate, len)) {
      const std::size_t cp = len < (outCap - 1u) ? len : (outCap - 1u);
      std::memcpy(outSerial, candidate, cp);
      outSerial[cp] = '\0';
      found = true;
      break;
    }
  }
  closedir(dir);
  return found;
}

#endif  // defined(__linux__)

}  // namespace

ofsn_status_t collectPlatformFingerprintSignals(
    const RawFingerprintRequest& req,
    RawFingerprintCollection* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->source = kHostSourceLinux;
  out->entryCount = 0u;
  out->tpmAvailable = false;
  out->tpmRateLimited = false;

#if defined(__linux__)
  if (req.includeTpm) {
    collectLinuxTpmEk(req, out);
  }

  proto::SmbiosParsedInfo smbios{};
  bool dmiDenied = false;
  const bool hasDmi = linux_detail::readLinuxDmiOrSmbios(&smbios, &dmiDenied);
  bool hasDmiSerial = false;
  if (hasDmi) {
    if (smbios.systemSerial[0] != '\0') {
      out->addSignal(
          static_cast<std::int32_t>(l0::ComponentKind::SYSTEM_SERIAL),
          smbios.systemSerial,
          std::strlen(smbios.systemSerial),
          "linux_dmi_system",
          false,
          false);
      hasDmiSerial = true;
    }
    if (smbios.boardSerial[0] != '\0') {
      out->addSignal(
          static_cast<std::int32_t>(l0::ComponentKind::MAINBOARD_SERIAL),
          smbios.boardSerial,
          std::strlen(smbios.boardSerial),
          "linux_dmi_board",
          false,
          false);
      hasDmiSerial = true;
    }
  }
  // 独立判定 dmiDenied：非 root 可读 sys_vendor 但 product_serial/board_serial 返回 EACCES 时仍须准确报告降级。
  if (dmiDenied && !hasDmiSerial) {
    out->issues.append(
        "smbios",
        OFSN_ERR_PERMISSION_DENIED,
        kIssueReasonPermissionRequired,
        kIssueSeverityWarning,
        "非 root 权限无法读取 DMI 序列号，已按无特权基线降级");
  } else if (!hasDmi && !dmiDenied) {
    out->issues.append(
        "smbios",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "当前 Linux 环境缺少 DMI/SMBIOS 表，已正常降级");
  }

  // 磁盘序列号：sysfs -> /run/udev/data/b* -> /dev/disk/by-id 回退。
  bool addedDiskSerial = false;
  DIR* blkDir = opendir("/sys/block");
  if (blkDir != nullptr) {
    struct dirent* ent = nullptr;
    while ((ent = readdir(blkDir)) != nullptr) {
      if (ent->d_name[0] == '.' || isVirtualBlock(ent->d_name)) continue;
      char serPath[512]{};
      char ser[128]{};
      std::snprintf(serPath, sizeof(serPath), "/sys/block/%s/device/serial", ent->d_name);
      bool gotSer = linux_detail::readSmallFileTrimmed(serPath, ser, sizeof(ser));
      if (!gotSer) {
        gotSer = readLinuxUdevDiskSerial(ent->d_name, ser, sizeof(ser));
      }
      if (gotSer && !l0::isOemPlaceholder(ser, std::strlen(ser))) {
        out->addSignal(
            static_cast<std::int32_t>(l0::ComponentKind::DISK_SERIAL),
            ser,
            std::strlen(ser),
            "linux_sysfs_disk",
            false,
            false);
        addedDiskSerial = true;
        ofsl::runtime::l0::secure_zero(ser, sizeof(ser));
        break;
      }
      ofsl::runtime::l0::secure_zero(ser, sizeof(ser));
    }
    closedir(blkDir);
  }
  if (!addedDiskSerial) {
    char byIdSer[128]{};
    if (readLinuxDiskByIdSerial(byIdSer, sizeof(byIdSer))) {
      out->addSignal(
          static_cast<std::int32_t>(l0::ComponentKind::DISK_SERIAL),
          byIdSer,
          std::strlen(byIdSer),
          "linux_disk_by_id",
          false,
          false);
    }
    ofsl::runtime::l0::secure_zero(byIdSer, sizeof(byIdSer));
  }

  // 永久 MAC：优先 ETHTOOL_GPERMADDR，回退 /sys/class/net/<if>/address 并过滤随机/USB/虚拟网卡。
  DIR* netDir = opendir("/sys/class/net");
  if (netDir != nullptr) {
    struct dirent* ent = nullptr;
    while ((ent = readdir(netDir)) != nullptr) {
      if (ent->d_name[0] == '.' || std::strcmp(ent->d_name, "lo") == 0) continue;
      std::uint8_t mac6[6]{};
      bool fromEthtool = queryLinuxPermanentMac(ent->d_name, mac6);
      bool hasMac = fromEthtool;
      if (!hasMac) {
        char addrPath[512]{};
        char addrText[64]{};
        std::snprintf(addrPath, sizeof(addrPath), "/sys/class/net/%s/address", ent->d_name);
        if (linux_detail::readSmallFileTrimmed(addrPath, addrText, sizeof(addrText))) {
          hasMac = parseMacText(addrText, mac6);
        }
        ofsl::runtime::l0::secure_zero(addrText, sizeof(addrText));
      }
      if (!hasMac) continue;
      char devLink[256]{};
      char sysPath[512]{};
      std::snprintf(sysPath, sizeof(sysPath), "/sys/class/net/%s", ent->d_name);
      const ssize_t ln = readlink(sysPath, devLink, sizeof(devLink) - 1u);
      if (ln > 0) devLink[ln] = '\0';
      const bool skipMac = l0::isRandomOrDockMac(mac6, devLink, std::strlen(devLink))
          || (std::strstr(devLink, "/virtual/") != nullptr)
          || (std::strstr(devLink, "/usb") != nullptr);
      if (skipMac) {
        ofsl::runtime::l0::secure_zero(mac6, sizeof(mac6));
        continue;
      }
      char macStr[18]{};
      if (l0::formatNormalizedMac(mac6, macStr)) {
        out->addSignal(
            static_cast<std::int32_t>(l0::ComponentKind::PERMANENT_MAC),
            macStr,
            17u,
            fromEthtool ? "linux_ethtool_perm_mac" : "linux_sysfs_mac",
            !fromEthtool,
            false);
        ofsl::runtime::l0::secure_zero(macStr, sizeof(macStr));
        ofsl::runtime::l0::secure_zero(mac6, sizeof(mac6));
        break;
      }
      ofsl::runtime::l0::secure_zero(mac6, sizeof(mac6));
    }
    closedir(netDir);
  }

  // /etc/machine-id 降级基线信号（无特权无可用 DMI 序列号/TPM 时纳入低权重 OS_MACHINE_ID）。
  char machineId[128]{};
  if (linux_detail::readSmallFileTrimmed("/etc/machine-id", machineId, sizeof(machineId))) {
    const bool degradedFallback = (!out->tpmAvailable && !hasDmiSerial);
    out->addSignal(
        static_cast<std::int32_t>(l0::ComponentKind::OS_MACHINE_ID),
        machineId,
        std::strlen(machineId),
        "linux_etc_machine_id",
        degradedFallback,
        false);
    if (degradedFallback) {
      out->issues.append(
          "osMachineId",
          OFSN_OK,
          kIssueReasonPartial,
          kIssueSeverityInfo,
          "无 DMI/TPM 环境下已纳入 /etc/machine-id 低权重降级信号");
    }
  }
  ofsl::runtime::l0::secure_zero(machineId, sizeof(machineId));

  // CPU_SIGNATURE。
  linux_detail::LinuxVirtProbe virt{};
  linux_detail::inspectLinuxCpuidAndVirtualization(smbios, &virt);
  if (virt.cpuSignature[0] != '\0') {
    out->addSignal(
        static_cast<std::int32_t>(l0::ComponentKind::CPU_SIGNATURE),
        virt.cpuSignature,
        std::strlen(virt.cpuSignature),
        "linux_cpuid",
        false,
        false);
  }

  if (req.includeDeepSignals) {
    RawPcieDeviceSummary pcieDevs[kMaxPalPcieDevices]{};
    std::size_t pcieCount = 0u;
    linux_detail::collectLinuxPcieDevices(pcieDevs, kMaxPalPcieDevices, &pcieCount);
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
      hashBytesHex(reinterpret_cast<const std::uint8_t*>(acc), accLen, pciHex);
      out->addSignal(
          static_cast<std::int32_t>(l0::ComponentKind::PCI_TOPOLOGY),
          pciHex,
          64u,
          "linux_sysfs_pci",
          false,
          false);
    }

    RawEdidPanelSummary panels[kMaxPalEdidPanels]{};
    std::size_t panelCount = 0u;
    linux_detail::collectLinuxEdidPanels(panels, kMaxPalEdidPanels, &panelCount);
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
            "linux_drm_edid",
            false,
            false);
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
  out->source = kHostSourceLinux;
  out->outcomeCount = 0u;
  out->itemCount = 0u;

#if defined(__linux__)
  for (std::size_t i = 0u; i < req.kindCount; ++i) {
    const std::int32_t kind = req.kinds[i];
    if (kind == 1 || kind == 2) {
      out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
    } else if (kind == 3) {
      // OS_MACHINE_ID -> /etc/machine-id。
      char mid[128]{};
      int err = 0;
      const bool ok = linux_detail::readSmallFileTrimmed("/etc/machine-id", mid, sizeof(mid), &err);
      if (ok) {
        out->setOutcome(kind, OFSN_OK);
        out->addItem(kind, true, mid, std::strlen(mid), kIdSourceLinuxMachineId);
      } else if (err == EACCES || err == EPERM) {
        out->setOutcome(kind, OFSN_ERR_PERMISSION_DENIED);
      } else {
        out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
      }
      ofsl::runtime::l0::secure_zero(mid, sizeof(mid));
    } else if (kind == 4) {
      // SYSTEM_SERIAL -> /sys/class/dmi/id/product_serial。
      char ser[128]{};
      int err = 0;
      const bool ok = linux_detail::readSmallFileTrimmed("/sys/class/dmi/id/product_serial", ser, sizeof(ser), &err);
      if (ok) {
        out->setOutcome(kind, OFSN_OK);
        out->addItem(kind, true, ser, std::strlen(ser), kIdSourceLinuxDmiSystem);
      } else if (err == EACCES || err == EPERM) {
        out->setOutcome(kind, OFSN_ERR_PERMISSION_DENIED);
      } else {
        out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
      }
      ofsl::runtime::l0::secure_zero(ser, sizeof(ser));
    } else if (kind == 5) {
      // MAINBOARD_SERIAL -> /sys/class/dmi/id/board_serial（严禁回退 SYSTEM_SERIAL）。
      char ser[128]{};
      int err = 0;
      const bool ok = linux_detail::readSmallFileTrimmed("/sys/class/dmi/id/board_serial", ser, sizeof(ser), &err);
      if (ok) {
        out->setOutcome(kind, OFSN_OK);
        out->addItem(kind, true, ser, std::strlen(ser), kIdSourceLinuxDmiBoard);
      } else if (err == EACCES || err == EPERM) {
        out->setOutcome(kind, OFSN_ERR_PERMISSION_DENIED);
      } else {
        out->setOutcome(kind, OFSN_ERR_NOT_SUPPORTED);
      }
      ofsl::runtime::l0::secure_zero(ser, sizeof(ser));
    } else if (kind == 6) {
      // DISK_SERIAL -> sysfs / udev / /dev/disk/by-id。
      out->setOutcome(kind, OFSN_OK);
      std::size_t addedDisk = 0u;
      DIR* blkDir = opendir("/sys/block");
      if (blkDir != nullptr) {
        struct dirent* ent = nullptr;
        while ((ent = readdir(blkDir)) != nullptr) {
          if (ent->d_name[0] == '.' || isVirtualBlock(ent->d_name)) continue;
          char serPath[512]{};
          char ser[128]{};
          std::snprintf(serPath, sizeof(serPath), "/sys/block/%s/device/serial", ent->d_name);
          bool got = linux_detail::readSmallFileTrimmed(serPath, ser, sizeof(ser));
          if (!got) got = readLinuxUdevDiskSerial(ent->d_name, ser, sizeof(ser));
          if (got) {
            out->addItem(kind, true, ser, std::strlen(ser), kIdSourceLinuxSysfsDisk);
            ++addedDisk;
          }
          ofsl::runtime::l0::secure_zero(ser, sizeof(ser));
        }
        closedir(blkDir);
      }
      if (addedDisk == 0u) {
        char byIdSer[128]{};
        if (readLinuxDiskByIdSerial(byIdSer, sizeof(byIdSer))) {
          out->addItem(kind, true, byIdSer, std::strlen(byIdSer), kIdSourceLinuxSysfsDisk);
        }
        ofsl::runtime::l0::secure_zero(byIdSer, sizeof(byIdSer));
      }
    } else if (kind == 7) {
      // NETWORK_MAC -> 当前系统网卡已分配 MAC。
      out->setOutcome(kind, OFSN_OK);
      DIR* netDir = opendir("/sys/class/net");
      if (netDir != nullptr) {
        struct dirent* ent = nullptr;
        while ((ent = readdir(netDir)) != nullptr) {
          if (ent->d_name[0] == '.' || std::strcmp(ent->d_name, "lo") == 0) continue;
          char addrPath[512]{};
          char addrText[64]{};
          std::snprintf(addrPath, sizeof(addrPath), "/sys/class/net/%s/address", ent->d_name);
          std::uint8_t mac6[6]{};
          if (linux_detail::readSmallFileTrimmed(addrPath, addrText, sizeof(addrText))
              && parseMacText(addrText, mac6)) {
            char macStr[18]{};
            if (l0::formatNormalizedMac(mac6, macStr)) {
              out->addItem(kind, true, macStr, 17u, kIdSourceNetworkAssigned);
              ofsl::runtime::l0::secure_zero(macStr, sizeof(macStr));
            }
          }
          ofsl::runtime::l0::secure_zero(addrText, sizeof(addrText));
          ofsl::runtime::l0::secure_zero(mac6, sizeof(mac6));
        }
        closedir(netDir);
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

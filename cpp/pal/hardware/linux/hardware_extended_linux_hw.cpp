// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1c-linux-mobile-pal
// Linux 扩展硬件画像与完整性信号 PAL：DMI / SMBIOS、CPUID 与 WSL2/VM 交叉核验、防 Hook、sysfs 磁盘/网卡/PCIe/DRM-EDID。

#include "../hardware_extended_pal.hpp"
#include "../hardware_identity_l0.hpp"
#include "../hardware_smbios_edid_tpm.hpp"
#include "../../../runtime/ofsn_l0_security.hpp"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>

#if defined(__linux__)
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#if defined(__x86_64__) || defined(__i386__)
#include <cpuid.h>
#endif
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

bool readSmallFileTrimmed(
    const char* path,
    char* outBuf,
    std::size_t outCap,
    int* outErrno = nullptr) noexcept {
  if (outErrno != nullptr) *outErrno = 0;
  if (outBuf == nullptr || outCap == 0u) return false;
  outBuf[0] = '\0';
  const int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) {
    if (outErrno != nullptr) *outErrno = errno;
    return false;
  }
  const ssize_t n = read(fd, outBuf, outCap - 1u);
  const int readErr = errno;
  close(fd);
  if (n <= 0) {
    if (outErrno != nullptr) *outErrno = n < 0 ? readErr : 0;
    outBuf[0] = '\0';
    return false;
  }
  std::size_t len = static_cast<std::size_t>(n);
  while (len > 0u && static_cast<unsigned char>(outBuf[len - 1u]) <= 0x20u) --len;
  std::size_t start = 0u;
  while (start < len && static_cast<unsigned char>(outBuf[start]) <= 0x20u) ++start;
  const std::size_t finalLen = len - start;
  if (start > 0u && finalLen > 0u) {
    std::memmove(outBuf, outBuf + start, finalLen);
  }
  outBuf[finalLen] = '\0';
  return finalLen > 0u;
}

bool readBinaryFile(
    const char* path,
    std::uint8_t* outBuf,
    std::size_t outCap,
    std::size_t* outLen,
    int* outErrno = nullptr) noexcept {
  *outLen = 0u;
  if (outErrno != nullptr) *outErrno = 0;
  const int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) {
    if (outErrno != nullptr) *outErrno = errno;
    return false;
  }
  std::size_t total = 0u;
  while (total < outCap) {
    const ssize_t n = read(fd, outBuf + total, outCap - total);
    if (n < 0) {
      if (errno == EINTR) continue;
      if (outErrno != nullptr) *outErrno = errno;
      close(fd);
      return false;
    }
    if (n == 0) break;
    total += static_cast<std::size_t>(n);
  }
  close(fd);
  *outLen = total;
  return total > 0u;
}

bool readLinuxDmiOrSmbios(
    proto::SmbiosParsedInfo* out,
    bool* outSerialPermissionDenied = nullptr) noexcept {
  if (outSerialPermissionDenied != nullptr) *outSerialPermissionDenied = false;
  if (out == nullptr) return false;
  bool any = false;
  any |= readSmallFileTrimmed("/sys/class/dmi/id/bios_vendor", out->biosVendor, sizeof(out->biosVendor));
  any |= readSmallFileTrimmed("/sys/class/dmi/id/bios_version", out->biosVersion, sizeof(out->biosVersion));
  any |= readSmallFileTrimmed("/sys/class/dmi/id/bios_date", out->biosReleaseDate, sizeof(out->biosReleaseDate));
  any |= readSmallFileTrimmed("/sys/class/dmi/id/sys_vendor", out->systemManufacturer, sizeof(out->systemManufacturer));
  any |= readSmallFileTrimmed("/sys/class/dmi/id/product_name", out->systemProduct, sizeof(out->systemProduct));
  any |= readSmallFileTrimmed("/sys/class/dmi/id/board_vendor", out->boardManufacturer, sizeof(out->boardManufacturer));
  any |= readSmallFileTrimmed("/sys/class/dmi/id/board_name", out->boardProduct, sizeof(out->boardProduct));

  int serErr = 0;
  if (readSmallFileTrimmed("/sys/class/dmi/id/product_serial", out->systemSerial, sizeof(out->systemSerial), &serErr)) {
    any = true;
  } else if (serErr == EACCES || serErr == EPERM) {
    if (outSerialPermissionDenied != nullptr) *outSerialPermissionDenied = true;
  }
  int boardErr = 0;
  if (readSmallFileTrimmed("/sys/class/dmi/id/board_serial", out->boardSerial, sizeof(out->boardSerial), &boardErr)) {
    any = true;
  } else if (boardErr == EACCES || boardErr == EPERM) {
    if (outSerialPermissionDenied != nullptr) *outSerialPermissionDenied = true;
  }
  readSmallFileTrimmed("/sys/class/dmi/id/product_uuid", out->systemUuid, sizeof(out->systemUuid));

  if (any) {
    out->valid = true;
    return true;
  }

  // 回退读取 /sys/firmware/dmi/tables/DMI 原始 SMBIOS 表并交 Layer 0 解析器安全解析。
  auto* rawDmi = new (std::nothrow) std::uint8_t[65'536u];
  if (rawDmi == nullptr) return false;
  std::size_t rawLen = 0u;
  int dmiErr = 0;
  bool ok = false;
  if (readBinaryFile("/sys/firmware/dmi/tables/DMI", rawDmi, 65'536u, &rawLen, &dmiErr)) {
    ok = (proto::parseRawSmbiosTable(rawDmi, rawLen, out) == OFSN_OK && out->valid);
  } else if (dmiErr == EACCES || dmiErr == EPERM) {
    if (outSerialPermissionDenied != nullptr) *outSerialPermissionDenied = true;
  }
  ofsl::runtime::l0::secure_zero(rawDmi, 65'536u);
  delete[] rawDmi;
  return ok;
}

bool isRunningInWsl() noexcept {
  char ver[256]{};
  if (!readSmallFileTrimmed("/proc/version", ver, sizeof(ver))) return false;
  return std::strstr(ver, "WSL") != nullptr || std::strstr(ver, "Microsoft") != nullptr || std::strstr(ver, "microsoft") != nullptr;
}

void inspectLinuxCpuidAndVirtualization(
    const proto::SmbiosParsedInfo& smbios,
    LinuxVirtProbe* out) noexcept {
  *out = LinuxVirtProbe{};
  bool hypervisorBit = false;
  bool isHyperVRootPartition = false;
  char hvVendor[16]{};

#if defined(__x86_64__) || defined(__i386__)
  unsigned int eax = 0u, ebx = 0u, ecx = 0u, edx = 0u;
  __cpuid(0u, eax, ebx, ecx, edx);
  char cpuVendor[13]{};
  std::memcpy(cpuVendor + 0, &ebx, 4u);
  std::memcpy(cpuVendor + 4, &edx, 4u);
  std::memcpy(cpuVendor + 8, &ecx, 4u);
  cpuVendor[12] = '\0';

  __cpuid(1u, eax, ebx, ecx, edx);
  hypervisorBit = (ecx & (1u << 31u)) != 0u;
  std::snprintf(
      out->cpuSignature,
      sizeof(out->cpuSignature),
      "%s|%08x|%08x|%08x",
      cpuVendor,
      eax,
      ecx & ~(1u << 31u),
      edx);

  if (hypervisorBit) {
    unsigned int hvMax = 0u, hb = 0u, hc = 0u, hd = 0u;
    __cpuid(0x40000000u, hvMax, hb, hc, hd);
    std::memcpy(hvVendor + 0, &hb, 4u);
    std::memcpy(hvVendor + 4, &hc, 4u);
    std::memcpy(hvVendor + 8, &hd, 4u);
    hvVendor[12] = '\0';
    if (std::strcmp(hvVendor, "Microsoft Hv") == 0 && hvMax >= 0x40000003u) {
      unsigned int a3 = 0u, b3 = 0u, c3 = 0u, d3 = 0u;
      __cpuid(0x40000003u, a3, b3, c3, d3);
      isHyperVRootPartition = (b3 & 0x1u) != 0u;
    }
  }
#else
  copyTrimmedCStr(out->cpuSignature, "linux_non_x86");
#endif

  const bool inWsl = isRunningInWsl();
  const bool smbiosVm = smbios.valid && (
      proto::isKnownVmSmbiosVendor(smbios.systemManufacturer, smbios.systemProduct)
      || proto::isKnownVmSmbiosVendor(smbios.boardManufacturer, smbios.boardProduct));
  const bool smbiosPhysicalOem = smbios.valid && (
      proto::isKnownPhysicalOemVendor(smbios.systemManufacturer)
      || proto::isKnownPhysicalOemVendor(smbios.boardManufacturer));

  out->hypervisorPresent = hypervisorBit || smbiosVm || inWsl;
  if (inWsl) {
    out->hasVendor = copyTrimmedCStr(out->vendor, "WSL2");
  } else if (hvVendor[0] != '\0') {
    out->hasVendor = copyTrimmedCStr(out->vendor, hvVendor);
  } else if (smbiosVm && smbios.systemManufacturer[0] != '\0') {
    out->hasVendor = copyTrimmedCStr(out->vendor, smbios.systemManufacturer);
  }

  // 防误封规则：物理 OEM 宿主机（开启 KVM/Hyper-V）与 WSL2 子系统与作弊 VM 明确区分。
  if (inWsl) {
    out->virtualMachineDetected = false;
    out->hostVirtualizationEnabled = true;
  } else if (smbiosVm) {
    out->virtualMachineDetected = true;
    out->hostVirtualizationEnabled = false;
  } else if (hypervisorBit) {
    if (isHyperVRootPartition || (smbiosPhysicalOem && !smbiosVm)) {
      out->virtualMachineDetected = false;
      out->hostVirtualizationEnabled = true;
    } else {
      out->virtualMachineDetected = true;
      out->hostVirtualizationEnabled = false;
    }
  } else {
    out->virtualMachineDetected = false;
    out->hostVirtualizationEnabled = false;
  }
}

void collectLinuxPcieDevices(
    RawPcieDeviceSummary* outDevs,
    std::size_t maxDevs,
    std::size_t* outCount) noexcept {
  *outCount = 0u;
  DIR* dir = opendir("/sys/bus/pci/devices");
  if (dir == nullptr) return;
  struct dirent* ent = nullptr;
  while (*outCount < maxDevs && (ent = readdir(dir)) != nullptr) {
    if (ent->d_name[0] == '.') continue;
    RawPcieDeviceSummary& dst = outDevs[*outCount];
    dst.hasBusAddress = copyTrimmedCStr(dst.busAddress, ent->d_name);
    char path[512]{};
    char val[64]{};
    std::snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/vendor", ent->d_name);
    if (readSmallFileTrimmed(path, val, sizeof(val))) dst.hasVendorId = copyTrimmedCStr(dst.vendorId, val);
    std::snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/device", ent->d_name);
    if (readSmallFileTrimmed(path, val, sizeof(val))) dst.hasDeviceId = copyTrimmedCStr(dst.deviceId, val);
    std::snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/subsystem_vendor", ent->d_name);
    if (readSmallFileTrimmed(path, val, sizeof(val))) dst.hasSubsystemVendorId = copyTrimmedCStr(dst.subsystemVendorId, val);
    std::snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/subsystem_device", ent->d_name);
    if (readSmallFileTrimmed(path, val, sizeof(val))) dst.hasSubsystemDeviceId = copyTrimmedCStr(dst.subsystemDeviceId, val);
    std::snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/class", ent->d_name);
    if (readSmallFileTrimmed(path, val, sizeof(val))) dst.hasClassCode = copyTrimmedCStr(dst.classCode, val);
    std::snprintf(path, sizeof(path), "/sys/bus/pci/devices/%s/revision", ent->d_name);
    if (readSmallFileTrimmed(path, val, sizeof(val))) dst.hasRevision = copyTrimmedCStr(dst.revision, val);
    ++(*outCount);
  }
  closedir(dir);
}

void collectLinuxEdidPanels(
    RawEdidPanelSummary* panels,
    std::size_t maxPanels,
    std::size_t* outCount) noexcept {
  *outCount = 0u;
  DIR* dir = opendir("/sys/class/drm");
  if (dir == nullptr) return;
  struct dirent* ent = nullptr;
  while (*outCount < maxPanels && (ent = readdir(dir)) != nullptr) {
    if (ent->d_name[0] == '.' || std::strstr(ent->d_name, "-") == nullptr) continue;
    char edidPath[512]{};
    std::snprintf(edidPath, sizeof(edidPath), "/sys/class/drm/%s/edid", ent->d_name);
    std::uint8_t edidBuf[512]{};
    std::size_t edidLen = 0u;
    if (readBinaryFile(edidPath, edidBuf, sizeof(edidBuf), &edidLen) && edidLen >= 128u) {
      proto::EdidParsedPanel parsed{};
      if (proto::parseEdidBlock(edidBuf, edidLen, &parsed) == OFSN_OK && parsed.valid) {
        RawEdidPanelSummary& dst = panels[*outCount];
        dst.hasConnectorName = copyTrimmedCStr(dst.connectorName, ent->d_name);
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
  }
  closedir(dir);
}

#endif  // defined(__linux__)

}  // namespace linux_detail

namespace {

#if defined(__linux__)

bool parseUInt64Strict(const char* s, std::uint64_t* outVal) noexcept {
  if (s == nullptr || s[0] == '\0') return false;
  std::uint64_t acc = 0u;
  for (std::size_t i = 0u; s[i] != '\0'; ++i) {
    if (s[i] < '0' || s[i] > '9') return false;
    const std::uint64_t digit = static_cast<std::uint64_t>(s[i] - '0');
    if (acc > (0xFFFFFFFFFFFFFFFFull - digit) / 10u) return false;
    acc = acc * 10u + digit;
  }
  *outVal = acc;
  return true;
}

const char* currentLinuxArch() noexcept {
#if defined(__x86_64__)
  return "X64";
#elif defined(__i386__)
  return "X86";
#elif defined(__aarch64__)
  return "ARM64";
#elif defined(__arm__)
  return "ARM";
#elif defined(__riscv) && (__riscv_xlen == 64)
  return "RISCV64";
#elif defined(__loongarch64)
  return "LOONGARCH64";
#else
  return "UNKNOWN";
#endif
}

bool isVirtualBlockDevice(const char* name) noexcept {
  return std::strncmp(name, "loop", 4u) == 0
      || std::strncmp(name, "ram", 3u) == 0
      || std::strncmp(name, "dm-", 3u) == 0
      || std::strncmp(name, "sr", 2u) == 0
      || std::strncmp(name, "zram", 4u) == 0;
}

void collectLinuxDisksSummary(RawHardwareInventory* out) noexcept {
  DIR* dir = opendir("/sys/block");
  if (dir == nullptr) return;
  struct dirent* ent = nullptr;
  while (out->diskCount < kMaxPalDisks && (ent = readdir(dir)) != nullptr) {
    if (ent->d_name[0] == '.' || isVirtualBlockDevice(ent->d_name)) continue;
    RawDiskSummary& d = out->disks[out->diskCount];
    char path[512]{};
    char val[128]{};
    std::snprintf(path, sizeof(path), "/sys/block/%s/device/vendor", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      d.hasManufacturer = copyTrimmedCStr(d.manufacturer, val);
    }
    std::snprintf(path, sizeof(path), "/sys/block/%s/device/model", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      d.hasModel = copyTrimmedCStr(d.model, val);
    }
    if (std::strncmp(ent->d_name, "nvme", 4u) == 0) {
      d.hasBusType = copyTrimmedCStr(d.busType, "NVME");
    } else if (std::strncmp(ent->d_name, "sd", 2u) == 0) {
      d.hasBusType = copyTrimmedCStr(d.busType, "SATA");
    } else if (std::strncmp(ent->d_name, "vd", 2u) == 0) {
      d.hasBusType = copyTrimmedCStr(d.busType, "VIRTIO");
    }
    std::snprintf(path, sizeof(path), "/sys/block/%s/size", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      std::uint64_t sectors = 0u;
      std::uint64_t bytes = 0u;
      if (parseUInt64Strict(val, &sectors) && ofsl::runtime::l0::checked_mul_u64(sectors, 512u, &bytes) && bytes > 0u) {
        d.hasCapacityBytes = true;
        d.capacityBytes = bytes;
      }
    }
    std::snprintf(path, sizeof(path), "/sys/block/%s/removable", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      d.hasRemovable = true;
      d.removable = (std::strcmp(val, "1") == 0);
    }
    std::snprintf(path, sizeof(path), "/sys/block/%s/queue/logical_block_size", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      std::uint64_t blk = 0u;
      if (parseUInt64Strict(val, &blk) && blk > 0u && blk <= 0xFFFFFFFFull) {
        d.hasLogicalBlockBytes = true;
        d.logicalBlockBytes = static_cast<std::uint32_t>(blk);
      }
    }
    std::snprintf(path, sizeof(path), "/sys/block/%s/queue/physical_block_size", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      std::uint64_t blk = 0u;
      if (parseUInt64Strict(val, &blk) && blk > 0u && blk <= 0xFFFFFFFFull) {
        d.hasPhysicalBlockBytes = true;
        d.physicalBlockBytes = static_cast<std::uint32_t>(blk);
      }
    }
    std::snprintf(path, sizeof(path), "/sys/block/%s/queue/rotational", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      d.hasMediaType = copyTrimmedCStr(d.mediaType, std::strcmp(val, "0") == 0 ? "SSD" : "HDD");
    }
    ++out->diskCount;
  }
  closedir(dir);
}

void collectLinuxNetworkAdaptersSummary(RawHardwareInventory* out) noexcept {
  DIR* dir = opendir("/sys/class/net");
  if (dir == nullptr) return;
  struct dirent* ent = nullptr;
  while (out->networkAdapterCount < kMaxPalNetAdapters && (ent = readdir(dir)) != nullptr) {
    if (ent->d_name[0] == '.' || std::strcmp(ent->d_name, "lo") == 0) continue;
    RawNetworkAdapterSummary& n = out->networkAdapters[out->networkAdapterCount];
    n.hasName = copyTrimmedCStr(n.name, ent->d_name);
    char path[512]{};
    char val[64]{};
    std::snprintf(path, sizeof(path), "/sys/class/net/%s/mtu", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      std::uint64_t mtu = 0u;
      if (parseUInt64Strict(val, &mtu) && mtu <= 0xFFFFFFFFull) {
        n.hasMtuBytes = true;
        n.mtuBytes = static_cast<std::uint32_t>(mtu);
      }
    }
    std::snprintf(path, sizeof(path), "/sys/class/net/%s/speed", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      std::uint64_t mbps = 0u;
      std::uint64_t bps = 0u;
      if (parseUInt64Strict(val, &mbps) && mbps > 0u && ofsl::runtime::l0::checked_mul_u64(mbps, 1'000'000u, &bps)) {
        n.hasLinkSpeedBps = true;
        n.linkSpeedBps = bps;
      }
    }
    std::snprintf(path, sizeof(path), "/sys/class/net/%s/operstate", ent->d_name);
    if (linux_detail::readSmallFileTrimmed(path, val, sizeof(val))) {
      n.hasOperationalState = copyTrimmedCStr(
          n.operationalState, std::strcmp(val, "up") == 0 ? "UP" : "DOWN");
    }
    char linkTarget[256]{};
    std::snprintf(path, sizeof(path), "/sys/class/net/%s", ent->d_name);
    const ssize_t ln = readlink(path, linkTarget, sizeof(linkTarget) - 1u);
    bool isVirt = false;
    if (ln > 0) {
      linkTarget[ln] = '\0';
      isVirt = (std::strstr(linkTarget, "/virtual/") != nullptr);
    }
    n.hasVirtualAdapter = true;
    n.virtualAdapter = isVirt;
    std::snprintf(path, sizeof(path), "/sys/class/net/%s/wireless", ent->d_name);
    struct stat st{};
    n.hasInterfaceKind = copyTrimmedCStr(n.interfaceKind, stat(path, &st) == 0 ? "WIFI" : "ETHERNET");
    ++out->networkAdapterCount;
  }
  closedir(dir);
}

bool readLinuxSecureBoot(bool* outEnabled) noexcept {
  std::uint8_t buf[16]{};
  std::size_t len = 0u;
  if (linux_detail::readBinaryFile(
          "/sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c",
          buf, sizeof(buf), &len)
      && len >= 5u) {
    *outEnabled = (buf[4] == 1u);
    return true;
  }
  return false;
}

bool detectLinuxTracerPidNonZero() noexcept {
  char buf[2048]{};
  const int fd = open("/proc/self/status", O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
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

// 有界流式分块扫描 /proc 伪文件（单块 4 KiB + 滑动尾窗防跨块切词，硬上限 256 KiB 防 DoS）。
bool scanProcFileForAnyToken(
    const char* path,
    const char* const* tokens,
    std::size_t tokenCount) noexcept {
  if (path == nullptr || tokens == nullptr || tokenCount == 0u) return false;
  std::size_t maxTokenLen = 0u;
  for (std::size_t i = 0u; i < tokenCount; ++i) {
    if (tokens[i] != nullptr) {
      const std::size_t len = std::strlen(tokens[i]);
      if (len > maxTokenLen) maxTokenLen = len;
    }
  }
  if (maxTokenLen == 0u || maxTokenLen > 128u) return false;

  const int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;

  constexpr std::size_t kChunkBytes = 4096u;
  constexpr std::size_t kMaxTotalBytes = 256u * 1024u;
  constexpr std::size_t kMaxCarry = 128u;
  char buf[kMaxCarry + kChunkBytes + 1u]{};
  const std::size_t carryLimit = maxTokenLen > 1u ? (maxTokenLen - 1u) : 0u;
  std::size_t carry = 0u;
  std::size_t totalRead = 0u;
  bool found = false;

  while (totalRead < kMaxTotalBytes && !found) {
    const std::size_t remain = kMaxTotalBytes - totalRead;
    const std::size_t toRead = remain < kChunkBytes ? remain : kChunkBytes;
    const ssize_t n = read(fd, buf + carry, toRead);
    if (n < 0) {
      if (errno == EINTR) continue;
      break;
    }
    if (n == 0) break;
    const std::size_t got = static_cast<std::size_t>(n);
    totalRead += got;
    const std::size_t validLen = carry + got;
    for (std::size_t j = carry; j < validLen; ++j) {
      if (buf[j] == '\0') buf[j] = ' ';
    }
    buf[validLen] = '\0';
    for (std::size_t i = 0u; i < tokenCount; ++i) {
      if (tokens[i] != nullptr && std::strstr(buf, tokens[i]) != nullptr) {
        found = true;
        break;
      }
    }
    if (!found && carryLimit > 0u) {
      const std::size_t nextCarry = validLen < carryLimit ? validLen : carryLimit;
      std::memmove(buf, buf + (validLen - nextCarry), nextCarry);
      carry = nextCarry;
    } else {
      carry = 0u;
    }
  }
  close(fd);
  return found;
}

bool detectLinuxPreloadOrHook(RawIntegritySignals* out) noexcept {
  bool detected = false;
  const char* envPreload = std::getenv("LD_PRELOAD");
  if (envPreload != nullptr && envPreload[0] != '\0') {
    detected = true;
    out->addSuspiciousSignal("ld_preload_env");
  }
  char etcPreload[256]{};
  if (linux_detail::readSmallFileTrimmed("/etc/ld.so.preload", etcPreload, sizeof(etcPreload))) {
    detected = true;
    out->addSuspiciousSignal("etc_ld_so_preload");
  }
  // 流式分块扫描 /proc/self/maps，防止超过 4 KiB 映射表截断导致漏检。
  static constexpr const char* kHookTokens[] = {"frida", "libhook"};
  if (scanProcFileForAnyToken("/proc/self/maps", kHookTokens, 2u)) {
    detected = true;
    out->addSuspiciousSignal("proc_maps_hook_module");
  }
  return detected;
}

#endif  // defined(__linux__)

}  // namespace

void registerAndroidIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}
void registerIosIdentifierBridge(MobileIdentifierBridgeFn) noexcept {}

ofsn_status_t queryPlatformHardwareInventory(RawHardwareInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareInventory{};
  out->source = kHostSourceLinux;

#if defined(__linux__)
  out->machine.hasHostArchitecture = copyTrimmedCStr(out->machine.hostArchitecture, currentLinuxArch());
  proto::SmbiosParsedInfo smbios{};
  const bool hasDmi = linux_detail::readLinuxDmiOrSmbios(&smbios);
  linux_detail::LinuxVirtProbe virt{};
  linux_detail::inspectLinuxCpuidAndVirtualization(smbios, &virt);

  if (hasDmi) {
    out->machine.hasManufacturer = copyTrimmedCStr(out->machine.manufacturer, smbios.systemManufacturer);
    out->machine.hasModel = copyTrimmedCStr(out->machine.model, smbios.systemProduct);
    out->machine.hasProductName = copyTrimmedCStr(out->machine.productName, smbios.systemProduct);
    out->firmware.hasVendor = copyTrimmedCStr(out->firmware.vendor, smbios.biosVendor);
    out->firmware.hasVersion = copyTrimmedCStr(out->firmware.version, smbios.biosVersion);
    out->firmware.hasReleaseDate = copyTrimmedCStr(out->firmware.releaseDate, smbios.biosReleaseDate);
  } else {
    out->issues.append(
        "machine",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityWarning,
        "当前 Linux 环境缺少 DMI/SMBIOS 节点（如容器/WSL2），机器与固件概要已正常降级");
  }

  struct stat efiSt{};
  out->firmware.hasBootMode = copyTrimmedCStr(
      out->firmware.bootMode, stat("/sys/firmware/efi", &efiSt) == 0 ? "UEFI" : "BIOS");
  out->machine.hasVirtualizationState = copyTrimmedCStr(
      out->machine.virtualizationState,
      virt.virtualMachineDetected ? "VIRTUAL_MACHINE"
          : (virt.hostVirtualizationEnabled ? "HOST_HYPERVISOR" : "PHYSICAL"));

  collectLinuxDisksSummary(out);
  collectLinuxNetworkAdaptersSummary(out);

  // 通过 DRM EDID 摘要填充显示器概要。
  RawEdidPanelSummary panels[kMaxPalEdidPanels]{};
  std::size_t panelCount = 0u;
  linux_detail::collectLinuxEdidPanels(panels, kMaxPalEdidPanels, &panelCount);
  for (std::size_t i = 0u; i < panelCount && out->displayCount < kMaxPalDisplays; ++i) {
    RawDisplaySummary& disp = out->displays[out->displayCount];
    disp.hasName = panels[i].hasConnectorName && copyTrimmedCStr(disp.name, panels[i].connectorName);
    disp.hasManufacturer = panels[i].hasManufacturerId && copyTrimmedCStr(disp.manufacturer, panels[i].manufacturerId);
    disp.hasModel = panels[i].hasProductCode && copyTrimmedCStr(disp.model, panels[i].productCode);
    disp.hasWidthPixels = panels[i].hasPreferredWidthPixels;
    disp.widthPixels = panels[i].preferredWidthPixels;
    disp.hasHeightPixels = panels[i].hasPreferredHeightPixels;
    disp.heightPixels = panels[i].preferredHeightPixels;
    disp.hasWidthMillimeters = panels[i].hasWidthMillimeters;
    disp.widthMillimeters = panels[i].widthMillimeters;
    disp.hasHeightMillimeters = panels[i].hasHeightMillimeters;
    disp.heightMillimeters = panels[i].heightMillimeters;
    ++out->displayCount;
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t queryPlatformHardwareDeepInventory(RawHardwareDeepInventory* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawHardwareDeepInventory{};
  out->source = kHostSourceLinux;

#if defined(__linux__)
  linux_detail::collectLinuxPcieDevices(out->pcieDevices, kMaxPalPcieDevices, &out->pcieDeviceCount);
  linux_detail::collectLinuxEdidPanels(out->edidPanels, kMaxPalEdidPanels, &out->edidPanelCount);
  out->sessionHeadless = (out->edidPanelCount == 0u);
  if (out->pcieDeviceCount == 0u && out->edidPanelCount == 0u) {
    out->issues.append(
        "pcieDevices",
        OFSN_ERR_NOT_SUPPORTED,
        kIssueReasonUnsupported,
        kIssueSeverityInfo,
        "当前 Linux 环境未暴露 PCIe 或 DRM EDID 节点（如 WSL2/无头容器）");
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t queryPlatformIntegritySignals(RawIntegritySignals* out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = RawIntegritySignals{};
  out->source = kHostSourceLinux;

#if defined(__linux__)
  proto::SmbiosParsedInfo smbios{};
  linux_detail::readLinuxDmiOrSmbios(&smbios);
  linux_detail::LinuxVirtProbe virt{};
  linux_detail::inspectLinuxCpuidAndVirtualization(smbios, &virt);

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

  const bool traced = detectLinuxTracerPidNonZero();
  out->hasDebuggerAttached = true;
  out->debuggerAttached = traced;
  if (traced) out->addSuspiciousSignal("tracer_pid_nonzero");

  const bool preload = detectLinuxPreloadOrHook(out);
  out->hasPreloadInjectionDetected = true;
  out->preloadInjectionDetected = preload;

  bool sb = false;
  if (readLinuxSecureBoot(&sb)) {
    out->hasSecureBootEnabled = true;
    out->secureBootEnabled = sb;
  }

  // 流式分块检查 /proc/self/mountinfo 是否存在 overlay/容器覆盖根挂载（仅作观测记录，不直接判恶意）。
  static constexpr const char* kOverlayTokens[] = {" / overlay "};
  if (scanProcFileForAnyToken("/proc/self/mountinfo", kOverlayTokens, 1u)) {
    out->addSuspiciousSignal("overlay_rootfs_container");
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::hardware::pal

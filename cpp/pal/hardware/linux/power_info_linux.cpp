// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Linux 电源与电池状态 PAL 实现：从 /sys/class/power_supply 采集 Mains/Battery 状态。

#include "../power_info_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#if defined(__linux__)
#include <dirent.h>
#include <fcntl.h>
#include <unistd.h>
#endif

namespace ofsl::hardware::pal {
namespace {

#if defined(__linux__)

bool readSmallSysfsFile(const char* path, char* outBuf, std::size_t outCap, std::size_t* outLen) noexcept {
  *outLen = 0;
  const int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return false;
  const ssize_t n = read(fd, outBuf, outCap - 1u);
  close(fd);
  if (n <= 0) return false;
  std::size_t len = static_cast<std::size_t>(n);
  while (len > 0 && (outBuf[len - 1u] == '\n' || outBuf[len - 1u] == '\r' || outBuf[len - 1u] == ' ' || outBuf[len - 1u] == '\t')) {
    --len;
  }
  outBuf[len] = '\0';
  *outLen = len;
  return len > 0;
}

bool parseUint32Strict(const char* buf, std::size_t len, std::uint32_t* outVal) noexcept {
  if (len == 0 || len > 10) return false;
  std::uint64_t acc = 0;
  for (std::size_t i = 0; i < len; ++i) {
    if (buf[i] < '0' || buf[i] > '9') return false;
    acc = acc * 10u + static_cast<std::uint64_t>(buf[i] - '0');
    if (acc > 0xFFFFFFFFull) return false;
  }
  *outVal = static_cast<std::uint32_t>(acc);
  return true;
}

void setLinuxPowerSource(RawPowerInfo* out, const char* src) noexcept {
  const std::size_t len = std::strlen(src);
  if (len >= sizeof(out->powerSource)) return;
  std::memcpy(out->powerSource, src, len);
  out->powerSource[len] = '\0';
  out->powerSourceLen = len;
}

#endif

}  // namespace

ofsn_status_t queryPlatformPowerInfo(RawPowerInfo* outPower) noexcept {
  if (outPower == nullptr) return OFSN_ERR_NULL_PTR;
  *outPower = RawPowerInfo{};
#if defined(__linux__)
  DIR* dir = opendir("/sys/class/power_supply");
  if (dir == nullptr) {
    setLinuxPowerSource(outPower, "unknown");
    return OFSN_OK;
  }
  bool anyMainsOnline = false;
  bool sawMains = false;
  bool anyDischarging = false;

  struct dirent* entry = nullptr;
  while ((entry = readdir(dir)) != nullptr) {
    if (entry->d_name[0] == '.') continue;
    const std::size_t nameLen = std::strlen(entry->d_name);
    if (nameLen == 0 || nameLen > 128) continue;

    char pathBuf[256]{};
    const int nType = std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/power_supply/%s/type", entry->d_name);
    if (nType <= 0 || static_cast<std::size_t>(nType) >= sizeof(pathBuf)) continue;
    char valBuf[64]{};
    std::size_t valLen = 0;
    if (!readSmallSysfsFile(pathBuf, valBuf, sizeof(valBuf), &valLen)) continue;

    if (std::strcmp(valBuf, "Mains") == 0) {
      sawMains = true;
      const int nOnline = std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/power_supply/%s/online", entry->d_name);
      if (nOnline > 0 && static_cast<std::size_t>(nOnline) < sizeof(pathBuf)
          && readSmallSysfsFile(pathBuf, valBuf, sizeof(valBuf), &valLen)) {
        if (std::strcmp(valBuf, "1") == 0) anyMainsOnline = true;
      }
    } else if (std::strcmp(valBuf, "Battery") == 0) {
      bool present = true;
      const int nPres = std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/power_supply/%s/present", entry->d_name);
      if (nPres > 0 && static_cast<std::size_t>(nPres) < sizeof(pathBuf)
          && readSmallSysfsFile(pathBuf, valBuf, sizeof(valBuf), &valLen)) {
        present = (std::strcmp(valBuf, "0") != 0);
      }
      if (!present) continue;
      outPower->batteryPresent = true;
      const int nCap = std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/power_supply/%s/capacity", entry->d_name);
      if (nCap > 0 && static_cast<std::size_t>(nCap) < sizeof(pathBuf)
          && readSmallSysfsFile(pathBuf, valBuf, sizeof(valBuf), &valLen)) {
        std::uint32_t pct = 0;
        if (parseUint32Strict(valBuf, valLen, &pct) && pct <= 100u && !outPower->hasBatteryPercent) {
          outPower->hasBatteryPercent = true;
          outPower->batteryPercent = pct;
        }
      }
      const int nStat = std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/power_supply/%s/status", entry->d_name);
      if (nStat > 0 && static_cast<std::size_t>(nStat) < sizeof(pathBuf)
          && readSmallSysfsFile(pathBuf, valBuf, sizeof(valBuf), &valLen)) {
        if (std::strcmp(valBuf, "Charging") == 0) {
          outPower->hasCharging = true;
          outPower->charging = true;
        } else if (std::strcmp(valBuf, "Discharging") == 0) {
          anyDischarging = true;
          if (!outPower->hasCharging) {
            outPower->hasCharging = true;
            outPower->charging = false;
          }
        } else if (std::strcmp(valBuf, "Full") == 0 || std::strcmp(valBuf, "Not charging") == 0) {
          if (!outPower->hasCharging) {
            outPower->hasCharging = true;
            outPower->charging = false;
          }
        }
      }
    }
  }
  closedir(dir);

  if (sawMains) {
    outPower->hasAcOnline = true;
    outPower->acOnline = anyMainsOnline;
  }
  if (outPower->hasAcOnline && outPower->acOnline) {
    setLinuxPowerSource(outPower, "ac");
  } else if (anyDischarging || (outPower->hasAcOnline && !outPower->acOnline && outPower->batteryPresent)) {
    setLinuxPowerSource(outPower, "battery");
  } else {
    setLinuxPowerSource(outPower, "unknown");
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::hardware::pal

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Linux 多物理电池只读脱敏 PAL：遍历 /sys/class/power_supply/*（全量 O_NONBLOCK|O_NOFOLLOW|O_CLOEXEC），绝不读取序列号。
#include "../battery_list_pal.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#if defined(__linux__)
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace ofsl::hardware::pal {
namespace {

#if defined(__linux__)

bool readSysfsRegularTrimmed(const char* path, char* outBuf, std::size_t outCap) noexcept {
  if (outBuf == nullptr || outCap < 2U) return false;
  outBuf[0] = '\0';
  const int fd = open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return false;
  struct stat st{};
  if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
    close(fd);
    return false;
  }
  const ssize_t n = read(fd, outBuf, outCap - 1U);
  close(fd);
  if (n <= 0) return false;
  std::size_t len = static_cast<std::size_t>(n);
  while (len > 0U && (outBuf[len - 1U] == '\n' || outBuf[len - 1U] == '\r' || outBuf[len - 1U] == ' ' || outBuf[len - 1U] == '\t')) {
    --len;
  }
  outBuf[len] = '\0';
  return len > 0U;
}

bool parseUInt64Strict(const char* s, std::uint64_t* outVal) noexcept {
  if (s == nullptr || s[0] == '\0') return false;
  std::uint64_t acc = 0U;
  for (std::size_t i = 0U; s[i] != '\0'; ++i) {
    if (s[i] < '0' || s[i] > '9') return false;
    const std::uint64_t d = static_cast<std::uint64_t>(s[i] - '0');
    if (acc > (UINT64_MAX - d) / 10U) return false;
    acc = acc * 10U + d;
  }
  *outVal = acc;
  return true;
}

bool readSysfsUInt64(const char* base, const char* attr, std::uint64_t* outVal) noexcept {
  char path[320]{};
  const int n = std::snprintf(path, sizeof(path), "/sys/class/power_supply/%s/%s", base, attr);
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(path)) return false;
  char val[64]{};
  if (!readSysfsRegularTrimmed(path, val, sizeof(val))) return false;
  return parseUInt64Strict(val, outVal);
}

#endif

}  // namespace

ofsn_status_t queryPlatformBatteryList(RawBatteryList* outList) noexcept {
  if (outList == nullptr) return OFSN_ERR_NULL_PTR;
  *outList = RawBatteryList{};
#if defined(__linux__)
  DIR* dir = opendir("/sys/class/power_supply");
  if (dir == nullptr) return OFSN_OK;

  std::size_t scanned = 0U;
  struct dirent* entry = nullptr;
  while ((entry = readdir(dir)) != nullptr && scanned < 128U && outList->count < kMaxBatterySlots) {
    if (entry->d_name[0] == '.') continue;
    const std::size_t nameLen = std::strlen(entry->d_name);
    if (nameLen == 0U || nameLen > 64U) continue;
    ++scanned;

    char path[320]{};
    char val[64]{};
    std::snprintf(path, sizeof(path), "/sys/class/power_supply/%s/type", entry->d_name);
    if (!readSysfsRegularTrimmed(path, val, sizeof(val)) || std::strcmp(val, "Battery") != 0) {
      continue;
    }

    RawBatterySlot slot{};
    const std::size_t idCopy = nameLen < sizeof(slot.id) - 1U ? nameLen : sizeof(slot.id) - 1U;
    std::memcpy(slot.id, entry->d_name, idCopy);
    slot.id[idCopy] = '\0';
    slot.present = true;

    std::snprintf(path, sizeof(path), "/sys/class/power_supply/%s/present", entry->d_name);
    if (readSysfsRegularTrimmed(path, val, sizeof(val))) {
      slot.present = (std::strcmp(val, "0") != 0);
    }
    std::snprintf(path, sizeof(path), "/sys/class/power_supply/%s/status", entry->d_name);
    if (readSysfsRegularTrimmed(path, val, sizeof(val))) {
      slot.charging = (std::strcmp(val, "Charging") == 0);
    }

    std::uint64_t capPct = 0U;
    if (readSysfsUInt64(entry->d_name, "capacity", &capPct) && capPct <= 100ULL) {
      slot.hasLevelPercent = true;
      slot.levelPercent = static_cast<std::uint32_t>(capPct);
    }

    std::uint64_t energyDesign = 0U;
    std::uint64_t energyFull = 0U;
    if (readSysfsUInt64(entry->d_name, "energy_full_design", &energyDesign) && energyDesign > 0ULL) {
      slot.hasDesignCapacityMwh = true;
      slot.designCapacityMwh = static_cast<std::uint32_t>(energyDesign / 1000ULL);
    }
    if (readSysfsUInt64(entry->d_name, "energy_full", &energyFull) && energyFull > 0ULL) {
      slot.hasFullChargeCapacityMwh = true;
      slot.fullChargeCapacityMwh = static_cast<std::uint32_t>(energyFull / 1000ULL);
    }
    if (!slot.hasDesignCapacityMwh || !slot.hasFullChargeCapacityMwh) {
      std::uint64_t voltUv = 0U;
      if (!readSysfsUInt64(entry->d_name, "voltage_min_design", &voltUv) || voltUv == 0ULL) {
        readSysfsUInt64(entry->d_name, "voltage_now", &voltUv);
      }
      if (voltUv > 0ULL) {
        std::uint64_t chgDesign = 0U;
        std::uint64_t chgFull = 0U;
        if (!slot.hasDesignCapacityMwh && readSysfsUInt64(entry->d_name, "charge_full_design", &chgDesign) && chgDesign > 0ULL) {
          slot.hasDesignCapacityMwh = true;
          slot.designCapacityMwh = static_cast<std::uint32_t>((chgDesign * (voltUv / 1000ULL)) / 1'000'000ULL);
        }
        if (!slot.hasFullChargeCapacityMwh && readSysfsUInt64(entry->d_name, "charge_full", &chgFull) && chgFull > 0ULL) {
          slot.hasFullChargeCapacityMwh = true;
          slot.fullChargeCapacityMwh = static_cast<std::uint32_t>((chgFull * (voltUv / 1000ULL)) / 1'000'000ULL);
        }
      }
    }

    std::uint64_t cycles = 0U;
    if (readSysfsUInt64(entry->d_name, "cycle_count", &cycles) && cycles <= 0xFFFFFFFFULL) {
      slot.hasCycleCount = true;
      slot.cycleCount = static_cast<std::uint32_t>(cycles);
    }

    if (slot.hasDesignCapacityMwh && slot.hasFullChargeCapacityMwh && slot.designCapacityMwh > 0U) {
      const std::uint64_t hp = (static_cast<std::uint64_t>(slot.fullChargeCapacityMwh) * 100ULL
          + slot.designCapacityMwh / 2U) / slot.designCapacityMwh;
      slot.hasHealthPercent = true;
      slot.healthPercent = hp <= 100ULL ? static_cast<std::uint32_t>(hp) : 100U;
    }

    outList->items[outList->count++] = slot;
  }
  closedir(dir);
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::hardware::pal

// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// Linux 平台外设只读脱敏枚举 PAL：纯只读 sysfs/procfs（全量 O_NONBLOCK|O_NOFOLLOW|O_CLOEXEC），零外部库、零原始序列号。
#include "../hardware_peripherals_pal.hpp"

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

namespace ofsl::pal::hardware_peripherals {
namespace {

#if defined(__linux__)

void copyCstr(char* dst, std::size_t cap, const char* src) noexcept {
  if (dst == nullptr || cap == 0U) return;
  if (src == nullptr) { dst[0] = '\0'; return; }
  std::size_t i = 0U;
  while (i + 1U < cap && src[i] != '\0') { dst[i] = src[i]; ++i; }
  dst[i] = '\0';
}

// 严格只读常规文件，防 FIFO 挂起与叶子 symlink 穿越。
bool readRegularFileTrimmed(const char* path, char* outBuf, std::size_t outCap) noexcept {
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

bool readProcFileBounded(const char* path, char* outBuf, std::size_t outCap, std::size_t* outLen) noexcept {
  *outLen = 0U;
  if (outBuf == nullptr || outCap < 2U) return false;
  const int fd = open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return false;
  struct stat st{};
  if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
    close(fd);
    return false;
  }
  std::size_t total = 0U;
  while (total + 1U < outCap) {
    const ssize_t n = read(fd, outBuf + total, outCap - 1U - total);
    if (n <= 0) break;
    total += static_cast<std::size_t>(n);
  }
  close(fd);
  outBuf[total] = '\0';
  *outLen = total;
  return total > 0U;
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

bool containsIcase(const char* hay, const char* needle) noexcept {
  if (hay == nullptr || needle == nullptr) return false;
  const std::size_t hLen = std::strlen(hay);
  const std::size_t nLen = std::strlen(needle);
  if (nLen == 0U || hLen < nLen) return false;
  for (std::size_t i = 0U; i + nLen <= hLen; ++i) {
    bool ok = true;
    for (std::size_t j = 0U; j < nLen; ++j) {
      char a = hay[i + j];
      char b = needle[j];
      if (a >= 'A' && a <= 'Z') a = static_cast<char>(a + 32);
      if (b >= 'A' && b <= 'Z') b = static_cast<char>(b + 32);
      if (a != b) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

void upperHex4(const char* src, char dst[16]) noexcept {
  std::size_t out = 0U;
  for (std::size_t i = 0U; src[i] != '\0' && out < 8U; ++i) {
    char c = src[i];
    if (c >= 'a' && c <= 'f') c = static_cast<char>(c - 'a' + 'A');
    if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'F')) dst[out++] = c;
  }
  dst[out] = '\0';
}

const char* mapUsbClassHex(const char* hex) noexcept {
  if (std::strcmp(hex, "01") == 0) return "audio";
  if (std::strcmp(hex, "02") == 0) return "comm";
  if (std::strcmp(hex, "03") == 0) return "hid";
  if (std::strcmp(hex, "07") == 0) return "printer";
  if (std::strcmp(hex, "08") == 0) return "storage";
  if (std::strcmp(hex, "09") == 0) return "hub";
  if (std::strcmp(hex, "0e") == 0 || std::strcmp(hex, "0E") == 0) return "video";
  if (std::strcmp(hex, "e0") == 0 || std::strcmp(hex, "E0") == 0) return "wireless";
  return "usb";
}

std::int32_t classifySensorKind(const char* name) noexcept {
  if (containsIcase(name, "accel")) return 1;
  if (containsIcase(name, "gyro")) return 2;
  if (containsIcase(name, "magn") || containsIcase(name, "compass")) return 3;
  if (containsIcase(name, "light") || containsIcase(name, "als")) return 4;
  if (containsIcase(name, "prox")) return 5;
  if (containsIcase(name, "temp") || containsIcase(name, "therm")) return 6;
  if (containsIcase(name, "baro") || containsIcase(name, "press")) return 7;
  return 8;
}

#endif

}  // namespace

ofsn_status_t query_hid_usb(RawHidUsbList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawHidUsbList{};
#if defined(__linux__)
  // 1. 只读遍历 /sys/bus/usb/devices（绝不读 serial 属性）。
  if (DIR* dir = opendir("/sys/bus/usb/devices")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 256U) {
      if (ent->d_name[0] == '.') continue;
      if (std::strchr(ent->d_name, ':') != nullptr) continue;  // 跳过接口子节点
      ++scanned;
      char path[320]{};
      char vid[32]{};
      char pid[32]{};
      std::snprintf(path, sizeof(path), "/sys/bus/usb/devices/%s/idVendor", ent->d_name);
      if (!readRegularFileTrimmed(path, vid, sizeof(vid))) continue;
      std::snprintf(path, sizeof(path), "/sys/bus/usb/devices/%s/idProduct", ent->d_name);
      if (!readRegularFileTrimmed(path, pid, sizeof(pid))) continue;

      ++out_list->totalCount;
      if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
      RawHidUsbDevice dev{};
      dev.busKind = 1;
      dev.hasVendorId = true;
      upperHex4(vid, dev.vendorId);
      dev.hasProductId = true;
      upperHex4(pid, dev.productId);
      char cls[16]{};
      std::snprintf(path, sizeof(path), "/sys/bus/usb/devices/%s/bDeviceClass", ent->d_name);
      copyCstr(dev.deviceClass, sizeof(dev.deviceClass),
          readRegularFileTrimmed(path, cls, sizeof(cls)) ? mapUsbClassHex(cls) : "usb");
      std::snprintf(path, sizeof(path), "/sys/bus/usb/devices/%s/manufacturer", ent->d_name);
      if (readRegularFileTrimmed(path, dev.manufacturer, sizeof(dev.manufacturer))) dev.hasManufacturer = true;
      std::snprintf(path, sizeof(path), "/sys/bus/usb/devices/%s/product", ent->d_name);
      if (readRegularFileTrimmed(path, dev.productName, sizeof(dev.productName))) dev.hasProductName = true;
      char nif[16]{};
      std::snprintf(path, sizeof(path), "/sys/bus/usb/devices/%s/bNumInterfaces", ent->d_name);
      std::uint64_t nIfVal = 0U;
      if (readRegularFileTrimmed(path, nif, sizeof(nif)) && parseUInt64Strict(nif, &nIfVal)) {
        dev.isComposite = (nIfVal > 1U);
      }
      out_list->items[out_list->count++] = dev;
    }
    closedir(dir);
  }

  // 2. 只读遍历 /sys/class/hidraw/hidraw*（仅解析 HID_ID 与 HID_NAME，绝不读 HID_UNIQ）。
  if (DIR* dir = opendir("/sys/class/hidraw")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 256U) {
      if (std::strncmp(ent->d_name, "hidraw", 6U) != 0) continue;
      ++scanned;
      char path[320]{};
      std::snprintf(path, sizeof(path), "/sys/class/hidraw/%s/device/uevent", ent->d_name);
      char uevent[1024]{};
      std::size_t uLen = 0U;
      if (!readProcFileBounded(path, uevent, sizeof(uevent), &uLen)) continue;

      ++out_list->totalCount;
      if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
      RawHidUsbDevice dev{};
      dev.busKind = 2;
      copyCstr(dev.deviceClass, sizeof(dev.deviceClass), "hid");
      const char* p = uevent;
      while (*p != '\0') {
        const char* nl = std::strchr(p, '\n');
        const std::size_t lineLen = nl != nullptr ? static_cast<std::size_t>(nl - p) : std::strlen(p);
        if (lineLen > 9U && std::strncmp(p, "HID_NAME=", 9U) == 0) {
          const std::size_t copyLen = (lineLen - 9U) < (sizeof(dev.productName) - 1U) ? (lineLen - 9U) : (sizeof(dev.productName) - 1U);
          std::memcpy(dev.productName, p + 9U, copyLen);
          dev.productName[copyLen] = '\0';
          dev.hasProductName = (copyLen > 0U);
        } else if (lineLen > 7U && std::strncmp(p, "HID_ID=", 7U) == 0) {
          unsigned int bus = 0U, vid = 0U, pid = 0U;
          if (std::sscanf(p + 7U, "%x:%x:%x", &bus, &vid, &pid) == 3) {
            std::snprintf(dev.vendorId, sizeof(dev.vendorId), "%04X", vid & 0xFFFFU);
            std::snprintf(dev.productId, sizeof(dev.productId), "%04X", pid & 0xFFFFU);
            dev.hasVendorId = true;
            dev.hasProductId = true;
          }
        }
        if (nl == nullptr) break;
        p = nl + 1;
      }
      out_list->items[out_list->count++] = dev;
    }
    closedir(dir);
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_audio_endpoints(RawAudioEndpointList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawAudioEndpointList{};
#if defined(__linux__)
  // 仅只读 /sys/class/sound 与 /proc/asound/cards 元数据，绝不打开音频流设备。
  if (DIR* dir = opendir("/sys/class/sound")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 256U) {
      if (std::strncmp(ent->d_name, "pcmC", 4U) != 0) continue;
      ++scanned;
      const std::size_t nLen = std::strlen(ent->d_name);
      if (nLen < 6U) continue;
      const char tail = ent->d_name[nLen - 1U];
      if (tail != 'p' && tail != 'c') continue;
      ++out_list->totalCount;
      if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
      RawAudioEndpoint ep{};
      std::snprintf(ep.endpointKey, sizeof(ep.endpointKey), "alsa:%s", ent->d_name);
      ep.direction = (tail == 'c') ? 1 : 2;
      ep.isDefault = (out_list->count == 0U);
      char path[320]{};
      std::snprintf(path, sizeof(path), "/sys/class/sound/%s/device/id", ent->d_name);
      if (!readRegularFileTrimmed(path, ep.name, sizeof(ep.name))) {
        copyCstr(ep.name, sizeof(ep.name), ent->d_name);
      }
      copyCstr(ep.state, sizeof(ep.state), "available");
      out_list->items[out_list->count++] = ep;
    }
    closedir(dir);
  }
  // 若未枚举到 pcm 节点，回退只读 /proc/asound/cards 摘要。
  if (out_list->count == 0U) {
    char buf[4096]{};
    std::size_t len = 0U;
    if (readProcFileBounded("/proc/asound/cards", buf, sizeof(buf), &len)) {
      const char* p = buf;
      while (*p != '\0') {
        const char* nl = std::strchr(p, '\n');
        const std::size_t lineLen = nl != nullptr ? static_cast<std::size_t>(nl - p) : std::strlen(p);
        unsigned int cardIdx = 0U;
        if (std::sscanf(p, " %u [", &cardIdx) == 1) {
          ++out_list->totalCount;
          if (out_list->count < kMaxPeripheralItems) {
            RawAudioEndpoint ep{};
            std::snprintf(ep.endpointKey, sizeof(ep.endpointKey), "alsa:card%u", cardIdx);
            const char* dash = std::strstr(p, " - ");
            if (dash != nullptr && dash < p + lineLen) {
              const std::size_t n = static_cast<std::size_t>((p + lineLen) - (dash + 3U));
              const std::size_t c = n < sizeof(ep.name) - 1U ? n : sizeof(ep.name) - 1U;
              std::memcpy(ep.name, dash + 3U, c);
              ep.name[c] = '\0';
            } else {
              std::snprintf(ep.name, sizeof(ep.name), "Sound Card %u", cardIdx);
            }
            ep.direction = 3;
            ep.isDefault = (out_list->count == 0U);
            copyCstr(ep.state, sizeof(ep.state), "available");
            out_list->items[out_list->count++] = ep;
          } else {
            out_list->truncated = true;
          }
        }
        if (nl == nullptr) break;
        p = nl + 1;
      }
    }
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_video_devices(RawVideoDeviceList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawVideoDeviceList{};
#if defined(__linux__)
  if (DIR* dir = opendir("/sys/class/video4linux")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 128U) {
      if (std::strncmp(ent->d_name, "video", 5U) != 0) continue;
      ++scanned;
      char path[320]{};
      char nameBuf[128]{};
      std::snprintf(path, sizeof(path), "/sys/class/video4linux/%s/name", ent->d_name);
      if (!readRegularFileTrimmed(path, nameBuf, sizeof(nameBuf))) continue;
      ++out_list->totalCount;
      if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
      RawVideoCaptureDevice dev{};
      std::snprintf(dev.deviceKey, sizeof(dev.deviceKey), "v4l:%s", ent->d_name);
      copyCstr(dev.name, sizeof(dev.name), nameBuf);
      out_list->items[out_list->count++] = dev;
    }
    closedir(dir);
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_sensors(RawSensorList* out_list) noexcept {
  if (out_list == nullptr) return OFSN_ERR_NULL_PTR;
  *out_list = RawSensorList{};
#if defined(__linux__)
  if (DIR* dir = opendir("/sys/bus/iio/devices")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 128U) {
      if (std::strncmp(ent->d_name, "iio:device", 10U) != 0) continue;
      ++scanned;
      char path[320]{};
      char nameBuf[128]{};
      std::snprintf(path, sizeof(path), "/sys/bus/iio/devices/%s/name", ent->d_name);
      if (!readRegularFileTrimmed(path, nameBuf, sizeof(nameBuf))) continue;
      ++out_list->totalCount;
      if (out_list->count >= kMaxPeripheralItems) { out_list->truncated = true; continue; }
      RawSensorInfo s{};
      std::snprintf(s.sensorKey, sizeof(s.sensorKey), "iio:%s", ent->d_name);
      copyCstr(s.name, sizeof(s.name), nameBuf);
      s.kind = classifySensorKind(s.name);
      s.available = true;
      out_list->items[out_list->count++] = s;
    }
    closedir(dir);
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t query_peripheral_summary(RawPeripheralSummary* out_summary) noexcept {
  if (out_summary == nullptr) return OFSN_ERR_NULL_PTR;
  *out_summary = RawPeripheralSummary{};
#if defined(__linux__)
  // 1. 蓝牙适配器只读摘要（绝不读 address MAC）。
  if (DIR* dir = opendir("/sys/class/bluetooth")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 64U) {
      if (std::strncmp(ent->d_name, "hci", 3U) != 0) continue;
      ++scanned;
      if (out_summary->bluetoothCount >= kMaxSummaryItems) { out_summary->truncated = true; break; }
      RawBluetoothAdapter bt{};
      bt.present = true;
      bt.hasName = true;
      copyCstr(bt.name, sizeof(bt.name), ent->d_name);
      out_summary->bluetoothAdapters[out_summary->bluetoothCount++] = bt;
    }
    closedir(dir);
  }
  // 2. USB 打印设备只读摘要。
  if (DIR* dir = opendir("/sys/class/usbmisc")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 64U) {
      if (std::strncmp(ent->d_name, "lp", 2U) != 0) continue;
      ++scanned;
      if (out_summary->printerCount >= kMaxSummaryItems) { out_summary->truncated = true; break; }
      RawPrinterSummary pr{};
      copyCstr(pr.name, sizeof(pr.name), ent->d_name);
      copyCstr(pr.state, sizeof(pr.state), "ready");
      out_summary->printers[out_summary->printerCount++] = pr;
    }
    closedir(dir);
  }
  // 3. 外置可移动块存储脱敏摘要（绝不读 serial/wwid）。
  if (DIR* dir = opendir("/sys/block")) {
    std::size_t scanned = 0U;
    struct dirent* ent = nullptr;
    while ((ent = readdir(dir)) != nullptr && scanned < 128U) {
      if (ent->d_name[0] == '.') continue;
      ++scanned;
      char path[320]{};
      char val[64]{};
      std::snprintf(path, sizeof(path), "/sys/block/%s/removable", ent->d_name);
      if (!readRegularFileTrimmed(path, val, sizeof(val)) || std::strcmp(val, "1") != 0) continue;
      if (out_summary->storageCount >= kMaxSummaryItems) { out_summary->truncated = true; break; }
      RawExternalStorage es{};
      es.removable = true;
      es.hasBusType = true;
      copyCstr(es.busType, sizeof(es.busType), "block");
      std::snprintf(path, sizeof(path), "/sys/block/%s/device/model", ent->d_name);
      if (readRegularFileTrimmed(path, es.label, sizeof(es.label))) es.hasLabel = true;
      std::snprintf(path, sizeof(path), "/sys/block/%s/size", ent->d_name);
      std::uint64_t sectors = 0U;
      if (readRegularFileTrimmed(path, val, sizeof(val)) && parseUInt64Strict(val, &sectors)) {
        es.hasCapacityBytes = true;
        es.capacityBytes = (sectors > (UINT64_MAX / 512ULL)) ? UINT64_MAX : (sectors * 512ULL);
      }
      std::snprintf(path, sizeof(path), "/sys/block/%s/ro", ent->d_name);
      if (readRegularFileTrimmed(path, val, sizeof(val))) {
        es.hasReadOnly = true;
        es.readOnly = (std::strcmp(val, "1") == 0);
      }
      out_summary->externalStorage[out_summary->storageCount++] = es;
    }
    closedir(dir);
  }
  return OFSN_OK;
#else
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::hardware_peripherals

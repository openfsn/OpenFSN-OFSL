// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// hardware_peripherals 共享 Core（P012–P016 只读脱敏外设枚举：权限纵深校验、敏感字段清洗、规范 JSON 序列化，零 STL/零异常）。
#include "hardware_peripherals_core.h"

#include "../../pal/hardware_peripherals/hardware_peripherals_pal.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

namespace ofsl::hardware_peripherals {
namespace {

namespace pal = ofsl::pal::hardware_peripherals;

constexpr std::size_t kMaxJsonOutBytes = 262'144U;
constexpr const char kPermRead[] = "hardware.peripherals.read";
constexpr std::uint64_t kPermReadLen = sizeof(kPermRead) - 1U;

template <typename T>
class ScopedZeroHeap final {
 public:
  ScopedZeroHeap() noexcept : ptr_(new (std::nothrow) T{}) {}
  ~ScopedZeroHeap() noexcept {
    if (ptr_ != nullptr) {
      ofsl::runtime::l0::secure_zero(ptr_, sizeof(T));
      delete ptr_;
      ptr_ = nullptr;
    }
  }
  ScopedZeroHeap(const ScopedZeroHeap&) = delete;
  ScopedZeroHeap& operator=(const ScopedZeroHeap&) = delete;
  T* get() const noexcept { return ptr_; }

 private:
  T* ptr_ = nullptr;
};

class CanonicalJsonBuf final {
 public:
  CanonicalJsonBuf() noexcept = default;
  ~CanonicalJsonBuf() noexcept {
    if (data_ != nullptr) {
      ofsl::runtime::l0::secure_zero(data_, capacity_);
      delete[] data_;
      data_ = nullptr;
    }
  }
  CanonicalJsonBuf(const CanonicalJsonBuf&) = delete;
  CanonicalJsonBuf& operator=(const CanonicalJsonBuf&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0U) return true;
    if (src == nullptr) return false;
    if (len > kMaxJsonOutBytes || size_ > kMaxJsonOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0U ? 512U : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxJsonOutBytes / 2U) ? (nextCap * 2U) : kMaxJsonOutBytes;
      }
      if (nextCap < needed) return false;
      char* next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0U) std::memcpy(next, data_, size_);
      if (data_ != nullptr) {
        ofsl::runtime::l0::secure_zero(data_, capacity_);
        delete[] data_;
      }
      data_ = next;
      capacity_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* lit) noexcept { return lit != nullptr && append(lit, std::strlen(lit)); }
  bool appendChar(char c) noexcept { return append(&c, 1U); }
  bool appendBool(bool v) noexcept { return appendLit(v ? "true" : "false"); }

  bool appendInt32(std::int32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendUInt32(std::uint32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  // OFSL canonical JSON 规范要求 uint64 序列化为十进制字符串。
  bool appendUInt64Quoted(std::uint64_t value) noexcept {
    char buf[32]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && appendChar('"')
        && append(buf, static_cast<std::size_t>(res.ptr - buf)) && appendChar('"');
  }

  bool appendSanitizedString(const char* src, std::size_t maxLen, const char* fallback) noexcept {
    char clean[160]{};
    const std::size_t cap = maxLen < sizeof(clean) - 1U ? maxLen : sizeof(clean) - 1U;
    std::size_t len = sanitizeField(src, clean, cap);
    if (len == 0U && fallback != nullptr) {
      len = std::strlen(fallback);
      if (len > cap) len = cap;
      std::memcpy(clean, fallback, len);
      clean[len] = '\0';
    }
    return appendJsonString(clean, len);
  }

  bool appendOptionalSanitized(bool present, const char* src, std::size_t maxLen) noexcept {
    if (!present || src == nullptr || src[0] == '\0') return appendLit("null");
    char clean[160]{};
    const std::size_t cap = maxLen < sizeof(clean) - 1U ? maxLen : sizeof(clean) - 1U;
    const std::size_t len = sanitizeField(src, clean, cap);
    if (len == 0U) return appendLit("null");
    return appendJsonString(clean, len);
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0U; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
          : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
      if (esc != nullptr) {
        if (!appendLit(esc)) return false;
      } else if (c < 0x20U) {
        const char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4U) & 0x0FU], kHex[c & 0x0FU]};
        if (!append(u, 6U)) return false;
      } else {
        if (!appendChar(static_cast<char>(c))) return false;
      }
    }
    return appendChar('"');
  }

  const char* data() const noexcept { return data_; }
  std::size_t size() const noexcept { return size_; }

 private:
  // 脱敏清洗：剥除控制符、非法 UTF-8、Windows 设备路径前缀与疑似 MAC/长十六进制硬件序列号片段。
  static bool isHexChar(char c) noexcept {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
  }

  static bool looksLikeMacAddress(const char* s, std::size_t len) noexcept {
    if (len < 17U) return false;
    for (std::size_t i = 0U; i + 17U <= len; ++i) {
      const char sep = s[i + 2U];
      if (sep != ':' && sep != '-') continue;
      bool match = true;
      for (std::size_t k = 0U; k < 6U; ++k) {
        if (!isHexChar(s[i + k * 3U]) || !isHexChar(s[i + k * 3U + 1U])) { match = false; break; }
        if (k < 5U && s[i + k * 3U + 2U] != sep) { match = false; break; }
      }
      if (match) return true;
    }
    return false;
  }

  static std::size_t sanitizeField(const char* src, char* dst, std::size_t cap) noexcept {
    if (src == nullptr || cap == 0U) return 0U;
    std::size_t rawLen = 0U;
    while (rawLen < cap * 2U && src[rawLen] != '\0') ++rawLen;
    if (rawLen == 0U) return 0U;
    if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(src), rawLen)) {
      return 0U;
    }
    // 阻断原始设备接口路径（含硬件实例/序列号）与 MAC 地址泄露。
    if ((rawLen >= 4U && src[0] == '\\' && src[1] == '\\' && (src[2] == '?' || src[2] == '.'))
        || looksLikeMacAddress(src, rawLen)) {
      return 0U;
    }
    std::size_t out = 0U;
    for (std::size_t i = 0U; i < rawLen && out < cap; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      if (c < 0x20U || c == 0x7FU) continue;
      dst[out++] = static_cast<char>(c);
    }
    while (out > 0U && dst[out - 1U] == ' ') --out;
    std::size_t lead = 0U;
    while (lead < out && dst[lead] == ' ') ++lead;
    if (lead > 0U) {
      std::memmove(dst, dst + lead, out - lead);
      out -= lead;
    }
    dst[out] = '\0';
    return out;
  }

  char* data_ = nullptr;
  std::size_t size_ = 0U;
  std::size_t capacity_ = 0U;
};

ofsn_status_t checkContextAndOutParams(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeSt = ofsn_context_check_authorization_route_v1(
      context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeSt != OFSN_OK) return routeSt;
  std::int32_t allowed = 0;
  const ofsn_status_t permSt = ofsn_context_has_permission(context, kPermRead, kPermReadLen, &allowed);
  if (permSt != OFSN_OK) return permSt;
  if (allowed == 0) return OFSN_ERR_PERMISSION_DENIED;
  return OFSN_OK;
}

ofsn_status_t writeJsonOutput(
    const CanonicalJsonBuf& buf,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  *out_len = static_cast<std::uint64_t>(buf.size());
  if (out_buf == nullptr && out_cap == 0U) return OFSN_OK;
  if (out_cap < *out_len) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*out_len > 0U) std::memcpy(out_buf, buf.data(), buf.size());
  return OFSN_OK;
}

std::int32_t clampEnum(std::int32_t val, std::int32_t minVal, std::int32_t maxVal, std::int32_t fallback) noexcept {
  return (val >= minVal && val <= maxVal) ? val : fallback;
}

}  // namespace

ofsn_status_t listHidAndUsb(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  const ofsn_status_t pre = checkContextAndOutParams(context, out_buf, out_cap, out_len);
  if (pre != OFSN_OK) return pre;

  ScopedZeroHeap<pal::RawHidUsbList> raw;
  if (raw.get() == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const ofsn_status_t st = pal::query_hid_usb(raw.get());
  if (st != OFSN_OK) return st;

  const std::size_t count = raw.get()->count <= pal::kMaxPeripheralItems ? raw.get()->count : pal::kMaxPeripheralItems;
  const std::uint64_t totalCount = raw.get()->totalCount >= count ? raw.get()->totalCount : count;

  CanonicalJsonBuf json;
  bool ok = json.appendLit("{\"items\":[");
  for (std::size_t i = 0U; ok && i < count; ++i) {
    const pal::RawHidUsbDevice& it = raw.get()->items[i];
    if (i > 0U) ok = json.appendChar(',');
    // 键按 UTF-8 字典序：busKind, deviceClass, interfaceNumber, isComposite, manufacturer, productId, productName, vendorId
    ok = ok && json.appendLit("{\"busKind\":")
        && json.appendInt32(clampEnum(it.busKind, 1, 6, 6))
        && json.appendLit(",\"deviceClass\":") && json.appendSanitizedString(it.deviceClass, 47U, "unknown")
        && json.appendLit(",\"interfaceNumber\":")
        && (it.hasInterfaceNumber ? json.appendUInt32(it.interfaceNumber) : json.appendLit("null"))
        && json.appendLit(",\"isComposite\":") && json.appendBool(it.isComposite)
        && json.appendLit(",\"manufacturer\":") && json.appendOptionalSanitized(it.hasManufacturer, it.manufacturer, 127U)
        && json.appendLit(",\"productId\":") && json.appendOptionalSanitized(it.hasProductId, it.productId, 15U)
        && json.appendLit(",\"productName\":") && json.appendOptionalSanitized(it.hasProductName, it.productName, 127U)
        && json.appendLit(",\"vendorId\":") && json.appendOptionalSanitized(it.hasVendorId, it.vendorId, 15U)
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"totalCount\":") && json.appendUInt64Quoted(totalCount)
      && json.appendLit(",\"truncated\":") && json.appendBool(raw.get()->truncated)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t listAudioEndpoints(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  const ofsn_status_t pre = checkContextAndOutParams(context, out_buf, out_cap, out_len);
  if (pre != OFSN_OK) return pre;

  ScopedZeroHeap<pal::RawAudioEndpointList> raw;
  if (raw.get() == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const ofsn_status_t st = pal::query_audio_endpoints(raw.get());
  if (st != OFSN_OK) return st;

  const std::size_t count = raw.get()->count <= pal::kMaxPeripheralItems ? raw.get()->count : pal::kMaxPeripheralItems;
  const std::uint64_t totalCount = raw.get()->totalCount >= count ? raw.get()->totalCount : count;

  CanonicalJsonBuf json;
  bool ok = json.appendLit("{\"items\":[");
  for (std::size_t i = 0U; ok && i < count; ++i) {
    const pal::RawAudioEndpoint& it = raw.get()->items[i];
    if (i > 0U) ok = json.appendChar(',');
    // 键按 UTF-8 字典序：channelCount, direction, endpointKey, isDefault, name, sampleRateHz, state
    ok = ok && json.appendLit("{\"channelCount\":")
        && (it.hasChannelCount ? json.appendUInt32(it.channelCount) : json.appendLit("null"))
        && json.appendLit(",\"direction\":") && json.appendInt32(clampEnum(it.direction, 1, 3, 2))
        && json.appendLit(",\"endpointKey\":") && json.appendSanitizedString(it.endpointKey, 63U, "audio:endpoint")
        && json.appendLit(",\"isDefault\":") && json.appendBool(it.isDefault)
        && json.appendLit(",\"name\":") && json.appendSanitizedString(it.name, 127U, "Audio Endpoint")
        && json.appendLit(",\"sampleRateHz\":")
        && (it.hasSampleRateHz ? json.appendUInt32(it.sampleRateHz) : json.appendLit("null"))
        && json.appendLit(",\"state\":") && json.appendSanitizedString(it.state, 31U, "available")
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"totalCount\":") && json.appendUInt64Quoted(totalCount)
      && json.appendLit(",\"truncated\":") && json.appendBool(raw.get()->truncated)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t listVideoCaptureDevices(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  const ofsn_status_t pre = checkContextAndOutParams(context, out_buf, out_cap, out_len);
  if (pre != OFSN_OK) return pre;

  ScopedZeroHeap<pal::RawVideoDeviceList> raw;
  if (raw.get() == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const ofsn_status_t st = pal::query_video_devices(raw.get());
  if (st != OFSN_OK) return st;

  const std::size_t count = raw.get()->count <= pal::kMaxPeripheralItems ? raw.get()->count : pal::kMaxPeripheralItems;
  const std::uint64_t totalCount = raw.get()->totalCount >= count ? raw.get()->totalCount : count;

  CanonicalJsonBuf json;
  bool ok = json.appendLit("{\"items\":[");
  for (std::size_t i = 0U; ok && i < count; ++i) {
    const pal::RawVideoCaptureDevice& it = raw.get()->items[i];
    if (i > 0U) ok = json.appendChar(',');
    // 键按 UTF-8 字典序：deviceKey, integrated, manufacturer, maxFps, maxHeightPixels, maxWidthPixels, name
    ok = ok && json.appendLit("{\"deviceKey\":") && json.appendSanitizedString(it.deviceKey, 63U, "video:device")
        && json.appendLit(",\"integrated\":")
        && (it.hasIntegrated ? json.appendBool(it.integrated) : json.appendLit("null"))
        && json.appendLit(",\"manufacturer\":") && json.appendOptionalSanitized(it.hasManufacturer, it.manufacturer, 127U)
        && json.appendLit(",\"maxFps\":")
        && (it.hasMaxFps ? json.appendUInt32(it.maxFps) : json.appendLit("null"))
        && json.appendLit(",\"maxHeightPixels\":")
        && (it.hasMaxHeightPixels ? json.appendUInt32(it.maxHeightPixels) : json.appendLit("null"))
        && json.appendLit(",\"maxWidthPixels\":")
        && (it.hasMaxWidthPixels ? json.appendUInt32(it.maxWidthPixels) : json.appendLit("null"))
        && json.appendLit(",\"name\":") && json.appendSanitizedString(it.name, 127U, "Video Capture Device")
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"totalCount\":") && json.appendUInt64Quoted(totalCount)
      && json.appendLit(",\"truncated\":") && json.appendBool(raw.get()->truncated)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t listSensors(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  const ofsn_status_t pre = checkContextAndOutParams(context, out_buf, out_cap, out_len);
  if (pre != OFSN_OK) return pre;

  ScopedZeroHeap<pal::RawSensorList> raw;
  if (raw.get() == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const ofsn_status_t st = pal::query_sensors(raw.get());
  if (st != OFSN_OK) return st;

  const std::size_t count = raw.get()->count <= pal::kMaxPeripheralItems ? raw.get()->count : pal::kMaxPeripheralItems;
  const std::uint64_t totalCount = raw.get()->totalCount >= count ? raw.get()->totalCount : count;

  CanonicalJsonBuf json;
  bool ok = json.appendLit("{\"items\":[");
  for (std::size_t i = 0U; ok && i < count; ++i) {
    const pal::RawSensorInfo& it = raw.get()->items[i];
    if (i > 0U) ok = json.appendChar(',');
    // 键按 UTF-8 字典序：available, kind, minDelayUs, name, sensorKey, vendor
    ok = ok && json.appendLit("{\"available\":") && json.appendBool(it.available)
        && json.appendLit(",\"kind\":") && json.appendInt32(clampEnum(it.kind, 1, 8, 8))
        && json.appendLit(",\"minDelayUs\":")
        && (it.hasMinDelayUs ? json.appendUInt32(it.minDelayUs) : json.appendLit("null"))
        && json.appendLit(",\"name\":") && json.appendSanitizedString(it.name, 127U, "Sensor")
        && json.appendLit(",\"sensorKey\":") && json.appendSanitizedString(it.sensorKey, 63U, "sensor:0")
        && json.appendLit(",\"vendor\":") && json.appendOptionalSanitized(it.hasVendor, it.vendor, 127U)
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"totalCount\":") && json.appendUInt64Quoted(totalCount)
      && json.appendLit(",\"truncated\":") && json.appendBool(raw.get()->truncated)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

ofsn_status_t listPeripheralSummary(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  const ofsn_status_t pre = checkContextAndOutParams(context, out_buf, out_cap, out_len);
  if (pre != OFSN_OK) return pre;

  ScopedZeroHeap<pal::RawPeripheralSummary> raw;
  if (raw.get() == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const ofsn_status_t st = pal::query_peripheral_summary(raw.get());
  if (st != OFSN_OK) return st;

  const std::size_t btCount = raw.get()->bluetoothCount <= pal::kMaxSummaryItems ? raw.get()->bluetoothCount : pal::kMaxSummaryItems;
  const std::size_t stCount = raw.get()->storageCount <= pal::kMaxSummaryItems ? raw.get()->storageCount : pal::kMaxSummaryItems;
  const std::size_t prCount = raw.get()->printerCount <= pal::kMaxSummaryItems ? raw.get()->printerCount : pal::kMaxSummaryItems;

  CanonicalJsonBuf json;
  // 顶层键字典序：bluetoothAdapters, externalStorage, printers, truncated
  bool ok = json.appendLit("{\"bluetoothAdapters\":[");
  for (std::size_t i = 0U; ok && i < btCount; ++i) {
    const pal::RawBluetoothAdapter& bt = raw.get()->bluetoothAdapters[i];
    if (i > 0U) ok = json.appendChar(',');
    // 键字典序：lowEnergySupported, name, powered, present
    ok = ok && json.appendLit("{\"lowEnergySupported\":")
        && (bt.hasLowEnergySupported ? json.appendBool(bt.lowEnergySupported) : json.appendLit("null"))
        && json.appendLit(",\"name\":") && json.appendOptionalSanitized(bt.hasName, bt.name, 127U)
        && json.appendLit(",\"powered\":")
        && (bt.hasPowered ? json.appendBool(bt.powered) : json.appendLit("null"))
        && json.appendLit(",\"present\":") && json.appendBool(bt.present)
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"externalStorage\":[");
  for (std::size_t i = 0U; ok && i < stCount; ++i) {
    const pal::RawExternalStorage& es = raw.get()->externalStorage[i];
    if (i > 0U) ok = json.appendChar(',');
    // 键字典序：busType, capacityBytes, label, readOnly, removable
    ok = ok && json.appendLit("{\"busType\":") && json.appendOptionalSanitized(es.hasBusType, es.busType, 31U)
        && json.appendLit(",\"capacityBytes\":")
        && (es.hasCapacityBytes ? json.appendUInt64Quoted(es.capacityBytes) : json.appendLit("null"))
        && json.appendLit(",\"label\":") && json.appendOptionalSanitized(es.hasLabel, es.label, 127U)
        && json.appendLit(",\"readOnly\":")
        && (es.hasReadOnly ? json.appendBool(es.readOnly) : json.appendLit("null"))
        && json.appendLit(",\"removable\":") && json.appendBool(es.removable)
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"printers\":[");
  for (std::size_t i = 0U; ok && i < prCount; ++i) {
    const pal::RawPrinterSummary& pr = raw.get()->printers[i];
    if (i > 0U) ok = json.appendChar(',');
    // 键字典序：isDefault, isNetwork, name, state
    ok = ok && json.appendLit("{\"isDefault\":") && json.appendBool(pr.isDefault)
        && json.appendLit(",\"isNetwork\":") && json.appendBool(pr.isNetwork)
        && json.appendLit(",\"name\":") && json.appendSanitizedString(pr.name, 127U, "Printer")
        && json.appendLit(",\"state\":") && json.appendSanitizedString(pr.state, 31U, "ready")
        && json.appendChar('}');
  }
  ok = ok && json.appendLit("],\"truncated\":") && json.appendBool(raw.get()->truncated)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

}  // namespace ofsl::hardware_peripherals

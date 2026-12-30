// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// hardware P018 多物理电池只读指标枚举共享 Core（复用 hardware.power.read 权限，零未授权 STL、零异常）。
#include "hardware_core.h"

#include "../../pal/hardware/battery_list_pal.hpp"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <new>

namespace ofsl::hardware {
namespace {

constexpr std::size_t kMaxBatteryJsonOutBytes = 65'536U;
constexpr const char kPermPowerRead[] = "hardware.power.read";
constexpr std::uint64_t kPermPowerReadLen = sizeof(kPermPowerRead) - 1U;

class BatteryJsonBuf final {
 public:
  BatteryJsonBuf() noexcept = default;
  ~BatteryJsonBuf() noexcept { delete[] data_; }
  BatteryJsonBuf(const BatteryJsonBuf&) = delete;
  BatteryJsonBuf& operator=(const BatteryJsonBuf&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0U) return true;
    if (src == nullptr || len > kMaxBatteryJsonOutBytes || size_ > kMaxBatteryJsonOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0U ? 256U : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxBatteryJsonOutBytes / 2U) ? (nextCap * 2U) : kMaxBatteryJsonOutBytes;
      }
      if (nextCap < needed) return false;
      char* next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0U) std::memcpy(next, data_, size_);
      delete[] data_;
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

  bool appendUInt32(std::uint32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendOptionalUInt32(bool present, std::uint32_t value) noexcept {
    return present ? appendUInt32(value) : appendLit("null");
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
  char* data_ = nullptr;
  std::size_t size_ = 0U;
  std::size_t capacity_ = 0U;
};

void sanitizeBatteryId(const char* rawId, std::size_t slotIdx, char outId[32]) noexcept {
  std::size_t out = 0U;
  if (rawId != nullptr) {
    for (std::size_t i = 0U; rawId[i] != '\0' && out < 28U; ++i) {
      const char c = rawId[i];
      const bool safe = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
          || (c >= '0' && c <= '9') || c == '-' || c == '_';
      if (safe) outId[out++] = c;
    }
  }
  if (out == 0U) {
    std::snprintf(outId, 32, "battery-%zu", slotIdx);
  } else {
    outId[out] = '\0';
  }
}

ofsn_status_t writeJsonOutput(
    const BatteryJsonBuf& buf,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  *out_len = static_cast<std::uint64_t>(buf.size());
  if (out_buf == nullptr && out_cap == 0U) return OFSN_OK;
  if (out_cap < *out_len) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*out_len > 0U) std::memcpy(out_buf, buf.data(), buf.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t batteryList(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (auth == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  const ofsn_status_t routeSt = ofsn_context_check_authorization_route_v1(
      auth, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
  if (routeSt != OFSN_OK) return routeSt;
  std::int32_t allowed = 0;
  const ofsn_status_t permSt = ofsn_context_has_permission(auth, kPermPowerRead, kPermPowerReadLen, &allowed);
  if (permSt != OFSN_OK) return permSt;
  if (allowed == 0) return OFSN_ERR_PERMISSION_DENIED;

  pal::RawBatteryList raw{};
  const ofsn_status_t palSt = pal::queryPlatformBatteryList(&raw);
  if (palSt != OFSN_OK) return palSt;

  const std::size_t count = raw.count <= pal::kMaxBatterySlots ? raw.count : pal::kMaxBatterySlots;
  BatteryJsonBuf json;
  bool ok = json.appendChar('[');
  for (std::size_t i = 0U; ok && i < count; ++i) {
    const pal::RawBatterySlot& slot = raw.items[i];
    if (i > 0U) ok = json.appendChar(',');
    char safeId[32]{};
    sanitizeBatteryId(slot.id, i, safeId);
    const std::uint32_t level = slot.levelPercent <= 100U ? slot.levelPercent : 100U;
    const std::uint32_t health = slot.healthPercent <= 100U ? slot.healthPercent : 100U;
    // 键按 UTF-8 字典序：charging, cycleCount, designCapacityMwh, fullChargeCapacityMwh, healthPercent, id, levelPercent, present
    ok = ok && json.appendLit("{\"charging\":") && json.appendBool(slot.charging)
        && json.appendLit(",\"cycleCount\":") && json.appendOptionalUInt32(slot.hasCycleCount, slot.cycleCount)
        && json.appendLit(",\"designCapacityMwh\":") && json.appendOptionalUInt32(slot.hasDesignCapacityMwh, slot.designCapacityMwh)
        && json.appendLit(",\"fullChargeCapacityMwh\":") && json.appendOptionalUInt32(slot.hasFullChargeCapacityMwh, slot.fullChargeCapacityMwh)
        && json.appendLit(",\"healthPercent\":") && json.appendOptionalUInt32(slot.hasHealthPercent, health)
        && json.appendLit(",\"id\":") && json.appendJsonString(safeId, std::strlen(safeId))
        && json.appendLit(",\"levelPercent\":") && json.appendOptionalUInt32(slot.hasLevelPercent, level)
        && json.appendLit(",\"present\":") && json.appendBool(slot.present)
        && json.appendChar('}');
  }
  ok = ok && json.appendChar(']');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

}  // namespace ofsl::hardware

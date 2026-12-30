// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// hardware 电源信息与总入口共享 Core（RAM / CPU 委托 + Power.info，零 STL findings、零异常）。

#include "hardware_core.h"

#include "../../pal/hardware/power_info_pal.hpp"
#include "../../runtime/ofsn_status.h"
#include "../../runtime/ofsn_utf8.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

namespace ofsl::hardware {
namespace {

constexpr std::size_t kMaxJsonOutBytes = 65'536u;

class CanonicalBuffer final {
public:
  CanonicalBuffer() noexcept = default;
  ~CanonicalBuffer() noexcept { delete[] data_; }
  CanonicalBuffer(const CanonicalBuffer&) = delete;
  CanonicalBuffer& operator=(const CanonicalBuffer&) = delete;

  bool append(const char* src, std::size_t len) noexcept {
    if (len == 0u) return true;
    if (len > kMaxJsonOutBytes || size_ > kMaxJsonOutBytes - len) return false;
    const std::size_t needed = size_ + len;
    if (needed > capacity_) {
      std::size_t nextCap = capacity_ == 0u ? 256u : capacity_;
      while (nextCap < needed) {
        nextCap = (nextCap <= kMaxJsonOutBytes / 2u) ? (nextCap * 2u) : kMaxJsonOutBytes;
      }
      if (nextCap < needed) return false;
      char* next = new (std::nothrow) char[nextCap];
      if (next == nullptr) return false;
      if (size_ > 0u) std::memcpy(next, data_, size_);
      delete[] data_;
      data_ = next;
      capacity_ = nextCap;
    }
    std::memcpy(data_ + size_, src, len);
    size_ += len;
    return true;
  }

  bool appendLit(const char* lit) noexcept { return append(lit, std::strlen(lit)); }
  bool appendChar(char c) noexcept { return append(&c, 1u); }

  bool appendUInt32(std::uint32_t value) noexcept {
    char buf[16]{};
    const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
    return res.ec == std::errc{} && append(buf, static_cast<std::size_t>(res.ptr - buf));
  }

  bool appendJsonString(const char* src, std::size_t len) noexcept {
    if (!appendChar('"')) return false;
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0; i < len; ++i) {
      const unsigned char c = static_cast<unsigned char>(src[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b"
          : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
      if (esc != nullptr) {
        if (!appendLit(esc)) return false;
      } else if (c < 0x20u) {
        const char u[6] = {'\\', 'u', '0', '0', kHex[(c >> 4u) & 0x0Fu], kHex[c & 0x0Fu]};
        if (!append(u, 6u)) return false;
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
  std::size_t size_ = 0;
  std::size_t capacity_ = 0;
};

ofsn_status_t writeJsonOutput(
    const CanonicalBuffer& buf, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept {
  *outLen = static_cast<std::uint64_t>(buf.size());
  if (outBuf == nullptr && outCap == 0u) return OFSN_OK;
  if (outCap < *outLen) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (*outLen > 0u) std::memcpy(outBuf, buf.data(), buf.size());
  return OFSN_OK;
}

}  // namespace

ofsn_status_t ramInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  static RAMCore core;
  return core.queryJson(
      query,
      query_len,
      pal::defaultRAMInfoProvider(),
      out_buf,
      out_cap,
      out_len);
}

ofsn_status_t cpuList(
    const ofsn_context_t* auth,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  static CPUListCore core;
  return core.listJson(
      options,
      options_len,
      pal::defaultCPUListProvider(),
      out_buf,
      out_cap,
      out_len);
}

ofsn_status_t powerInfo(
    const ofsn_context_t* auth,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  static_cast<void>(auth);
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0;
  if (out_buf == nullptr && out_cap != 0u) return OFSN_ERR_NULL_PTR;

  pal::RawPowerInfo raw{};
  const ofsn_status_t palSt = pal::queryPlatformPowerInfo(&raw);
  if (palSt != OFSN_OK) return palSt;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(raw.powerSource), raw.powerSourceLen)) {
    return OFSN_ERR_INTERNAL;
  }

  // 键严格按 UTF-8 字典序排列：acOnline, batteryPercent, batteryPresent, charging, powerSource
  CanonicalBuffer json;
  const bool ok = json.appendLit("{\"acOnline\":")
      && (raw.hasAcOnline ? json.appendLit(raw.acOnline ? "true" : "false") : json.appendLit("null"))
      && json.appendLit(",\"batteryPercent\":")
      && (raw.hasBatteryPercent ? json.appendUInt32(raw.batteryPercent) : json.appendLit("null"))
      && json.appendLit(",\"batteryPresent\":") && json.appendLit(raw.batteryPresent ? "true" : "false")
      && json.appendLit(",\"charging\":")
      && (raw.hasCharging ? json.appendLit(raw.charging ? "true" : "false") : json.appendLit("null"))
      && json.appendLit(",\"powerSource\":") && json.appendJsonString(raw.powerSource, raw.powerSourceLen)
      && json.appendChar('}');
  if (!ok) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return writeJsonOutput(json, out_buf, out_cap, out_len);
}

}  // namespace ofsl::hardware

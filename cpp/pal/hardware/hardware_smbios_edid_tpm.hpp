// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
// Layer 0/1 硬件二进制协议解析器：DMTF DSP0134 SMBIOS、VESA EDID、TPM 2.0 方案 A 原始命令帧
// 与物理 OEM / VM 厂商交叉判定（零 STL、零异常、供多端 PAL 与双轨 Fuzz 共用）。
#ifndef OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_SMBIOS_EDID_TPM_HPP_
#define OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_SMBIOS_EDID_TPM_HPP_

#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::hardware::proto {

inline constexpr std::size_t kMaxSmbiosInputBytes = 1024U * 1024U;
inline constexpr std::size_t kMaxEdidInputBytes = 1024U * 1024U;
inline constexpr std::size_t kMaxTpmRespBytes = 4096U;
inline constexpr std::uint32_t kTpmEkRsaHandle = 0x81010001U;
inline constexpr std::uint32_t kTpmEkEccHandle = 0x81010002U;

// SMBIOS Type 0/1/2 解析结果（析构时自动使用 secure_zero 擦除序列号与 UUID 字段）。
struct SmbiosParsedInfo final {
  char biosVendor[128]{};
  char biosVersion[128]{};
  char biosReleaseDate[64]{};
  char systemManufacturer[128]{};
  char systemProduct[128]{};
  char systemSerial[128]{};
  char systemUuid[64]{};
  char boardManufacturer[128]{};
  char boardProduct[128]{};
  char boardSerial[128]{};
  bool valid = false;

  SmbiosParsedInfo() noexcept = default;
  SmbiosParsedInfo(const SmbiosParsedInfo&) noexcept = default;
  SmbiosParsedInfo& operator=(const SmbiosParsedInfo&) noexcept = default;
  ~SmbiosParsedInfo() noexcept;
};

// EDID 显示面板基础画像（严格不提取任何显示器序列号块）。
struct EdidParsedPanel final {
  char manufacturerCode[4]{};
  std::uint16_t productCode = 0U;
  std::uint16_t manufactureYear = 0U;
  std::uint32_t widthCm = 0U;
  std::uint32_t heightCm = 0U;
  std::uint32_t preferredWidthPx = 0U;
  std::uint32_t preferredHeightPx = 0U;
  bool checksumValid = false;
  bool valid = false;
};

ofsn_status_t parseRawSmbiosTable(const std::uint8_t* data, std::size_t len, SmbiosParsedInfo* out) noexcept;
ofsn_status_t parseEdidBlock(const std::uint8_t* data, std::size_t len, EdidParsedPanel* out) noexcept;
std::size_t buildTpm2ReadPublicCommand(std::uint32_t handle, std::uint8_t outBuf[14]) noexcept;
ofsn_status_t parseTpm2ReadPublicResponseAndHashEk(
    const std::uint8_t* resp, std::size_t respLen,
    char outDigestHex65[65], std::uint32_t* outTpmRc) noexcept;
bool isKnownVmSmbiosVendor(const char* vendor, const char* product) noexcept;
bool isKnownPhysicalOemVendor(const char* vendor) noexcept;

}  // namespace ofsl::hardware::proto

#endif  // OPENFSN_OFSL_CPP_PAL_HARDWARE_HARDWARE_SMBIOS_EDID_TPM_HPP_

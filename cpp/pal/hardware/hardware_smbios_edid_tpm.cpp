// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
// Layer 0/1 硬件二进制协议解析器实现：SMBIOS / EDID / TPM 2.0 原始命令帧（零 STL、零异常）。
#include "hardware_smbios_edid_tpm.hpp"

#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::hardware::proto {
namespace {

std::uint16_t loadBe16(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint16_t>(
      (static_cast<std::uint16_t>(p[0]) << 8U) | static_cast<std::uint16_t>(p[1]));
}

std::uint32_t loadBe32(const std::uint8_t* const p) noexcept {
  return (static_cast<std::uint32_t>(p[0]) << 24U)
      | (static_cast<std::uint32_t>(p[1]) << 16U)
      | (static_cast<std::uint32_t>(p[2]) << 8U)
      | static_cast<std::uint32_t>(p[3]);
}

std::uint32_t loadLe32(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint32_t>(p[0])
      | (static_cast<std::uint32_t>(p[1]) << 8U)
      | (static_cast<std::uint32_t>(p[2]) << 16U)
      | (static_cast<std::uint32_t>(p[3]) << 24U);
}

void storeBe16(std::uint8_t* const p, const std::uint16_t v) noexcept {
  p[0] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  p[1] = static_cast<std::uint8_t>(v & 0xFFU);
}

void storeBe32(std::uint8_t* const p, const std::uint32_t v) noexcept {
  p[0] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
  p[1] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
  p[2] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  p[3] = static_cast<std::uint8_t>(v & 0xFFU);
}

unsigned char toAsciiLower(const unsigned char c) noexcept {
  if (c >= static_cast<unsigned char>('A') && c <= static_cast<unsigned char>('Z')) {
    return static_cast<unsigned char>(c + ('a' - 'A'));
  }
  return c;
}

bool isAsciiAlphaNum(const unsigned char c) noexcept {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
}

bool containsAsciiCaseInsensitive(const char* const haystack, const char* const needle) noexcept {
  if (haystack == nullptr || needle == nullptr) return false;
  const std::size_t hLen = std::strlen(haystack);
  const std::size_t nLen = std::strlen(needle);
  if (nLen == 0U || hLen < nLen) return false;
  const std::size_t limit = hLen - nLen;
  for (std::size_t i = 0U; i <= limit; ++i) {
    bool match = true;
    for (std::size_t j = 0U; j < nLen; ++j) {
      if (toAsciiLower(static_cast<unsigned char>(haystack[i + j]))
          != toAsciiLower(static_cast<unsigned char>(needle[j]))) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

// 词边界大小写不敏感匹配，避免短厂商词（如 "hp"）误匹配无关单词。
bool containsAsciiWordCaseInsensitive(const char* const haystack, const char* const word) noexcept {
  if (haystack == nullptr || word == nullptr) return false;
  const std::size_t hLen = std::strlen(haystack);
  const std::size_t wLen = std::strlen(word);
  if (wLen == 0U || hLen < wLen) return false;
  const std::size_t limit = hLen - wLen;
  for (std::size_t i = 0U; i <= limit; ++i) {
    if (i > 0U && isAsciiAlphaNum(static_cast<unsigned char>(haystack[i - 1U]))) continue;
    if (i + wLen < hLen && isAsciiAlphaNum(static_cast<unsigned char>(haystack[i + wLen]))) continue;
    bool match = true;
    for (std::size_t j = 0U; j < wLen; ++j) {
      if (toAsciiLower(static_cast<unsigned char>(haystack[i + j]))
          != toAsciiLower(static_cast<unsigned char>(word[j]))) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

// 校验并获取单条严格 UTF-8 序列字节宽度（拒绝过长编码、代理项与越界码点）。
std::size_t strictUtf8CharWidth(const std::uint8_t* const s, const std::size_t rem) noexcept {
  if (rem == 0U) return 0U;
  const std::uint8_t b0 = s[0];
  if (b0 < 0x80U) return 1U;
  if (b0 >= 0xC2U && b0 <= 0xDFU) {
    if (rem < 2U) return 0U;
    return (s[1] & 0xC0U) == 0x80U ? 2U : 0U;
  }
  if (b0 >= 0xE0U && b0 <= 0xEFU) {
    if (rem < 3U) return 0U;
    const std::uint8_t b1 = s[1];
    const std::uint8_t b2 = s[2];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return 0U;
    if (b0 == 0xE0U && b1 < 0xA0U) return 0U;
    if (b0 == 0xEDU && b1 >= 0xA0U) return 0U;
    return 3U;
  }
  if (b0 >= 0xF0U && b0 <= 0xF4U) {
    if (rem < 4U) return 0U;
    const std::uint8_t b1 = s[1];
    const std::uint8_t b2 = s[2];
    const std::uint8_t b3 = s[3];
    if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) return 0U;
    if (b0 == 0xF0U && b1 < 0x90U) return 0U;
    if (b0 == 0xF4U && b1 > 0x8FU) return 0U;
    return 4U;
  }
  return 0U;
}

// 净化 SMBIOS 文本：剔除控制字符与非合法 UTF-8 字节，并修剪首尾空白。
void copySanitizedSmbiosText(
    const std::uint8_t* const src,
    const std::size_t srcLen,
    char* const dst,
    const std::size_t dstCap) noexcept {
  if (dst == nullptr || dstCap == 0U) return;
  std::memset(dst, 0, dstCap);
  if (src == nullptr || srcLen == 0U) return;

  std::size_t written = 0U;
  std::size_t i = 0U;
  while (i < srcLen && written + 1U < dstCap) {
    const std::uint8_t b = src[i];
    if (b < 0x80U) {
      if (b >= 0x20U && b != 0x7FU) {
        dst[written++] = static_cast<char>(b);
      }
      ++i;
      continue;
    }
    const std::size_t w = strictUtf8CharWidth(src + i, srcLen - i);
    if (w == 0U) {
      ++i;
      continue;
    }
    if (written + w >= dstCap) break;
    std::memcpy(dst + written, src + i, w);
    written += w;
    i += w;
  }
  dst[written] = '\0';

  // 修剪首尾 ASCII 空白。
  std::size_t start = 0U;
  while (start < written && dst[start] == ' ') ++start;
  std::size_t end = written;
  while (end > start && dst[end - 1U] == ' ') --end;
  const std::size_t trimmed = end - start;
  if (start > 0U && trimmed > 0U) {
    std::memmove(dst, dst + start, trimmed);
  }
  dst[trimmed] = '\0';
  if (trimmed + 1U < dstCap) {
    std::memset(dst + trimmed + 1U, 0, dstCap - trimmed - 1U);
  }
}

// 按 1-based 索引在 SMBIOS 字符串区定位并净化拷贝字符串（全边界防护）。
void extractSmbiosString(
    const std::uint8_t* const data,
    const std::size_t strStart,
    const std::size_t strEnd,
    const std::uint8_t index1Based,
    char* const dst,
    const std::size_t dstCap) noexcept {
  if (index1Based == 0U || strStart >= strEnd || dst == nullptr || dstCap == 0U) return;
  std::size_t curIdx = 1U;
  std::size_t pos = strStart;
  while (pos < strEnd) {
    std::size_t segEnd = pos;
    while (segEnd < strEnd && data[segEnd] != 0U) ++segEnd;
    if (curIdx == static_cast<std::size_t>(index1Based)) {
      copySanitizedSmbiosText(data + pos, segEnd - pos, dst, dstCap);
      return;
    }
    if (segEnd >= strEnd) break;
    pos = segEnd + 1U;
    if (pos < strEnd && data[pos] == 0U) break;
    ++curIdx;
  }
}

// 按 DMTF DSP0134 >= 2.6 与 RFC 4122 小端前缀规则格式化 16 字节系统 UUID。
void formatSmbiosUuid(const std::uint8_t uuid[16], char out[64]) noexcept {
  std::memset(out, 0, 64U);
  static constexpr char kHex[] = "0123456789abcdef";
  static constexpr std::size_t kOrder[16] = {
      3U, 2U, 1U, 0U,
      5U, 4U,
      7U, 6U,
      8U, 9U,
      10U, 11U, 12U, 13U, 14U, 15U,
  };
  std::size_t pos = 0U;
  for (std::size_t i = 0U; i < 16U; ++i) {
    if (i == 4U || i == 6U || i == 8U || i == 10U) {
      out[pos++] = '-';
    }
    const std::uint8_t b = uuid[kOrder[i]];
    out[pos++] = kHex[(b >> 4U) & 0x0FU];
    out[pos++] = kHex[b & 0x0FU];
  }
  out[pos] = '\0';
}

void resetSmbiosInfo(SmbiosParsedInfo* const out) noexcept {
  ofsl::runtime::l0::secure_zero(out->systemSerial, sizeof(out->systemSerial));
  ofsl::runtime::l0::secure_zero(out->systemUuid, sizeof(out->systemUuid));
  ofsl::runtime::l0::secure_zero(out->boardSerial, sizeof(out->boardSerial));
  std::memset(out->biosVendor, 0, sizeof(out->biosVendor));
  std::memset(out->biosVersion, 0, sizeof(out->biosVersion));
  std::memset(out->biosReleaseDate, 0, sizeof(out->biosReleaseDate));
  std::memset(out->systemManufacturer, 0, sizeof(out->systemManufacturer));
  std::memset(out->systemProduct, 0, sizeof(out->systemProduct));
  std::memset(out->boardManufacturer, 0, sizeof(out->boardManufacturer));
  std::memset(out->boardProduct, 0, sizeof(out->boardProduct));
  out->valid = false;
}

}  // namespace

SmbiosParsedInfo::~SmbiosParsedInfo() noexcept {
  ofsl::runtime::l0::secure_zero(systemSerial, sizeof(systemSerial));
  ofsl::runtime::l0::secure_zero(systemUuid, sizeof(systemUuid));
  ofsl::runtime::l0::secure_zero(boardSerial, sizeof(boardSerial));
}

ofsn_status_t parseRawSmbiosTable(
    const std::uint8_t* const data,
    const std::size_t len,
    SmbiosParsedInfo* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  resetSmbiosInfo(out);
  if (data == nullptr || len < 4U || len > kMaxSmbiosInputBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::size_t pos = 0U;
  std::size_t end = len;

  // 自动识别 Windows GetSystemFirmwareTable('RSMB') 返回的 RawSMBIOSData 8 字节封装头。
  if (len >= 12U) {
    const std::uint8_t majorVer = data[1];
    const std::uint32_t rawTableLen = loadLe32(data + 4U);
    if (majorVer >= 2U && majorVer <= 9U
        && rawTableLen >= 4U
        && static_cast<std::size_t>(rawTableLen) == (len - 8U)) {
      pos = 8U;
      end = 8U + static_cast<std::size_t>(rawTableLen);
    }
  }

  bool parsedAny = false;
  std::size_t structCount = 0U;
  static constexpr std::size_t kMaxStructures = 4096U;

  while (pos + 4U <= end && structCount < kMaxStructures) {
    ++structCount;
    const std::uint8_t type = data[pos];
    const std::uint8_t fmtLen = data[pos + 1U];
    if (fmtLen < 4U || static_cast<std::size_t>(fmtLen) > (end - pos)) {
      break;
    }

    const std::size_t strStart = pos + static_cast<std::size_t>(fmtLen);
    if (strStart + 2U > end) {
      break;
    }

    std::size_t strEnd = strStart;
    std::size_t nextPos = end;
    if (data[strStart] == 0U && data[strStart + 1U] == 0U) {
      strEnd = strStart;
      nextPos = strStart + 2U;
    } else {
      bool foundTerminator = false;
      std::size_t scan = strStart;
      while (scan + 1U < end) {
        if (data[scan] == 0U && data[scan + 1U] == 0U) {
          strEnd = scan + 1U;
          nextPos = scan + 2U;
          foundTerminator = true;
          break;
        }
        ++scan;
      }
      if (!foundTerminator) {
        strEnd = end;
        nextPos = end;
      }
    }

    if (type == 0U) {
      // Type 0: BIOS Information
      if (fmtLen >= 0x05U) {
        extractSmbiosString(data, strStart, strEnd, data[pos + 0x04U], out->biosVendor, sizeof(out->biosVendor));
      }
      if (fmtLen >= 0x06U) {
        extractSmbiosString(data, strStart, strEnd, data[pos + 0x05U], out->biosVersion, sizeof(out->biosVersion));
      }
      if (fmtLen >= 0x09U) {
        extractSmbiosString(data, strStart, strEnd, data[pos + 0x08U], out->biosReleaseDate, sizeof(out->biosReleaseDate));
      }
      parsedAny = true;
    } else if (type == 1U) {
      // Type 1: System Information
      if (fmtLen >= 0x05U) {
        extractSmbiosString(
            data, strStart, strEnd, data[pos + 0x04U], out->systemManufacturer, sizeof(out->systemManufacturer));
      }
      if (fmtLen >= 0x06U) {
        extractSmbiosString(
            data, strStart, strEnd, data[pos + 0x05U], out->systemProduct, sizeof(out->systemProduct));
      }
      if (fmtLen >= 0x08U) {
        extractSmbiosString(
            data, strStart, strEnd, data[pos + 0x07U], out->systemSerial, sizeof(out->systemSerial));
      }
      if (fmtLen >= 0x18U) {
        formatSmbiosUuid(data + pos + 0x08U, out->systemUuid);
      }
      parsedAny = true;
    } else if (type == 2U) {
      // Type 2: Baseboard Information
      if (fmtLen >= 0x05U) {
        extractSmbiosString(
            data, strStart, strEnd, data[pos + 0x04U], out->boardManufacturer, sizeof(out->boardManufacturer));
      }
      if (fmtLen >= 0x06U) {
        extractSmbiosString(
            data, strStart, strEnd, data[pos + 0x05U], out->boardProduct, sizeof(out->boardProduct));
      }
      if (fmtLen >= 0x08U) {
        extractSmbiosString(
            data, strStart, strEnd, data[pos + 0x07U], out->boardSerial, sizeof(out->boardSerial));
      }
      parsedAny = true;
    } else if (type == 127U) {
      // Type 127: End-of-Table
      parsedAny = true;
      break;
    }

    if (nextPos <= pos) break;
    pos = nextPos;
  }

  out->valid = parsedAny;
  return parsedAny ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

ofsn_status_t parseEdidBlock(
    const std::uint8_t* const data,
    const std::size_t len,
    EdidParsedPanel* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = EdidParsedPanel{};
  if (data == nullptr || len < 128U || len > kMaxEdidInputBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  static constexpr std::uint8_t kEdidHeader[8] = {
      0x00U, 0xFFU, 0xFFU, 0xFFU, 0xFFU, 0xFFU, 0xFFU, 0x00U};
  if (std::memcmp(data, kEdidHeader, sizeof(kEdidHeader)) != 0) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::uint32_t sum = 0U;
  for (std::size_t i = 0U; i < 128U; ++i) {
    sum += static_cast<std::uint32_t>(data[i]);
  }
  out->checksumValid = ((sum & 0xFFU) == 0U);
  if (!out->checksumValid) {
    return OFSN_ERR_INVALID_ARG;
  }

  // 解析大端 3 字母 PNP 厂商码（每个 5 位分量合法值域为 1..26 -> 'A'..'Z'）。
  const std::uint16_t pnp = loadBe16(data + 8U);
  const std::uint16_t c0 = static_cast<std::uint16_t>((pnp >> 10U) & 0x1FU);
  const std::uint16_t c1 = static_cast<std::uint16_t>((pnp >> 5U) & 0x1FU);
  const std::uint16_t c2 = static_cast<std::uint16_t>(pnp & 0x1FU);
  if (c0 < 1U || c0 > 26U || c1 < 1U || c1 > 26U || c2 < 1U || c2 > 26U) {
    return OFSN_ERR_INVALID_ARG;
  }
  out->manufacturerCode[0] = static_cast<char>('A' + (c0 - 1U));
  out->manufacturerCode[1] = static_cast<char>('A' + (c1 - 1U));
  out->manufacturerCode[2] = static_cast<char>('A' + (c2 - 1U));
  out->manufacturerCode[3] = '\0';

  out->productCode = static_cast<std::uint16_t>(
      static_cast<std::uint16_t>(data[10]) | (static_cast<std::uint16_t>(data[11]) << 8U));
  out->manufactureYear = static_cast<std::uint16_t>(1990U + static_cast<std::uint16_t>(data[17]));
  out->widthCm = static_cast<std::uint32_t>(data[21]);
  out->heightCm = static_cast<std::uint32_t>(data[22]);

  // 仅当首条块（bytes 54..71）的像素时钟非零时才属于 Detailed Timing Descriptor；严禁解析序列号块。
  if (data[54] != 0U || data[55] != 0U) {
    out->preferredWidthPx = static_cast<std::uint32_t>(data[56])
        | (static_cast<std::uint32_t>(data[58] & 0xF0U) << 4U);
    out->preferredHeightPx = static_cast<std::uint32_t>(data[59])
        | (static_cast<std::uint32_t>(data[61] & 0xF0U) << 4U);
  }

  out->valid = true;
  return OFSN_OK;
}

std::size_t buildTpm2ReadPublicCommand(const std::uint32_t handle, std::uint8_t outBuf[14]) noexcept {
  if (outBuf == nullptr) return 0U;
  storeBe16(outBuf + 0U, 0x8001U);       // TPM_ST_NO_SESSIONS
  storeBe32(outBuf + 2U, 14U);           // commandSize
  storeBe32(outBuf + 6U, 0x00000173U);   // TPM2_CC_ReadPublic
  storeBe32(outBuf + 10U, handle);       // objectHandle
  return 14U;
}

ofsn_status_t parseTpm2ReadPublicResponseAndHashEk(
    const std::uint8_t* const resp,
    const std::size_t respLen,
    char outDigestHex65[65],
    std::uint32_t* const outTpmRc) noexcept {
  if (outDigestHex65 == nullptr) return OFSN_ERR_NULL_PTR;
  outDigestHex65[0] = '\0';
  if (outTpmRc != nullptr) *outTpmRc = 0U;
  if (resp == nullptr || respLen < 10U || respLen > kMaxTpmRespBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  const std::uint16_t tag = loadBe16(resp + 0U);
  const std::uint32_t size = loadBe32(resp + 2U);
  const std::uint32_t rc = loadBe32(resp + 6U);
  if (outTpmRc != nullptr) *outTpmRc = rc;

  if (tag != 0x8001U || size < 10U || static_cast<std::size_t>(size) > respLen) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (rc != 0U) {
    return OFSN_ERR_NOT_SUPPORTED;
  }

  // 解析 TPM2B_PUBLIC：2 字节大端长度 + TPMT_PUBLIC 载荷，严格防溢出与越界读取。
  if (size < 12U) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::uint16_t pubSize = loadBe16(resp + 10U);
  const std::size_t payloadAvail = static_cast<std::size_t>(size) - 12U;
  if (pubSize == 0U || static_cast<std::size_t>(pubSize) > payloadAvail) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsl::runtime::InternalSha256 sha;
  sha.update(resp + 12U, static_cast<std::size_t>(pubSize));
  sha.finalHex(outDigestHex65);
  return OFSN_OK;
}

bool isKnownVmSmbiosVendor(const char* const vendor, const char* const product) noexcept {
  static constexpr const char* kVmMarkers[] = {
      "vmware",
      "virtualbox",
      "innotek",
      "qemu",
      "kvm",
      "bochs",
      "xen",
      "parallels",
      "bhyve",
      "amazon ec2",
      "google compute engine",
      "microsoft corporation virtual machine",
  };

  for (std::size_t i = 0U; i < sizeof(kVmMarkers) / sizeof(kVmMarkers[0]); ++i) {
    if (containsAsciiCaseInsensitive(vendor, kVmMarkers[i])
        || containsAsciiCaseInsensitive(product, kVmMarkers[i])) {
      return true;
    }
  }

  // Hyper-V Guest 常见组合：vendor="Microsoft Corporation" 且 product="Virtual Machine"（不误伤物理 Surface）。
  if (containsAsciiCaseInsensitive(vendor, "microsoft")
      && containsAsciiCaseInsensitive(product, "virtual machine")) {
    return true;
  }
  return false;
}

bool isKnownPhysicalOemVendor(const char* const vendor) noexcept {
  if (vendor == nullptr || vendor[0] == '\0') return false;
  if (isKnownVmSmbiosVendor(vendor, nullptr)) return false;

  static constexpr const char* kOemSubstringVendors[] = {
      "lenovo",
      "dell",
      "hewlett-packard",
      "asus",
      "asustek",
      "micro-star",
      "gigabyte",
      "acer",
      "apple",
      "supermicro",
      "intel",
      "huawei",
      "xiaomi",
      "thinkpad",
      "razer",
      "framework",
  };
  for (std::size_t i = 0U; i < sizeof(kOemSubstringVendors) / sizeof(kOemSubstringVendors[0]); ++i) {
    if (containsAsciiCaseInsensitive(vendor, kOemSubstringVendors[i])) {
      return true;
    }
  }

  // 短厂商缩写使用词边界匹配，避免误判无关字符串。
  static constexpr const char* kOemWordVendors[] = {
      "hp",
      "msi",
      "amd",
  };
  for (std::size_t i = 0U; i < sizeof(kOemWordVendors) / sizeof(kOemWordVendors[0]); ++i) {
    if (containsAsciiWordCaseInsensitive(vendor, kOemWordVendors[i])) {
      return true;
    }
  }
  return false;
}

}  // namespace ofsl::hardware::proto

// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave1a-device-identity-pure
// Layer 0/1 硬件设备指纹脱敏原语实现（零 STL 容器、零异常、全程防死存储清零）。
#include "hardware_identity_l0.hpp"

#include "../../runtime/ofsn_internal_sha256.hpp"
#include "../../runtime/ofsn_l0_security.hpp"

#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

#if !defined(__EMSCRIPTEN__)
#include <mutex>
#endif

namespace ofsl::hardware::l0 {
namespace {

inline constexpr std::size_t kTpmMaxCallsPerMinDefault = 30U;
inline constexpr std::uint64_t kTpmMaxCallsPerMinWindowMs = 60000ULL;
inline constexpr std::size_t kKindMin = 1U;
inline constexpr std::size_t kKindMax = 10U;

unsigned char toAsciiLower(const unsigned char c) noexcept {
  if (c >= static_cast<unsigned char>('A') && c <= static_cast<unsigned char>('Z')) {
    return static_cast<unsigned char>(c + ('a' - 'A'));
  }
  return c;
}

bool isTrimmedSpaceOrControl(const unsigned char c) noexcept {
  return c <= 0x20U || c == 0x7FU;
}

// 去除输入首尾空白与控制字符，返回有效切片范围。
void trimWhitespaceAndControl(
    const char* value,
    const std::size_t len,
    const char** outStart,
    std::size_t* outLen) noexcept {
  if (value == nullptr || len == 0U) {
    *outStart = nullptr;
    *outLen = 0U;
    return;
  }
  std::size_t begin = 0U;
  std::size_t end = len;
  while (begin < end && isTrimmedSpaceOrControl(static_cast<unsigned char>(value[begin]))) {
    ++begin;
  }
  while (end > begin && isTrimmedSpaceOrControl(static_cast<unsigned char>(value[end - 1U]))) {
    --end;
  }
  *outStart = value + begin;
  *outLen = end - begin;
}

// 大小写不敏感子串匹配（仅 ASCII 关键词，避免区域设置依赖）。
bool containsAsciiCaseInsensitive(
    const char* haystack,
    const std::size_t haystackLen,
    const char* needle) noexcept {
  if (haystack == nullptr || needle == nullptr) return false;
  const std::size_t needleLen = std::strlen(needle);
  if (needleLen == 0U || haystackLen < needleLen) return false;
  const std::size_t limit = haystackLen - needleLen;
  for (std::size_t i = 0U; i <= limit; ++i) {
    bool match = true;
    for (std::size_t j = 0U; j < needleLen; ++j) {
      const unsigned char hc = toAsciiLower(static_cast<unsigned char>(haystack[i + j]));
      const unsigned char nc = toAsciiLower(static_cast<unsigned char>(needle[j]));
      if (hc != nc) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

// 判断字符串是否全部由单一弱占位字符与可选分隔符组成（覆盖全 0 / 全 F UUID 等）。
bool isUniformWeakPattern(const char* ptr, const std::size_t len) noexcept {
  bool allZeroWithSep = true;
  bool hasZero = false;
  bool allFWithSep = true;
  bool hasF = false;
  bool allX = true;
  bool allDash = true;
  bool allSpace = true;

  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char lc = toAsciiLower(static_cast<unsigned char>(ptr[i]));
    const bool isSep = (lc == '-' || lc == ':' || lc == ' ' || lc == '_');
    if (lc == '0') {
      hasZero = true;
    } else if (!isSep) {
      allZeroWithSep = false;
    }
    if (lc == 'f') {
      hasF = true;
    } else if (!isSep) {
      allFWithSep = false;
    }
    if (lc != 'x') allX = false;
    if (lc != '-') allDash = false;
    if (lc != ' ') allSpace = false;
  }

  return (allZeroWithSep && hasZero)
      || (allFWithSep && hasF)
      || allX
      || allDash
      || allSpace;
}

void copySourceTagBounded(const char* src, char dst[64]) noexcept {
  std::memset(dst, 0, 64U);
  if (src == nullptr || src[0] == '\0') {
    static constexpr char kDefaultTag[] = "unknown";
    std::memcpy(dst, kDefaultTag, sizeof(kDefaultTag));
    return;
  }
  std::size_t i = 0U;
  for (; i < 63U && src[i] != '\0'; ++i) {
    const unsigned char c = static_cast<unsigned char>(src[i]);
    dst[i] = (c < 0x20U || c == 0x7FU) ? '_' : src[i];
  }
  dst[i] = '\0';
}

struct TpmRateLimiterState final {
#if !defined(__EMSCRIPTEN__)
  std::mutex mutex;
#endif
  std::uint64_t timestamps[kTpmMaxCallsPerMinDefault]{};
  std::size_t head = 0U;
  std::size_t count = 0U;
};

TpmRateLimiterState& tpmRateLimiter() noexcept {
  static TpmRateLimiterState state;
  return state;
}

}  // namespace

std::uint32_t baselineWeightForKind(const ComponentKind kind) noexcept {
  switch (kind) {
    case ComponentKind::TPM_EK_DIGEST: return 35U;
    case ComponentKind::SYSTEM_SERIAL: return 25U;
    case ComponentKind::MAINBOARD_SERIAL: return 20U;
    case ComponentKind::DISK_SERIAL: return 15U;
    case ComponentKind::PERMANENT_MAC: return 10U;
    case ComponentKind::APP_SCOPED_ID: return 15U;
    case ComponentKind::OS_MACHINE_ID: return 5U;
    case ComponentKind::CPU_SIGNATURE: return 5U;
    case ComponentKind::PCI_TOPOLOGY: return 3U;
    case ComponentKind::EDID_PANEL: return 2U;
  }
  return 0U;
}

bool isUniqueKind(const ComponentKind kind) noexcept {
  switch (kind) {
    case ComponentKind::TPM_EK_DIGEST:
    case ComponentKind::SYSTEM_SERIAL:
    case ComponentKind::MAINBOARD_SERIAL:
    case ComponentKind::DISK_SERIAL:
    case ComponentKind::PERMANENT_MAC:
    case ComponentKind::APP_SCOPED_ID:
      return true;
    case ComponentKind::OS_MACHINE_ID:
    case ComponentKind::CPU_SIGNATURE:
    case ComponentKind::PCI_TOPOLOGY:
    case ComponentKind::EDID_PANEL:
      return false;
  }
  return false;
}

const char* componentKindName(const ComponentKind kind) noexcept {
  switch (kind) {
    case ComponentKind::TPM_EK_DIGEST: return "TPM_EK_DIGEST";
    case ComponentKind::SYSTEM_SERIAL: return "SYSTEM_SERIAL";
    case ComponentKind::MAINBOARD_SERIAL: return "MAINBOARD_SERIAL";
    case ComponentKind::DISK_SERIAL: return "DISK_SERIAL";
    case ComponentKind::PERMANENT_MAC: return "PERMANENT_MAC";
    case ComponentKind::APP_SCOPED_ID: return "APP_SCOPED_ID";
    case ComponentKind::OS_MACHINE_ID: return "OS_MACHINE_ID";
    case ComponentKind::CPU_SIGNATURE: return "CPU_SIGNATURE";
    case ComponentKind::PCI_TOPOLOGY: return "PCI_TOPOLOGY";
    case ComponentKind::EDID_PANEL: return "EDID_PANEL";
  }
  return "";
}

bool isOemPlaceholder(const char* const value, const std::size_t len) noexcept {
  const char* trimmed = nullptr;
  std::size_t trimmedLen = 0U;
  trimWhitespaceAndControl(value, len, &trimmed, &trimmedLen);
  if (trimmed == nullptr || trimmedLen == 0U) return true;
  if (isUniformWeakPattern(trimmed, trimmedLen)) return true;

  // 占位黑名单固定表（RFC-0057 2026.12.v1），最大条目长度远小于 64 字节。
  if (trimmedLen >= 64U) return false;

  char lowerBuf[64]{};
  for (std::size_t i = 0U; i < trimmedLen; ++i) {
    lowerBuf[i] = static_cast<char>(toAsciiLower(static_cast<unsigned char>(trimmed[i])));
  }
  lowerBuf[trimmedLen] = '\0';

  static constexpr const char* kPlaceholders[] = {
      "00000000-0000-0000-0000-000000000000",
      "ffffffff-ffff-ffff-ffff-ffffffffffff",
      "to be filled by o.e.m.",
      "to be filled by oem",
      "default string",
      "system serial number",
      "base board serial number",
      "baseboard serial number",
      "chassis serial number",
      "system product name",
      "system manufacturer",
      "none",
      "n/a",
      "na",
      "unknown",
      "not specified",
      "not applicable",
      "invalid",
      "empty",
      "0123456789",
      "123456789",
      "1234567890",
      "abcdef",
      "abcdefghij",
      "oem",
      "dummy",
  };

  bool matched = false;
  for (std::size_t i = 0U; i < sizeof(kPlaceholders) / sizeof(kPlaceholders[0]); ++i) {
    if (std::strcmp(lowerBuf, kPlaceholders[i]) == 0) {
      matched = true;
      break;
    }
  }
  ofsl::runtime::l0::secure_zero(lowerBuf, sizeof(lowerBuf));
  return matched;
}

double computeShannonEntropy(const char* const value, const std::size_t len) noexcept {
  if (value == nullptr || len == 0U) return 0.0;
  std::size_t freq[256]{};
  for (std::size_t i = 0U; i < len; ++i) {
    ++freq[static_cast<unsigned char>(value[i])];
  }
  double entropy = 0.0;
  const double invLen = 1.0 / static_cast<double>(len);
  for (std::size_t i = 0U; i < 256U; ++i) {
    if (freq[i] == 0U) continue;
    const double p = static_cast<double>(freq[i]) * invLen;
    entropy -= p * std::log2(p);
  }
  ofsl::runtime::l0::secure_zero(freq, sizeof(freq));
  return entropy < 0.0 ? 0.0 : entropy;
}

bool hasSufficientSignalEntropy(const char* const value, const std::size_t len) noexcept {
  if (value == nullptr || len < 4U) return false;

  std::size_t freq[256]{};
  std::size_t uniqueCount = 0U;
  std::size_t maxRun = 1U;
  std::size_t curRun = 1U;
  unsigned char prev = static_cast<unsigned char>(value[0]);
  freq[prev] = 1U;
  uniqueCount = 1U;

  for (std::size_t i = 1U; i < len; ++i) {
    const unsigned char cur = static_cast<unsigned char>(value[i]);
    if (freq[cur] == 0U) ++uniqueCount;
    ++freq[cur];
    if (cur == prev) {
      ++curRun;
      if (curRun > maxRun) maxRun = curRun;
    } else {
      curRun = 1U;
      prev = cur;
    }
  }

  // 最长连续重复占比 >= 60% 拦截（使用纯整数交叉相乘避免浮点舍入偏差）。
  const bool repeatedTooMuch =
      (static_cast<std::uint64_t>(maxRun) * 5ULL) >= (static_cast<std::uint64_t>(len) * 3ULL);
  if (uniqueCount < 4U || repeatedTooMuch) {
    ofsl::runtime::l0::secure_zero(freq, sizeof(freq));
    return false;
  }

  double entropy = 0.0;
  const double invLen = 1.0 / static_cast<double>(len);
  for (std::size_t i = 0U; i < 256U; ++i) {
    if (freq[i] == 0U) continue;
    const double p = static_cast<double>(freq[i]) * invLen;
    entropy -= p * std::log2(p);
  }
  ofsl::runtime::l0::secure_zero(freq, sizeof(freq));
  return entropy >= 2.0;
}

bool isRandomOrDockMac(
    const std::uint8_t mac[6],
    const char* const adapterDesc,
    const std::size_t descLen) noexcept {
  if (mac == nullptr) return true;

  bool allZero = true;
  bool allFf = true;
  for (std::size_t i = 0U; i < 6U; ++i) {
    if (mac[i] != 0x00U) allZero = false;
    if (mac[i] != 0xFFU) allFf = false;
  }
  if (allZero || allFf) return true;

  // 多播位（bit 0）或本地管理随机 MAC 位（bit 1）一律视为非永久烧录 MAC。
  if ((mac[0] & 0x01U) != 0U || (mac[0] & 0x02U) != 0U) return true;

  if (adapterDesc != nullptr && descLen > 0U) {
    static constexpr const char* kTransientKeywords[] = {
        "usb",
        "type-c",
        "dock",
        "rndis",
        "virtual",
        "hyper-v",
        "vmware",
        "vbox",
        "veth",
        "docker",
        "wsl",
        "loopback",
        "tunnel",
        "wireguard",
        "tailscale",
        "bluetooth",
        "tap-",
        "tun-",
    };
    for (std::size_t i = 0U; i < sizeof(kTransientKeywords) / sizeof(kTransientKeywords[0]); ++i) {
      if (containsAsciiCaseInsensitive(adapterDesc, descLen, kTransientKeywords[i])) {
        return true;
      }
    }
  }
  return false;
}

bool formatNormalizedMac(const std::uint8_t mac[6], char out18[18]) noexcept {
  if (mac == nullptr || out18 == nullptr) return false;
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < 6U; ++i) {
    out18[i * 3U] = kHex[(mac[i] >> 4U) & 0x0FU];
    out18[i * 3U + 1U] = kHex[mac[i] & 0x0FU];
    if (i < 5U) out18[i * 3U + 2U] = ':';
  }
  out18[17] = '\0';
  return true;
}

bool isValidScopeSalt(const std::uint8_t* const salt, const std::size_t saltLen) noexcept {
  if (salt == nullptr || saltLen < kMinScopeSaltBytes) return false;

  bool hasNonZero = false;
  std::size_t freq[256]{};
  std::size_t uniqueBytes = 0U;
  std::size_t maxRun = 1U;
  std::size_t curRun = 1U;
  for (std::size_t i = 0U; i < saltLen; ++i) {
    const std::uint8_t b = salt[i];
    if (b != 0U) hasNonZero = true;
    if (freq[b] == 0U) ++uniqueBytes;
    ++freq[b];
    if (i > 0U) {
      if (b == salt[i - 1U]) {
        ++curRun;
        if (curRun > maxRun) maxRun = curRun;
      } else {
        curRun = 1U;
      }
    }
  }
  // 拒绝全零、低唯一字节数及最长连续重复字节占比 >= 60% 的弱盐（与 hasSufficientSignalEntropy 对齐）。
  const bool repeatedTooMuch =
      (static_cast<std::uint64_t>(maxRun) * 5ULL) >= (static_cast<std::uint64_t>(saltLen) * 3ULL);
  if (!hasNonZero || uniqueBytes < 4U || repeatedTooMuch) {
    ofsl::runtime::l0::secure_zero(freq, sizeof(freq));
    return false;
  }

  double entropy = 0.0;
  const double invLen = 1.0 / static_cast<double>(saltLen);
  for (std::size_t i = 0U; i < 256U; ++i) {
    if (freq[i] == 0U) continue;
    const double p = static_cast<double>(freq[i]) * invLen;
    entropy -= p * std::log2(p);
  }
  ofsl::runtime::l0::secure_zero(freq, sizeof(freq));
  return entropy >= 2.0;
}

ofsn_status_t deriveComponentDigestHex(
    const std::uint8_t* const salt,
    const std::size_t saltLen,
    const ComponentKind kind,
    const char* const rawValue,
    const std::size_t rawLen,
    char outHex65[65]) noexcept {
  if (outHex65 == nullptr) return OFSN_ERR_NULL_PTR;
  outHex65[0] = '\0';
  if (!isValidScopeSalt(salt, saltLen)) return OFSN_ERR_INVALID_ARG;

  const char* const kindName = componentKindName(kind);
  if (kindName == nullptr || kindName[0] == '\0') return OFSN_ERR_INVALID_ARG;
  if (rawValue == nullptr || rawLen == 0U || rawLen > kMaxRawSignalBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  char lenText[32]{};
  const auto conv = std::to_chars(lenText, lenText + sizeof(lenText), rawLen, 10);
  if (conv.ec != std::errc{}) return OFSN_ERR_INTERNAL;
  const std::size_t lenTextSize = static_cast<std::size_t>(conv.ptr - lenText);

  // RFC 2104 HMAC-SHA256 密钥规范化块。
  std::uint8_t keyBlock[64]{};
  if (saltLen > sizeof(keyBlock)) {
    ofsl::runtime::InternalSha256 keyHash;
    keyHash.update(salt, saltLen);
    keyHash.final(keyBlock);
  } else {
    std::memcpy(keyBlock, salt, saltLen);
  }

  std::uint8_t ipad[64]{};
  std::uint8_t opad[64]{};
  for (std::size_t i = 0U; i < 64U; ++i) {
    ipad[i] = static_cast<std::uint8_t>(keyBlock[i] ^ 0x36U);
    opad[i] = static_cast<std::uint8_t>(keyBlock[i] ^ 0x5CU);
  }

  // 长度前缀域分离报文："ofsl.fp.v1|" || kindName || "|" || decLen(rawLen) || "|" || rawValue
  static constexpr std::uint8_t kSep = static_cast<std::uint8_t>('|');
  std::uint8_t innerDigest[32]{};
  {
    ofsl::runtime::InternalSha256 inner;
    inner.update(ipad, sizeof(ipad));
    inner.update(
        reinterpret_cast<const std::uint8_t*>(kFingerprintSchemaVersion),
        sizeof(kFingerprintSchemaVersion) - 1U);
    inner.update(&kSep, 1U);
    inner.update(reinterpret_cast<const std::uint8_t*>(kindName), std::strlen(kindName));
    inner.update(&kSep, 1U);
    inner.update(reinterpret_cast<const std::uint8_t*>(lenText), lenTextSize);
    inner.update(&kSep, 1U);
    inner.update(reinterpret_cast<const std::uint8_t*>(rawValue), rawLen);
    inner.final(innerDigest);
  }

  {
    ofsl::runtime::InternalSha256 outer;
    outer.update(opad, sizeof(opad));
    outer.update(innerDigest, sizeof(innerDigest));
    outer.finalHex(outHex65);
  }

  ofsl::runtime::l0::secure_zero(keyBlock, sizeof(keyBlock));
  ofsl::runtime::l0::secure_zero(ipad, sizeof(ipad));
  ofsl::runtime::l0::secure_zero(opad, sizeof(opad));
  ofsl::runtime::l0::secure_zero(innerDigest, sizeof(innerDigest));
  ofsl::runtime::l0::secure_zero(lenText, sizeof(lenText));
  return OFSN_OK;
}

ofsn_status_t buildSanitizedFingerprint(
    const std::uint8_t* const salt,
    const std::size_t saltLen,
    const RawSignalInput* const inputs,
    const std::size_t inputCount,
    FingerprintBuildOutput* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = FingerprintBuildOutput{};
  if (!isValidScopeSalt(salt, saltLen)) return OFSN_ERR_INVALID_ARG;
  if (inputs == nullptr && inputCount > 0U) return OFSN_ERR_NULL_PTR;

  bool hasSlot[kKindMax + 1U]{};
  SanitizedDigest slots[kKindMax + 1U]{};

  for (std::size_t i = 0U; i < inputCount; ++i) {
    const RawSignalInput& in = inputs[i];
    const std::int32_t kindVal = static_cast<std::int32_t>(in.kind);
    if (kindVal < static_cast<std::int32_t>(kKindMin)
        || kindVal > static_cast<std::int32_t>(kKindMax)) {
      continue;
    }
    const std::size_t slotIdx = static_cast<std::size_t>(kindVal);

    if (in.isVirtualOrRandom || in.value == nullptr || in.valueLen == 0U) {
      continue;
    }

    const char* trimmed = nullptr;
    std::size_t trimmedLen = 0U;
    trimWhitespaceAndControl(in.value, in.valueLen, &trimmed, &trimmedLen);
    if (trimmed == nullptr || trimmedLen == 0U || trimmedLen > kMaxRawSignalBytes) {
      continue;
    }

    if (isOemPlaceholder(trimmed, trimmedLen)) {
      continue;
    }

    const bool unique = isUniqueKind(in.kind);
    if (unique && !hasSufficientSignalEntropy(trimmed, trimmedLen)) {
      continue;
    }

    // 同 kind 保留首条有效非降级项；仅当已有条目为降级且当前非降级时替换。
    if (hasSlot[slotIdx]) {
      if (!slots[slotIdx].degraded || in.degraded) {
        continue;
      }
    }

    char digestHex[65]{};
    const ofsn_status_t st =
        deriveComponentDigestHex(salt, saltLen, in.kind, trimmed, trimmedLen, digestHex);
    if (st != OFSN_OK) {
      ofsl::runtime::l0::secure_zero(digestHex, sizeof(digestHex));
      continue;
    }

    SanitizedDigest& dst = slots[slotIdx];
    dst = SanitizedDigest{};
    dst.kind = in.kind;
    std::memcpy(dst.digestHex, digestHex, sizeof(digestHex));
    dst.weight = baselineWeightForKind(in.kind);
    dst.uniqueSignal = unique;
    dst.degraded = in.degraded;
    copySourceTagBounded(in.sourceTag, dst.sourceTag);
    hasSlot[slotIdx] = true;

    ofsl::runtime::l0::secure_zero(digestHex, sizeof(digestHex));
  }

  bool hasValidTpm = false;
  for (std::size_t idx = kKindMin; idx <= kKindMax; ++idx) {
    if (!hasSlot[idx]) continue;
    if (out->componentCount >= kMaxFingerprintComponents) break;
    const SanitizedDigest& item = slots[idx];
    out->components[out->componentCount++] = item;
    out->totalWeight += item.weight;
    if (item.uniqueSignal) {
      ++out->uniqueSignalCount;
    }
    if (item.kind == ComponentKind::TPM_EK_DIGEST && !item.degraded) {
      hasValidTpm = true;
    }
  }

  if (out->uniqueSignalCount == 0U) {
    out->insufficientEntropy = true;
    out->confidence = 1;  // LOW
  } else {
    out->insufficientEntropy = false;
    if ((hasValidTpm && out->totalWeight >= 35U)
        || (out->uniqueSignalCount >= 2U && out->totalWeight >= 40U)) {
      out->confidence = 3;  // HIGH
    } else {
      out->confidence = 2;  // MEDIUM
    }
  }

  ofsl::runtime::l0::secure_zero(slots, sizeof(slots));
  return OFSN_OK;
}

ofsn_status_t acquireTpmRateLimitSlot(const std::uint64_t nowMs) noexcept {
  TpmRateLimiterState& state = tpmRateLimiter();
#if !defined(__EMSCRIPTEN__)
  std::lock_guard<std::mutex> guard(state.mutex);
#endif
  // 滑动淘汰超出 60 秒窗口的历史调用时间戳，同时防时钟回拨无符号下溢。
  while (state.count > 0U) {
    const std::uint64_t oldest = state.timestamps[state.head];
    if (nowMs >= oldest && (nowMs - oldest) >= kTpmMaxCallsPerMinWindowMs) {
      state.head = (state.head + 1U) % kTpmMaxCallsPerMinDefault;
      --state.count;
    } else {
      break;
    }
  }

  if (state.count >= kTpmMaxCallsPerMinDefault) {
    return OFSN_ERR_BUSY;
  }

  const std::size_t tail = (state.head + state.count) % kTpmMaxCallsPerMinDefault;
  state.timestamps[tail] = nowMs;
  ++state.count;
  return OFSN_OK;
}

void resetTpmRateLimiterForTesting() noexcept {
  TpmRateLimiterState& state = tpmRateLimiter();
#if !defined(__EMSCRIPTEN__)
  std::lock_guard<std::mutex> guard(state.mutex);
#endif
  std::memset(state.timestamps, 0, sizeof(state.timestamps));
  state.head = 0U;
  state.count = 0U;
}

}  // namespace ofsl::hardware::l0

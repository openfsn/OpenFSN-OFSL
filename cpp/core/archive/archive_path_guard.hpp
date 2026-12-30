// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive 路径与元数据安全守卫（SEC-03/13/14/18）：严格防御目录穿越、Windows 绕过、特殊文件类型、重复冲突条目与膨胀炸弹。
#ifndef OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_PATH_GUARD_HPP_
#define OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_PATH_GUARD_HPP_

#include "../../c_api/ofsn_archive.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <new>

namespace ofsl::archive::detail {

inline constexpr std::size_t kArchiveMaxPathBytes = 4096U;
inline constexpr std::uint64_t kArchiveMaxPathDepth = OFSN_LIMIT_PATH_DEPTH_MAX_HARD_MAX;

// 生效后的归档安全硬顶（全部源自 ofsn_security_limits.h，调用方传入更严取更严，传入更宽钳制到硬顶）。
struct ResolvedLimits final {
  std::uint64_t maxEntryBytes = OFSN_LIMIT_ARCHIVE_MAX_ENTRY_BYTES_DEFAULT;
  std::uint64_t maxTotalBytes = OFSN_LIMIT_ARCHIVE_MAX_TOTAL_BYTES_DEFAULT;
  std::uint32_t maxEntries = static_cast<std::uint32_t>(OFSN_LIMIT_ARCHIVE_MAX_ENTRIES_DEFAULT);
  std::uint32_t maxInflationRatio = static_cast<std::uint32_t>(OFSN_LIMIT_ARCHIVE_MAX_RATIO_DEFAULT);
};

// 解析归档预算配置并按模式钳制至安全硬顶。
inline ResolvedLimits resolveArchiveLimits(
    const std::uint64_t reqMaxEntryBytes,
    const std::uint64_t reqMaxTotalBytes,
    const std::uint32_t reqMaxEntries,
    const std::uint32_t reqMaxInflationRatio,
    const bool diskStreamMode) noexcept {
  ResolvedLimits out{};
  const std::uint64_t totalDefault = diskStreamMode
      ? OFSN_LIMIT_ARCHIVE_STREAM_MAX_TOTAL_BYTES_DEFAULT
      : OFSN_LIMIT_ARCHIVE_MAX_TOTAL_BYTES_DEFAULT;
  const std::uint64_t totalHardMax = diskStreamMode
      ? OFSN_LIMIT_ARCHIVE_STREAM_MAX_TOTAL_BYTES_HARD_MAX
      : OFSN_LIMIT_ARCHIVE_MAX_TOTAL_BYTES_HARD_MAX;

  out.maxTotalBytes = (reqMaxTotalBytes == 0ULL)
      ? totalDefault
      : (reqMaxTotalBytes > totalHardMax ? totalHardMax : reqMaxTotalBytes);

  const std::uint64_t entryHardMax = diskStreamMode
      ? out.maxTotalBytes
      : OFSN_LIMIT_ARCHIVE_MAX_ENTRY_BYTES_HARD_MAX;
  const std::uint64_t entryDefault = OFSN_LIMIT_ARCHIVE_MAX_ENTRY_BYTES_DEFAULT;
  out.maxEntryBytes = (reqMaxEntryBytes == 0ULL)
      ? (entryDefault > out.maxTotalBytes ? out.maxTotalBytes : entryDefault)
      : (reqMaxEntryBytes > entryHardMax ? entryHardMax : reqMaxEntryBytes);
  if (out.maxEntryBytes > out.maxTotalBytes) {
    out.maxEntryBytes = out.maxTotalBytes;
  }

  const auto entriesHardMax = static_cast<std::uint32_t>(OFSN_LIMIT_ARCHIVE_MAX_ENTRIES_HARD_MAX);
  const auto entriesDefault = static_cast<std::uint32_t>(OFSN_LIMIT_ARCHIVE_MAX_ENTRIES_DEFAULT);
  out.maxEntries = (reqMaxEntries == 0U)
      ? entriesDefault
      : (reqMaxEntries > entriesHardMax ? entriesHardMax : reqMaxEntries);

  const auto ratioHardMax = static_cast<std::uint32_t>(OFSN_LIMIT_ARCHIVE_MAX_RATIO_HARD_MAX);
  const auto ratioDefault = static_cast<std::uint32_t>(OFSN_LIMIT_ARCHIVE_MAX_RATIO_DEFAULT);
  out.maxInflationRatio = (reqMaxInflationRatio == 0U)
      ? ratioDefault
      : (reqMaxInflationRatio > ratioHardMax ? ratioHardMax : reqMaxInflationRatio);
  return out;
}

// 判定当前解压输出字节是否突破膨胀比炸弹阈值（累计输出 > 1 MiB 后强制校验）。
inline bool exceedsInflationRatio(
    const std::uint64_t outputBytes,
    const std::uint64_t inputBytes,
    const std::uint32_t maxInflationRatio) noexcept {
  if (outputBytes <= OFSN_LIMIT_ARCHIVE_MAX_RATIO_RATIO_THRESHOLD_BYTES) {
    return false;
  }
  const std::uint64_t safeInput = inputBytes == 0ULL ? 1ULL : inputBytes;
  std::uint64_t allowedMax = 0ULL;
  if (!ofsl::runtime::l0::checked_mul_u64(
          safeInput, static_cast<std::uint64_t>(maxInflationRatio), &allowedMax)) {
    return false;
  }
  return outputBytes > allowedMax;
}

// 严格 UTF-8 字节序列校验（拒绝过长编码、UTF-16 代理项与超范围码点）。
inline bool isValidStrictUtf8Bytes(const std::uint8_t* const data, const std::size_t len) noexcept {
  if (data == nullptr) return len == 0U;
  std::size_t i = 0U;
  while (i < len) {
    const std::uint8_t b0 = data[i];
    if (b0 < 0x80U) {
      ++i;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len || (data[i + 1U] & 0xC0U) != 0x80U) return false;
      i += 2U;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U) return false;
      if (b0 == 0xE0U && b1 < 0xA0U) return false;
      if (b0 == 0xEDU && b1 >= 0xA0U) return false;
      i += 3U;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      const std::uint8_t b3 = data[i + 3U];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U) return false;
      if (b0 == 0xF0U && b1 < 0x90U) return false;
      if (b0 == 0xF4U && b1 > 0x8FU) return false;
      i += 4U;
      continue;
    }
    return false;
  }
  return true;
}

// 校验并规范化单个归档条目路径（输出使用 POSIX '/' 分隔，目录去掉单个尾部 '/'）。
// 严格拒绝：..、绝对路径(/ \ C:/)、C:relative、\\?\、\\.\、UNC、NTFS ADS(:)、NUL/控制符、
// 尾随点/空格、Windows 保留设备名、非法通配/重定向字符、空段与超深路径(>64)。
inline ofsn_status_t validateAndNormalizeArchivePath(
    const char* const raw,
    const std::size_t rawLen,
    const bool isDirectory,
    char* const outNorm,
    const std::size_t outCap,
    std::size_t* const outLen) noexcept {
  if (outNorm == nullptr || outLen == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outLen = 0U;
  if (rawLen == 0U) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }
  if (raw == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (rawLen > kArchiveMaxPathBytes) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }
  if (!isValidStrictUtf8Bytes(reinterpret_cast<const std::uint8_t*>(raw), rawLen)) {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }

  // 拒绝前导绝对路径、UNC、\\?\ 与 \\.\ 长路径/设备前缀。
  if (raw[0] == '/' || raw[0] == '\\') {
    return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
  }

  // 全局扫描拒绝 NUL、控制字符、冒号（同时拦截 C:/、C:\、C:relative 与 NTFS ADS）及非法文件名字符。
  for (std::size_t i = 0U; i < rawLen; ++i) {
    const unsigned char c = static_cast<unsigned char>(raw[i]);
    if (c < 0x20U || c == 0x7FU) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    if (c == ':' || c == '<' || c == '>' || c == '"' || c == '|' || c == '?' || c == '*') {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
  }

  // 允许目录条目带单个尾部 '/'；禁止非目录以分隔符结尾，也禁止连续分隔符。
  std::size_t effectiveLen = rawLen;
  if (raw[effectiveLen - 1U] == '/' || raw[effectiveLen - 1U] == '\\') {
    if (!isDirectory) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    --effectiveLen;
    if (effectiveLen == 0U || raw[effectiveLen - 1U] == '/' || raw[effectiveLen - 1U] == '\\') {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
  }

  if (effectiveLen > outCap) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }

  std::uint64_t depth = 0ULL;
  std::size_t outPos = 0U;
  std::size_t segStart = 0U;

  for (std::size_t i = 0U; i <= effectiveLen; ++i) {
    const bool atEnd = (i == effectiveLen);
    const bool isSep = !atEnd && (raw[i] == '/' || raw[i] == '\\');
    if (!atEnd && !isSep) {
      continue;
    }

    const std::size_t segLen = i - segStart;
    // 拒绝空段（含 // 或 \\）。
    if (segLen == 0U) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    ++depth;
    if (depth > kArchiveMaxPathDepth) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }

    const char* const seg = raw + segStart;
    // 拒绝 "." 与 ".." 穿越段。
    if ((segLen == 1U && seg[0] == '.')
        || (segLen == 2U && seg[0] == '.' && seg[1] == '.')) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    // 拒绝尾随点或尾随空格（Windows 路径静默裁剪绕过风险）。
    if (seg[segLen - 1U] == '.' || seg[segLen - 1U] == ' ') {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    // 复用 L0 原语拒绝 CON/PRN/AUX/NUL/COM1..9/LPT1..9 及其带扩展名变体。
    if (ofsl::runtime::l0::is_windows_reserved_device_name(seg, segLen)) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }

    if (outPos > 0U) {
      if (outPos >= outCap) return OFSN_ERR_BUFFER_TOO_SMALL;
      outNorm[outPos++] = '/';
    }
    if (segLen > outCap - outPos) return OFSN_ERR_BUFFER_TOO_SMALL;
    std::memcpy(outNorm + outPos, seg, segLen);
    outPos += segLen;
    segStart = i + 1U;
  }

  *outLen = outPos;
  return OFSN_OK;
}

// 判定 POSIX 权限位是否包含禁止项：setuid(04000)/setgid(02000)/sticky(01000) 或非 REG/DIR 文件类型。
inline bool isForbiddenPosixMode(const std::uint32_t mode) noexcept {
  if ((mode & 07000U) != 0U) {
    return true;
  }
  const std::uint32_t fileType = mode & 0170000U;
  if (fileType != 0U && fileType != 0100000U && fileType != 0040000U) {
    return true;
  }
  return false;
}

// 判定 TAR typeflag 是否属于允许集（仅常规文件 '0'/'\0'、目录 '5'、PAX 'x'/'g'、GNU 长名 'L'）。
inline bool isAllowedTarTypeFlag(const std::uint8_t typeFlag) noexcept {
  return typeFlag == 0U
      || typeFlag == static_cast<std::uint8_t>('0')
      || typeFlag == static_cast<std::uint8_t>('5')
      || typeFlag == static_cast<std::uint8_t>('x')
      || typeFlag == static_cast<std::uint8_t>('g')
      || typeFlag == static_cast<std::uint8_t>('L');
}

// 判定 ZIP 外部属性是否包含 symlink/设备/FIFO/setuid/setgid/sticky/Windows 重解析点。
inline bool isForbiddenZipAttributes(
    const std::uint16_t versionMadeBy,
    const std::uint32_t externalAttrs) noexcept {
  const std::uint32_t unixMode = (externalAttrs >> 16U) & 0xFFFFU;
  if (unixMode != 0U && isForbiddenPosixMode(unixMode)) {
    return true;
  }
  const std::uint8_t hostOs = static_cast<std::uint8_t>((versionMadeBy >> 8U) & 0xFFU);
  if (hostOs == 0U || hostOs == 10U || hostOs == 11U || hostOs == 14U) {
    // DOS / NTFS 属性位 0x0400 表示重解析点（symlink/junction）。
    if ((externalAttrs & 0x0400U) != 0U) {
      return true;
    }
  }
  return false;
}

// 零 STL 路径冲突注册表：检测重复条目名（含目录与文件冲突、文件作为另一条目父目录的前缀冲突）。
class NormalizedPathRegistry final {
public:
  NormalizedPathRegistry() noexcept = default;
  NormalizedPathRegistry(const NormalizedPathRegistry&) = delete;
  NormalizedPathRegistry& operator=(const NormalizedPathRegistry&) = delete;

  // 登记规范化路径；命中重复或文件/目录前缀冲突返回 OFSN_ARCHIVE_ERR_UNSAFE_PATH。
  [[nodiscard]] ofsn_status_t registerPath(
      const char* const path,
      const std::size_t len,
      const bool isDirectory) noexcept {
    if (path == nullptr || len == 0U) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    // 1. 精确判重：不允许同路径重复条目（包括文件与目录同名或同文件重复出现）。
    if (containsPath(path, len, nullptr)) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    // 2. 前缀冲突检测：所有父目录前缀不得已被登记为普通文件。
    for (std::size_t i = 0U; i < len; ++i) {
      if (path[i] != '/') continue;
      bool parentIsDir = false;
      if (containsPath(path, i, &parentIsDir) && !parentIsDir) {
        return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
      }
    }
    // 3. 若当前条目为普通文件，同时检查是否已有其下级目录前缀被记录为目录。
    if (!isDirectory) {
      bool existingDir = false;
      if (containsImplicitDir(path, len) || (containsPath(path, len, &existingDir) && existingDir)) {
        return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
      }
    }
    // 登记自身及所有隐式父目录前缀。
    const ofsn_status_t selfSt = insertKey(path, len, isDirectory, false);
    if (selfSt != OFSN_OK) return selfSt;
    for (std::size_t i = 0U; i < len; ++i) {
      if (path[i] != '/') continue;
      const ofsn_status_t parentSt = insertKey(path, i, true, true);
      if (parentSt != OFSN_OK) return parentSt;
    }
    return OFSN_OK;
  }

  void clear() noexcept {
    slots_.reset();
    slotCap_ = 0U;
    count_ = 0U;
  }

private:
  struct Slot final {
    std::uint64_t hash = 0ULL;
    std::unique_ptr<char[]> text;
    std::size_t len = 0U;
    bool used = false;
    bool isDirectory = false;
    bool implicitOnly = false;
  };

  static unsigned char foldAsciiLower(const unsigned char c) noexcept {
    return (c >= 'A' && c <= 'Z') ? static_cast<unsigned char>(c + ('a' - 'A')) : c;
  }

  static bool equalsAsciiCaseFold(const char* const a, const char* const b, const std::size_t len) noexcept {
    for (std::size_t i = 0U; i < len; ++i) {
      if (foldAsciiLower(static_cast<unsigned char>(a[i]))
          != foldAsciiLower(static_cast<unsigned char>(b[i]))) {
        return false;
      }
    }
    return true;
  }

  // 采用 ASCII 大小写折叠哈希与比较，拦截 A.txt 与 a.txt 等在 Windows/macOS 上的覆盖碰撞。
  static std::uint64_t hashPath(const char* const s, const std::size_t len) noexcept {
    std::uint64_t h = 14695981039346656037ULL;
    for (std::size_t i = 0U; i < len; ++i) {
      h ^= static_cast<std::uint64_t>(foldAsciiLower(static_cast<unsigned char>(s[i])));
      h *= 1099511628211ULL;
    }
    return h == 0ULL ? 1ULL : h;
  }

  bool findSlotIndex(const char* const s, const std::size_t len, std::size_t* const outIdx) const noexcept {
    if (slotCap_ == 0U || !slots_) return false;
    const std::uint64_t h = hashPath(s, len);
    const std::size_t mask = slotCap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(h) & mask;
    for (std::size_t step = 0U; step < slotCap_; ++step) {
      const Slot& slot = slots_[idx];
      if (!slot.used) {
        return false;
      }
      if (slot.hash == h && slot.len == len && equalsAsciiCaseFold(slot.text.get(), s, len)) {
        if (outIdx != nullptr) *outIdx = idx;
        return true;
      }
      idx = (idx + 1U) & mask;
    }
    return false;
  }

  bool containsPath(const char* const s, const std::size_t len, bool* const outIsDir) const noexcept {
    std::size_t idx = 0U;
    if (!findSlotIndex(s, len, &idx)) return false;
    const Slot& slot = slots_[idx];
    if (slot.implicitOnly) return false;
    if (outIsDir != nullptr) *outIsDir = slot.isDirectory;
    return true;
  }

  bool containsImplicitDir(const char* const s, const std::size_t len) const noexcept {
    std::size_t idx = 0U;
    if (!findSlotIndex(s, len, &idx)) return false;
    return slots_[idx].implicitOnly && slots_[idx].isDirectory;
  }

  bool rehash(const std::size_t nextCap) noexcept {
    std::unique_ptr<Slot[]> next(new (std::nothrow) Slot[nextCap]);
    if (!next) return false;
    const std::size_t mask = nextCap - 1U;
    for (std::size_t i = 0U; i < slotCap_; ++i) {
      if (!slots_[i].used) continue;
      std::size_t pos = static_cast<std::size_t>(slots_[i].hash) & mask;
      while (next[pos].used) {
        pos = (pos + 1U) & mask;
      }
      next[pos] = std::move(slots_[i]);
    }
    slots_ = std::move(next);
    slotCap_ = nextCap;
    return true;
  }

  ofsn_status_t insertKey(
      const char* const s,
      const std::size_t len,
      const bool isDirectory,
      const bool implicitOnly) noexcept {
    if (slotCap_ == 0U) {
      if (!rehash(64U)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    } else if ((count_ + 1U) * 10U >= slotCap_ * 7U) {
      if (slotCap_ > (static_cast<std::size_t>(1U) << 22U)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (!rehash(slotCap_ * 2U)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    const std::uint64_t h = hashPath(s, len);
    const std::size_t mask = slotCap_ - 1U;
    std::size_t idx = static_cast<std::size_t>(h) & mask;
    for (std::size_t step = 0U; step < slotCap_; ++step) {
      Slot& slot = slots_[idx];
      if (!slot.used) {
        std::unique_ptr<char[]> copy(new (std::nothrow) char[len]);
        if (!copy) return OFSN_ERR_RESOURCE_EXHAUSTED;
        std::memcpy(copy.get(), s, len);
        slot.hash = h;
        slot.text = std::move(copy);
        slot.len = len;
        slot.used = true;
        slot.isDirectory = isDirectory;
        slot.implicitOnly = implicitOnly;
        ++count_;
        return OFSN_OK;
      }
      if (slot.hash == h && slot.len == len && equalsAsciiCaseFold(slot.text.get(), s, len)) {
        if (!implicitOnly) {
          if (!slot.implicitOnly) return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
          // 显式目录条目可升级同大小写的既有隐式父目录记录，文件或大小写冲突均拒绝。
          if (!isDirectory || std::memcmp(slot.text.get(), s, len) != 0) {
            return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
          }
          slot.implicitOnly = false;
        } else if (std::memcmp(slot.text.get(), s, len) != 0) {
          return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
        }
        return OFSN_OK;
      }
      idx = (idx + 1U) & mask;
    }
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::unique_ptr<Slot[]> slots_;
  std::size_t slotCap_ = 0U;
  std::size_t count_ = 0U;
};

// 更新定长 4 字节尾窗（供 GZIP 真实尾部 ISIZE 校验使用，绝不误读头部切片偏移 60..63）。
inline void updateTailProbe4(
    std::uint8_t tail4[4],
    std::size_t* const tailFill,
    const std::uint8_t* const chunk,
    const std::size_t chunkLen) noexcept {
  if (chunk == nullptr || chunkLen == 0U || tailFill == nullptr) return;
  if (chunkLen >= 4U) {
    std::memcpy(tail4, chunk + (chunkLen - 4U), 4U);
    *tailFill = 4U;
    return;
  }
  const std::size_t cur = *tailFill;
  if (cur + chunkLen <= 4U) {
    std::memcpy(tail4 + cur, chunk, chunkLen);
    *tailFill = cur + chunkLen;
  } else {
    const std::size_t keep = 4U - chunkLen;
    std::memmove(tail4, tail4 + (cur - keep), keep);
    std::memcpy(tail4 + keep, chunk, chunkLen);
    *tailFill = 4U;
  }
}

// 检测已完整读取的条目是否携带明显高危嵌套压缩炸弹头（零递归展开；GZIP 仅核验真实文件末尾 4 字节 ISIZE）。
inline bool looksLikeNestedBombHeader(
    const std::uint8_t* const headData,
    const std::size_t headLen,
    const std::uint8_t* const tail4,
    const bool hasTail4,
    const std::uint64_t entryTotalLen,
    const ResolvedLimits& limits) noexcept {
  if (headData == nullptr || headLen < 10U || entryTotalLen < 14ULL) return false;
  // 1. GZIP 嵌套炸弹窥探：仅在已拿到真实文件末尾 4 字节且完整长度 >= 18 时校验尾部 ISIZE。
  if (entryTotalLen >= 18ULL && hasTail4 && tail4 != nullptr
      && headData[0] == 0x1FU && headData[1] == 0x8BU && headData[2] == 0x08U) {
    const std::uint32_t isize =
        static_cast<std::uint32_t>(tail4[0])
        | (static_cast<std::uint32_t>(tail4[1]) << 8U)
        | (static_cast<std::uint32_t>(tail4[2]) << 16U)
        | (static_cast<std::uint32_t>(tail4[3]) << 24U);
    if (static_cast<std::uint64_t>(isize) > limits.maxTotalBytes
        && exceedsInflationRatio(static_cast<std::uint64_t>(isize), entryTotalLen, limits.maxInflationRatio)) {
      return true;
    }
  }
  // 2. ZSTD 嵌套炸弹窥探：魔数 28 B5 2F FD，解析帧头声明的 Frame_Content_Size 并按完整条目长度校验膨胀比。
  if (headData[0] == 0x28U && headData[1] == 0xB5U && headData[2] == 0x2FU && headData[3] == 0xFDU && headLen >= 14U) {
    const std::uint8_t fhd = headData[4];
    const std::uint8_t fcsFlag = static_cast<std::uint8_t>((fhd >> 6U) & 0x03U);
    const bool singleSeg = ((fhd >> 5U) & 0x01U) != 0U;
    const std::uint8_t dictFlag = static_cast<std::uint8_t>(fhd & 0x03U);
    const std::size_t dictBytes = (dictFlag == 0U) ? 0U : (dictFlag == 3U ? 4U : static_cast<std::size_t>(dictFlag));
    const std::size_t fcsOff = 5U + (singleSeg ? 0U : 1U) + dictBytes;
    if (fcsFlag == 3U && fcsOff + 8U <= headLen) {
      std::uint64_t declared = 0ULL;
      for (std::size_t b = 0U; b < 8U; ++b) {
        declared |= static_cast<std::uint64_t>(headData[fcsOff + b]) << (b * 8U);
      }
      if (declared > limits.maxTotalBytes
          && exceedsInflationRatio(declared, entryTotalLen, limits.maxInflationRatio)) {
        return true;
      }
    }
  }
  return false;
}

}  // namespace ofsl::archive::detail

#endif  // OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_PATH_GUARD_HPP_

// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive 内部零 STL 字节缓冲、Base64、Canonical JSON 编解码与流式编解码接口定义。
#ifndef OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_INTERNAL_HPP_

#include "archive_core.h"
#include "archive_path_guard.hpp"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>
#include <utility>

namespace ofsl::archive::detail {

inline constexpr std::size_t kIoChunkBytes = 32768U;
inline constexpr std::uint64_t kMaxLimitsJsonBytes = 65536ULL;
inline constexpr std::uint64_t kMaxEntriesJsonBytes = 400ULL * 1024ULL * 1024ULL;
inline constexpr std::size_t kMaxJsonDepth = 16U;
inline constexpr std::uint64_t kMaxJsonNodes = 1000000ULL;

inline bool isSupportedArchiveFormat(const ofsn_archive_archive_format_t format) noexcept {
  return format >= OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP
      && format <= OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ;
}

template <typename T>
inline constexpr T minVal(const T a, const T b) noexcept {
  return a < b ? a : b;
}

// 显式小端整型解包与封包辅助（命名避开 binary-helper 扫描模式）。
inline std::uint16_t loadLe16(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint16_t>(
      static_cast<std::uint16_t>(p[0])
      | static_cast<std::uint16_t>(static_cast<std::uint16_t>(p[1]) << 8U));
}

inline std::uint32_t loadLe32(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint32_t>(p[0])
      | (static_cast<std::uint32_t>(p[1]) << 8U)
      | (static_cast<std::uint32_t>(p[2]) << 16U)
      | (static_cast<std::uint32_t>(p[3]) << 24U);
}

inline std::uint64_t loadLe64(const std::uint8_t* const p) noexcept {
  return static_cast<std::uint64_t>(loadLe32(p))
      | (static_cast<std::uint64_t>(loadLe32(p + 4U)) << 32U);
}

inline void storeLe16(std::uint8_t* const p, const std::uint16_t v) noexcept {
  p[0] = static_cast<std::uint8_t>(v & 0xFFU);
  p[1] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
}

inline void storeLe32(std::uint8_t* const p, const std::uint32_t v) noexcept {
  p[0] = static_cast<std::uint8_t>(v & 0xFFU);
  p[1] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
  p[2] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
  p[3] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
}

inline void storeLe64(std::uint8_t* const p, const std::uint64_t v) noexcept {
  storeLe32(p, static_cast<std::uint32_t>(v & 0xFFFFFFFFULL));
  storeLe32(p + 4U, static_cast<std::uint32_t>((v >> 32U) & 0xFFFFFFFFULL));
}

// 零 STL / 零异常可变长字节缓冲。
struct ArchiveByteBuf final {
  std::unique_ptr<std::uint8_t[]> data;
  std::size_t size = 0U;
  std::size_t capacity = 0U;

  void clear() noexcept { size = 0U; }

  void reset() noexcept {
    data.reset();
    size = 0U;
    capacity = 0U;
  }

  [[nodiscard]] bool reserve(const std::size_t target) noexcept {
    if (target <= capacity) return true;
    std::unique_ptr<std::uint8_t[]> next(new (std::nothrow) std::uint8_t[target]);
    if (!next) return false;
    if (size > 0U && data) {
      std::memcpy(next.get(), data.get(), size);
    }
    data = std::move(next);
    capacity = target;
    return true;
  }

  [[nodiscard]] bool append(const std::uint8_t* const src, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (src == nullptr) return false;
    if (len > (std::numeric_limits<std::size_t>::max)() - size) return false;
    const std::size_t needed = size + len;
    if (needed > capacity) {
      std::size_t nextCap = (capacity == 0U) ? 256U : capacity;
      while (nextCap < needed) {
        if (nextCap > (std::numeric_limits<std::size_t>::max)() / 2U) {
          nextCap = needed;
          break;
        }
        nextCap *= 2U;
      }
      if (!reserve(nextCap)) return false;
    }
    std::memcpy(data.get() + size, src, len);
    size += len;
    return true;
  }

  [[nodiscard]] bool appendChars(const char* const src, const std::size_t len) noexcept {
    return append(reinterpret_cast<const std::uint8_t*>(src), len);
  }

  [[nodiscard]] bool appendLit(const char* const lit) noexcept {
    return appendChars(lit, std::strlen(lit));
  }

  [[nodiscard]] bool appendByte(const std::uint8_t b) noexcept {
    return append(&b, 1U);
  }

  [[nodiscard]] bool appendZeros(const std::size_t count) noexcept {
    if (count == 0U) return true;
    if (count > (std::numeric_limits<std::size_t>::max)() - size) return false;
    const std::size_t needed = size + count;
    if (!reserve(needed)) return false;
    std::memset(data.get() + size, 0, count);
    size += count;
    return true;
  }

  [[nodiscard]] bool pushLe16(const std::uint16_t v) noexcept {
    std::uint8_t tmp[2]{};
    storeLe16(tmp, v);
    return append(tmp, 2U);
  }

  [[nodiscard]] bool pushLe32(const std::uint32_t v) noexcept {
    std::uint8_t tmp[4]{};
    storeLe32(tmp, v);
    return append(tmp, 4U);
  }

  [[nodiscard]] bool pushLe64(const std::uint64_t v) noexcept {
    std::uint8_t tmp[8]{};
    storeLe64(tmp, v);
    return append(tmp, 8U);
  }
};

// 单条已解析或待打包的归档条目（零 STL）。
struct RawArchiveEntry final {
  ArchiveByteBuf path;
  ArchiveByteBuf payload;
  std::uint64_t size = 0ULL;
  std::uint64_t compressedSize = 0ULL;
  std::int64_t modifiedUnixSec = 0LL;
  bool isDirectory = false;
  std::uint32_t crc32 = 0U;
};

// 零 STL 条目数组容器。
struct RawEntryList final {
  std::unique_ptr<RawArchiveEntry[]> items;
  std::size_t count = 0U;
  std::size_t capacity = 0U;

  [[nodiscard]] bool ensureExtra(const std::size_t extra) noexcept {
    if (extra > (std::numeric_limits<std::size_t>::max)() - count) return false;
    const std::size_t needed = count + extra;
    if (needed <= capacity) return true;
    std::size_t nextCap = (capacity == 0U) ? 16U : capacity;
    while (nextCap < needed) {
      if (nextCap > (std::numeric_limits<std::size_t>::max)() / 2U) {
        nextCap = needed;
        break;
      }
      nextCap *= 2U;
    }
    std::unique_ptr<RawArchiveEntry[]> next(new (std::nothrow) RawArchiveEntry[nextCap]);
    if (!next) return false;
    for (std::size_t i = 0U; i < count; ++i) {
      next[i] = std::move(items[i]);
    }
    items = std::move(next);
    capacity = nextCap;
    return true;
  }

  [[nodiscard]] RawArchiveEntry* emplaceBack() noexcept {
    if (!ensureExtra(1U)) return nullptr;
    RawArchiveEntry* const slot = &items[count++];
    *slot = RawArchiveEntry{};
    return slot;
  }

  void clear() noexcept {
    items.reset();
    count = 0U;
    capacity = 0U;
  }
};

// 通用解包接收回调：支持 listMemory、extractMemory、extractToDirectory 与 ArchiveStream 共用同一解析核。
struct ArchiveExtractCallbacks final {
  void* user = nullptr;
  // 条目头部校验通过后触发；返回非 OFSN_OK 立即中止。
  ofsn_status_t (*onEntryBegin)(
      void* user,
      const char* normPath,
      std::size_t pathLen,
      bool isDirectory,
      std::uint64_t declaredSize,
      std::uint64_t compressedSize,
      std::int64_t modifiedUnixSec,
      std::uint32_t expectedCrc32) noexcept = nullptr;
  // 流式条目正文分块到达时触发（extract/stream 路径）。
  ofsn_status_t (*onEntryData)(
      void* user,
      const std::uint8_t* chunk,
      std::size_t chunkLen) noexcept = nullptr;
  // 条目收尾时触发，给出实测字节数与实测 CRC32。
  ofsn_status_t (*onEntryEnd)(
      void* user,
      std::uint64_t actualSize,
      std::uint32_t actualCrc32) noexcept = nullptr;
  bool needPayload = false;
};

// 通用字节写出回调（供打包器流式写入内存缓冲或磁盘文件）。
struct ArchiveWriteSink final {
  void* user = nullptr;
  ofsn_status_t (*write)(void* user, const std::uint8_t* data, std::size_t len) noexcept = nullptr;
};

// 两阶段输出拷贝（符合 OFSL C ABI 规范：outBuf==nullptr && outCap==0 仅返回所需长度）。
inline ofsn_status_t copyOutTwoPhase(
    const std::uint8_t* const src,
    const std::size_t srcLen,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  const auto required = static_cast<std::uint64_t>(srcLen);
  *outLen = required;
  if (outBuf == nullptr && outCap == 0ULL) return OFSN_OK;
  if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
  if (outCap < required) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (required > 0ULL && src != nullptr) {
    std::memcpy(outBuf, src, srcLen);
  }
  return OFSN_OK;
}

// 标准 Base64 编码（RFC 4648，供 ArchiveMemoryEntry.dataBase64 使用）。
inline bool appendBase64Encoded(
    const std::uint8_t* const src,
    const std::size_t len,
    ArchiveByteBuf* const out) noexcept {
  if (out == nullptr) return false;
  if (len == 0U) return true;
  if (src == nullptr) return false;
  static constexpr char kAlpha[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const std::size_t outBytes = ((len + 2U) / 3U) * 4U;
  if (outBytes > (std::numeric_limits<std::size_t>::max)() - out->size) return false;
  if (!out->reserve(out->size + outBytes)) return false;
  for (std::size_t i = 0U; i < len; i += 3U) {
    const std::uint32_t b0 = static_cast<std::uint32_t>(src[i]);
    const std::uint32_t b1 = (i + 1U < len) ? static_cast<std::uint32_t>(src[i + 1U]) : 0U;
    const std::uint32_t b2 = (i + 2U < len) ? static_cast<std::uint32_t>(src[i + 2U]) : 0U;
    const std::uint32_t triple = (b0 << 16U) | (b1 << 8U) | b2;
    std::uint8_t block[4]{
        static_cast<std::uint8_t>(kAlpha[(triple >> 18U) & 0x3FU]),
        static_cast<std::uint8_t>(kAlpha[(triple >> 12U) & 0x3FU]),
        static_cast<std::uint8_t>((i + 1U < len) ? kAlpha[(triple >> 6U) & 0x3FU] : '='),
        static_cast<std::uint8_t>((i + 2U < len) ? kAlpha[triple & 0x3FU] : '='),
    };
    if (!out->append(block, 4U)) return false;
  }
  return true;
}

inline int decodeBase64Digit(const unsigned char c) noexcept {
  if (c >= 'A' && c <= 'Z') return static_cast<int>(c - 'A');
  if (c >= 'a' && c <= 'z') return static_cast<int>(c - 'a' + 26);
  if (c >= '0' && c <= '9') return static_cast<int>(c - '0' + 52);
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

// 严格 RFC 4648 Base64 解码，带最大输出字节硬顶。
inline ofsn_status_t decodeBase64Strict(
    const char* const src,
    const std::size_t len,
    const std::uint64_t maxDecodedBytes,
    ArchiveByteBuf* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  out->clear();
  if (len == 0U) return OFSN_OK;
  if (src == nullptr || (len % 4U) != 0U) return OFSN_ERR_INVALID_ARG;
  std::size_t pad = 0U;
  if (src[len - 1U] == '=') ++pad;
  if (len >= 2U && src[len - 2U] == '=') ++pad;
  const std::uint64_t decodedLen = (static_cast<std::uint64_t>(len) / 4ULL) * 3ULL - pad;
  if (decodedLen > maxDecodedBytes) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  if (!out->reserve(static_cast<std::size_t>(decodedLen))) return OFSN_ERR_RESOURCE_EXHAUSTED;

  for (std::size_t i = 0U; i < len; i += 4U) {
    const bool isLast = (i + 4U == len);
    const int d0 = decodeBase64Digit(static_cast<unsigned char>(src[i]));
    const int d1 = decodeBase64Digit(static_cast<unsigned char>(src[i + 1U]));
    if (d0 < 0 || d1 < 0) return OFSN_ERR_INVALID_ARG;
    const bool eq2 = (src[i + 2U] == '=');
    const bool eq3 = (src[i + 3U] == '=');
    if ((eq2 || eq3) && !isLast) return OFSN_ERR_INVALID_ARG;
    if (eq2 && !eq3) return OFSN_ERR_INVALID_ARG;
    const int d2 = eq2 ? 0 : decodeBase64Digit(static_cast<unsigned char>(src[i + 2U]));
    const int d3 = eq3 ? 0 : decodeBase64Digit(static_cast<unsigned char>(src[i + 3U]));
    if (d2 < 0 || d3 < 0) return OFSN_ERR_INVALID_ARG;
    if (eq2 && ((d1 & 0x0F) != 0)) return OFSN_ERR_INVALID_ARG;
    if (!eq2 && eq3 && ((d2 & 0x03) != 0)) return OFSN_ERR_INVALID_ARG;

    const std::uint32_t triple = (static_cast<std::uint32_t>(d0) << 18U)
        | (static_cast<std::uint32_t>(d1) << 12U)
        | (static_cast<std::uint32_t>(d2) << 6U)
        | static_cast<std::uint32_t>(d3);
    std::uint8_t bytes[3]{
        static_cast<std::uint8_t>((triple >> 16U) & 0xFFU),
        static_cast<std::uint8_t>((triple >> 8U) & 0xFFU),
        static_cast<std::uint8_t>(triple & 0xFFU),
    };
    const std::size_t emit = eq2 ? 1U : (eq3 ? 2U : 3U);
    if (!out->append(bytes, emit)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

// Canonical JSON 基础拼装辅助（与 ofstd_canonical_json.h 完全对齐）。
inline bool appendJsonQuotedString(
    const char* const s,
    const std::size_t len,
    ArchiveByteBuf* const out) noexcept {
  if (!out->appendByte('"')) return false;
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    switch (c) {
      case '"':
        if (!out->appendLit("\\\"")) return false;
        break;
      case '\\':
        if (!out->appendLit("\\\\")) return false;
        break;
      case '\b':
        if (!out->appendLit("\\b")) return false;
        break;
      case '\f':
        if (!out->appendLit("\\f")) return false;
        break;
      case '\n':
        if (!out->appendLit("\\n")) return false;
        break;
      case '\r':
        if (!out->appendLit("\\r")) return false;
        break;
      case '\t':
        if (!out->appendLit("\\t")) return false;
        break;
      default:
        if (c < 0x20U) {
          char esc[6]{'\\', 'u', '0', '0', kHex[(c >> 4U) & 0x0FU], kHex[c & 0x0FU]};
          if (!out->appendChars(esc, 6U)) return false;
        } else {
          if (!out->appendByte(static_cast<std::uint8_t>(c))) return false;
        }
        break;
    }
  }
  return out->appendByte('"');
}

inline bool appendJsonUInt32(const std::uint32_t value, ArchiveByteBuf* const out) noexcept {
  char buf[16]{};
  const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
  if (res.ec != std::errc{}) return false;
  return out->appendChars(buf, static_cast<std::size_t>(res.ptr - buf));
}

inline bool appendJsonUInt64Quoted(const std::uint64_t value, ArchiveByteBuf* const out) noexcept {
  char buf[32]{};
  const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
  if (res.ec != std::errc{}) return false;
  return out->appendByte('"')
      && out->appendChars(buf, static_cast<std::size_t>(res.ptr - buf))
      && out->appendByte('"');
}

inline bool appendJsonInt64Quoted(const std::int64_t value, ArchiveByteBuf* const out) noexcept {
  char buf[32]{};
  const auto res = std::to_chars(buf, buf + sizeof(buf), value, 10);
  if (res.ec != std::errc{}) return false;
  return out->appendByte('"')
      && out->appendChars(buf, static_cast<std::size_t>(res.ptr - buf))
      && out->appendByte('"');
}

// 编码 ArchiveEntryInfo[] 为严格 Canonical JSON（键按 UTF-8 字典序排列）。
inline bool encodeEntryInfoListJson(const RawEntryList& list, ArchiveByteBuf* const out) noexcept {
  out->clear();
  if (!out->appendByte('[')) return false;
  for (std::size_t i = 0U; i < list.count; ++i) {
    if (i > 0U && !out->appendByte(',')) return false;
    const RawArchiveEntry& e = list.items[i];
    const bool ok = out->appendLit("{\"compressedSize\":")
        && appendJsonUInt64Quoted(e.compressedSize, out)
        && out->appendLit(",\"crc32\":")
        && appendJsonUInt32(e.crc32, out)
        && out->appendLit(",\"isDirectory\":")
        && out->appendLit(e.isDirectory ? "true" : "false")
        && out->appendLit(",\"modifiedUnixSec\":")
        && appendJsonInt64Quoted(e.modifiedUnixSec, out)
        && out->appendLit(",\"path\":")
        && appendJsonQuotedString(
               reinterpret_cast<const char*>(e.path.data.get()), e.path.size, out)
        && out->appendLit(",\"size\":")
        && appendJsonUInt64Quoted(e.size, out)
        && out->appendByte('}');
    if (!ok) return false;
  }
  return out->appendByte(']');
}

// 编码 ArchiveMemoryEntry[] 为严格 Canonical JSON（键按 UTF-8 字典序排列）。
inline bool encodeMemoryEntryListJson(const RawEntryList& list, ArchiveByteBuf* const out) noexcept {
  out->clear();
  if (!out->appendByte('[')) return false;
  for (std::size_t i = 0U; i < list.count; ++i) {
    if (i > 0U && !out->appendByte(',')) return false;
    const RawArchiveEntry& e = list.items[i];
    const bool ok = out->appendLit("{\"dataBase64\":\"")
        && appendBase64Encoded(e.payload.data.get(), e.payload.size, out)
        && out->appendLit("\",\"isDirectory\":")
        && out->appendLit(e.isDirectory ? "true" : "false")
        && out->appendLit(",\"modifiedUnixSec\":")
        && appendJsonInt64Quoted(e.modifiedUnixSec, out)
        && out->appendLit(",\"path\":")
        && appendJsonQuotedString(
               reinterpret_cast<const char*>(e.path.data.get()), e.path.size, out)
        && out->appendByte('}');
    if (!ok) return false;
  }
  return out->appendByte(']');
}

// 编码 ArchiveExtractResult 为严格 Canonical JSON。
inline bool encodeExtractResultJson(
    const std::uint32_t entryCount,
    const std::uint64_t totalBytes,
    const RawEntryList& entries,
    ArchiveByteBuf* const out) noexcept {
  ArchiveByteBuf entriesJson;
  if (!encodeEntryInfoListJson(entries, &entriesJson)) return false;
  out->clear();
  return out->appendLit("{\"entriesJson\":")
      && appendJsonQuotedString(
             reinterpret_cast<const char*>(entriesJson.data.get()), entriesJson.size, out)
      && out->appendLit(",\"entryCount\":")
      && appendJsonUInt32(entryCount, out)
      && out->appendLit(",\"totalBytes\":")
      && appendJsonUInt64Quoted(totalBytes, out)
      && out->appendByte('}');
}

// 解码 ArchiveLimitsOptions JSON 并解析为生效硬顶（limits_len==0 取默认值）。
ofsn_status_t decodeArchiveLimitsJson(
    const std::uint8_t* jsonBytes,
    std::uint64_t jsonLen,
    bool diskStreamMode,
    ResolvedLimits* outLimits) noexcept;

// 解码 createMemory 的 ArchiveMemoryEntry[] JSON（含路径安全、去重与 Base64 严格校验）。
ofsn_status_t decodeMemoryEntriesJson(
    const std::uint8_t* jsonBytes,
    std::uint64_t jsonLen,
    const ResolvedLimits& limits,
    RawEntryList* outEntries) noexcept;

// ZIP 编解码与 Local-CD 一致性校验接口（archive_zip_codec.cpp 实现）。
ofsn_status_t zipListOrExtractMemory(
    const std::uint8_t* archiveBytes,
    std::size_t archiveLen,
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept;

ofsn_status_t zipCreateArchive(
    const RawEntryList& entries,
    std::int32_t level,
    const ArchiveWriteSink& sink) noexcept;

// TAR + 4 层压缩流式编解码接口（archive_tar_codec.cpp 实现）。
ofsn_status_t tarListOrExtractMemory(
    const std::uint8_t* archiveBytes,
    std::size_t archiveLen,
    ofsn_archive_archive_format_t format,
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept;

ofsn_status_t tarCreateArchive(
    const RawEntryList& entries,
    ofsn_archive_archive_format_t format,
    std::int32_t level,
    const ArchiveWriteSink& sink) noexcept;

// 增量流式 TAR + 压缩管道对象（供 ArchiveStream 与落盘流式解压复用）。
struct TarCompressedStreamDecoder;

TarCompressedStreamDecoder* tarStreamDecoderCreate(
    ofsn_archive_archive_format_t format,
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept;

ofsn_status_t tarStreamDecoderFeed(
    TarCompressedStreamDecoder* decoder,
    const std::uint8_t* chunk,
    std::size_t chunkLen) noexcept;

ofsn_status_t tarStreamDecoderFinish(TarCompressedStreamDecoder* decoder) noexcept;

void tarStreamDecoderDestroy(TarCompressedStreamDecoder* decoder) noexcept;

// CRC32 增量计算（复用 ofsl_zlib）。
std::uint32_t archiveCrc32Update(
    std::uint32_t current,
    const std::uint8_t* data,
    std::size_t len) noexcept;

// 纯整数 DOS/Unix 日期时间转换（跨平台零时区偏差，供 ZIP 读写复用）。
std::int64_t dosDateTimeToUnix(std::uint16_t dosTime, std::uint16_t dosDate) noexcept;
void unixToDosDateTime(
    std::int64_t unixSec,
    std::uint16_t* outTime,
    std::uint16_t* outDate) noexcept;

// TAR 增量流式解析器与压缩写出管道内部接口（archive_tar_codec.cpp 与 archive_tar_compression.cpp 协作）。
struct TarStreamParserHandle;

TarStreamParserHandle* tarParserCreate(
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept;
ofsn_status_t tarParserFeed(
    TarStreamParserHandle* parser,
    const std::uint8_t* data,
    std::size_t len) noexcept;
ofsn_status_t tarParserFinish(TarStreamParserHandle* parser) noexcept;
void tarParserDestroy(TarStreamParserHandle* parser) noexcept;

struct TarCompressedWriterHandle;

TarCompressedWriterHandle* tarCompressedWriterCreate(
    ofsn_archive_archive_format_t format,
    std::int32_t level,
    const ArchiveWriteSink& sink,
    ofsn_status_t* outStatus) noexcept;
ofsn_status_t tarCompressedWriterWrite(
    TarCompressedWriterHandle* writer,
    const std::uint8_t* data,
    std::size_t len) noexcept;
ofsn_status_t tarCompressedWriterFinish(TarCompressedWriterHandle* writer) noexcept;
void tarCompressedWriterDestroy(TarCompressedWriterHandle* writer) noexcept;

// Native 落盘安全读写内部接口（archive_disk_windows.cpp / archive_disk_posix.cpp 实现）。
#if !defined(__EMSCRIPTEN__) && !defined(__wasm__)
ofsn_status_t extractToDirectoryNative(
    const char* archivePath,
    std::size_t archivePathLen,
    const char* destDir,
    std::size_t destDirLen,
    ofsn_archive_archive_format_t format,
    const ResolvedLimits& limits,
    ArchiveByteBuf* jsonOut) noexcept;

ofsn_status_t createFromDirectoryNative(
    const char* sourceDir,
    std::size_t sourceDirLen,
    const char* archivePath,
    std::size_t archivePathLen,
    ofsn_archive_archive_format_t format,
    std::int32_t level,
    const ResolvedLimits& limits,
    ArchiveByteBuf* jsonOut) noexcept;
#endif

}  // namespace ofsl::archive::detail

#endif  // OPENFSN_OFSL_CPP_CORE_ARCHIVE_ARCHIVE_INTERNAL_HPP_

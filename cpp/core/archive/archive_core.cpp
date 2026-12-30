// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive 核心内存入口（listMemory / extractMemory / createMemory）与零 STL 严格 JSON 解码器。

#include "archive_internal.hpp"
#include "ofsn_exception_status.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>

namespace ofsl::archive {
namespace detail {
namespace {

// 零 STL / 零异常严格 JSON 词法游标（用于解码 ArchiveLimitsOptions 与 ArchiveMemoryEntry[]）。
class StrictJsonCursor final {
public:
  StrictJsonCursor(const std::uint8_t* const data, const std::size_t len) noexcept
      : data_(data), len_(len) {}

  void skipWs() noexcept {
    while (pos_ < len_) {
      const std::uint8_t c = data_[pos_];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
        ++pos_;
      } else {
        break;
      }
    }
  }

  [[nodiscard]] bool atEnd() const noexcept { return pos_ >= len_; }

  [[nodiscard]] char peek() const noexcept {
    return pos_ < len_ ? static_cast<char>(data_[pos_]) : '\0';
  }

  [[nodiscard]] bool consumeChar(const char expected) noexcept {
    skipWs();
    if (pos_ >= len_ || static_cast<char>(data_[pos_]) != expected) return false;
    ++pos_;
    return true;
  }

  [[nodiscard]] bool consumeLit(const char* const lit) noexcept {
    skipWs();
    const std::size_t n = std::strlen(lit);
    if (n > len_ - pos_ || std::memcmp(data_ + pos_, lit, n) != 0) return false;
    pos_ += n;
    return true;
  }

  [[nodiscard]] bool countNode() noexcept {
    ++nodes_;
    return nodes_ <= kMaxJsonNodes;
  }

  // 解析 JSON 字符串（支持转义与 \uXXXX -> UTF-8，拒绝孤立代理项与控制字符）。
  [[nodiscard]] ofsn_status_t readString(
      const std::uint64_t maxOutBytes,
      ArchiveByteBuf* const out) noexcept {
    if (!countNode()) return OFSN_ERR_INVALID_ARG;
    skipWs();
    if (!consumeChar('"')) return OFSN_ERR_INVALID_ARG;
    out->clear();
    while (pos_ < len_) {
      const std::uint8_t b = data_[pos_++];
      if (b == '"') return OFSN_OK;
      if (b < 0x20U) return OFSN_ERR_INVALID_ARG;
      if (b != '\\') {
        if (static_cast<std::uint64_t>(out->size) >= maxOutBytes) {
          return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        }
        if (!out->appendByte(b)) return OFSN_ERR_RESOURCE_EXHAUSTED;
        continue;
      }
      if (pos_ >= len_) return OFSN_ERR_INVALID_ARG;
      const char esc = static_cast<char>(data_[pos_++]);
      std::uint8_t ch = 0U;
      switch (esc) {
        case '"': ch = '"'; break;
        case '\\': ch = '\\'; break;
        case '/': ch = '/'; break;
        case 'b': ch = '\b'; break;
        case 'f': ch = '\f'; break;
        case 'n': ch = '\n'; break;
        case 'r': ch = '\r'; break;
        case 't': ch = '\t'; break;
        case 'u': {
          std::uint32_t cp = 0U;
          if (!readHex4(&cp)) return OFSN_ERR_INVALID_ARG;
          if (cp >= 0xDC00U && cp <= 0xDFFFU) return OFSN_ERR_INVALID_ARG;
          if (cp >= 0xD800U && cp <= 0xDBFFU) {
            if (pos_ + 2U > len_ || data_[pos_] != '\\' || data_[pos_ + 1U] != 'u') {
              return OFSN_ERR_INVALID_ARG;
            }
            pos_ += 2U;
            std::uint32_t low = 0U;
            if (!readHex4(&low) || low < 0xDC00U || low > 0xDFFFU) {
              return OFSN_ERR_INVALID_ARG;
            }
            cp = 0x10000U + (((cp - 0xD800U) << 10U) | (low - 0xDC00U));
          }
          std::uint8_t utf8[4]{};
          std::size_t utf8Len = 0U;
          if (cp <= 0x7FU) {
            utf8[0] = static_cast<std::uint8_t>(cp);
            utf8Len = 1U;
          } else if (cp <= 0x7FFU) {
            utf8[0] = static_cast<std::uint8_t>(0xC0U | (cp >> 6U));
            utf8[1] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
            utf8Len = 2U;
          } else if (cp <= 0xFFFFU) {
            utf8[0] = static_cast<std::uint8_t>(0xE0U | (cp >> 12U));
            utf8[1] = static_cast<std::uint8_t>(0x80U | ((cp >> 6U) & 0x3FU));
            utf8[2] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
            utf8Len = 3U;
          } else {
            utf8[0] = static_cast<std::uint8_t>(0xF0U | (cp >> 18U));
            utf8[1] = static_cast<std::uint8_t>(0x80U | ((cp >> 12U) & 0x3FU));
            utf8[2] = static_cast<std::uint8_t>(0x80U | ((cp >> 6U) & 0x3FU));
            utf8[3] = static_cast<std::uint8_t>(0x80U | (cp & 0x3FU));
            utf8Len = 4U;
          }
          if (static_cast<std::uint64_t>(out->size) + utf8Len > maxOutBytes) {
            return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          }
          if (!out->append(utf8, utf8Len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
          continue;
        }
        default:
          return OFSN_ERR_INVALID_ARG;
      }
      if (static_cast<std::uint64_t>(out->size) >= maxOutBytes) {
        return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
      }
      if (!out->appendByte(ch)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    return OFSN_ERR_INVALID_ARG;
  }

  [[nodiscard]] bool readBool(bool* const out) noexcept {
    if (!countNode()) return false;
    skipWs();
    if (consumeLit("true")) {
      *out = true;
      return true;
    }
    if (consumeLit("false")) {
      *out = false;
      return true;
    }
    return false;
  }

  // 读取无符号 64 位整数（支持 Canonical JSON 引号十进制字符串与普通非负整数数字）。
  [[nodiscard]] bool readUInt64Flexible(std::uint64_t* const out) noexcept {
    if (!countNode()) return false;
    skipWs();
    if (peek() == '"') {
      ArchiveByteBuf tmp;
      if (readString(32ULL, &tmp) != OFSN_OK || tmp.size == 0U) return false;
      return parseDecimalU64(reinterpret_cast<const char*>(tmp.data.get()), tmp.size, out);
    }
    const std::size_t start = pos_;
    while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    if (pos_ == start) return false;
    return parseDecimalU64(reinterpret_cast<const char*>(data_ + start), pos_ - start, out);
  }

  // 读取有符号 64 位整数（支持 Canonical JSON 引号十进制字符串与普通整数数字）。
  [[nodiscard]] bool readInt64Flexible(std::int64_t* const out) noexcept {
    if (!countNode()) return false;
    skipWs();
    if (peek() == '"') {
      ArchiveByteBuf tmp;
      if (readString(32ULL, &tmp) != OFSN_OK || tmp.size == 0U) return false;
      return parseDecimalI64(reinterpret_cast<const char*>(tmp.data.get()), tmp.size, out);
    }
    const std::size_t start = pos_;
    if (pos_ < len_ && data_[pos_] == '-') ++pos_;
    const std::size_t digitStart = pos_;
    while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    if (pos_ == digitStart) return false;
    return parseDecimalI64(reinterpret_cast<const char*>(data_ + start), pos_ - start, out);
  }

  [[nodiscard]] bool readUInt32(std::uint32_t* const out) noexcept {
    std::uint64_t v = 0ULL;
    if (!readUInt64Flexible(&v) || v > static_cast<std::uint64_t>((std::numeric_limits<std::uint32_t>::max)())) {
      return false;
    }
    *out = static_cast<std::uint32_t>(v);
    return true;
  }

private:
  [[nodiscard]] bool readHex4(std::uint32_t* const out) noexcept {
    if (pos_ + 4U > len_) return false;
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const char c = static_cast<char>(data_[pos_++]);
      std::uint32_t d = 0U;
      if (c >= '0' && c <= '9') d = static_cast<std::uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') d = static_cast<std::uint32_t>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') d = static_cast<std::uint32_t>(c - 'A' + 10);
      else return false;
      v = (v << 4U) | d;
    }
    *out = v;
    return true;
  }

  static bool parseDecimalU64(const char* const s, const std::size_t n, std::uint64_t* const out) noexcept {
    if (n == 0U) return false;
    if (n > 1U && s[0] == '0') return false;
    for (std::size_t i = 0U; i < n; ++i) {
      if (s[i] < '0' || s[i] > '9') return false;
    }
    std::uint64_t v = 0ULL;
    const auto res = std::from_chars(s, s + n, v, 10);
    if (res.ec != std::errc{} || res.ptr != s + n) return false;
    *out = v;
    return true;
  }

  static bool parseDecimalI64(const char* const s, const std::size_t n, std::int64_t* const out) noexcept {
    if (n == 0U) return false;
    const std::size_t start = (s[0] == '-') ? 1U : 0U;
    if (start >= n) return false;
    if (n - start > 1U && s[start] == '0') return false;
    if (start == 1U && n == 2U && s[1] == '0') return false;
    for (std::size_t i = start; i < n; ++i) {
      if (s[i] < '0' || s[i] > '9') return false;
    }
    std::int64_t v = 0LL;
    const auto res = std::from_chars(s, s + n, v, 10);
    if (res.ec != std::errc{} || res.ptr != s + n) return false;
    *out = v;
    return true;
  }

  const std::uint8_t* data_ = nullptr;
  std::size_t len_ = 0U;
  std::size_t pos_ = 0U;
  std::uint64_t nodes_ = 0ULL;
};

bool bufEqualsLit(const ArchiveByteBuf& buf, const char* const lit) noexcept {
  const std::size_t n = std::strlen(lit);
  return buf.size == n && (n == 0U || std::memcmp(buf.data.get(), lit, n) == 0);
}

// 内存解包收集器：供 listMemory 与 extractMemory 共用回调。
struct MemoryCollectState final {
  RawEntryList list;
  RawArchiveEntry* active = nullptr;
  bool collectPayload = false;
};

ofsn_status_t onMemoryEntryBegin(
    void* const user,
    const char* const normPath,
    const std::size_t pathLen,
    const bool isDirectory,
    const std::uint64_t declaredSize,
    const std::uint64_t compressedSize,
    const std::int64_t modifiedUnixSec,
    const std::uint32_t expectedCrc32) noexcept {
  auto* const st = static_cast<MemoryCollectState*>(user);
  RawArchiveEntry* const slot = st->list.emplaceBack();
  if (slot == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!slot->path.appendChars(normPath, pathLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  slot->size = declaredSize;
  slot->compressedSize = compressedSize;
  slot->modifiedUnixSec = modifiedUnixSec;
  slot->isDirectory = isDirectory;
  slot->crc32 = expectedCrc32;
  if (st->collectPayload && !isDirectory && declaredSize > 0ULL) {
    if (declaredSize > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    if (!slot->payload.reserve(static_cast<std::size_t>(declaredSize))) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  st->active = slot;
  return OFSN_OK;
}

ofsn_status_t onMemoryEntryData(
    void* const user,
    const std::uint8_t* const chunk,
    const std::size_t chunkLen) noexcept {
  auto* const st = static_cast<MemoryCollectState*>(user);
  if (st->active == nullptr) return OFSN_ERR_INTERNAL;
  if (!st->collectPayload) return OFSN_OK;
  if (!st->active->payload.append(chunk, chunkLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return OFSN_OK;
}

ofsn_status_t onMemoryEntryEnd(
    void* const user,
    const std::uint64_t actualSize,
    const std::uint32_t actualCrc32) noexcept {
  auto* const st = static_cast<MemoryCollectState*>(user);
  if (st->active == nullptr) return OFSN_ERR_INTERNAL;
  st->active->size = actualSize;
  st->active->crc32 = actualCrc32;
  st->active = nullptr;
  return OFSN_OK;
}

ofsn_status_t onMemoryArchiveWrite(
    void* const user,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  auto* const buf = static_cast<ArchiveByteBuf*>(user);
  if (buf->size > static_cast<std::size_t>(OFSN_LIMIT_ARCHIVE_MAX_TOTAL_BYTES_HARD_MAX)
      || len > static_cast<std::size_t>(OFSN_LIMIT_ARCHIVE_MAX_TOTAL_BYTES_HARD_MAX) - buf->size) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }
  if (!buf->append(data, len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return OFSN_OK;
}

ofsn_status_t listOrExtractMemoryImpl(
    const std::uint8_t* const archiveBytes,
    const std::uint64_t archiveBytesLen,
    const ofsn_archive_archive_format_t format,
    const std::uint8_t* const limitsBytes,
    const std::uint64_t limitsLen,
    const bool extractPayload,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outLen = 0ULL;
  if ((archiveBytes == nullptr && archiveBytesLen != 0ULL)
      || (limitsBytes == nullptr && limitsLen != 0ULL)
      || (outBuf == nullptr && outCap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (!isSupportedArchiveFormat(format)) {
    return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
  }
  if (archiveBytesLen > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())
      || archiveBytesLen > OFSN_LIMIT_ARCHIVE_MAX_TOTAL_BYTES_HARD_MAX) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }

  ResolvedLimits limits{};
  const ofsn_status_t limSt = decodeArchiveLimitsJson(limitsBytes, limitsLen, false, &limits);
  if (limSt != OFSN_OK) return limSt;

  if (archiveBytesLen == 0ULL) {
    return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
  }

  MemoryCollectState state{};
  state.collectPayload = extractPayload;

  ArchiveExtractCallbacks callbacks{};
  callbacks.user = &state;
  callbacks.onEntryBegin = &onMemoryEntryBegin;
  callbacks.onEntryData = &onMemoryEntryData;
  callbacks.onEntryEnd = &onMemoryEntryEnd;
  callbacks.needPayload = extractPayload;

  const ofsn_status_t decSt = (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP)
      ? zipListOrExtractMemory(archiveBytes, static_cast<std::size_t>(archiveBytesLen), limits, callbacks)
      : tarListOrExtractMemory(archiveBytes, static_cast<std::size_t>(archiveBytesLen), format, limits, callbacks);
  if (decSt != OFSN_OK) return decSt;

  ArchiveByteBuf jsonOut;
  const bool encoded = extractPayload
      ? encodeMemoryEntryListJson(state.list, &jsonOut)
      : encodeEntryInfoListJson(state.list, &jsonOut);
  if (!encoded) return OFSN_ERR_RESOURCE_EXHAUSTED;

  return copyOutTwoPhase(jsonOut.data.get(), jsonOut.size, outBuf, outCap, outLen);
}

ofsn_status_t createMemoryImpl(
    const std::uint8_t* const entriesBytes,
    const std::uint64_t entriesLen,
    const ofsn_archive_archive_format_t format,
    const std::int32_t level,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outLen = 0ULL;
  if ((entriesBytes == nullptr && entriesLen != 0ULL)
      || (outBuf == nullptr && outCap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (!isSupportedArchiveFormat(format)) {
    return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
  }

  const ResolvedLimits limits = resolveArchiveLimits(0ULL, 0ULL, 0U, 0U, false);
  RawEntryList entries;
  const ofsn_status_t parseSt = decodeMemoryEntriesJson(entriesBytes, entriesLen, limits, &entries);
  if (parseSt != OFSN_OK) return parseSt;

  ArchiveByteBuf outArchive;
  ArchiveWriteSink sink{};
  sink.user = &outArchive;
  sink.write = &onMemoryArchiveWrite;

  const ofsn_status_t encSt = (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP)
      ? zipCreateArchive(entries, level, sink)
      : tarCreateArchive(entries, format, level, sink);
  if (encSt != OFSN_OK) return encSt;

  return copyOutTwoPhase(outArchive.data.get(), outArchive.size, outBuf, outCap, outLen);
}

}  // namespace

ofsn_status_t decodeArchiveLimitsJson(
    const std::uint8_t* const jsonBytes,
    const std::uint64_t jsonLen,
    const bool diskStreamMode,
    ResolvedLimits* const outLimits) noexcept {
  if (outLimits == nullptr) return OFSN_ERR_NULL_PTR;
  if (jsonLen == 0ULL) {
    *outLimits = resolveArchiveLimits(0ULL, 0ULL, 0U, 0U, diskStreamMode);
    return OFSN_OK;
  }
  if (jsonBytes == nullptr) return OFSN_ERR_NULL_PTR;
  if (jsonLen > kMaxLimitsJsonBytes) return OFSN_ERR_INVALID_ARG;
  if (!isValidStrictUtf8Bytes(jsonBytes, static_cast<std::size_t>(jsonLen))) {
    return OFSN_ERR_INVALID_ARG;
  }

  StrictJsonCursor cur(jsonBytes, static_cast<std::size_t>(jsonLen));
  cur.skipWs();
  if (cur.consumeLit("null")) {
    cur.skipWs();
    if (!cur.atEnd()) return OFSN_ERR_INVALID_ARG;
    *outLimits = resolveArchiveLimits(0ULL, 0ULL, 0U, 0U, diskStreamMode);
    return OFSN_OK;
  }
  if (!cur.consumeChar('{')) return OFSN_ERR_INVALID_ARG;

  std::uint64_t reqEntryBytes = 0ULL;
  std::uint64_t reqTotalBytes = 0ULL;
  std::uint32_t reqEntries = 0U;
  std::uint32_t reqRatio = 0U;
  bool seenEntryBytes = false;
  bool seenTotalBytes = false;
  bool seenEntries = false;
  bool seenRatio = false;

  cur.skipWs();
  if (!cur.consumeChar('}')) {
    ArchiveByteBuf key;
    for (;;) {
      const ofsn_status_t kSt = cur.readString(128ULL, &key);
      if (kSt != OFSN_OK) return OFSN_ERR_INVALID_ARG;
      if (!cur.consumeChar(':')) return OFSN_ERR_INVALID_ARG;

      if (bufEqualsLit(key, "maxEntryBytes")) {
        if (seenEntryBytes || !cur.readUInt64Flexible(&reqEntryBytes)) return OFSN_ERR_INVALID_ARG;
        seenEntryBytes = true;
      } else if (bufEqualsLit(key, "maxTotalBytes")) {
        if (seenTotalBytes || !cur.readUInt64Flexible(&reqTotalBytes)) return OFSN_ERR_INVALID_ARG;
        seenTotalBytes = true;
      } else if (bufEqualsLit(key, "maxEntries")) {
        if (seenEntries || !cur.readUInt32(&reqEntries)) return OFSN_ERR_INVALID_ARG;
        seenEntries = true;
      } else if (bufEqualsLit(key, "maxInflationRatio")) {
        if (seenRatio || !cur.readUInt32(&reqRatio)) return OFSN_ERR_INVALID_ARG;
        seenRatio = true;
      } else {
        return OFSN_ERR_INVALID_ARG;
      }

      cur.skipWs();
      if (cur.consumeChar(',')) continue;
      if (cur.consumeChar('}')) break;
      return OFSN_ERR_INVALID_ARG;
    }
  }
  cur.skipWs();
  if (!cur.atEnd()) return OFSN_ERR_INVALID_ARG;

  *outLimits = resolveArchiveLimits(
      reqEntryBytes, reqTotalBytes, reqEntries, reqRatio, diskStreamMode);
  return OFSN_OK;
}

ofsn_status_t decodeMemoryEntriesJson(
    const std::uint8_t* const jsonBytes,
    const std::uint64_t jsonLen,
    const ResolvedLimits& limits,
    RawEntryList* const outEntries) noexcept {
  if (outEntries == nullptr) return OFSN_ERR_NULL_PTR;
  outEntries->clear();
  if (jsonBytes == nullptr && jsonLen != 0ULL) return OFSN_ERR_NULL_PTR;
  if (jsonLen == 0ULL) return OFSN_ERR_INVALID_ARG;
  if (jsonLen > kMaxEntriesJsonBytes
      || jsonLen > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }
  if (!isValidStrictUtf8Bytes(jsonBytes, static_cast<std::size_t>(jsonLen))) {
    return OFSN_ERR_INVALID_ARG;
  }

  StrictJsonCursor cur(jsonBytes, static_cast<std::size_t>(jsonLen));
  if (!cur.consumeChar('[')) return OFSN_ERR_INVALID_ARG;

  NormalizedPathRegistry pathReg;
  std::uint64_t totalPayloadBytes = 0ULL;
  char normBuf[kArchiveMaxPathBytes]{};

  cur.skipWs();
  if (!cur.consumeChar(']')) {
    ArchiveByteBuf key;
    ArchiveByteBuf rawPath;
    ArchiveByteBuf b64Buf;
    const std::uint64_t maxBase64Bytes = ((limits.maxEntryBytes + 2ULL) / 3ULL) * 4ULL + 4ULL;

    for (;;) {
      if (outEntries->count >= static_cast<std::size_t>(limits.maxEntries)) {
        return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
      }
      if (!cur.consumeChar('{')) return OFSN_ERR_INVALID_ARG;

      rawPath.clear();
      b64Buf.clear();
      std::int64_t mtime = 0LL;
      bool isDir = false;
      bool seenPath = false;
      bool seenData = false;
      bool seenMtime = false;
      bool seenDir = false;

      cur.skipWs();
      if (cur.consumeChar('}')) return OFSN_ERR_INVALID_ARG;
      for (;;) {
        const ofsn_status_t kSt = cur.readString(128ULL, &key);
        if (kSt != OFSN_OK) return OFSN_ERR_INVALID_ARG;
        if (!cur.consumeChar(':')) return OFSN_ERR_INVALID_ARG;

        if (bufEqualsLit(key, "path")) {
          if (seenPath) return OFSN_ERR_INVALID_ARG;
          const ofsn_status_t st = cur.readString(kArchiveMaxPathBytes, &rawPath);
          if (st != OFSN_OK) return st == OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED ? OFSN_ARCHIVE_ERR_UNSAFE_PATH : st;
          seenPath = true;
        } else if (bufEqualsLit(key, "dataBase64")) {
          if (seenData) return OFSN_ERR_INVALID_ARG;
          const ofsn_status_t st = cur.readString(maxBase64Bytes, &b64Buf);
          if (st != OFSN_OK) return st;
          seenData = true;
        } else if (bufEqualsLit(key, "modifiedUnixSec")) {
          if (seenMtime || !cur.readInt64Flexible(&mtime)) return OFSN_ERR_INVALID_ARG;
          seenMtime = true;
        } else if (bufEqualsLit(key, "isDirectory")) {
          if (seenDir || !cur.readBool(&isDir)) return OFSN_ERR_INVALID_ARG;
          seenDir = true;
        } else {
          return OFSN_ERR_INVALID_ARG;
        }

        cur.skipWs();
        if (cur.consumeChar(',')) continue;
        if (cur.consumeChar('}')) break;
        return OFSN_ERR_INVALID_ARG;
      }

      if (!seenPath || !seenData || !seenMtime || !seenDir) {
        return OFSN_ERR_INVALID_ARG;
      }

      std::size_t normLen = 0U;
      const ofsn_status_t pathSt = validateAndNormalizeArchivePath(
          reinterpret_cast<const char*>(rawPath.data.get()), rawPath.size, isDir,
          normBuf, sizeof(normBuf), &normLen);
      if (pathSt != OFSN_OK) return pathSt;

      const ofsn_status_t dupSt = pathReg.registerPath(normBuf, normLen, isDir);
      if (dupSt != OFSN_OK) return dupSt;

      RawArchiveEntry* const slot = outEntries->emplaceBack();
      if (slot == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (!slot->path.appendChars(normBuf, normLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      slot->isDirectory = isDir;
      slot->modifiedUnixSec = mtime;

      if (isDir) {
        if (b64Buf.size != 0U) return OFSN_ERR_INVALID_ARG;
        slot->size = 0ULL;
      } else {
        const ofsn_status_t b64St = decodeBase64Strict(
            reinterpret_cast<const char*>(b64Buf.data.get()), b64Buf.size,
            limits.maxEntryBytes, &slot->payload);
        if (b64St != OFSN_OK) return b64St;
        slot->size = static_cast<std::uint64_t>(slot->payload.size);
        if (!ofsl::runtime::l0::checked_add_u64(totalPayloadBytes, slot->size, &totalPayloadBytes)
            || totalPayloadBytes > limits.maxTotalBytes) {
          return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        }
      }

      cur.skipWs();
      if (cur.consumeChar(',')) continue;
      if (cur.consumeChar(']')) break;
      return OFSN_ERR_INVALID_ARG;
    }
  }

  cur.skipWs();
  if (!cur.atEnd()) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

}  // namespace detail

ofsn_status_t listMemory(
    const std::uint8_t* const archive_bytes,
    const std::uint64_t archive_bytes_len,
    const ofsn_archive_archive_format_t format,
    const std::uint8_t* const limits,
    const std::uint64_t limits_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = detail::listOrExtractMemoryImpl(
        archive_bytes, archive_bytes_len, format, limits, limits_len, false,
        out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t extractMemory(
    const std::uint8_t* const archive_bytes,
    const std::uint64_t archive_bytes_len,
    const ofsn_archive_archive_format_t format,
    const std::uint8_t* const limits,
    const std::uint64_t limits_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = detail::listOrExtractMemoryImpl(
        archive_bytes, archive_bytes_len, format, limits, limits_len, true,
        out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t createMemory(
    const std::uint8_t* const entries,
    const std::uint64_t entries_len,
    const ofsn_archive_archive_format_t format,
    const std::int32_t level,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = detail::createMemoryImpl(entries, entries_len, format, level, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

}  // namespace ofsl::archive

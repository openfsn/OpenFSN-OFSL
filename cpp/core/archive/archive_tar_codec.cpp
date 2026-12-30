// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// 自研纯 C++ 零 STL TAR 容器编解码器（USTAR / PAX / GNU 长名流式解析状态机与 USTAR/PAX 打包器）。

#include "archive_internal.hpp"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>

namespace ofsl::archive::detail {
namespace {

constexpr std::size_t kTarBlockSize = 512U;
constexpr std::size_t kMaxPaxMetaBytes = 65536U;
constexpr std::size_t kMaxGnuLongNameBytes = 4096U;
constexpr std::uint64_t kTarOctalMaxSize = 077777777777ULL;  // 8 GiB - 1

bool isAllZeroBlock(const std::uint8_t* const block) noexcept {
  std::uint8_t acc = 0U;
  for (std::size_t i = 0U; i < kTarBlockSize; ++i) {
    acc |= block[i];
  }
  return acc == 0U;
}

bool parseTarOctalU64(
    const std::uint8_t* const field,
    const std::size_t len,
    std::uint64_t* const out) noexcept {
  *out = 0ULL;
  std::size_t i = 0U;
  while (i < len && (field[i] == ' ' || field[i] == '\0')) ++i;
  if (i == len) return true;
  std::uint64_t val = 0ULL;
  bool anyDigit = false;
  for (; i < len; ++i) {
    const std::uint8_t c = field[i];
    if (c == '\0' || c == ' ') break;
    if (c < '0' || c > '7') return false;
    if (val > ((std::numeric_limits<std::uint64_t>::max)() >> 3U)) return false;
    val = (val << 3U) | static_cast<std::uint64_t>(c - '0');
    anyDigit = true;
  }
  for (; i < len; ++i) {
    if (field[i] != '\0' && field[i] != ' ') return false;
  }
  *out = anyDigit ? val : 0ULL;
  return true;
}

bool parseTarNumericU64(
    const std::uint8_t* const field,
    const std::size_t len,
    std::uint64_t* const out) noexcept {
  if (len == 0U) return false;
  if ((field[0] & 0x80U) != 0U) {
    if (field[0] != 0x80U) return false;
    std::uint64_t val = 0ULL;
    for (std::size_t i = 1U; i < len; ++i) {
      if (val > ((std::numeric_limits<std::uint64_t>::max)() >> 8U)) return false;
      val = (val << 8U) | static_cast<std::uint64_t>(field[i]);
    }
    *out = val;
    return true;
  }
  return parseTarOctalU64(field, len, out);
}

bool verifyTarHeaderChecksum(const std::uint8_t* const hdr) noexcept {
  std::uint64_t expected = 0ULL;
  if (!parseTarOctalU64(hdr + 148U, 8U, &expected)) return false;
  std::uint64_t uSum = 0ULL;
  std::int64_t sSum = 0LL;
  for (std::size_t i = 0U; i < kTarBlockSize; ++i) {
    const std::uint8_t byteVal = (i >= 148U && i < 156U) ? static_cast<std::uint8_t>(' ') : hdr[i];
    uSum += static_cast<std::uint64_t>(byteVal);
    sSum += static_cast<std::int64_t>(static_cast<std::int8_t>(byteVal));
  }
  return uSum == expected || (sSum >= 0LL && static_cast<std::uint64_t>(sSum) == expected);
}

std::size_t tarCStringLen(const std::uint8_t* const p, const std::size_t maxLen) noexcept {
  std::size_t n = 0U;
  while (n < maxLen && p[n] != 0U) ++n;
  return n;
}

struct PaxOverrides final {
  bool hasPath = false;
  ArchiveByteBuf path;
  bool hasSize = false;
  std::uint64_t size = 0ULL;
  bool hasMtime = false;
  std::int64_t mtime = 0LL;

  void reset() noexcept {
    hasPath = false;
    path.clear();
    hasSize = false;
    size = 0ULL;
    hasMtime = false;
    mtime = 0LL;
  }
};

ofsn_status_t parsePaxRecords(
    const std::uint8_t* const data,
    const std::size_t len,
    PaxOverrides* const out) noexcept {
  std::size_t pos = 0U;
  while (pos < len) {
    std::size_t sp = pos;
    while (sp < len && data[sp] >= '0' && data[sp] <= '9') ++sp;
    if (sp == pos || sp >= len || data[sp] != ' ') return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    std::uint64_t recLen = 0ULL;
    const auto numRes = std::from_chars(
        reinterpret_cast<const char*>(data + pos),
        reinterpret_cast<const char*>(data + sp),
        recLen, 10);
    if (numRes.ec != std::errc{}
        || recLen < static_cast<std::uint64_t>(sp - pos + 2U)
        || recLen > static_cast<std::uint64_t>(len - pos)) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
    const std::size_t recEnd = pos + static_cast<std::size_t>(recLen);
    if (data[recEnd - 1U] != '\n') return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;

    const std::size_t kvStart = sp + 1U;
    const std::size_t kvEnd = recEnd - 1U;
    std::size_t eq = kvStart;
    while (eq < kvEnd && data[eq] != '=') ++eq;
    if (eq == kvStart || eq >= kvEnd) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;

    const char* const key = reinterpret_cast<const char*>(data + kvStart);
    const std::size_t keyLen = eq - kvStart;
    const char* const val = reinterpret_cast<const char*>(data + eq + 1U);
    const std::size_t valLen = kvEnd - (eq + 1U);

    if (keyLen == 4U && std::memcmp(key, "path", 4U) == 0) {
      if (valLen == 0U || valLen > kArchiveMaxPathBytes) return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
      out->path.clear();
      if (!out->path.appendChars(val, valLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      out->hasPath = true;
    } else if (keyLen == 4U && std::memcmp(key, "size", 4U) == 0) {
      std::uint64_t parsedSize = 0ULL;
      const auto szRes = std::from_chars(val, val + valLen, parsedSize, 10);
      if (szRes.ec != std::errc{} || szRes.ptr != val + valLen) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      out->size = parsedSize;
      out->hasSize = true;
    } else if (keyLen == 5U && std::memcmp(key, "mtime", 5U) == 0) {
      std::size_t dot = 0U;
      while (dot < valLen && val[dot] != '.') ++dot;
      if (dot == 0U) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      std::int64_t parsedSec = 0LL;
      const auto mtRes = std::from_chars(val, val + dot, parsedSec, 10);
      if (mtRes.ec != std::errc{} || mtRes.ptr != val + dot) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      if (dot < valLen) {
        if (dot + 1U >= valLen) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
        for (std::size_t f = dot + 1U; f < valLen; ++f) {
          if (val[f] < '0' || val[f] > '9') return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
        }
      }
      out->mtime = parsedSec;
      out->hasMtime = true;
    } else if (keyLen == 8U && std::memcmp(key, "linkpath", 8U) == 0) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }
    pos = recEnd;
  }
  return OFSN_OK;
}

bool formatTarOctalField(
    std::uint8_t* const dst,
    const std::size_t width,
    const std::uint64_t value) noexcept {
  if (width < 2U) return false;
  std::memset(dst, '0', width - 1U);
  dst[width - 1U] = 0U;
  std::uint64_t v = value;
  for (std::size_t idx = width - 1U; idx > 0U; --idx) {
    dst[idx - 1U] = static_cast<std::uint8_t>('0' + (v & 7ULL));
    v >>= 3U;
  }
  return v == 0ULL;
}

void finalizeTarHeaderChecksum(std::uint8_t* const hdr) noexcept {
  std::memset(hdr + 148U, ' ', 8U);
  std::uint64_t sum = 0ULL;
  for (std::size_t i = 0U; i < kTarBlockSize; ++i) {
    sum += static_cast<std::uint64_t>(hdr[i]);
  }
  formatTarOctalField(hdr + 148U, 7U, sum);
  hdr[155U] = ' ';
}

bool appendPaxRecord(
    const char* const key,
    const char* const val,
    const std::size_t valLen,
    ArchiveByteBuf* const out) noexcept {
  const std::size_t keyLen = std::strlen(key);
  const std::size_t bodyLen = 1U + keyLen + 1U + valLen + 1U;
  std::size_t digits = 1U;
  for (;;) {
    const std::size_t total = digits + bodyLen;
    char lenBuf[32]{};
    const auto res = std::to_chars(lenBuf, lenBuf + sizeof(lenBuf), total, 10);
    if (res.ec != std::errc{}) return false;
    const auto actualDigits = static_cast<std::size_t>(res.ptr - lenBuf);
    if (actualDigits == digits) {
      return out->appendChars(lenBuf, actualDigits)
          && out->appendByte(' ')
          && out->appendChars(key, keyLen)
          && out->appendByte('=')
          && out->appendChars(val, valLen)
          && out->appendByte('\n');
    }
    digits = actualDigits;
  }
}

}  // namespace

struct TarStreamParserHandle final {
  TarStreamParserHandle(const ResolvedLimits& lim, const ArchiveExtractCallbacks& cb) noexcept
      : limits(lim), callbacks(cb) {}

  ofsn_status_t feed(const std::uint8_t* data, std::size_t len) noexcept {
    if (failedStatus != OFSN_OK) return failedStatus;
    if (len > 0U) anyByteReceived = true;

    while (len > 0U) {
      if (state == State::ReadHeader) {
        const std::size_t need = kTarBlockSize - headerFill;
        const std::size_t take = minVal(need, len);
        std::memcpy(headerBuf + headerFill, data, take);
        headerFill += take;
        data += take;
        len -= take;
        if (headerFill == kTarBlockSize) {
          headerFill = 0U;
          const ofsn_status_t st = processHeaderBlock();
          if (st != OFSN_OK) {
            failedStatus = st;
            return st;
          }
        }
      } else if (state == State::ReadMetaPayload) {
        const auto take = static_cast<std::size_t>(
            minVal<std::uint64_t>(remainingData, static_cast<std::uint64_t>(len)));
        if (!metaPayload.append(data, take)) {
          failedStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
          return failedStatus;
        }
        data += take;
        len -= take;
        remainingData -= static_cast<std::uint64_t>(take);
        if (remainingData == 0ULL) {
          const ofsn_status_t st = finishMetaPayload();
          if (st != OFSN_OK) {
            failedStatus = st;
            return st;
          }
          state = remainingPad > 0U ? State::SkipPadding : State::ReadHeader;
        }
      } else if (state == State::ReadFilePayload) {
        const auto take = static_cast<std::size_t>(
            minVal<std::uint64_t>(remainingData, static_cast<std::uint64_t>(len)));
        entryCrc32 = archiveCrc32Update(entryCrc32, data, take);
        if (headProbe.size < 64U) {
          const std::size_t probeTake = minVal(take, static_cast<std::size_t>(64U - headProbe.size));
          if (!headProbe.append(data, probeTake)) {
            failedStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
            return failedStatus;
          }
        }
        updateTailProbe4(tailProbe, &tailFill, data, take);
        if (callbacks.needPayload && callbacks.onEntryData != nullptr) {
          const ofsn_status_t cbSt = callbacks.onEntryData(callbacks.user, data, take);
          if (cbSt != OFSN_OK) {
            failedStatus = cbSt;
            return cbSt;
          }
        }
        data += take;
        len -= take;
        remainingData -= static_cast<std::uint64_t>(take);
        if (remainingData == 0ULL) {
          if (looksLikeNestedBombHeader(
                  headProbe.data.get(), headProbe.size, tailProbe, tailFill == 4U,
                  currentEntrySize, limits)) {
            failedStatus = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
            return failedStatus;
          }
          if (callbacks.onEntryEnd != nullptr) {
            const ofsn_status_t endSt = callbacks.onEntryEnd(
                callbacks.user, currentEntrySize, entryCrc32);
            if (endSt != OFSN_OK) {
              failedStatus = endSt;
              return endSt;
            }
          }
          state = remainingPad > 0U ? State::SkipPadding : State::ReadHeader;
        }
      } else if (state == State::SkipPadding) {
        const std::size_t take = minVal(remainingPad, len);
        data += take;
        len -= take;
        remainingPad -= take;
        if (remainingPad == 0U) state = State::ReadHeader;
      } else if (state == State::TrailingZeros) {
        for (std::size_t i = 0U; i < len; ++i) {
          if (data[i] != 0U) {
            failedStatus = OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
            return failedStatus;
          }
        }
        len = 0U;
      }
    }
    return OFSN_OK;
  }

  ofsn_status_t finish() noexcept {
    if (failedStatus != OFSN_OK) return failedStatus;
    if (!anyByteReceived) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    if (headerFill != 0U || state == State::ReadFilePayload || state == State::ReadMetaPayload
        || state == State::SkipPadding) {
      return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    }
    if (hasNextPax || hasNextGnuName) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    if (zeroBlocksSeen == 0U && entryCount == 0U) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    return OFSN_OK;
  }

private:
  enum class State : std::uint8_t {
    ReadHeader = 0U,
    ReadMetaPayload = 1U,
    ReadFilePayload = 2U,
    SkipPadding = 3U,
    TrailingZeros = 4U,
  };

  ofsn_status_t processHeaderBlock() noexcept {
    if (isAllZeroBlock(headerBuf)) {
      if (hasNextPax || hasNextGnuName) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      ++zeroBlocksSeen;
      if (zeroBlocksSeen >= 2U) state = State::TrailingZeros;
      return OFSN_OK;
    }
    if (zeroBlocksSeen > 0U) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    if (!verifyTarHeaderChecksum(headerBuf)) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;

    const std::uint8_t typeFlag = headerBuf[156U];
    if (!isAllowedTarTypeFlag(typeFlag)) return OFSN_ARCHIVE_ERR_UNSAFE_PATH;

    std::uint64_t rawMode = 0ULL;
    std::uint64_t rawSize = 0ULL;
    std::uint64_t rawMtime = 0ULL;
    if (!parseTarOctalU64(headerBuf + 100U, 8U, &rawMode)
        || !parseTarNumericU64(headerBuf + 124U, 12U, &rawSize)
        || !parseTarNumericU64(headerBuf + 136U, 12U, &rawMtime)) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }

    const std::size_t pad = (rawSize % kTarBlockSize == 0ULL)
        ? 0U
        : static_cast<std::size_t>(kTarBlockSize - (rawSize % kTarBlockSize));

    if (typeFlag == static_cast<std::uint8_t>('x')
        || typeFlag == static_cast<std::uint8_t>('g')
        || typeFlag == static_cast<std::uint8_t>('L')) {
      const std::size_t maxMeta = (typeFlag == static_cast<std::uint8_t>('L'))
          ? (kMaxGnuLongNameBytes + 1U)
          : kMaxPaxMetaBytes;
      if (rawSize == 0ULL || rawSize > static_cast<std::uint64_t>(maxMeta)) {
        return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      }
      metaKind = typeFlag;
      metaPayload.clear();
      if (!metaPayload.reserve(static_cast<std::size_t>(rawSize))) return OFSN_ERR_RESOURCE_EXHAUSTED;
      remainingData = rawSize;
      remainingPad = pad;
      state = State::ReadMetaPayload;
      return OFSN_OK;
    }

    if (isForbiddenPosixMode(static_cast<std::uint32_t>(rawMode))) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }

    const bool isDir = (typeFlag == static_cast<std::uint8_t>('5'));
    std::uint64_t effSize = rawSize;
    std::int64_t effMtime = static_cast<std::int64_t>(rawMtime);
    if (globalPax.hasMtime) effMtime = globalPax.mtime;
    if (hasNextPax && nextPax.hasSize) effSize = nextPax.size;
    if (hasNextPax && nextPax.hasMtime) effMtime = nextPax.mtime;
    if (isDir && effSize != 0ULL) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;

    ArchiveByteBuf rawPath;
    if (hasNextPax && nextPax.hasPath) {
      if (!rawPath.append(nextPax.path.data.get(), nextPax.path.size)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    } else if (hasNextGnuName) {
      if (!rawPath.append(nextGnuName.data.get(), nextGnuName.size)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    } else {
      const std::size_t nameLen = tarCStringLen(headerBuf, 100U);
      const bool isUstar = (std::memcmp(headerBuf + 257U, "ustar", 5U) == 0);
      const std::size_t prefixLen = isUstar ? tarCStringLen(headerBuf + 345U, 155U) : 0U;
      if (prefixLen > 0U) {
        if (!rawPath.append(headerBuf + 345U, prefixLen) || !rawPath.appendByte('/')) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
      if (!rawPath.append(headerBuf, nameLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    hasNextPax = false;
    nextPax.reset();
    hasNextGnuName = false;
    nextGnuName.clear();

    char normBuf[kArchiveMaxPathBytes]{};
    std::size_t normLen = 0U;
    const ofsn_status_t pathSt = validateAndNormalizeArchivePath(
        reinterpret_cast<const char*>(rawPath.data.get()), rawPath.size, isDir,
        normBuf, sizeof(normBuf), &normLen);
    if (pathSt != OFSN_OK) return pathSt;

    const ofsn_status_t dupSt = pathReg.registerPath(normBuf, normLen, isDir);
    if (dupSt != OFSN_OK) return dupSt;

    if (entryCount >= limits.maxEntries) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    if (effSize > limits.maxEntryBytes) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    std::uint64_t nextTotal = 0ULL;
    if (!ofsl::runtime::l0::checked_add_u64(totalExtractedBytes, effSize, &nextTotal)
        || nextTotal > limits.maxTotalBytes) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    ++entryCount;
    totalExtractedBytes = nextTotal;

    if (callbacks.onEntryBegin != nullptr) {
      const ofsn_status_t beginSt = callbacks.onEntryBegin(
          callbacks.user, normBuf, normLen, isDir, effSize, effSize, effMtime, 0U);
      if (beginSt != OFSN_OK) return beginSt;
    }

    currentEntrySize = effSize;
    entryCrc32 = 0U;
    headProbe.clear();
    tailFill = 0U;

    if (effSize == 0ULL) {
      if (callbacks.onEntryEnd != nullptr) {
        const ofsn_status_t endSt = callbacks.onEntryEnd(callbacks.user, 0ULL, 0U);
        if (endSt != OFSN_OK) return endSt;
      }
      state = State::ReadHeader;
      return OFSN_OK;
    }

    remainingData = effSize;
    remainingPad = (effSize % kTarBlockSize == 0ULL)
        ? 0U
        : static_cast<std::size_t>(kTarBlockSize - (effSize % kTarBlockSize));
    state = State::ReadFilePayload;
    return OFSN_OK;
  }

  ofsn_status_t finishMetaPayload() noexcept {
    if (metaKind == static_cast<std::uint8_t>('x')) {
      nextPax.reset();
      const ofsn_status_t st = parsePaxRecords(metaPayload.data.get(), metaPayload.size, &nextPax);
      if (st != OFSN_OK) return st;
      hasNextPax = true;
    } else if (metaKind == static_cast<std::uint8_t>('g')) {
      const ofsn_status_t st = parsePaxRecords(metaPayload.data.get(), metaPayload.size, &globalPax);
      if (st != OFSN_OK) return st;
    } else if (metaKind == static_cast<std::uint8_t>('L')) {
      std::size_t nameLen = metaPayload.size;
      if (nameLen > 0U && metaPayload.data[nameLen - 1U] == 0U) --nameLen;
      if (nameLen == 0U || nameLen > kArchiveMaxPathBytes) return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
      nextGnuName.clear();
      if (!nextGnuName.append(metaPayload.data.get(), nameLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      hasNextGnuName = true;
    }
    return OFSN_OK;
  }

  ResolvedLimits limits{};
  ArchiveExtractCallbacks callbacks{};
  NormalizedPathRegistry pathReg{};
  State state = State::ReadHeader;
  std::uint8_t headerBuf[kTarBlockSize]{};
  std::size_t headerFill = 0U;
  std::uint64_t remainingData = 0ULL;
  std::size_t remainingPad = 0U;
  std::uint8_t metaKind = 0U;
  ArchiveByteBuf metaPayload{};
  PaxOverrides globalPax{};
  PaxOverrides nextPax{};
  bool hasNextPax = false;
  ArchiveByteBuf nextGnuName{};
  bool hasNextGnuName = false;
  std::uint32_t entryCount = 0U;
  std::uint64_t totalExtractedBytes = 0ULL;
  std::uint64_t currentEntrySize = 0ULL;
  std::uint32_t entryCrc32 = 0U;
  ArchiveByteBuf headProbe{};
  std::uint8_t tailProbe[4]{};
  std::size_t tailFill = 0U;
  std::uint32_t zeroBlocksSeen = 0U;
  bool anyByteReceived = false;
  ofsn_status_t failedStatus = OFSN_OK;
};

TarStreamParserHandle* tarParserCreate(
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept {
  return new (std::nothrow) TarStreamParserHandle(limits, callbacks);
}

ofsn_status_t tarParserFeed(
    TarStreamParserHandle* const parser,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  if (parser == nullptr) return OFSN_ERR_NULL_PTR;
  return parser->feed(data, len);
}

ofsn_status_t tarParserFinish(TarStreamParserHandle* const parser) noexcept {
  if (parser == nullptr) return OFSN_ERR_NULL_PTR;
  return parser->finish();
}

void tarParserDestroy(TarStreamParserHandle* const parser) noexcept {
  delete parser;
}

ofsn_status_t tarCreateArchive(
    const RawEntryList& entries,
    const ofsn_archive_archive_format_t format,
    const std::int32_t level,
    const ArchiveWriteSink& sink) noexcept {
  if (sink.write == nullptr) return OFSN_ERR_NULL_PTR;
  ofsn_status_t initSt = OFSN_OK;
  TarCompressedWriterHandle* const writer = tarCompressedWriterCreate(format, level, sink, &initSt);
  if (writer == nullptr || initSt != OFSN_OK) {
    tarCompressedWriterDestroy(writer);
    return initSt != OFSN_OK ? initSt : OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint8_t header[kTarBlockSize]{};
  std::uint8_t zeroPad[kTarBlockSize]{};
  ArchiveByteBuf paxData;
  ArchiveByteBuf wirePath;
  ofsn_status_t st = OFSN_OK;

  for (std::size_t i = 0U; i < entries.count && st == OFSN_OK; ++i) {
    const RawArchiveEntry& e = entries.items[i];
    wirePath.clear();
    if (!wirePath.append(e.path.data.get(), e.path.size)) {
      st = OFSN_ERR_RESOURCE_EXHAUSTED;
      break;
    }
    if (e.isDirectory && !wirePath.appendByte('/')) {
      st = OFSN_ERR_RESOURCE_EXHAUSTED;
      break;
    }

    const std::uint64_t dataSize = e.isDirectory ? 0ULL : static_cast<std::uint64_t>(e.payload.size);
    const bool needPaxPath = (wirePath.size > 100U);
    const bool needPaxSize = (dataSize > kTarOctalMaxSize);
    const bool needPaxMtime = (e.modifiedUnixSec < 0LL
        || static_cast<std::uint64_t>(e.modifiedUnixSec) > kTarOctalMaxSize);

    if (needPaxPath || needPaxSize || needPaxMtime) {
      paxData.clear();
      if (needPaxPath
          && !appendPaxRecord(
                 "path", reinterpret_cast<const char*>(wirePath.data.get()), wirePath.size, &paxData)) {
        st = OFSN_ERR_RESOURCE_EXHAUSTED;
        break;
      }
      if (needPaxSize) {
        char szBuf[32]{};
        const auto res = std::to_chars(szBuf, szBuf + sizeof(szBuf), dataSize, 10);
        if (res.ec != std::errc{}
            || !appendPaxRecord("size", szBuf, static_cast<std::size_t>(res.ptr - szBuf), &paxData)) {
          st = OFSN_ERR_RESOURCE_EXHAUSTED;
          break;
        }
      }
      if (needPaxMtime) {
        char mtBuf[32]{};
        const auto res = std::to_chars(mtBuf, mtBuf + sizeof(mtBuf), e.modifiedUnixSec, 10);
        if (res.ec != std::errc{}
            || !appendPaxRecord("mtime", mtBuf, static_cast<std::size_t>(res.ptr - mtBuf), &paxData)) {
          st = OFSN_ERR_RESOURCE_EXHAUSTED;
          break;
        }
      }

      std::memset(header, 0, sizeof(header));
      std::memcpy(header, "PaxHeaders.0/entry", 18U);
      formatTarOctalField(header + 100U, 8U, 0644ULL);
      formatTarOctalField(header + 108U, 8U, 0ULL);
      formatTarOctalField(header + 116U, 8U, 0ULL);
      formatTarOctalField(header + 124U, 12U, static_cast<std::uint64_t>(paxData.size));
      formatTarOctalField(header + 136U, 12U, 0ULL);
      header[156U] = static_cast<std::uint8_t>('x');
      std::memcpy(header + 257U, "ustar", 6U);
      header[263U] = '0';
      header[264U] = '0';
      finalizeTarHeaderChecksum(header);

      st = tarCompressedWriterWrite(writer, header, kTarBlockSize);
      if (st == OFSN_OK) st = tarCompressedWriterWrite(writer, paxData.data.get(), paxData.size);
      const std::size_t paxPad = (paxData.size % kTarBlockSize == 0U)
          ? 0U
          : (kTarBlockSize - (paxData.size % kTarBlockSize));
      if (st == OFSN_OK && paxPad > 0U) st = tarCompressedWriterWrite(writer, zeroPad, paxPad);
      if (st != OFSN_OK) break;
    }

    std::memset(header, 0, sizeof(header));
    const std::size_t shortLen = minVal<std::size_t>(wirePath.size, 100U);
    if (shortLen > 0U) std::memcpy(header, wirePath.data.get(), shortLen);
    formatTarOctalField(header + 100U, 8U, e.isDirectory ? 0755ULL : 0644ULL);
    formatTarOctalField(header + 108U, 8U, 0ULL);
    formatTarOctalField(header + 116U, 8U, 0ULL);
    formatTarOctalField(header + 124U, 12U, needPaxSize ? 0ULL : dataSize);
    const std::uint64_t ustarMtime = (e.modifiedUnixSec < 0LL || needPaxMtime)
        ? 0ULL
        : static_cast<std::uint64_t>(e.modifiedUnixSec);
    formatTarOctalField(header + 136U, 12U, ustarMtime);
    header[156U] = e.isDirectory ? static_cast<std::uint8_t>('5') : static_cast<std::uint8_t>('0');
    std::memcpy(header + 257U, "ustar", 6U);
    header[263U] = '0';
    header[264U] = '0';
    finalizeTarHeaderChecksum(header);

    st = tarCompressedWriterWrite(writer, header, kTarBlockSize);
    if (st == OFSN_OK && dataSize > 0ULL) {
      st = tarCompressedWriterWrite(writer, e.payload.data.get(), static_cast<std::size_t>(dataSize));
      const std::size_t pad = (dataSize % kTarBlockSize == 0ULL)
          ? 0U
          : static_cast<std::size_t>(kTarBlockSize - (dataSize % kTarBlockSize));
      if (st == OFSN_OK && pad > 0U) st = tarCompressedWriterWrite(writer, zeroPad, pad);
    }
  }

  if (st == OFSN_OK) st = tarCompressedWriterWrite(writer, zeroPad, kTarBlockSize);
  if (st == OFSN_OK) st = tarCompressedWriterWrite(writer, zeroPad, kTarBlockSize);
  if (st == OFSN_OK) st = tarCompressedWriterFinish(writer);
  tarCompressedWriterDestroy(writer);
  return st;
}

}  // namespace ofsl::archive::detail

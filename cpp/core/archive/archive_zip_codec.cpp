// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// 自研纯 C++ 零 STL ZIP / ZIP64 解析器（强制 Local-CD 一致性、区间防重叠校验与有界流式解压）。

#include "archive_internal.hpp"

#include <zlib.h>
#include <zstd.h>
#include <zstd_errors.h>

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>

namespace ofsl::archive::detail {
namespace {

constexpr std::uint32_t kZipSigLocalHeader = 0x04034B50U;
constexpr std::uint32_t kZipSigDataDescriptor = 0x08074B50U;
constexpr std::uint32_t kZipSigCentralDir = 0x02014B50U;
constexpr std::uint32_t kZipSigEocd = 0x06054B50U;
constexpr std::uint32_t kZipSigZip64Eocd = 0x06064B50U;
constexpr std::uint32_t kZipSigZip64Locator = 0x07064B50U;

constexpr std::uint16_t kZipMethodStore = 0U;
constexpr std::uint16_t kZipMethodDeflate = 8U;
constexpr std::uint16_t kZipMethodZstd = 93U;

constexpr std::uint16_t kZipFlagEncrypted = 0x0001U;
constexpr std::uint16_t kZipFlagDataDescriptor = 0x0008U;
constexpr std::uint16_t kZipFlagUtf8 = 0x0800U;

constexpr std::uint16_t kZipExtraIdZip64 = 0x0001U;
constexpr std::uint16_t kZipExtraIdExtTimestamp = 0x5455U;

#if defined(__wasm__) || defined(__EMSCRIPTEN__)
constexpr int kZipZstdWindowLogMax = static_cast<int>(OFSN_LIMIT_ZSTD_WINDOW_LOG_MAX_DEFAULT);
#else
constexpr int kZipZstdWindowLogMax = static_cast<int>(OFSN_LIMIT_ZSTD_WINDOW_LOG_MAX_HARD_MAX);
#endif

struct ZlibInflateGuard final {
  z_stream stream{};
  bool active = false;
  ~ZlibInflateGuard() noexcept {
    if (active) inflateEnd(&stream);
  }
};

struct ZstdDCtxGuard final {
  ZSTD_DCtx* ctx = nullptr;
  ~ZstdDCtxGuard() noexcept {
    if (ctx != nullptr) ZSTD_freeDCtx(ctx);
  }
};

// 纯整数日期转 Unix 天数（Howard Hinnant 算法，跨平台确定性零时区偏差）。
std::int64_t daysFromCivil(const std::int64_t y, const unsigned m, const unsigned d) noexcept {
  const std::int64_t yr = y - (m <= 2U ? 1LL : 0LL);
  const std::int64_t era = (yr >= 0LL ? yr : yr - 399LL) / 400LL;
  const auto yoe = static_cast<unsigned>(yr - era * 400LL);
  const unsigned doy = (153U * (m + (m > 2U ? static_cast<unsigned>(-3) : 9U)) + 2U) / 5U + d - 1U;
  const unsigned doe = yoe * 365U + yoe / 4U - yoe / 100U + doy;
  return era * 146097LL + static_cast<std::int64_t>(doe) - 719468LL;
}

void civilFromDays(std::int64_t z, std::int64_t* outY, unsigned* outM, unsigned* outD) noexcept {
  z += 719468LL;
  const std::int64_t era = (z >= 0LL ? z : z - 146096LL) / 146097LL;
  const auto doe = static_cast<unsigned>(z - era * 146097LL);
  const unsigned yoe = (doe - doe / 1460U + doe / 36524U - doe / 146096U) / 365U;
  const std::int64_t y = static_cast<std::int64_t>(yoe) + era * 400LL;
  const unsigned doy = doe - (365U * yoe + yoe / 4U - yoe / 100U);
  const unsigned mp = (5U * doy + 2U) / 153U;
  const unsigned d = doy - (153U * mp + 2U) / 5U + 1U;
  const unsigned m = mp + (mp < 10U ? 3U : static_cast<unsigned>(-9));
  *outY = y + (m <= 2U ? 1LL : 0LL);
  *outM = m;
  *outD = d;
}

struct ZipParsedExtra final {
  bool hasZip64 = false;
  std::uint64_t uncompSize = 0ULL;
  std::uint64_t compSize = 0ULL;
  std::uint64_t localOffset = 0ULL;
  bool hasExtTimestamp = false;
  std::int64_t extMtime = 0LL;
};

ofsn_status_t parseZipExtraField(
    const std::uint8_t* const extra,
    const std::size_t extraLen,
    const bool needUncomp64,
    const bool needComp64,
    const bool needOffset64,
    ZipParsedExtra* const out) noexcept {
  *out = ZipParsedExtra{};
  std::size_t pos = 0U;
  while (pos + 4U <= extraLen) {
    const std::uint16_t headerId = loadLe16(extra + pos);
    const std::uint16_t fieldSize = loadLe16(extra + pos + 2U);
    pos += 4U;
    if (static_cast<std::size_t>(fieldSize) > extraLen - pos) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
    const std::uint8_t* const body = extra + pos;
    if (headerId == kZipExtraIdZip64) {
      std::size_t zPos = 0U;
      out->hasZip64 = true;
      if (needUncomp64) {
        if (zPos + 8U > fieldSize) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
        out->uncompSize = loadLe64(body + zPos);
        zPos += 8U;
      }
      if (needComp64) {
        if (zPos + 8U > fieldSize) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
        out->compSize = loadLe64(body + zPos);
        zPos += 8U;
      }
      if (needOffset64) {
        if (zPos + 8U > fieldSize) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
        out->localOffset = loadLe64(body + zPos);
        zPos += 8U;
      }
    } else if (headerId == kZipExtraIdExtTimestamp) {
      if (fieldSize >= 5U && (body[0] & 0x01U) != 0U) {
        const auto rawSec = static_cast<std::int32_t>(loadLe32(body + 1U));
        out->hasExtTimestamp = true;
        out->extMtime = static_cast<std::int64_t>(rawSec);
      }
    }
    pos += fieldSize;
  }
  return pos == extraLen ? OFSN_OK : OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
}

struct ZipCdEntryMeta final {
  std::uint16_t flags = 0U;
  std::uint16_t method = 0U;
  std::uint32_t crc32 = 0U;
  std::uint64_t compSize = 0ULL;
  std::uint64_t uncompSize = 0ULL;
  std::uint64_t localHeaderOffset = 0ULL;
  std::uint64_t dataOffset = 0ULL;
  std::uint64_t physicalEnd = 0ULL;
  std::int64_t modifiedUnixSec = 0LL;
  bool isDirectory = false;
  ArchiveByteBuf normPath;
};

struct ByteSpanRange final {
  std::uint64_t start = 0ULL;
  std::uint64_t end = 0ULL;
};

void heapSortRanges(ByteSpanRange* const arr, const std::size_t n) noexcept {
  if (n < 2U) return;
  auto siftDown = [arr](std::size_t root, const std::size_t count) noexcept {
    for (;;) {
      const std::size_t left = root * 2U + 1U;
      if (left >= count) break;
      std::size_t largest = root;
      if (arr[left].start > arr[largest].start
          || (arr[left].start == arr[largest].start && arr[left].end > arr[largest].end)) {
        largest = left;
      }
      const std::size_t right = left + 1U;
      if (right < count
          && (arr[right].start > arr[largest].start
              || (arr[right].start == arr[largest].start && arr[right].end > arr[largest].end))) {
        largest = right;
      }
      if (largest == root) break;
      const ByteSpanRange tmp = arr[root];
      arr[root] = arr[largest];
      arr[largest] = tmp;
      root = largest;
    }
  };
  for (std::size_t i = n / 2U; i > 0U; --i) {
    siftDown(i - 1U, n);
  }
  for (std::size_t end = n; end > 1U; --end) {
    const ByteSpanRange tmp = arr[0];
    arr[0] = arr[end - 1U];
    arr[end - 1U] = tmp;
    siftDown(0U, end - 1U);
  }
}

struct ZipEocdInfo final {
  std::uint64_t entryCount = 0ULL;
  std::uint64_t cdSize = 0ULL;
  std::uint64_t cdOffset = 0ULL;
};

ofsn_status_t locateZipEocd(
    const std::uint8_t* const data,
    const std::size_t len,
    ZipEocdInfo* const out) noexcept {
  if (len < 22U) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
  const std::size_t maxBack = len > (65535U + 22U) ? (65535U + 22U) : len;
  const std::size_t minPos = len - maxBack;
  std::size_t eocdPos = (std::numeric_limits<std::size_t>::max)();

  for (std::size_t i = len - 22U; ; --i) {
    if (loadLe32(data + i) == kZipSigEocd) {
      const std::uint16_t commentLen = loadLe16(data + i + 20U);
      if (i + 22U + static_cast<std::size_t>(commentLen) == len) {
        eocdPos = i;
        break;
      }
    }
    if (i == minPos) break;
  }
  if (eocdPos == (std::numeric_limits<std::size_t>::max)()) {
    return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
  }

  const std::uint16_t diskNum = loadLe16(data + eocdPos + 4U);
  const std::uint16_t cdDisk = loadLe16(data + eocdPos + 6U);
  const std::uint16_t diskEntries16 = loadLe16(data + eocdPos + 8U);
  const std::uint16_t totalEntries16 = loadLe16(data + eocdPos + 10U);
  const std::uint32_t cdSize32 = loadLe32(data + eocdPos + 12U);
  const std::uint32_t cdOffset32 = loadLe32(data + eocdPos + 16U);

  const bool needsZip64 = (diskNum == 0xFFFFU || cdDisk == 0xFFFFU
      || diskEntries16 == 0xFFFFU || totalEntries16 == 0xFFFFU
      || cdSize32 == 0xFFFFFFFFU || cdOffset32 == 0xFFFFFFFFU);

  if (!needsZip64) {
    if (diskNum != 0U || cdDisk != 0U || diskEntries16 != totalEntries16) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
    std::uint64_t cdEnd = 0ULL;
    if (!ofsl::runtime::l0::checked_add_u64(
            static_cast<std::uint64_t>(cdOffset32), static_cast<std::uint64_t>(cdSize32), &cdEnd)
        || cdEnd > static_cast<std::uint64_t>(eocdPos)) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
    out->entryCount = static_cast<std::uint64_t>(totalEntries16);
    out->cdSize = static_cast<std::uint64_t>(cdSize32);
    out->cdOffset = static_cast<std::uint64_t>(cdOffset32);
    return OFSN_OK;
  }

  if (eocdPos < 20U) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  const std::size_t locPos = eocdPos - 20U;
  if (loadLe32(data + locPos) != kZipSigZip64Locator) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  const std::uint32_t z64DiskStart = loadLe32(data + locPos + 4U);
  const std::uint64_t z64EocdOffset = loadLe64(data + locPos + 8U);
  const std::uint32_t z64TotalDisks = loadLe32(data + locPos + 16U);
  if (z64DiskStart != 0U || z64TotalDisks > 1U) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  std::uint64_t z64MinEnd = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(z64EocdOffset, 56ULL, &z64MinEnd)
      || z64MinEnd > static_cast<std::uint64_t>(locPos)) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }
  const auto z64Pos = static_cast<std::size_t>(z64EocdOffset);
  if (loadLe32(data + z64Pos) != kZipSigZip64Eocd) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  const std::uint64_t z64RecordSize = loadLe64(data + z64Pos + 4U);
  if (z64RecordSize < 44ULL) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  std::uint64_t z64End = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(z64EocdOffset + 12ULL, z64RecordSize, &z64End)
      || z64End > static_cast<std::uint64_t>(locPos)) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }
  const std::uint32_t z64DiskNum = loadLe32(data + z64Pos + 16U);
  const std::uint32_t z64CdDisk = loadLe32(data + z64Pos + 20U);
  const std::uint64_t z64DiskEntries = loadLe64(data + z64Pos + 24U);
  const std::uint64_t z64TotalEntries = loadLe64(data + z64Pos + 32U);
  const std::uint64_t z64CdSize = loadLe64(data + z64Pos + 40U);
  const std::uint64_t z64CdOffset = loadLe64(data + z64Pos + 48U);
  if (z64DiskNum != 0U || z64CdDisk != 0U || z64DiskEntries != z64TotalEntries) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }
  std::uint64_t cdEnd = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(z64CdOffset, z64CdSize, &cdEnd)
      || cdEnd > z64EocdOffset) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }
  out->entryCount = z64TotalEntries;
  out->cdSize = z64CdSize;
  out->cdOffset = z64CdOffset;
  return OFSN_OK;
}

// 核心安全红线：强制校验 Local File Header 与 Central Directory 完全一致。
ofsn_status_t verifyLocalHeaderAgainstCd(
    const std::uint8_t* const archiveBytes,
    const std::uint64_t cdOffset,
    const std::uint8_t* const cdNamePtr,
    const std::uint16_t cdNameLen,
    const bool cdUsedZip64,
    ZipCdEntryMeta* const meta) noexcept {
  std::uint64_t minEnd = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(meta->localHeaderOffset, 30ULL, &minEnd)
      || minEnd > cdOffset) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }
  const std::uint8_t* const lh = archiveBytes + static_cast<std::size_t>(meta->localHeaderOffset);
  if (loadLe32(lh) != kZipSigLocalHeader) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;

  const std::uint16_t lhFlags = loadLe16(lh + 6U);
  const std::uint16_t lhMethod = loadLe16(lh + 8U);
  const std::uint32_t lhCrc = loadLe32(lh + 14U);
  const std::uint32_t lhComp32 = loadLe32(lh + 18U);
  const std::uint32_t lhUncomp32 = loadLe32(lh + 22U);
  const std::uint16_t lhNameLen = loadLe16(lh + 26U);
  const std::uint16_t lhExtraLen = loadLe16(lh + 28U);

  if (lhMethod != meta->method
      || (lhFlags & kZipFlagEncrypted) != (meta->flags & kZipFlagEncrypted)
      || (lhFlags & kZipFlagUtf8) != (meta->flags & kZipFlagUtf8)
      || (lhFlags & kZipFlagDataDescriptor) != (meta->flags & kZipFlagDataDescriptor)
      || lhNameLen != cdNameLen) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }

  std::uint64_t nameEnd = 0ULL;
  std::uint64_t dataStart = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(minEnd, static_cast<std::uint64_t>(lhNameLen), &nameEnd)
      || !ofsl::runtime::l0::checked_add_u64(nameEnd, static_cast<std::uint64_t>(lhExtraLen), &dataStart)
      || dataStart > cdOffset) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }
  if (lhNameLen > 0U && std::memcmp(lh + 30U, cdNamePtr, lhNameLen) != 0) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }

  std::uint64_t lhComp = static_cast<std::uint64_t>(lhComp32);
  std::uint64_t lhUncomp = static_cast<std::uint64_t>(lhUncomp32);
  const bool lhNeedUncomp64 = (lhUncomp32 == 0xFFFFFFFFU);
  const bool lhNeedComp64 = (lhComp32 == 0xFFFFFFFFU);
  if (lhExtraLen > 0U && (lhNeedUncomp64 || lhNeedComp64)) {
    ZipParsedExtra lhExtra{};
    const ofsn_status_t exSt = parseZipExtraField(
        lh + 30U + lhNameLen, lhExtraLen, lhNeedUncomp64, lhNeedComp64, false, &lhExtra);
    if (exSt != OFSN_OK || !lhExtra.hasZip64) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    if (lhNeedUncomp64) lhUncomp = lhExtra.uncompSize;
    if (lhNeedComp64) lhComp = lhExtra.compSize;
  } else if (lhNeedUncomp64 || lhNeedComp64) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }

  std::uint64_t dataEnd = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(dataStart, meta->compSize, &dataEnd)
      || dataEnd > cdOffset) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }

  std::uint64_t physEnd = dataEnd;
  if ((lhFlags & kZipFlagDataDescriptor) == 0U) {
    if (lhCrc != meta->crc32 || lhComp != meta->compSize || lhUncomp != meta->uncompSize) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
  } else {
    if ((lhCrc != 0U && lhCrc != meta->crc32)
        || (lhComp != 0ULL && lhComp != meta->compSize)
        || (lhUncomp != 0ULL && lhUncomp != meta->uncompSize)) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
    const std::uint64_t rem = cdOffset - dataEnd;
    const std::uint8_t* const dd = archiveBytes + static_cast<std::size_t>(dataEnd);
    std::uint64_t ddLen = 0ULL;
    const std::size_t sizeFieldBytes = cdUsedZip64 ? 8U : 4U;
    const std::uint64_t withSigLen = 8ULL + static_cast<std::uint64_t>(sizeFieldBytes * 2U);
    const std::uint64_t noSigLen = 4ULL + static_cast<std::uint64_t>(sizeFieldBytes * 2U);
    bool matched = false;
    if (rem >= withSigLen && loadLe32(dd) == kZipSigDataDescriptor) {
      const std::uint32_t ddCrc = loadLe32(dd + 4U);
      const std::uint64_t ddComp = cdUsedZip64 ? loadLe64(dd + 8U) : static_cast<std::uint64_t>(loadLe32(dd + 8U));
      const std::uint64_t ddUncomp = cdUsedZip64 ? loadLe64(dd + 16U) : static_cast<std::uint64_t>(loadLe32(dd + 12U));
      if (ddCrc == meta->crc32 && ddComp == meta->compSize && ddUncomp == meta->uncompSize) {
        matched = true;
        ddLen = withSigLen;
      }
    }
    if (!matched && rem >= noSigLen) {
      const std::uint32_t ddCrc = loadLe32(dd);
      const std::uint64_t ddComp = cdUsedZip64 ? loadLe64(dd + 4U) : static_cast<std::uint64_t>(loadLe32(dd + 4U));
      const std::uint64_t ddUncomp = cdUsedZip64 ? loadLe64(dd + 12U) : static_cast<std::uint64_t>(loadLe32(dd + 8U));
      if (ddCrc == meta->crc32 && ddComp == meta->compSize && ddUncomp == meta->uncompSize) {
        matched = true;
        ddLen = noSigLen;
      }
    }
    if (!matched) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    if (!ofsl::runtime::l0::checked_add_u64(dataEnd, ddLen, &physEnd) || physEnd > cdOffset) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
  }

  meta->dataOffset = dataStart;
  meta->physicalEnd = physEnd;
  return OFSN_OK;
}

ofsn_status_t decompressZipEntry(
    const std::uint8_t* const compData,
    const ZipCdEntryMeta& meta,
    const std::uint64_t archiveTotalLen,
    const ResolvedLimits& limits,
    std::uint64_t* const runningTotalOut,
    const ArchiveExtractCallbacks& callbacks) noexcept {
  if (meta.isDirectory) return OFSN_OK;

  std::uint32_t actualCrc = 0U;
  std::uint64_t entryOut = 0ULL;
  ArchiveByteBuf headProbe;
  std::uint8_t tailProbe[4]{};
  std::size_t tailFill = 0U;

  auto emitChunk = [&](const std::uint8_t* const ptr, const std::size_t chunkLen) noexcept -> ofsn_status_t {
    if (chunkLen == 0U) return OFSN_OK;
    std::uint64_t nextEntryOut = 0ULL;
    std::uint64_t nextTotalOut = 0ULL;
    if (!ofsl::runtime::l0::checked_add_u64(entryOut, static_cast<std::uint64_t>(chunkLen), &nextEntryOut)
        || !ofsl::runtime::l0::checked_add_u64(*runningTotalOut, static_cast<std::uint64_t>(chunkLen), &nextTotalOut)) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    if (nextEntryOut > meta.uncompSize || nextEntryOut > limits.maxEntryBytes || nextTotalOut > limits.maxTotalBytes) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    if (exceedsInflationRatio(nextEntryOut, meta.compSize, limits.maxInflationRatio)
        || exceedsInflationRatio(nextTotalOut, archiveTotalLen, limits.maxInflationRatio)) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    actualCrc = archiveCrc32Update(actualCrc, ptr, chunkLen);
    if (headProbe.size < 64U) {
      const std::size_t take = minVal(chunkLen, static_cast<std::size_t>(64U - headProbe.size));
      if (!headProbe.append(ptr, take)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    updateTailProbe4(tailProbe, &tailFill, ptr, chunkLen);
    entryOut = nextEntryOut;
    *runningTotalOut = nextTotalOut;
    if (callbacks.onEntryData != nullptr) {
      const ofsn_status_t cbSt = callbacks.onEntryData(callbacks.user, ptr, chunkLen);
      if (cbSt != OFSN_OK) return cbSt;
    }
    return OFSN_OK;
  };

  if (meta.method == kZipMethodStore) {
    if (meta.compSize != meta.uncompSize) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    std::size_t off = 0U;
    const auto totalComp = static_cast<std::size_t>(meta.compSize);
    while (off < totalComp) {
      const std::size_t step = minVal(kIoChunkBytes, totalComp - off);
      const ofsn_status_t st = emitChunk(compData + off, step);
      if (st != OFSN_OK) return st;
      off += step;
    }
  } else if (meta.method == kZipMethodDeflate) {
    ZlibInflateGuard guard;
    const int initRc = inflateInit2(&guard.stream, -MAX_WBITS);
    if (initRc != Z_OK) {
      return initRc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
    }
    guard.active = true;

    std::unique_ptr<std::uint8_t[]> outChunk(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
    if (!outChunk) return OFSN_ERR_RESOURCE_EXHAUSTED;

    std::uint64_t remIn = meta.compSize;
    const std::uint8_t* inPtr = compData;
    const auto maxUInt = static_cast<std::uint64_t>((std::numeric_limits<uInt>::max)());

    for (;;) {
      if (guard.stream.avail_in == 0U && remIn > 0ULL) {
        const auto stepIn = static_cast<uInt>(minVal(remIn, maxUInt));
        guard.stream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(inPtr));
        guard.stream.avail_in = stepIn;
        inPtr += stepIn;
        remIn -= stepIn;
      }
      guard.stream.next_out = reinterpret_cast<Bytef*>(outChunk.get());
      guard.stream.avail_out = static_cast<uInt>(kIoChunkBytes);

      const int rc = inflate(&guard.stream, Z_NO_FLUSH);
      const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(guard.stream.avail_out);
      if (produced > 0U) {
        const ofsn_status_t st = emitChunk(outChunk.get(), produced);
        if (st != OFSN_OK) return st;
      }
      if (rc == Z_STREAM_END) {
        if (guard.stream.avail_in != 0U || remIn != 0ULL) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
        break;
      }
      if (rc == Z_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (rc == Z_DATA_ERROR || rc == Z_STREAM_ERROR || rc == Z_NEED_DICT) {
        return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      }
      if (rc == Z_BUF_ERROR && produced == 0U) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      if (rc != Z_OK && rc != Z_BUF_ERROR) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    }
  } else if (meta.method == kZipMethodZstd) {
    ZstdDCtxGuard guard;
    guard.ctx = ZSTD_createDCtx();
    if (guard.ctx == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (ZSTD_isError(ZSTD_DCtx_setParameter(guard.ctx, ZSTD_d_windowLogMax, kZipZstdWindowLogMax))) {
      return OFSN_ERR_INTERNAL;
    }
    std::unique_ptr<std::uint8_t[]> outChunk(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
    if (!outChunk) return OFSN_ERR_RESOURCE_EXHAUSTED;

    ZSTD_inBuffer inBuf{compData, static_cast<std::size_t>(meta.compSize), 0U};
    for (;;) {
      ZSTD_outBuffer outBuf{outChunk.get(), kIoChunkBytes, 0U};
      const std::size_t rc = ZSTD_decompressStream(guard.ctx, &outBuf, &inBuf);
      if (outBuf.pos > 0U) {
        const ofsn_status_t st = emitChunk(outChunk.get(), outBuf.pos);
        if (st != OFSN_OK) return st;
      }
      if (ZSTD_isError(rc)) {
        const ZSTD_ErrorCode err = ZSTD_getErrorCode(rc);
        if (err == ZSTD_error_frameParameter_windowTooLarge || err == ZSTD_error_dstSize_tooSmall) {
          return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        }
        if (err == ZSTD_error_memory_allocation) return OFSN_ERR_RESOURCE_EXHAUSTED;
        return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
      }
      if (rc == 0U) {
        if (inBuf.pos != inBuf.size) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
        break;
      }
      if (inBuf.pos == inBuf.size && outBuf.pos == 0U) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
  } else {
    return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
  }

  if (entryOut != meta.uncompSize || actualCrc != meta.crc32) {
    return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
  }
  if (looksLikeNestedBombHeader(
          headProbe.data.get(), headProbe.size, tailProbe, tailFill == 4U, entryOut, limits)) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }
  return OFSN_OK;
}

}  // namespace

std::int64_t dosDateTimeToUnix(const std::uint16_t dosTime, const std::uint16_t dosDate) noexcept {
  const unsigned sec = static_cast<unsigned>((dosTime & 0x1FU) * 2U);
  const unsigned min = static_cast<unsigned>((dosTime >> 5U) & 0x3FU);
  const unsigned hour = static_cast<unsigned>((dosTime >> 11U) & 0x1FU);
  const unsigned day = static_cast<unsigned>(dosDate & 0x1FU);
  const unsigned month = static_cast<unsigned>((dosDate >> 5U) & 0x0FU);
  const std::int64_t year = 1980LL + static_cast<std::int64_t>((dosDate >> 9U) & 0x7FU);
  if (month < 1U || month > 12U || day < 1U || day > 31U || hour > 23U || min > 59U || sec > 59U) {
    return 0LL;
  }
  const std::int64_t days = daysFromCivil(year, month, day);
  return days * 86400LL + static_cast<std::int64_t>(hour * 3600U + min * 60U + sec);
}

void unixToDosDateTime(
    const std::int64_t unixSec,
    std::uint16_t* const outTime,
    std::uint16_t* const outDate) noexcept {
  constexpr std::int64_t kDosEpoch = 315532800LL;
  const std::int64_t clamped = unixSec < kDosEpoch ? kDosEpoch : unixSec;
  const std::int64_t days = clamped / 86400LL;
  const auto rem = static_cast<unsigned>(clamped % 86400LL);
  std::int64_t year = 1980LL;
  unsigned month = 1U;
  unsigned day = 1U;
  civilFromDays(days, &year, &month, &day);
  if (year < 1980LL) {
    year = 1980LL;
    month = 1U;
    day = 1U;
  } else if (year > 2107LL) {
    year = 2107LL;
    month = 12U;
    day = 31U;
  }
  const unsigned hour = rem / 3600U;
  const unsigned min = (rem % 3600U) / 60U;
  const unsigned sec = (rem % 60U) / 2U;
  *outTime = static_cast<std::uint16_t>((hour << 11U) | (min << 5U) | sec);
  *outDate = static_cast<std::uint16_t>(
      (static_cast<unsigned>(year - 1980LL) << 9U) | (month << 5U) | day);
}

std::uint32_t archiveCrc32Update(
    const std::uint32_t current,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  if (data == nullptr || len == 0U) return current;
  uLong crc = static_cast<uLong>(current);
  std::size_t off = 0U;
  const auto maxUInt = static_cast<std::size_t>((std::numeric_limits<uInt>::max)());
  while (off < len) {
    const auto step = static_cast<uInt>(minVal(len - off, maxUInt));
    crc = ::crc32(crc, reinterpret_cast<const Bytef*>(data + off), step);
    off += step;
  }
  return static_cast<std::uint32_t>(crc);
}

ofsn_status_t zipListOrExtractMemory(
    const std::uint8_t* const archiveBytes,
    const std::size_t archiveLen,
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept {
  if (archiveBytes == nullptr || archiveLen == 0U) {
    return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
  }

  ZipEocdInfo eocd{};
  const ofsn_status_t eocdSt = locateZipEocd(archiveBytes, archiveLen, &eocd);
  if (eocdSt != OFSN_OK) return eocdSt;
  if (eocd.entryCount > static_cast<std::uint64_t>(limits.maxEntries)) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }

  const auto count = static_cast<std::size_t>(eocd.entryCount);
  std::unique_ptr<ZipCdEntryMeta[]> metas;
  std::unique_ptr<ByteSpanRange[]> ranges;
  if (count > 0U) {
    metas.reset(new (std::nothrow) ZipCdEntryMeta[count]);
    ranges.reset(new (std::nothrow) ByteSpanRange[count]);
    if (!metas || !ranges) return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  NormalizedPathRegistry pathReg;
  std::unique_ptr<char[]> normBuf(new (std::nothrow) char[kArchiveMaxPathBytes]);
  if (!normBuf) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::size_t cdPos = static_cast<std::size_t>(eocd.cdOffset);
  const std::size_t cdEnd = cdPos + static_cast<std::size_t>(eocd.cdSize);
  std::uint64_t declaredTotalUncomp = 0ULL;

  for (std::size_t i = 0U; i < count; ++i) {
    if (cdPos + 46U > cdEnd) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    const std::uint8_t* const cd = archiveBytes + cdPos;
    if (loadLe32(cd) != kZipSigCentralDir) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;

    const std::uint16_t versionMadeBy = loadLe16(cd + 4U);
    const std::uint16_t flags = loadLe16(cd + 8U);
    const std::uint16_t method = loadLe16(cd + 10U);
    const std::uint16_t dosTime = loadLe16(cd + 12U);
    const std::uint16_t dosDate = loadLe16(cd + 14U);
    const std::uint32_t crc32Val = loadLe32(cd + 16U);
    const std::uint32_t comp32 = loadLe32(cd + 20U);
    const std::uint32_t uncomp32 = loadLe32(cd + 24U);
    const std::uint16_t nameLen = loadLe16(cd + 28U);
    const std::uint16_t extraLen = loadLe16(cd + 30U);
    const std::uint16_t commentLen = loadLe16(cd + 32U);
    const std::uint32_t externalAttrs = loadLe32(cd + 38U);
    const std::uint32_t localOff32 = loadLe32(cd + 42U);

    const std::size_t recordSize = 46U + static_cast<std::size_t>(nameLen)
        + static_cast<std::size_t>(extraLen) + static_cast<std::size_t>(commentLen);
    if (recordSize > cdEnd - cdPos) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    if ((flags & kZipFlagEncrypted) != 0U) return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
    if (method != kZipMethodStore && method != kZipMethodDeflate && method != kZipMethodZstd) {
      return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
    }
    if (isForbiddenZipAttributes(versionMadeBy, externalAttrs)) {
      return OFSN_ARCHIVE_ERR_UNSAFE_PATH;
    }

    const std::uint8_t* const namePtr = cd + 46U;
    const std::uint8_t* const extraPtr = namePtr + nameLen;
    const bool needUncomp64 = (uncomp32 == 0xFFFFFFFFU);
    const bool needComp64 = (comp32 == 0xFFFFFFFFU);
    const bool needOff64 = (localOff32 == 0xFFFFFFFFU);

    ZipParsedExtra extra{};
    if (extraLen > 0U) {
      const ofsn_status_t exSt = parseZipExtraField(
          extraPtr, extraLen, needUncomp64, needComp64, needOff64, &extra);
      if (exSt != OFSN_OK) return exSt;
    }
    if ((needUncomp64 || needComp64 || needOff64) && !extra.hasZip64) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }

    ZipCdEntryMeta& m = metas[i];
    m.flags = flags;
    m.method = method;
    m.crc32 = crc32Val;
    m.compSize = needComp64 ? extra.compSize : static_cast<std::uint64_t>(comp32);
    m.uncompSize = needUncomp64 ? extra.uncompSize : static_cast<std::uint64_t>(uncomp32);
    m.localHeaderOffset = needOff64 ? extra.localOffset : static_cast<std::uint64_t>(localOff32);
    m.modifiedUnixSec = extra.hasExtTimestamp ? extra.extMtime : dosDateTimeToUnix(dosTime, dosDate);

    const std::uint32_t unixMode = (externalAttrs >> 16U) & 0xFFFFU;
    const std::uint8_t hostOs = static_cast<std::uint8_t>((versionMadeBy >> 8U) & 0xFFU);
    const bool trailingSlash = (nameLen > 0U && namePtr[nameLen - 1U] == static_cast<std::uint8_t>('/'));
    const bool unixDir = ((unixMode & 0170000U) == 0040000U);
    const bool dosDir = ((hostOs == 0U || hostOs == 10U) && (externalAttrs & 0x10U) != 0U);
    m.isDirectory = trailingSlash || unixDir || dosDir;
    if (m.isDirectory && (m.uncompSize != 0ULL || m.compSize != 0ULL)) {
      return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }

    std::size_t normLen = 0U;
    const ofsn_status_t pathSt = validateAndNormalizeArchivePath(
        reinterpret_cast<const char*>(namePtr), nameLen, m.isDirectory,
        normBuf.get(), kArchiveMaxPathBytes, &normLen);
    if (pathSt != OFSN_OK) return pathSt;

    const ofsn_status_t dupSt = pathReg.registerPath(normBuf.get(), normLen, m.isDirectory);
    if (dupSt != OFSN_OK) return dupSt;
    if (!m.normPath.appendChars(normBuf.get(), normLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;

    if (m.uncompSize > limits.maxEntryBytes) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    if (!ofsl::runtime::l0::checked_add_u64(declaredTotalUncomp, m.uncompSize, &declaredTotalUncomp)
        || declaredTotalUncomp > limits.maxTotalBytes) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    if (exceedsInflationRatio(m.uncompSize, m.compSize, limits.maxInflationRatio)
        || exceedsInflationRatio(declaredTotalUncomp, static_cast<std::uint64_t>(archiveLen), limits.maxInflationRatio)) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }

    const bool usedZip64 = needUncomp64 || needComp64 || needOff64;
    const ofsn_status_t lhSt = verifyLocalHeaderAgainstCd(
        archiveBytes, eocd.cdOffset, namePtr, nameLen, usedZip64, &m);
    if (lhSt != OFSN_OK) return lhSt;

    ranges[i] = ByteSpanRange{m.localHeaderOffset, m.physicalEnd};
    cdPos += recordSize;
  }

  if (cdPos != cdEnd) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;

  if (count > 1U) {
    heapSortRanges(ranges.get(), count);
    for (std::size_t i = 1U; i < count; ++i) {
      if (ranges[i].start < ranges[i - 1U].end) return OFSN_ARCHIVE_ERR_CORRUPT_HEADER;
    }
  }

  std::uint64_t runningTotalOut = 0ULL;
  for (std::size_t i = 0U; i < count; ++i) {
    const ZipCdEntryMeta& m = metas[i];
    if (callbacks.onEntryBegin != nullptr) {
      const ofsn_status_t beginSt = callbacks.onEntryBegin(
          callbacks.user,
          reinterpret_cast<const char*>(m.normPath.data.get()),
          m.normPath.size,
          m.isDirectory,
          m.uncompSize,
          m.compSize,
          m.modifiedUnixSec,
          m.crc32);
      if (beginSt != OFSN_OK) return beginSt;
    }
    if (callbacks.needPayload && !m.isDirectory) {
      const ofsn_status_t decSt = decompressZipEntry(
          archiveBytes + static_cast<std::size_t>(m.dataOffset),
          m,
          static_cast<std::uint64_t>(archiveLen),
          limits,
          &runningTotalOut,
          callbacks);
      if (decSt != OFSN_OK) return decSt;
    }
    if (callbacks.onEntryEnd != nullptr) {
      const ofsn_status_t endSt = callbacks.onEntryEnd(callbacks.user, m.uncompSize, m.crc32);
      if (endSt != OFSN_OK) return endSt;
    }
  }
  return OFSN_OK;
}

}  // namespace ofsl::archive::detail

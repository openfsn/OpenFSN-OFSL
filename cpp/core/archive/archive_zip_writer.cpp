// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// 自研纯 C++ 零 STL ZIP / ZIP64 打包器（直链 ofsl_zlib，支持 Store/Deflate、UTF-8 标志与自动 ZIP64）。

#include "archive_internal.hpp"

#include <zlib.h>

#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <new>

namespace ofsl::archive::detail {
namespace {

constexpr std::uint32_t kZipSigLocalHeader = 0x04034B50U;
constexpr std::uint32_t kZipSigCentralDir = 0x02014B50U;
constexpr std::uint32_t kZipSigEocd = 0x06054B50U;
constexpr std::uint32_t kZipSigZip64Eocd = 0x06064B50U;
constexpr std::uint32_t kZipSigZip64Locator = 0x07064B50U;

constexpr std::uint16_t kZipMethodStore = 0U;
constexpr std::uint16_t kZipMethodDeflate = 8U;
constexpr std::uint16_t kZipFlagUtf8 = 0x0800U;
constexpr std::uint16_t kZipExtraIdZip64 = 0x0001U;
constexpr std::uint16_t kZipExtraIdExtTimestamp = 0x5455U;

struct ZlibDeflateGuard final {
  z_stream stream{};
  bool active = false;
  ~ZlibDeflateGuard() noexcept {
    if (active) deflateEnd(&stream);
  }
};

ofsn_status_t deflateRawPayload(
    const std::uint8_t* const src,
    const std::size_t srcLen,
    const int level,
    ArchiveByteBuf* const out) noexcept {
  out->clear();
  ZlibDeflateGuard guard;
  const int initRc = deflateInit2(
      &guard.stream, level, Z_DEFLATED, -MAX_WBITS, 8, Z_DEFAULT_STRATEGY);
  if (initRc != Z_OK) {
    return initRc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
  if (!chunk) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::size_t rem = srcLen;
  const std::uint8_t* ptr = src;
  const auto maxUInt = static_cast<std::size_t>((std::numeric_limits<uInt>::max)());

  for (;;) {
    if (guard.stream.avail_in == 0U && rem > 0U) {
      const auto step = static_cast<uInt>(minVal(rem, maxUInt));
      guard.stream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(ptr));
      guard.stream.avail_in = step;
      ptr += step;
      rem -= step;
    }
    const int flush = (rem == 0U) ? Z_FINISH : Z_NO_FLUSH;
    guard.stream.next_out = reinterpret_cast<Bytef*>(chunk.get());
    guard.stream.avail_out = static_cast<uInt>(kIoChunkBytes);
    const int rc = deflate(&guard.stream, flush);
    if (rc != Z_OK && rc != Z_STREAM_END && rc != Z_BUF_ERROR) {
      return rc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
    }
    const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(guard.stream.avail_out);
    if (produced > 0U && !out->append(chunk.get(), produced)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc == Z_STREAM_END) break;
    if (rc == Z_BUF_ERROR && produced == 0U) return OFSN_ERR_INTERNAL;
  }
  return OFSN_OK;
}

}  // namespace

ofsn_status_t zipCreateArchive(
    const RawEntryList& entries,
    const std::int32_t level,
    const ArchiveWriteSink& sink) noexcept {
  if (sink.write == nullptr) return OFSN_ERR_NULL_PTR;
  if (level < -1 || level > 9) return OFSN_ERR_INVALID_ARG;
  const int effLevel = (level == -1) ? 6 : level;

  if (entries.count > static_cast<std::size_t>(OFSN_LIMIT_ARCHIVE_MAX_ENTRIES_HARD_MAX)) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }

  struct CdPending final {
    ArchiveByteBuf wireName;
    std::uint16_t method = 0U;
    std::uint16_t dosTime = 0U;
    std::uint16_t dosDate = 0U;
    std::uint32_t crc32 = 0U;
    std::uint64_t compSize = 0ULL;
    std::uint64_t uncompSize = 0ULL;
    std::uint64_t localOffset = 0ULL;
    std::int64_t mtime = 0LL;
    bool isDirectory = false;
  };

  std::unique_ptr<CdPending[]> cdList;
  if (entries.count > 0U) {
    cdList.reset(new (std::nothrow) CdPending[entries.count]);
    if (!cdList) return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t cursor = 0ULL;
  auto emitBytes = [&](const std::uint8_t* const p, const std::size_t len) noexcept -> ofsn_status_t {
    if (len == 0U) return OFSN_OK;
    const ofsn_status_t st = sink.write(sink.user, p, len);
    if (st != OFSN_OK) return st;
    if (!ofsl::runtime::l0::checked_add_u64(cursor, static_cast<std::uint64_t>(len), &cursor)) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    return OFSN_OK;
  };

  ArchiveByteBuf compBuf;
  ArchiveByteBuf hdrBuf;
  for (std::size_t i = 0U; i < entries.count; ++i) {
    const RawArchiveEntry& e = entries.items[i];
    CdPending& cd = cdList[i];
    cd.isDirectory = e.isDirectory;
    cd.mtime = e.modifiedUnixSec;
    unixToDosDateTime(e.modifiedUnixSec, &cd.dosTime, &cd.dosDate);

    if (!cd.wireName.append(e.path.data.get(), e.path.size)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (e.isDirectory && !cd.wireName.appendByte('/')) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (cd.wireName.size > 0xFFFFU) return OFSN_ARCHIVE_ERR_UNSAFE_PATH;

    const std::uint8_t* payloadData = nullptr;
    std::size_t payloadLen = 0U;
    if (!e.isDirectory) {
      cd.uncompSize = static_cast<std::uint64_t>(e.payload.size);
      cd.crc32 = archiveCrc32Update(0U, e.payload.data.get(), e.payload.size);
      if (effLevel == 0 || e.payload.size == 0U) {
        cd.method = kZipMethodStore;
        cd.compSize = cd.uncompSize;
        payloadData = e.payload.data.get();
        payloadLen = e.payload.size;
      } else {
        const ofsn_status_t defSt = deflateRawPayload(
            e.payload.data.get(), e.payload.size, effLevel, &compBuf);
        if (defSt != OFSN_OK) return defSt;
        cd.method = kZipMethodDeflate;
        cd.compSize = static_cast<std::uint64_t>(compBuf.size);
        payloadData = compBuf.data.get();
        payloadLen = compBuf.size;
      }
    } else {
      cd.method = kZipMethodStore;
      cd.uncompSize = 0ULL;
      cd.compSize = 0ULL;
      cd.crc32 = 0U;
    }

    cd.localOffset = cursor;
    const bool needLhZip64 = (cd.uncompSize >= 0xFFFFFFFFULL || cd.compSize >= 0xFFFFFFFFULL);
    ArchiveByteBuf lhExtra;
    if (needLhZip64) {
      if (!lhExtra.pushLe16(kZipExtraIdZip64) || !lhExtra.pushLe16(16U)
          || !lhExtra.pushLe64(cd.uncompSize) || !lhExtra.pushLe64(cd.compSize)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
    if (cd.mtime >= (std::numeric_limits<std::int32_t>::min)()
        && cd.mtime <= (std::numeric_limits<std::int32_t>::max)()) {
      if (!lhExtra.pushLe16(kZipExtraIdExtTimestamp) || !lhExtra.pushLe16(5U)
          || !lhExtra.appendByte(0x01U) || !lhExtra.pushLe32(static_cast<std::uint32_t>(cd.mtime))) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }

    const std::uint16_t versionNeeded = needLhZip64 ? 45U : 20U;
    hdrBuf.clear();
    const bool okLh = hdrBuf.pushLe32(kZipSigLocalHeader)
        && hdrBuf.pushLe16(versionNeeded)
        && hdrBuf.pushLe16(kZipFlagUtf8)
        && hdrBuf.pushLe16(cd.method)
        && hdrBuf.pushLe16(cd.dosTime)
        && hdrBuf.pushLe16(cd.dosDate)
        && hdrBuf.pushLe32(cd.crc32)
        && hdrBuf.pushLe32(needLhZip64 ? 0xFFFFFFFFU : static_cast<std::uint32_t>(cd.compSize))
        && hdrBuf.pushLe32(needLhZip64 ? 0xFFFFFFFFU : static_cast<std::uint32_t>(cd.uncompSize))
        && hdrBuf.pushLe16(static_cast<std::uint16_t>(cd.wireName.size))
        && hdrBuf.pushLe16(static_cast<std::uint16_t>(lhExtra.size))
        && hdrBuf.append(cd.wireName.data.get(), cd.wireName.size)
        && hdrBuf.append(lhExtra.data.get(), lhExtra.size);
    if (!okLh) return OFSN_ERR_RESOURCE_EXHAUSTED;

    ofsn_status_t st = emitBytes(hdrBuf.data.get(), hdrBuf.size);
    if (st != OFSN_OK) return st;
    if (payloadLen > 0U) {
      st = emitBytes(payloadData, payloadLen);
      if (st != OFSN_OK) return st;
    }
  }

  const std::uint64_t cdStartOffset = cursor;
  for (std::size_t i = 0U; i < entries.count; ++i) {
    const CdPending& cd = cdList[i];
    const bool needUncomp64 = (cd.uncompSize >= 0xFFFFFFFFULL);
    const bool needComp64 = (cd.compSize >= 0xFFFFFFFFULL);
    const bool needOff64 = (cd.localOffset >= 0xFFFFFFFFULL);
    const bool needCdZip64 = needUncomp64 || needComp64 || needOff64;

    ArchiveByteBuf cdExtra;
    if (needCdZip64) {
      const std::uint16_t z64Bytes = static_cast<std::uint16_t>(
          (needUncomp64 ? 8U : 0U) + (needComp64 ? 8U : 0U) + (needOff64 ? 8U : 0U));
      if (!cdExtra.pushLe16(kZipExtraIdZip64) || !cdExtra.pushLe16(z64Bytes)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (needUncomp64 && !cdExtra.pushLe64(cd.uncompSize)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (needComp64 && !cdExtra.pushLe64(cd.compSize)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (needOff64 && !cdExtra.pushLe64(cd.localOffset)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (cd.mtime >= (std::numeric_limits<std::int32_t>::min)()
        && cd.mtime <= (std::numeric_limits<std::int32_t>::max)()) {
      if (!cdExtra.pushLe16(kZipExtraIdExtTimestamp) || !cdExtra.pushLe16(5U)
          || !cdExtra.appendByte(0x01U) || !cdExtra.pushLe32(static_cast<std::uint32_t>(cd.mtime))) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }

    const std::uint16_t verMadeBy = static_cast<std::uint16_t>((3U << 8U) | (needCdZip64 ? 45U : 20U));
    const std::uint16_t verNeeded = needCdZip64 ? 45U : 20U;
    const std::uint32_t extAttrs = cd.isDirectory
        ? ((0040755U << 16U) | 0x10U)
        : (0100644U << 16U);

    hdrBuf.clear();
    const bool okCd = hdrBuf.pushLe32(kZipSigCentralDir)
        && hdrBuf.pushLe16(verMadeBy)
        && hdrBuf.pushLe16(verNeeded)
        && hdrBuf.pushLe16(kZipFlagUtf8)
        && hdrBuf.pushLe16(cd.method)
        && hdrBuf.pushLe16(cd.dosTime)
        && hdrBuf.pushLe16(cd.dosDate)
        && hdrBuf.pushLe32(cd.crc32)
        && hdrBuf.pushLe32(needComp64 ? 0xFFFFFFFFU : static_cast<std::uint32_t>(cd.compSize))
        && hdrBuf.pushLe32(needUncomp64 ? 0xFFFFFFFFU : static_cast<std::uint32_t>(cd.uncompSize))
        && hdrBuf.pushLe16(static_cast<std::uint16_t>(cd.wireName.size))
        && hdrBuf.pushLe16(static_cast<std::uint16_t>(cdExtra.size))
        && hdrBuf.pushLe16(0U)
        && hdrBuf.pushLe16(0U)
        && hdrBuf.pushLe16(0U)
        && hdrBuf.pushLe32(extAttrs)
        && hdrBuf.pushLe32(needOff64 ? 0xFFFFFFFFU : static_cast<std::uint32_t>(cd.localOffset))
        && hdrBuf.append(cd.wireName.data.get(), cd.wireName.size)
        && hdrBuf.append(cdExtra.data.get(), cdExtra.size);
    if (!okCd) return OFSN_ERR_RESOURCE_EXHAUSTED;

    const ofsn_status_t st = emitBytes(hdrBuf.data.get(), hdrBuf.size);
    if (st != OFSN_OK) return st;
  }

  const std::uint64_t cdSize = cursor - cdStartOffset;
  const bool needEocd64 = (entries.count >= 0xFFFFU
      || cdSize >= 0xFFFFFFFFULL
      || cdStartOffset >= 0xFFFFFFFFULL);

  if (needEocd64) {
    const std::uint64_t z64EocdOff = cursor;
    hdrBuf.clear();
    const bool okZ64 = hdrBuf.pushLe32(kZipSigZip64Eocd)
        && hdrBuf.pushLe64(44ULL)
        && hdrBuf.pushLe16(45U)
        && hdrBuf.pushLe16(45U)
        && hdrBuf.pushLe32(0U)
        && hdrBuf.pushLe32(0U)
        && hdrBuf.pushLe64(static_cast<std::uint64_t>(entries.count))
        && hdrBuf.pushLe64(static_cast<std::uint64_t>(entries.count))
        && hdrBuf.pushLe64(cdSize)
        && hdrBuf.pushLe64(cdStartOffset)
        && hdrBuf.pushLe32(kZipSigZip64Locator)
        && hdrBuf.pushLe32(0U)
        && hdrBuf.pushLe64(z64EocdOff)
        && hdrBuf.pushLe32(1U);
    if (!okZ64) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const ofsn_status_t st = emitBytes(hdrBuf.data.get(), hdrBuf.size);
    if (st != OFSN_OK) return st;
  }

  hdrBuf.clear();
  const bool okEocd = hdrBuf.pushLe32(kZipSigEocd)
      && hdrBuf.pushLe16(0U)
      && hdrBuf.pushLe16(0U)
      && hdrBuf.pushLe16(entries.count >= 0xFFFFU ? 0xFFFFU : static_cast<std::uint16_t>(entries.count))
      && hdrBuf.pushLe16(entries.count >= 0xFFFFU ? 0xFFFFU : static_cast<std::uint16_t>(entries.count))
      && hdrBuf.pushLe32(cdSize >= 0xFFFFFFFFULL ? 0xFFFFFFFFU : static_cast<std::uint32_t>(cdSize))
      && hdrBuf.pushLe32(cdStartOffset >= 0xFFFFFFFFULL ? 0xFFFFFFFFU : static_cast<std::uint32_t>(cdStartOffset))
      && hdrBuf.pushLe16(0U);
  if (!okEocd) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return emitBytes(hdrBuf.data.get(), hdrBuf.size);
}

}  // namespace ofsl::archive::detail

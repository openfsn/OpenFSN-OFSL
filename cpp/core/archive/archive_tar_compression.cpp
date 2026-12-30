// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive TAR 4 层私有压缩流管道（直链 ofsl_zlib / ofsl_zstd / ofsl_bzip2 / ofsl_liblzma，边解压边执行硬顶与膨胀比防护）。

#include "archive_internal.hpp"

#include <bzlib.h>
#include <lzma.h>
#include <zlib.h>
#include <zstd.h>
#include <zstd_errors.h>

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <memory>
#include <new>

// bz_internal_error 已唯一收口至 Layer 0 ofsl_bzip2（cpp/runtime/ofsl_bzip2_error_bridge.c），本模块不再重复定义。

namespace ofsl::archive::detail {
namespace {

#if defined(__wasm__) || defined(__EMSCRIPTEN__)
constexpr int kTarZstdWindowLogMax = static_cast<int>(OFSN_LIMIT_ZSTD_WINDOW_LOG_MAX_DEFAULT);
constexpr std::uint64_t kTarXzDecodeMemLimit = 32ULL * 1024ULL * 1024ULL;
#else
constexpr int kTarZstdWindowLogMax = static_cast<int>(OFSN_LIMIT_ZSTD_WINDOW_LOG_MAX_HARD_MAX);
constexpr std::uint64_t kTarXzDecodeMemLimit = 64ULL * 1024ULL * 1024ULL;
#endif

ofsn_status_t checkDecompressedTarBudget(
    const std::uint64_t totalCompressedIn,
    const std::uint64_t totalTarOut,
    const ResolvedLimits& limits) noexcept {
  std::uint64_t headerSlack = 0ULL;
  if (!ofsl::runtime::l0::checked_mul_u64(
          static_cast<std::uint64_t>(limits.maxEntries), 2048ULL, &headerSlack)) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }
  std::uint64_t hardTarBytes = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(limits.maxTotalBytes, headerSlack + 16384ULL, &hardTarBytes)) {
    hardTarBytes = (std::numeric_limits<std::uint64_t>::max)();
  }
  if (totalTarOut > hardTarBytes) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  if (exceedsInflationRatio(totalTarOut, totalCompressedIn, limits.maxInflationRatio)) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }
  return OFSN_OK;
}

}  // namespace

struct TarCompressedWriterHandle final {
  ofsn_archive_archive_format_t format = OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR;
  std::int32_t level = -1;
  ArchiveWriteSink sink{};
  std::unique_ptr<std::uint8_t[]> outBuf;
  z_stream zStream{};
  bool gzipActive = false;
  ZSTD_CCtx* zstdCtx = nullptr;
  bz_stream bzStream{};
  bool bzActive = false;
  lzma_stream xzStream = LZMA_STREAM_INIT;
  bool xzActive = false;

  ~TarCompressedWriterHandle() noexcept {
    if (gzipActive) deflateEnd(&zStream);
    if (zstdCtx != nullptr) ZSTD_freeCCtx(zstdCtx);
    if (bzActive) BZ2_bzCompressEnd(&bzStream);
    if (xzActive) lzma_end(&xzStream);
  }

  ofsn_status_t init() noexcept {
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR) return OFSN_OK;
    outBuf.reset(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
    if (!outBuf) return OFSN_ERR_RESOURCE_EXHAUSTED;

    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ) {
      if (level < -1 || level > 9) return OFSN_ERR_INVALID_ARG;
      const int eff = (level == -1) ? Z_DEFAULT_COMPRESSION : static_cast<int>(level);
      const int rc = deflateInit2(&zStream, eff, Z_DEFLATED, 16 + MAX_WBITS, 8, Z_DEFAULT_STRATEGY);
      if (rc != Z_OK) return rc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
      gzipActive = true;
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST) {
      if (level < -1 || level > 19) return OFSN_ERR_INVALID_ARG;
      const int eff = (level <= 0) ? 3 : static_cast<int>(level);
      zstdCtx = ZSTD_createCCtx();
      if (zstdCtx == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (ZSTD_isError(ZSTD_CCtx_setParameter(zstdCtx, ZSTD_c_compressionLevel, eff))) {
        return OFSN_ERR_INVALID_ARG;
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2) {
      if (level < -1 || level > 9) return OFSN_ERR_INVALID_ARG;
      const int eff = (level <= 0) ? 6 : static_cast<int>(level);
      const int rc = BZ2_bzCompressInit(&bzStream, eff, 0, 0);
      if (rc != BZ_OK) return rc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
      bzActive = true;
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ) {
      if (level < -1 || level > 9) return OFSN_ERR_INVALID_ARG;
      const std::uint32_t preset = (level < 0) ? 6U : static_cast<std::uint32_t>(level);
      const lzma_ret rc = lzma_easy_encoder(&xzStream, preset, LZMA_CHECK_CRC64);
      if (rc != LZMA_OK) {
        if (rc == LZMA_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc == LZMA_OPTIONS_ERROR) return OFSN_ERR_INVALID_ARG;
        return OFSN_ERR_INTERNAL;
      }
      xzActive = true;
      return OFSN_OK;
    }
    return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
  }

  ofsn_status_t pump(const std::uint8_t* data, std::size_t len, const bool finishing) noexcept {
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR) {
      return len > 0U ? sink.write(sink.user, data, len) : OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ) {
      const auto maxUInt = static_cast<std::size_t>((std::numeric_limits<uInt>::max)());
      for (;;) {
        if (zStream.avail_in == 0U && len > 0U) {
          const auto step = static_cast<uInt>(minVal(len, maxUInt));
          zStream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(data));
          zStream.avail_in = step;
          data += step;
          len -= step;
        }
        zStream.next_out = reinterpret_cast<Bytef*>(outBuf.get());
        zStream.avail_out = static_cast<uInt>(kIoChunkBytes);
        const int flush = (finishing && len == 0U) ? Z_FINISH : Z_NO_FLUSH;
        const int rc = deflate(&zStream, flush);
        if (rc != Z_OK && rc != Z_STREAM_END && rc != Z_BUF_ERROR) {
          return rc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
        }
        const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(zStream.avail_out);
        if (produced > 0U) {
          const ofsn_status_t st = sink.write(sink.user, outBuf.get(), produced);
          if (st != OFSN_OK) return st;
        }
        if (finishing) {
          if (rc == Z_STREAM_END) break;
        } else if (len == 0U && zStream.avail_in == 0U && zStream.avail_out > 0U) {
          break;
        }
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST) {
      ZSTD_inBuffer inBuf{data, len, 0U};
      for (;;) {
        ZSTD_outBuffer outSlice{outBuf.get(), kIoChunkBytes, 0U};
        const ZSTD_EndDirective mode = finishing ? ZSTD_e_end : ZSTD_e_continue;
        const std::size_t rc = ZSTD_compressStream2(zstdCtx, &outSlice, &inBuf, mode);
        if (ZSTD_isError(rc)) {
          return ZSTD_getErrorCode(rc) == ZSTD_error_memory_allocation
              ? OFSN_ERR_RESOURCE_EXHAUSTED
              : OFSN_ERR_INTERNAL;
        }
        if (outSlice.pos > 0U) {
          const ofsn_status_t st = sink.write(sink.user, outBuf.get(), outSlice.pos);
          if (st != OFSN_OK) return st;
        }
        if (finishing) {
          if (rc == 0U) break;
        } else if (inBuf.pos == inBuf.size) {
          break;
        }
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2) {
      const auto maxUInt = static_cast<std::size_t>((std::numeric_limits<unsigned int>::max)());
      for (;;) {
        if (bzStream.avail_in == 0U && len > 0U) {
          const auto step = static_cast<unsigned int>(minVal(len, maxUInt));
          bzStream.next_in = const_cast<char*>(reinterpret_cast<const char*>(data));
          bzStream.avail_in = step;
          data += step;
          len -= step;
        }
        bzStream.next_out = reinterpret_cast<char*>(outBuf.get());
        bzStream.avail_out = static_cast<unsigned int>(kIoChunkBytes);
        const int action = (finishing && len == 0U) ? BZ_FINISH : BZ_RUN;
        const int rc = BZ2_bzCompress(&bzStream, action);
        if (rc != BZ_OK && rc != BZ_RUN_OK && rc != BZ_FINISH_OK && rc != BZ_STREAM_END) {
          return rc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
        }
        const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(bzStream.avail_out);
        if (produced > 0U) {
          const ofsn_status_t st = sink.write(sink.user, outBuf.get(), produced);
          if (st != OFSN_OK) return st;
        }
        if (finishing) {
          if (rc == BZ_STREAM_END) break;
        } else if (len == 0U && bzStream.avail_in == 0U && bzStream.avail_out > 0U) {
          break;
        }
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ) {
      xzStream.next_in = data;
      xzStream.avail_in = len;
      for (;;) {
        xzStream.next_out = outBuf.get();
        xzStream.avail_out = kIoChunkBytes;
        const lzma_action action = finishing ? LZMA_FINISH : LZMA_RUN;
        const lzma_ret rc = lzma_code(&xzStream, action);
        const std::size_t produced = kIoChunkBytes - xzStream.avail_out;
        if (produced > 0U) {
          const ofsn_status_t st = sink.write(sink.user, outBuf.get(), produced);
          if (st != OFSN_OK) return st;
        }
        if (rc == LZMA_STREAM_END) break;
        if (rc == LZMA_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc != LZMA_OK && rc != LZMA_BUF_ERROR) return OFSN_ERR_INTERNAL;
        if (!finishing && xzStream.avail_in == 0U && xzStream.avail_out > 0U) break;
        if (finishing && rc == LZMA_BUF_ERROR && produced == 0U) return OFSN_ERR_INTERNAL;
      }
      return OFSN_OK;
    }
    return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
  }
};

TarCompressedWriterHandle* tarCompressedWriterCreate(
    const ofsn_archive_archive_format_t format,
    const std::int32_t level,
    const ArchiveWriteSink& sink,
    ofsn_status_t* const outStatus) noexcept {
  auto* const w = new (std::nothrow) TarCompressedWriterHandle();
  if (w == nullptr) {
    if (outStatus != nullptr) *outStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
    return nullptr;
  }
  w->format = format;
  w->level = level;
  w->sink = sink;
  const ofsn_status_t st = w->init();
  if (outStatus != nullptr) *outStatus = st;
  if (st != OFSN_OK) {
    delete w;
    return nullptr;
  }
  return w;
}

ofsn_status_t tarCompressedWriterWrite(
    TarCompressedWriterHandle* const writer,
    const std::uint8_t* const data,
    const std::size_t len) noexcept {
  if (writer == nullptr) return OFSN_ERR_NULL_PTR;
  if (len == 0U) return OFSN_OK;
  return writer->pump(data, len, false);
}

ofsn_status_t tarCompressedWriterFinish(TarCompressedWriterHandle* const writer) noexcept {
  if (writer == nullptr) return OFSN_ERR_NULL_PTR;
  return writer->pump(nullptr, 0U, true);
}

void tarCompressedWriterDestroy(TarCompressedWriterHandle* const writer) noexcept {
  delete writer;
}

struct TarCompressedStreamDecoder final {
  ofsn_archive_archive_format_t format = OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR;
  ResolvedLimits limits{};
  TarStreamParserHandle* parser = nullptr;
  std::unique_ptr<std::uint8_t[]> scratch;
  std::uint64_t totalCompressedIn = 0ULL;
  std::uint64_t totalTarOut = 0ULL;
  bool streamEnded = false;

  z_stream zStream{};
  bool gzipActive = false;
  ZSTD_DCtx* zstdCtx = nullptr;
  bz_stream bzStream{};
  bool bzActive = false;
  lzma_stream xzStream = LZMA_STREAM_INIT;
  bool xzActive = false;

  ~TarCompressedStreamDecoder() noexcept {
    if (parser != nullptr) tarParserDestroy(parser);
    if (gzipActive) inflateEnd(&zStream);
    if (zstdCtx != nullptr) ZSTD_freeDCtx(zstdCtx);
    if (bzActive) BZ2_bzDecompressEnd(&bzStream);
    if (xzActive) lzma_end(&xzStream);
  }

  ofsn_status_t init(const ArchiveExtractCallbacks& cb) noexcept {
    parser = tarParserCreate(limits, cb);
    if (parser == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR) return OFSN_OK;

    scratch.reset(new (std::nothrow) std::uint8_t[kIoChunkBytes]);
    if (!scratch) return OFSN_ERR_RESOURCE_EXHAUSTED;

    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ) {
      const int rc = inflateInit2(&zStream, 16 + MAX_WBITS);
      if (rc != Z_OK) return rc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
      gzipActive = true;
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST) {
      zstdCtx = ZSTD_createDCtx();
      if (zstdCtx == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (ZSTD_isError(ZSTD_DCtx_setParameter(zstdCtx, ZSTD_d_windowLogMax, kTarZstdWindowLogMax))) {
        return OFSN_ERR_INTERNAL;
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2) {
      const int rc = BZ2_bzDecompressInit(&bzStream, 0, 0);
      if (rc != BZ_OK) return rc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
      bzActive = true;
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ) {
      const lzma_ret rc = lzma_stream_decoder(&xzStream, kTarXzDecodeMemLimit, LZMA_CONCATENATED);
      if (rc != LZMA_OK) {
        if (rc == LZMA_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc == LZMA_MEMLIMIT_ERROR) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        return OFSN_ERR_INTERNAL;
      }
      xzActive = true;
      return OFSN_OK;
    }
    return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
  }

  ofsn_status_t forwardTarChunk(const std::uint8_t* const ptr, const std::size_t produced) noexcept {
    if (produced == 0U) return OFSN_OK;
    if (!ofsl::runtime::l0::checked_add_u64(
            totalTarOut, static_cast<std::uint64_t>(produced), &totalTarOut)) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    const ofsn_status_t bSt = checkDecompressedTarBudget(totalCompressedIn, totalTarOut, limits);
    if (bSt != OFSN_OK) return bSt;
    return tarParserFeed(parser, ptr, produced);
  }

  ofsn_status_t feed(const std::uint8_t* data, std::size_t len) noexcept {
    if (len == 0U) return OFSN_OK;
    if (!ofsl::runtime::l0::checked_add_u64(
            totalCompressedIn, static_cast<std::uint64_t>(len), &totalCompressedIn)) {
      return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR) {
      return forwardTarChunk(data, len);
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ) {
      const auto maxUInt = static_cast<std::size_t>((std::numeric_limits<uInt>::max)());
      bool needDrain = false;
      while (len > 0U || zStream.avail_in > 0U || needDrain) {
        if (zStream.avail_in == 0U && len > 0U) {
          const auto step = static_cast<uInt>(minVal(len, maxUInt));
          zStream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(data));
          zStream.avail_in = step;
          data += step;
          len -= step;
        }
        if (streamEnded) {
          if (zStream.avail_in == 0U && len == 0U) break;
          if (inflateReset(&zStream) != Z_OK) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
          streamEnded = false;
        }
        zStream.next_out = reinterpret_cast<Bytef*>(scratch.get());
        zStream.avail_out = static_cast<uInt>(kIoChunkBytes);
        const int rc = inflate(&zStream, Z_NO_FLUSH);
        const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(zStream.avail_out);
        const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), produced);
        if (fwdSt != OFSN_OK) return fwdSt;
        if (rc == Z_STREAM_END) {
          streamEnded = true;
          needDrain = false;
          continue;
        }
        if (rc == Z_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc == Z_DATA_ERROR || rc == Z_STREAM_ERROR || rc == Z_NEED_DICT) {
          return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        }
        needDrain = (zStream.avail_out == 0U);
        if (rc == Z_BUF_ERROR && produced == 0U && zStream.avail_in == 0U && len == 0U) break;
        if (rc != Z_OK && rc != Z_BUF_ERROR) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST) {
      ZSTD_inBuffer inBuf{data, len, 0U};
      bool needDrain = false;
      while (inBuf.pos < inBuf.size || needDrain) {
        ZSTD_outBuffer outSlice{scratch.get(), kIoChunkBytes, 0U};
        const std::size_t rc = ZSTD_decompressStream(zstdCtx, &outSlice, &inBuf);
        if (outSlice.pos > 0U) {
          const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), outSlice.pos);
          if (fwdSt != OFSN_OK) return fwdSt;
        }
        if (ZSTD_isError(rc)) {
          const ZSTD_ErrorCode err = ZSTD_getErrorCode(rc);
          if (err == ZSTD_error_frameParameter_windowTooLarge || err == ZSTD_error_dstSize_tooSmall) {
            return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          }
          if (err == ZSTD_error_memory_allocation) return OFSN_ERR_RESOURCE_EXHAUSTED;
          return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        }
        streamEnded = (rc == 0U);
        needDrain = (!streamEnded && outSlice.pos == outSlice.size);
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2) {
      const auto maxUInt = static_cast<std::size_t>((std::numeric_limits<unsigned int>::max)());
      bool needDrain = false;
      while (len > 0U || bzStream.avail_in > 0U || needDrain) {
        if (bzStream.avail_in == 0U && len > 0U) {
          const auto step = static_cast<unsigned int>(minVal(len, maxUInt));
          bzStream.next_in = const_cast<char*>(reinterpret_cast<const char*>(data));
          bzStream.avail_in = step;
          data += step;
          len -= step;
        }
        if (streamEnded) {
          return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        }
        bzStream.next_out = reinterpret_cast<char*>(scratch.get());
        bzStream.avail_out = static_cast<unsigned int>(kIoChunkBytes);
        const int rc = BZ2_bzDecompress(&bzStream);
        const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(bzStream.avail_out);
        const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), produced);
        if (fwdSt != OFSN_OK) return fwdSt;
        if (rc == BZ_STREAM_END) {
          streamEnded = true;
          needDrain = false;
          if (bzStream.avail_in != 0U || len != 0U) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
          break;
        }
        if (rc == BZ_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc != BZ_OK) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        needDrain = (bzStream.avail_out == 0U);
        if (bzStream.avail_in == 0U && len == 0U && !needDrain) break;
      }
      return OFSN_OK;
    }
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ) {
      xzStream.next_in = data;
      xzStream.avail_in = len;
      bool needDrain = false;
      while (xzStream.avail_in > 0U || needDrain) {
        xzStream.next_out = scratch.get();
        xzStream.avail_out = kIoChunkBytes;
        const lzma_ret rc = lzma_code(&xzStream, LZMA_RUN);
        const std::size_t produced = kIoChunkBytes - xzStream.avail_out;
        const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), produced);
        if (fwdSt != OFSN_OK) return fwdSt;
        if (rc == LZMA_STREAM_END) {
          streamEnded = true;
          needDrain = false;
          break;
        }
        if (rc == LZMA_MEMLIMIT_ERROR) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        if (rc == LZMA_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc == LZMA_FORMAT_ERROR || rc == LZMA_DATA_ERROR
            || rc == LZMA_OPTIONS_ERROR || rc == LZMA_UNSUPPORTED_CHECK) {
          return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        }
        needDrain = (xzStream.avail_out == 0U);
        if (rc == LZMA_BUF_ERROR && produced == 0U && xzStream.avail_in == 0U) break;
        if (rc != LZMA_OK && rc != LZMA_BUF_ERROR) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
      }
      return OFSN_OK;
    }
    return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
  }

  ofsn_status_t finish() noexcept {
    if (totalCompressedIn == 0ULL) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ && !streamEnded) {
      zStream.next_in = nullptr;
      zStream.avail_in = 0U;
      for (;;) {
        zStream.next_out = reinterpret_cast<Bytef*>(scratch.get());
        zStream.avail_out = static_cast<uInt>(kIoChunkBytes);
        const int rc = inflate(&zStream, Z_SYNC_FLUSH);
        const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(zStream.avail_out);
        const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), produced);
        if (fwdSt != OFSN_OK) return fwdSt;
        if (rc == Z_STREAM_END) {
          streamEnded = true;
          break;
        }
        if (rc == Z_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc == Z_DATA_ERROR || rc == Z_STREAM_ERROR || rc == Z_NEED_DICT) {
          return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        }
        if (produced == 0U) break;
        if (rc != Z_OK && rc != Z_BUF_ERROR) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
      }
    } else if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST && !streamEnded) {
      ZSTD_inBuffer emptyIn{nullptr, 0U, 0U};
      for (;;) {
        ZSTD_outBuffer outSlice{scratch.get(), kIoChunkBytes, 0U};
        const std::size_t rc = ZSTD_decompressStream(zstdCtx, &outSlice, &emptyIn);
        if (outSlice.pos > 0U) {
          const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), outSlice.pos);
          if (fwdSt != OFSN_OK) return fwdSt;
        }
        if (ZSTD_isError(rc)) {
          const ZSTD_ErrorCode err = ZSTD_getErrorCode(rc);
          if (err == ZSTD_error_frameParameter_windowTooLarge || err == ZSTD_error_dstSize_tooSmall) {
            return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
          }
          if (err == ZSTD_error_memory_allocation) return OFSN_ERR_RESOURCE_EXHAUSTED;
          return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        }
        if (rc == 0U) {
          streamEnded = true;
          break;
        }
        if (outSlice.pos == 0U) break;
      }
    } else if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2 && !streamEnded) {
      bzStream.next_in = nullptr;
      bzStream.avail_in = 0U;
      for (;;) {
        bzStream.next_out = reinterpret_cast<char*>(scratch.get());
        bzStream.avail_out = static_cast<unsigned int>(kIoChunkBytes);
        const int rc = BZ2_bzDecompress(&bzStream);
        const std::size_t produced = kIoChunkBytes - static_cast<std::size_t>(bzStream.avail_out);
        const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), produced);
        if (fwdSt != OFSN_OK) return fwdSt;
        if (rc == BZ_STREAM_END) {
          streamEnded = true;
          break;
        }
        if (rc == BZ_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc != BZ_OK) return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
        if (produced == 0U) break;
      }
    } else if (format == OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ && !streamEnded) {
      xzStream.next_in = nullptr;
      xzStream.avail_in = 0U;
      for (;;) {
        xzStream.next_out = scratch.get();
        xzStream.avail_out = kIoChunkBytes;
        const lzma_ret rc = lzma_code(&xzStream, LZMA_FINISH);
        const std::size_t produced = kIoChunkBytes - xzStream.avail_out;
        const ofsn_status_t fwdSt = forwardTarChunk(scratch.get(), produced);
        if (fwdSt != OFSN_OK) return fwdSt;
        if (rc == LZMA_STREAM_END) {
          streamEnded = true;
          break;
        }
        if (rc == LZMA_MEMLIMIT_ERROR) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        if (rc == LZMA_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (rc == LZMA_OK || (rc == LZMA_BUF_ERROR && produced > 0U)) continue;
        return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
      }
    }
    if (format != OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR && !streamEnded) {
      return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
    }
    return tarParserFinish(parser);
  }
};

TarCompressedStreamDecoder* tarStreamDecoderCreate(
    const ofsn_archive_archive_format_t format,
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept {
  auto* const dec = new (std::nothrow) TarCompressedStreamDecoder();
  if (dec == nullptr) return nullptr;
  dec->format = format;
  dec->limits = limits;
  if (dec->init(callbacks) != OFSN_OK) {
    delete dec;
    return nullptr;
  }
  return dec;
}

ofsn_status_t tarStreamDecoderFeed(
    TarCompressedStreamDecoder* const decoder,
    const std::uint8_t* const chunk,
    const std::size_t chunkLen) noexcept {
  if (decoder == nullptr) return OFSN_ERR_NULL_PTR;
  return decoder->feed(chunk, chunkLen);
}

ofsn_status_t tarStreamDecoderFinish(TarCompressedStreamDecoder* const decoder) noexcept {
  if (decoder == nullptr) return OFSN_ERR_NULL_PTR;
  return decoder->finish();
}

void tarStreamDecoderDestroy(TarCompressedStreamDecoder* const decoder) noexcept {
  delete decoder;
}

ofsn_status_t tarListOrExtractMemory(
    const std::uint8_t* const archiveBytes,
    const std::size_t archiveLen,
    const ofsn_archive_archive_format_t format,
    const ResolvedLimits& limits,
    const ArchiveExtractCallbacks& callbacks) noexcept {
  if (archiveBytes == nullptr || archiveLen == 0U) {
    return OFSN_ARCHIVE_ERR_INVALID_ARCHIVE;
  }
  TarCompressedStreamDecoder* const dec = tarStreamDecoderCreate(format, limits, callbacks);
  if (dec == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;

  ofsn_status_t st = OFSN_OK;
  std::size_t off = 0U;
  while (off < archiveLen && st == OFSN_OK) {
    const std::size_t step = minVal(kIoChunkBytes, archiveLen - off);
    st = tarStreamDecoderFeed(dec, archiveBytes + off, step);
    off += step;
  }
  if (st == OFSN_OK) st = tarStreamDecoderFinish(dec);
  tarStreamDecoderDestroy(dec);
  return st;
}

}  // namespace ofsl::archive::detail

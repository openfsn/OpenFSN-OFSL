// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1c-unified-stream-rollout
// compression_xz_bzip2 多算法（BZIP2/XZ/BROTLI/ZSTD）RFC-0054 有界背压流式编解码核心实现（零未授权 STL、零裸异常）。

#include "compression_xz_bzip2_common.hpp"
#include "ofsn_exception_status.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <bzlib.h>
#include <lzma.h>
#include <zstd.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>

namespace ofsl::compression_xz_bzip2 {
namespace {

using detail::ByteBuffer;
using detail::copyOutputTwoPhase;
using detail::exceedsDecompressionRatio;
using detail::kChunkBytes;

constexpr std::uint64_t kDefaultStreamBufferedBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kDefaultReadChunkBytes = 64ULL * 1024ULL;
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
constexpr std::uint64_t kHardMaxStreamBufferedBytes = 16ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kHardMaxStreamChunkBytes = 16ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kXzStreamMemLimitBytes = 16ULL * 1024ULL * 1024ULL;
constexpr int kZstdStreamWindowLogMax = 22;
#else
constexpr std::uint64_t kHardMaxStreamBufferedBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
constexpr std::uint64_t kHardMaxStreamChunkBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
constexpr std::uint64_t kXzStreamMemLimitBytes = 32ULL * 1024ULL * 1024ULL;
constexpr int kZstdStreamWindowLogMax = static_cast<int>(OFSN_LIMIT_ZSTD_WINDOW_LOG_MAX_DEFAULT);
#endif
constexpr std::size_t kMaxCodecStreamHandles =
    static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT);

enum class CodecStreamPhase : std::uint8_t {
  Open = 0,
  Finished = 1,
  Faulted = 2,
  Aborted = 3,
};

struct StreamQueue final {
  ByteBuffer buf;
  std::size_t readHead = 0U;

  [[nodiscard]] std::size_t readable() const noexcept {
    return buf.size >= readHead ? (buf.size - readHead) : 0U;
  }

  [[nodiscard]] const std::uint8_t* readableData() const noexcept {
    return buf.data ? (buf.data.get() + readHead) : nullptr;
  }

  [[nodiscard]] bool push(const std::uint8_t* const src, const std::size_t len) noexcept {
    if (len == 0U) return true;
    if (readHead > 0U && readHead >= 65536U && readHead * 2U >= buf.size) compact();
    return buf.append(src, len);
  }

  void consume(const std::size_t len) noexcept {
    readHead += len;
    if (readHead >= buf.size) {
      readHead = 0U;
      buf.size = 0U;
    } else if (readHead >= 65536U && readHead * 2U >= buf.size) {
      compact();
    }
  }

  void clear() noexcept {
    readHead = 0U;
    buf.size = 0U;
  }

private:
  void compact() noexcept {
    if (readHead == 0U) return;
    const std::size_t rem = readable();
    if (rem > 0U && buf.data) std::memmove(buf.data.get(), buf.data.get() + readHead, rem);
    buf.size = rem;
    readHead = 0U;
  }
};

[[nodiscard]] bool parseOptionalCancelIdJson(
    const std::uint8_t* const bytes,
    const std::uint64_t len,
    std::uint64_t* const outVal) noexcept {
  *outVal = 0ULL;
  if (len == 0ULL) return true;
  if (bytes == nullptr || len > 32ULL) return false;
  std::size_t start = 0U;
  std::size_t end = static_cast<std::size_t>(len);
  while (start < end && (bytes[start] == ' ' || bytes[start] == '\t' || bytes[start] == '\r' || bytes[start] == '\n')) ++start;
  while (end > start && (bytes[end - 1U] == ' ' || bytes[end - 1U] == '\t' || bytes[end - 1U] == '\r' || bytes[end - 1U] == '\n')) --end;
  const std::size_t trimmedLen = end - start;
  if (trimmedLen == 4U && std::memcmp(bytes + start, "null", 4U) == 0) return true;
  if (trimmedLen >= 2U && bytes[start] == '"' && bytes[end - 1U] == '"') { ++start; --end; }
  if (start >= end || (end - start) > 20U) return false;
  if ((end - start) > 1U && bytes[start] == '0') return false;
  std::uint64_t acc = 0ULL;
  for (std::size_t i = start; i < end; ++i) {
    const std::uint8_t c = bytes[i];
    if (c < '0' || c > '9') return false;
    const auto d = static_cast<std::uint64_t>(c - '0');
    if (acc > (UINT64_MAX - d) / 10ULL) return false;
    acc = acc * 10ULL + d;
  }
  *outVal = acc;
  return true;
}

struct CodecStreamState final {
  std::mutex mutex;
  ofsn_compression_xz_bzip2_codec_stream_algorithm_t algorithm = OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BZIP2;
  ofsn_compression_xz_bzip2_codec_stream_mode_t mode = OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS;
  std::uint64_t maxBufferedBytes = kDefaultStreamBufferedBytes;
  std::uint64_t maxOutputBytes = kMaxOutputBytes;
  std::uint64_t cancelId = 0ULL;
  ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery = nullptr;
  std::uint64_t totalInputBytes = 0ULL;
  std::uint64_t totalOutputBytes = 0ULL;
  CodecStreamPhase phase = CodecStreamPhase::Open;
  bool streamEnded = false;
  bool finishCached = false;
  StreamQueue outQueue;
  ByteBuffer cachedFinishBytes;

  bz_stream bz{};
  bool bzActive = false;
  lzma_stream lz = LZMA_STREAM_INIT;
  bool lzActive = false;
  BrotliEncoderState* brotliEnc = nullptr;
  BrotliDecoderState* brotliDec = nullptr;
  ZSTD_CCtx* zstdEnc = nullptr;
  ZSTD_DCtx* zstdDec = nullptr;

  ~CodecStreamState() noexcept { destroyCodec(); }

  void destroyCodec() noexcept {
    if (bzActive) {
      if (mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS) BZ2_bzCompressEnd(&bz);
      else BZ2_bzDecompressEnd(&bz);
      bzActive = false;
    }
    if (lzActive) {
      lzma_end(&lz);
      lzActive = false;
    }
    if (brotliEnc != nullptr) { BrotliEncoderDestroyInstance(brotliEnc); brotliEnc = nullptr; }
    if (brotliDec != nullptr) { BrotliDecoderDestroyInstance(brotliDec); brotliDec = nullptr; }
    if (zstdEnc != nullptr) { ZSTD_freeCCtx(zstdEnc); zstdEnc = nullptr; }
    if (zstdDec != nullptr) { ZSTD_freeDCtx(zstdDec); zstdDec = nullptr; }
  }

  [[nodiscard]] bool checkAborted() noexcept {
    if (phase == CodecStreamPhase::Aborted) return true;
    if (ofsl::runtime::isCancelIdTriggered(cancelId, externalCancelQuery)) {
      phase = CodecStreamPhase::Aborted;
      outQueue.clear();
      cachedFinishBytes.size = 0U;
      return true;
    }
    return false;
  }

  [[nodiscard]] ofsn_status_t appendProduced(const std::uint8_t* const data, const std::size_t len) noexcept {
    if (len == 0U) return OFSN_OK;
    std::uint64_t nextOut = 0ULL;
    if (!ofsl::runtime::l0::checked_add_u64(totalOutputBytes, static_cast<std::uint64_t>(len), &nextOut)) {
      phase = CodecStreamPhase::Faulted;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (nextOut > maxOutputBytes) {
      phase = CodecStreamPhase::Faulted;
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
    }
    if (mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_DECOMPRESS
        && exceedsDecompressionRatio(nextOut, totalInputBytes, OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT)) {
      phase = CodecStreamPhase::Faulted;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (!outQueue.push(data, len)) {
      phase = CodecStreamPhase::Faulted;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    totalOutputBytes = nextOut;
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t init(const std::int32_t level) noexcept {
    const bool isComp = (mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS);
    if (algorithm == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BZIP2) {
      if (isComp) {
        const std::int32_t bs = (level == 0 || level == -1) ? 9 : level;
        if (bs < 1 || bs > 9) return OFSN_ERR_INVALID_ARG;
        const int rc = BZ2_bzCompressInit(&bz, static_cast<int>(bs), 0, 0);
        if (rc != BZ_OK) return rc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
        bzActive = true;
      } else {
        const int rc = BZ2_bzDecompressInit(&bz, 0, 0);
        if (rc != BZ_OK) return rc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
        bzActive = true;
      }
      return OFSN_OK;
    }
    if (algorithm == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_XZ) {
      if (isComp) {
        const std::int32_t preset = (level == -1) ? 6 : level;
        if (preset < 0 || preset > 9) return OFSN_ERR_INVALID_ARG;
        const lzma_ret rc = lzma_easy_encoder(&lz, static_cast<std::uint32_t>(preset), LZMA_CHECK_CRC64);
        if (rc != LZMA_OK) return rc == LZMA_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
        lzActive = true;
      } else {
        const lzma_ret rc = lzma_stream_decoder(&lz, kXzStreamMemLimitBytes, 0U);
        if (rc != LZMA_OK) return rc == LZMA_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
        lzActive = true;
      }
      return OFSN_OK;
    }
    if (algorithm == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BROTLI) {
      if (isComp) {
        const std::int32_t q = (level == -1) ? 6 : level;
        if (q < BROTLI_MIN_QUALITY || q > BROTLI_MAX_QUALITY) return OFSN_ERR_INVALID_ARG;
        brotliEnc = BrotliEncoderCreateInstance(nullptr, nullptr, nullptr);
        if (brotliEnc == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (!BrotliEncoderSetParameter(brotliEnc, BROTLI_PARAM_QUALITY, static_cast<std::uint32_t>(q))
            || !BrotliEncoderSetParameter(brotliEnc, BROTLI_PARAM_LGWIN, 22U)) {
          return OFSN_ERR_INVALID_ARG;
        }
      } else {
        brotliDec = BrotliDecoderCreateInstance(nullptr, nullptr, nullptr);
        if (brotliDec == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      return OFSN_OK;
    }
    if (algorithm == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD) {
      if (isComp) {
        const std::int32_t lv = (level == 0 || level == -1) ? 3 : level;
        if (lv < 1 || lv > 19) return OFSN_ERR_INVALID_ARG;
        zstdEnc = ZSTD_createCCtx();
        if (zstdEnc == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (ZSTD_isError(ZSTD_CCtx_setParameter(zstdEnc, ZSTD_c_compressionLevel, static_cast<int>(lv)))) {
          return OFSN_ERR_INVALID_ARG;
        }
      } else {
        zstdDec = ZSTD_createDCtx();
        if (zstdDec == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (ZSTD_isError(ZSTD_DCtx_setParameter(zstdDec, ZSTD_d_windowLogMax, kZstdStreamWindowLogMax))) {
          return OFSN_ERR_INTERNAL;
        }
      }
      return OFSN_OK;
    }
    return OFSN_ERR_INVALID_ARG;
  }

  [[nodiscard]] ofsn_status_t pumpBzip2(const std::uint8_t* chunk, const std::size_t chunkLen, const bool finish) noexcept {
    std::uint8_t scratch[kChunkBytes];
    std::size_t remaining = chunkLen;
    const std::uint8_t* cursor = chunk;
    const bool isComp = (mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS);

    while (true) {
      if (bz.avail_in == 0U && remaining > 0U) {
        const auto step = static_cast<unsigned int>(std::min<std::size_t>(remaining, (std::numeric_limits<unsigned int>::max)()));
        bz.next_in = const_cast<char*>(reinterpret_cast<const char*>(cursor));
        bz.avail_in = step;
        cursor += step;
        remaining -= step;
      }
      bz.next_out = reinterpret_cast<char*>(scratch);
      bz.avail_out = static_cast<unsigned int>(kChunkBytes);

      const int rc = isComp
          ? BZ2_bzCompress(&bz, (finish && remaining == 0U) ? BZ_FINISH : BZ_RUN)
          : BZ2_bzDecompress(&bz);
      const std::size_t produced = kChunkBytes - static_cast<std::size_t>(bz.avail_out);
      if (produced > 0U) {
        const ofsn_status_t st = appendProduced(scratch, produced);
        if (st != OFSN_OK) return st;
      }
      if (rc == BZ_STREAM_END) {
        streamEnded = true;
        if (!isComp && (bz.avail_in != 0U || remaining != 0U)) {
          phase = CodecStreamPhase::Faulted;
          return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
        }
        return OFSN_OK;
      }
      if (isComp) {
        if (rc != BZ_RUN_OK && rc != BZ_FINISH_OK && rc != BZ_OK) {
          phase = CodecStreamPhase::Faulted;
          return rc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
        }
        if (!finish && remaining == 0U && bz.avail_in == 0U && bz.avail_out > 0U) return OFSN_OK;
      } else {
        if (rc != BZ_OK) {
          phase = CodecStreamPhase::Faulted;
          if (rc == BZ_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
          return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
        }
        if (remaining == 0U && bz.avail_in == 0U && bz.avail_out > 0U) return OFSN_OK;
      }
    }
  }

  [[nodiscard]] ofsn_status_t pumpXz(const std::uint8_t* chunk, const std::size_t chunkLen, const bool finish) noexcept {
    std::uint8_t scratch[kChunkBytes];
    lz.next_in = chunk;
    lz.avail_in = chunkLen;
    const bool isComp = (mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS);

    while (true) {
      lz.next_out = scratch;
      lz.avail_out = kChunkBytes;
      const lzma_action action = finish ? LZMA_FINISH : LZMA_RUN;
      const lzma_ret rc = lzma_code(&lz, action);
      const std::size_t produced = kChunkBytes - lz.avail_out;
      if (produced > 0U) {
        const ofsn_status_t st = appendProduced(scratch, produced);
        if (st != OFSN_OK) return st;
      }
      if (rc == LZMA_STREAM_END) {
        streamEnded = true;
        if (!isComp && lz.avail_in != 0U) {
          phase = CodecStreamPhase::Faulted;
          return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
        }
        return OFSN_OK;
      }
      if (rc == LZMA_OK) {
        if (!finish && lz.avail_in == 0U && lz.avail_out > 0U) return OFSN_OK;
        if (finish && !isComp && lz.avail_in == 0U && produced == 0U) return OFSN_OK;
        continue;
      }
      phase = CodecStreamPhase::Faulted;
      if (rc == LZMA_MEM_ERROR || rc == LZMA_MEMLIMIT_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
      return isComp ? OFSN_ERR_INTERNAL : OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
  }

  [[nodiscard]] ofsn_status_t pumpBrotli(const std::uint8_t* chunk, const std::size_t chunkLen, const bool finish) noexcept {
    std::uint8_t scratch[kChunkBytes];
    std::size_t availIn = chunkLen;
    const std::uint8_t* nextIn = chunk;
    const bool isComp = (mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS);

    if (isComp) {
      const BrotliEncoderOperation op = finish ? BROTLI_OPERATION_FINISH : BROTLI_OPERATION_FLUSH;
      while (true) {
        std::size_t availOut = kChunkBytes;
        std::uint8_t* nextOut = scratch;
        if (!BrotliEncoderCompressStream(brotliEnc, op, &availIn, &nextIn, &availOut, &nextOut, nullptr)) {
          phase = CodecStreamPhase::Faulted;
          return OFSN_ERR_INTERNAL;
        }
        const std::size_t produced = kChunkBytes - availOut;
        if (produced > 0U) {
          const ofsn_status_t st = appendProduced(scratch, produced);
          if (st != OFSN_OK) return st;
        }
        if (BrotliEncoderIsFinished(brotliEnc)) {
          streamEnded = true;
          return OFSN_OK;
        }
        if (!finish && availIn == 0U && !BrotliEncoderHasMoreOutput(brotliEnc)) return OFSN_OK;
      }
    }

    while (true) {
      std::size_t availOut = kChunkBytes;
      std::uint8_t* nextOut = scratch;
      const BrotliDecoderResult rc = BrotliDecoderDecompressStream(
          brotliDec, &availIn, &nextIn, &availOut, &nextOut, nullptr);
      const std::size_t produced = kChunkBytes - availOut;
      if (produced > 0U) {
        const ofsn_status_t st = appendProduced(scratch, produced);
        if (st != OFSN_OK) return st;
      }
      if (rc == BROTLI_DECODER_RESULT_SUCCESS) {
        streamEnded = true;
        if (availIn != 0U) {
          phase = CodecStreamPhase::Faulted;
          return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
        }
        return OFSN_OK;
      }
      if (rc == BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT) return OFSN_OK;
      if (rc == BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT) continue;
      phase = CodecStreamPhase::Faulted;
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
  }

  [[nodiscard]] ofsn_status_t pumpZstd(const std::uint8_t* chunk, const std::size_t chunkLen, const bool finish) noexcept {
    std::uint8_t scratch[kChunkBytes];
    ZSTD_inBuffer inBuf{chunk, chunkLen, 0U};
    const bool isComp = (mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS);

    if (isComp) {
      const ZSTD_EndDirective directive = finish ? ZSTD_e_end : ZSTD_e_flush;
      while (true) {
        ZSTD_outBuffer outBuf{scratch, kChunkBytes, 0U};
        const std::size_t rem = ZSTD_compressStream2(zstdEnc, &outBuf, &inBuf, directive);
        if (ZSTD_isError(rem)) {
          phase = CodecStreamPhase::Faulted;
          return OFSN_ERR_INTERNAL;
        }
        if (outBuf.pos > 0U) {
          const ofsn_status_t st = appendProduced(scratch, outBuf.pos);
          if (st != OFSN_OK) return st;
        }
        if (finish) {
          if (rem == 0U && inBuf.pos == inBuf.size) {
            streamEnded = true;
            return OFSN_OK;
          }
        } else if (rem == 0U && inBuf.pos == inBuf.size) {
          return OFSN_OK;
        }
      }
    }

    bool moreOutput = false;
    while (inBuf.pos < inBuf.size || moreOutput || (finish && !streamEnded)) {
      const std::size_t prevInPos = inBuf.pos;
      ZSTD_outBuffer outBuf{scratch, kChunkBytes, 0U};
      const std::size_t rc = ZSTD_decompressStream(zstdDec, &outBuf, &inBuf);
      if (ZSTD_isError(rc)) {
        phase = CodecStreamPhase::Faulted;
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
      }
      if (outBuf.pos > 0U) {
        const ofsn_status_t st = appendProduced(scratch, outBuf.pos);
        if (st != OFSN_OK) return st;
      }
      if (rc == 0U) {
        streamEnded = true;
        if (inBuf.pos < inBuf.size) {
          phase = CodecStreamPhase::Faulted;
          return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
        }
        return OFSN_OK;
      }
      moreOutput = (outBuf.pos == outBuf.size);
      // 防止单次既未消费输入也未产生任何输出时陷入死循环。
      if (inBuf.pos == prevInPos && outBuf.pos == 0U) {
        break;
      }
    }
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t pump(const std::uint8_t* chunk, const std::size_t chunkLen, const bool finish) noexcept {
    switch (algorithm) {
      case OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BZIP2: return pumpBzip2(chunk, chunkLen, finish);
      case OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_XZ: return pumpXz(chunk, chunkLen, finish);
      case OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BROTLI: return pumpBrotli(chunk, chunkLen, finish);
      case OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD: return pumpZstd(chunk, chunkLen, finish);
      default: return OFSN_ERR_INVALID_ARG;
    }
  }
};

class CodecStreamRegistry final {
public:
  using EntryPtr = std::shared_ptr<CodecStreamState>;

  CodecStreamRegistry() noexcept
      : table_(kMaxCodecStreamHandles,
               ofsl::runtime::l0::GenerationalHandleTable<EntryPtr, 14U>::maxPlatformPointerGeneration()) {}

  ~CodecStreamRegistry() noexcept { cleanupAll(); }

  ofsn_status_t open(
      const ofsn_compression_xz_bzip2_codec_stream_algorithm_t algorithm,
      const ofsn_compression_xz_bzip2_codec_stream_mode_t mode,
      const std::int32_t level,
      const std::uint64_t maxBufferedBytes,
      const std::uint64_t maxOutputBytes,
      const std::uint8_t* const cancelIdBytes,
      const std::uint64_t cancelIdLen,
      ofsn_codec_stream_t** const outHandle) noexcept {
    if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
    *outHandle = nullptr;
    if (cancelIdBytes == nullptr && cancelIdLen != 0ULL) return OFSN_ERR_NULL_PTR;
    if (algorithm < OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BZIP2
        || algorithm > OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (mode != OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS
        && mode != OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_DECOMPRESS) {
      return OFSN_ERR_INVALID_ARG;
    }

    const std::uint64_t effBuffered = (maxBufferedBytes == 0ULL) ? kDefaultStreamBufferedBytes : maxBufferedBytes;
    if (effBuffered > kHardMaxStreamBufferedBytes) return OFSN_ERR_INVALID_ARG;
    const std::uint64_t effMaxOut = (maxOutputBytes == 0ULL) ? kMaxOutputBytes : maxOutputBytes;
    if (effMaxOut > kMaxOutputBytes) return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;

    std::uint64_t cancelId = 0ULL;
    if (!parseOptionalCancelIdJson(cancelIdBytes, cancelIdLen, &cancelId)) return OFSN_ERR_INVALID_ARG;
    const auto extQuery = (cancelId != 0ULL && cancelId != ofsl::runtime::kCancelIdTriggeredSentinel)
        ? ofsl::runtime::resolveExternalCancelIdQueryFn()
        : nullptr;
    if (ofsl::runtime::isCancelIdTriggered(cancelId, extQuery)) return OFSN_ERR_NOT_INITIALIZED;

    auto* const raw = new (std::nothrow) CodecStreamState();
    if (raw == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    EntryPtr st(raw);
    st->algorithm = algorithm;
    st->mode = mode;
    st->maxBufferedBytes = effBuffered;
    st->maxOutputBytes = effMaxOut;
    st->cancelId = cancelId;
    st->externalCancelQuery = extQuery;

    const ofsn_status_t initSt = st->init(level);
    if (initSt != OFSN_OK) return initSt;

    std::lock_guard<std::mutex> lock(mutex_);
    if (activeCount_ >= kMaxCodecStreamHandles) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const std::uint64_t handleId = table_.allocate(std::move(st));
    if (handleId == 0ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
    activeIds_[activeCount_++] = handleId;
    *outHandle = reinterpret_cast<ofsn_codec_stream_t*>(static_cast<std::uintptr_t>(handleId));
    return OFSN_OK;
  }

  ofsn_status_t write(
      ofsn_codec_stream_t* const stream,
      const std::uint8_t* const chunk,
      const std::uint64_t chunkLen,
      std::uint64_t* const outValue) noexcept {
    if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
    *outValue = 0ULL;
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (chunk == nullptr && chunkLen != 0ULL) return OFSN_ERR_NULL_PTR;
    if (chunkLen > kHardMaxStreamChunkBytes) return OFSN_ERR_INVALID_ARG;

    const EntryPtr st = lookup(stream);
    if (!st) return OFSN_ERR_NOT_INITIALIZED;
    std::lock_guard<std::mutex> instLock(st->mutex);
    if (st->checkAborted()) return OFSN_ERR_NOT_INITIALIZED;
    if (st->phase != CodecStreamPhase::Open) return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_STATE;
    if (static_cast<std::uint64_t>(st->outQueue.readable()) >= st->maxBufferedBytes) {
      return OFSN_ERR_BUSY;
    }
    if (chunkLen == 0ULL) {
      *outValue = st->totalInputBytes;
      return OFSN_OK;
    }
    if (st->mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_DECOMPRESS && st->streamEnded) {
      st->phase = CodecStreamPhase::Faulted;
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }

    std::uint64_t nextIn = 0ULL;
    if (!ofsl::runtime::l0::checked_add_u64(st->totalInputBytes, chunkLen, &nextIn)) {
      st->phase = CodecStreamPhase::Faulted;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    st->totalInputBytes = nextIn;
    const ofsn_status_t pumpSt = st->pump(chunk, static_cast<std::size_t>(chunkLen), false);
    if (pumpSt != OFSN_OK) return pumpSt;
    *outValue = st->totalInputBytes;
    return OFSN_OK;
  }

  ofsn_status_t read(
      ofsn_codec_stream_t* const stream,
      const std::uint64_t maxChunkBytes,
      std::uint8_t* const outBuf,
      const std::uint64_t outCap,
      std::uint64_t* const outLen) noexcept {
    if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
    *outLen = 0ULL;
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (outBuf == nullptr && outCap != 0ULL) return OFSN_ERR_NULL_PTR;
    if (maxChunkBytes > kHardMaxStreamChunkBytes) return OFSN_ERR_INVALID_ARG;

    const EntryPtr st = lookup(stream);
    if (!st) return OFSN_ERR_NOT_INITIALIZED;
    std::lock_guard<std::mutex> instLock(st->mutex);
    if (st->checkAborted()) return OFSN_ERR_NOT_INITIALIZED;
    if (st->phase == CodecStreamPhase::Faulted) return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_STATE;

    const std::uint64_t effChunk = (maxChunkBytes == 0ULL) ? kDefaultReadChunkBytes : maxChunkBytes;
    const std::size_t avail = st->outQueue.readable();
    const auto toEmit = static_cast<std::size_t>(std::min<std::uint64_t>(static_cast<std::uint64_t>(avail), effChunk));
    const ofsn_status_t cpSt = copyOutputTwoPhase(st->outQueue.readableData(), toEmit, outBuf, outCap, outLen);
    if (cpSt == OFSN_OK && outBuf != nullptr && toEmit > 0U) {
      st->outQueue.consume(toEmit);
    }
    return cpSt;
  }

  ofsn_status_t finish(
      ofsn_codec_stream_t* const stream,
      std::uint8_t* const outBuf,
      const std::uint64_t outCap,
      std::uint64_t* const outLen) noexcept {
    if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
    *outLen = 0ULL;
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (outBuf == nullptr && outCap != 0ULL) return OFSN_ERR_NULL_PTR;

    const EntryPtr st = lookup(stream);
    if (!st) return OFSN_ERR_NOT_INITIALIZED;
    std::lock_guard<std::mutex> instLock(st->mutex);
    if (st->checkAborted()) return OFSN_ERR_NOT_INITIALIZED;
    if (st->phase == CodecStreamPhase::Faulted) return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_STATE;

    if (!st->finishCached) {
      if (st->phase != CodecStreamPhase::Open) return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_STATE;
      if (st->mode == OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS) {
        const ofsn_status_t finSt = st->pump(nullptr, 0U, true);
        if (finSt != OFSN_OK) return finSt;
      } else {
        if (!st->streamEnded) {
          const ofsn_status_t finSt = st->pump(nullptr, 0U, true);
          if (finSt != OFSN_OK) return finSt;
          if (!st->streamEnded) {
            st->phase = CodecStreamPhase::Faulted;
            return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
          }
        }
      }
      const std::size_t rem = st->outQueue.readable();
      if (rem > 0U && !st->cachedFinishBytes.append(st->outQueue.readableData(), rem)) {
        st->phase = CodecStreamPhase::Faulted;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      st->outQueue.clear();
      st->phase = CodecStreamPhase::Finished;
      st->finishCached = true;
    }

    return copyOutputTwoPhase(st->cachedFinishBytes.data.get(), st->cachedFinishBytes.size, outBuf, outCap, outLen);
  }

  ofsn_status_t close(ofsn_codec_stream_t* const stream) noexcept {
    if (stream == nullptr) return OFSN_OK;
    EntryPtr removed;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(stream));
      if (!table_.release(id, &removed)) return OFSN_OK;
      removeActiveIdLocked(id);
    }
    return OFSN_OK;
  }

  ofsn_status_t cleanupAll() noexcept {
    while (true) {
      EntryPtr batch[64]{};
      std::size_t count = 0U;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        while (activeCount_ > 0U && count < 64U) {
          const std::uint64_t id = activeIds_[--activeCount_];
          EntryPtr ptr;
          if (table_.release(id, &ptr) && ptr) {
            batch[count++] = std::move(ptr);
          }
        }
      }
      if (count == 0U) break;
    }
    return OFSN_OK;
  }

private:
  // 全局锁仅短暂查找并拷贝 shared_ptr，编解码运算完全在每实例独立 mutex 下并发执行。
  EntryPtr lookup(ofsn_codec_stream_t* const stream) noexcept {
    const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(stream));
    std::lock_guard<std::mutex> lock(mutex_);
    EntryPtr* const slot = table_.borrow(id);
    return slot != nullptr ? *slot : EntryPtr{};
  }

  void removeActiveIdLocked(const std::uint64_t id) noexcept {
    for (std::size_t i = 0U; i < activeCount_; ++i) {
      if (activeIds_[i] == id) {
        activeIds_[i] = activeIds_[activeCount_ - 1U];
        --activeCount_;
        return;
      }
    }
  }

  std::mutex mutex_{};
  ofsl::runtime::l0::GenerationalHandleTable<EntryPtr, 14U> table_;
  std::uint64_t activeIds_[kMaxCodecStreamHandles]{};
  std::size_t activeCount_ = 0U;
};

CodecStreamRegistry& codecStreamRegistry() noexcept {
  static CodecStreamRegistry instance;
  return instance;
}

}  // namespace

ofsn_status_t codecStreamOpenCore(
    const ofsn_compression_xz_bzip2_codec_stream_algorithm_t algorithm,
    const ofsn_compression_xz_bzip2_codec_stream_mode_t mode,
    const std::int32_t level,
    const std::uint64_t maxBufferedBytes,
    const std::uint64_t maxOutputBytes,
    const std::uint8_t* const cancelId,
    const std::uint64_t cancelIdLen,
    ofsn_codec_stream_t** const outHandle) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = codecStreamRegistry().open(
        algorithm, mode, level, maxBufferedBytes, maxOutputBytes, cancelId, cancelIdLen, outHandle);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t codecStreamWriteCore(
    ofsn_codec_stream_t* const stream,
    const std::uint8_t* const chunk,
    const std::uint64_t chunkLen,
    std::uint64_t* const outValue) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = codecStreamRegistry().write(stream, chunk, chunkLen, outValue);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t codecStreamReadCore(
    ofsn_codec_stream_t* const stream,
    const std::uint64_t maxChunkBytes,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = codecStreamRegistry().read(stream, maxChunkBytes, outBuf, outCap, outLen);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t codecStreamFinishCore(
    ofsn_codec_stream_t* const stream,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = codecStreamRegistry().finish(stream, outBuf, outCap, outLen);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t codecStreamCloseCore(ofsn_codec_stream_t* const stream) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = codecStreamRegistry().close(stream);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t codecStreamOwnerCleanupCore() noexcept {
  return ofsl::runtime::invokeWithExceptionStatus([]() {
    (void)codecStreamRegistry().cleanupAll();
  });
}

}  // namespace ofsl::compression_xz_bzip2

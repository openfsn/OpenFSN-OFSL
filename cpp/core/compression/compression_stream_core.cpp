// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1c-unified-stream-rollout
// compression 流式 zlib 句柄表与 RFC-0054 背压高水位/协作取消实现（零未授权 STL、零裸异常）。

#include "compression_internal.hpp"
#include "../../runtime/ofsn_cancel_id_registry.hpp"

#include <mutex>

namespace ofsl::compression {
namespace {

using detail::ByteBuffer;
using detail::copyOutputTwoPhase;
using detail::exceedsDecompressionRatio;
using detail::isValidLevel;
using detail::isValidMode;
using detail::kCanonicalGzipOsCode;
using detail::kChunkBytes;
using detail::kDefaultStreamBufferedBytes;
using detail::kGzipWindowBits;
using detail::kHardMaxStreamBufferedBytes;
using detail::kHardMaxStreamChunkBytes;
using detail::kRawDeflateWindowBits;
using detail::kZlibWindowBits;
using detail::parseOptionalCancelIdJson;

enum class StreamPhase {
  Active = 0,
  Completed = 1,
  Faulted = 2,
  Aborted = 3,
};

struct ZlibStreamInstance final {
  std::mutex mutex;
  ofsn_compression_zlib_mode_t mode = 0;
  std::int32_t level = Z_DEFAULT_COMPRESSION;
  std::uint64_t maxOutputBytes = 0U;
  std::uint64_t maxBufferedBytes = kDefaultStreamBufferedBytes;
  bool boundedBackpressure = false;
  std::uint64_t cancelId = 0ULL;
  ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery = nullptr;
  std::uint64_t totalInputBytes = 0U;
  std::uint64_t totalOutputBytes = 0U;
  bool isCompress = false;
  bool isGzip = false;
  bool zstreamActive = false;
  bool decompressEnded = false;
  StreamPhase phase = StreamPhase::Active;
  z_stream zstream{};
  gz_header gzipHeader{};
  ByteBuffer pendingOutput;

  ZlibStreamInstance() = default;
  ZlibStreamInstance(const ZlibStreamInstance&) = delete;
  ZlibStreamInstance& operator=(const ZlibStreamInstance&) = delete;

  ~ZlibStreamInstance() noexcept {
    if (zstreamActive) {
      if (isCompress) deflateEnd(&zstream);
      else inflateEnd(&zstream);
      zstreamActive = false;
    }
  }

  [[nodiscard]] bool checkAbortedLocked() noexcept {
    if (phase == StreamPhase::Aborted) return true;
    if (ofsl::runtime::isCancelIdTriggered(cancelId, externalCancelQuery)) {
      phase = StreamPhase::Aborted;
      pendingOutput.clear();
      return true;
    }
    return false;
  }

  [[nodiscard]] ofsn_status_t init(
      const ofsn_compression_zlib_mode_t targetMode,
      const std::int32_t targetLevel,
      const std::uint64_t targetMaxOutputBytes,
      const std::uint64_t targetMaxBufferedBytes,
      const bool enableBackpressure,
      const std::uint64_t targetCancelId) noexcept {
    mode = targetMode;
    level = targetLevel;
    maxOutputBytes = targetMaxOutputBytes;
    maxBufferedBytes = targetMaxBufferedBytes;
    boundedBackpressure = enableBackpressure;
    cancelId = targetCancelId;
    externalCancelQuery =
        (targetCancelId != 0ULL && targetCancelId != ofsl::runtime::kCancelIdTriggeredSentinel)
            ? ofsl::runtime::resolveExternalCancelIdQueryFn()
            : nullptr;
    if (ofsl::runtime::isCancelIdTriggered(cancelId, externalCancelQuery)) {
      phase = StreamPhase::Aborted;
      return OFSN_ERR_NOT_INITIALIZED;
    }

    isCompress = (mode == OFSN_COMPRESSION_ZLIB_MODE_GZIP_COMPRESS
        || mode == OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_COMPRESS
        || mode == OFSN_COMPRESSION_ZLIB_MODE_ZLIB_COMPRESS);
    isGzip = (mode == OFSN_COMPRESSION_ZLIB_MODE_GZIP_COMPRESS
        || mode == OFSN_COMPRESSION_ZLIB_MODE_GZIP_DECOMPRESS);
    const bool isRawDeflate = (mode == OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_COMPRESS
        || mode == OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_DECOMPRESS);
    const int windowBits = isGzip ? kGzipWindowBits : (isRawDeflate ? kRawDeflateWindowBits : kZlibWindowBits);

    if (isCompress) {
      const int rc = deflateInit2(
          &zstream, static_cast<int>(level), Z_DEFLATED, windowBits, 8, Z_DEFAULT_STRATEGY);
      if (rc != Z_OK) return rc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
      zstreamActive = true;
      if (isGzip) {
        gzipHeader = {};
        gzipHeader.os = kCanonicalGzipOsCode;
        if (deflateSetHeader(&zstream, &gzipHeader) != Z_OK) return OFSN_ERR_INTERNAL;
      }
    } else {
      const int rc = inflateInit2(&zstream, windowBits);
      if (rc != Z_OK) return rc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
      zstreamActive = true;
    }
    phase = StreamPhase::Active;
    decompressEnded = false;
    return OFSN_OK;
  }

  void clearStreamPointers() noexcept {
    zstream.next_in = nullptr;
    zstream.avail_in = 0U;
    zstream.next_out = nullptr;
    zstream.avail_out = 0U;
  }

  [[nodiscard]] ofsn_status_t pumpCompress(
      const std::uint8_t* chunk,
      std::uint64_t chunkLen,
      int flushMode) noexcept {
    std::uint8_t outScratch[kChunkBytes];
    std::uint64_t remaining = chunkLen;
    const std::uint8_t* cursor = chunk;
    const auto maxChunkIn = static_cast<std::uint64_t>((std::numeric_limits<uInt>::max)());

    while (true) {
      if (zstream.avail_in == 0U && remaining > 0U) {
        const auto step = static_cast<uInt>(std::min<std::uint64_t>(remaining, maxChunkIn));
        zstream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(cursor));
        zstream.avail_in = step;
        cursor += step;
        remaining -= step;
      }
      const std::uint64_t unread = static_cast<std::uint64_t>(pendingOutput.unreadSize());
      const std::uint64_t allowance = maxOutputBytes >= unread ? (maxOutputBytes - unread) : 0U;
      const auto outStep = static_cast<uInt>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
      zstream.next_out = reinterpret_cast<Bytef*>(outScratch);
      zstream.avail_out = outStep;

      const int stepFlush = (remaining == 0U) ? flushMode : Z_NO_FLUSH;
      const int rc = deflate(&zstream, stepFlush);
      const std::size_t produced = static_cast<std::size_t>(outStep) - static_cast<std::size_t>(zstream.avail_out);
      if (produced > 0U) {
        if (static_cast<std::uint64_t>(produced) > allowance) {
          clearStreamPointers();
          phase = StreamPhase::Faulted;
          return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
        }
        std::uint64_t nextOutputTotal = 0ULL;
        if (!ofsl::runtime::l0::checked_add_u64(
                totalOutputBytes, static_cast<std::uint64_t>(produced), &nextOutputTotal)) {
          clearStreamPointers();
          phase = StreamPhase::Faulted;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        totalOutputBytes = nextOutputTotal;
        if (!pendingOutput.append(outScratch, produced)) {
          clearStreamPointers();
          phase = StreamPhase::Faulted;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }

      if (rc == Z_MEM_ERROR) { clearStreamPointers(); phase = StreamPhase::Faulted; return OFSN_ERR_RESOURCE_EXHAUSTED; }
      if (rc == Z_STREAM_ERROR) { clearStreamPointers(); phase = StreamPhase::Faulted; return OFSN_COMPRESSION_ERR_INVALID_STATE; }
      if (rc == Z_STREAM_END) {
        clearStreamPointers();
        if (flushMode == Z_FINISH && remaining == 0U && zstream.avail_in == 0U) return OFSN_OK;
        phase = StreamPhase::Faulted;
        return OFSN_COMPRESSION_ERR_INVALID_STATE;
      }
      if (rc == Z_BUF_ERROR) {
        if (flushMode == Z_FINISH && produced == 0U) { clearStreamPointers(); phase = StreamPhase::Faulted; return OFSN_ERR_INTERNAL; }
        if (remaining == 0U && zstream.avail_in == 0U && produced == 0U) { clearStreamPointers(); return OFSN_OK; }
      } else if (rc != Z_OK) {
        clearStreamPointers();
        phase = StreamPhase::Faulted;
        return OFSN_ERR_INTERNAL;
      }
      if ((flushMode == Z_NO_FLUSH || flushMode == Z_SYNC_FLUSH)
          && remaining == 0U && zstream.avail_in == 0U && zstream.avail_out > 0U) {
        clearStreamPointers();
        return OFSN_OK;
      }
    }
  }

  [[nodiscard]] ofsn_status_t pumpDecompress(
      const std::uint8_t* chunk,
      std::uint64_t chunkLen,
      int flushMode) noexcept {
    std::uint8_t outScratch[kChunkBytes];
    std::uint64_t remaining = chunkLen;
    const std::uint8_t* cursor = chunk;
    const auto maxChunkIn = static_cast<std::uint64_t>((std::numeric_limits<uInt>::max)());

    while (true) {
      if (zstream.avail_in == 0U && remaining > 0U) {
        const auto step = static_cast<uInt>(std::min<std::uint64_t>(remaining, maxChunkIn));
        zstream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(cursor));
        zstream.avail_in = step;
        cursor += step;
        remaining -= step;
      }
      const std::uint64_t unread = static_cast<std::uint64_t>(pendingOutput.unreadSize());
      const std::uint64_t allowance = maxOutputBytes >= unread ? (maxOutputBytes - unread) : 0U;
      const auto outStep = static_cast<uInt>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
      zstream.next_out = reinterpret_cast<Bytef*>(outScratch);
      zstream.avail_out = outStep;

      const int rc = inflate(&zstream, flushMode);
      const std::size_t produced = static_cast<std::size_t>(outStep) - static_cast<std::size_t>(zstream.avail_out);
      if (produced > 0U) {
        if (static_cast<std::uint64_t>(produced) > allowance) {
          clearStreamPointers();
          phase = StreamPhase::Faulted;
          return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
        }
        std::uint64_t nextOutputTotal = 0ULL;
        if (!ofsl::runtime::l0::checked_add_u64(
                totalOutputBytes, static_cast<std::uint64_t>(produced), &nextOutputTotal)) {
          clearStreamPointers();
          phase = StreamPhase::Faulted;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        totalOutputBytes = nextOutputTotal;
        if (!pendingOutput.append(outScratch, produced)) {
          clearStreamPointers();
          phase = StreamPhase::Faulted;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }

      if (rc == Z_STREAM_END) {
        decompressEnded = true;
        clearStreamPointers();
        if (zstream.avail_in != 0U || remaining != 0U) {
          phase = StreamPhase::Faulted;
          return OFSN_COMPRESSION_ERR_INVALID_DATA;
        }
        return OFSN_OK;
      }
      if (rc == Z_MEM_ERROR) { clearStreamPointers(); phase = StreamPhase::Faulted; return OFSN_ERR_RESOURCE_EXHAUSTED; }
      if (rc == Z_DATA_ERROR || rc == Z_NEED_DICT || rc == Z_STREAM_ERROR) {
        clearStreamPointers();
        phase = StreamPhase::Faulted;
        return OFSN_COMPRESSION_ERR_INVALID_DATA;
      }
      if (rc == Z_BUF_ERROR) {
        if (remaining == 0U && zstream.avail_in == 0U && produced == 0U) { clearStreamPointers(); return OFSN_OK; }
        if (produced == 0U) { clearStreamPointers(); phase = StreamPhase::Faulted; return OFSN_ERR_INTERNAL; }
      } else if (rc != Z_OK) {
        clearStreamPointers();
        phase = StreamPhase::Faulted;
        return OFSN_ERR_INTERNAL;
      }
      if (remaining == 0U && zstream.avail_in == 0U && zstream.avail_out > 0U) {
        clearStreamPointers();
        return OFSN_OK;
      }
    }
  }

  [[nodiscard]] ofsn_status_t write(const std::uint8_t* chunk, std::uint64_t chunkLen) {
    std::lock_guard<std::mutex> lock(mutex);
    if (checkAbortedLocked()) return OFSN_ERR_NOT_INITIALIZED;
    if (phase != StreamPhase::Active) return OFSN_COMPRESSION_ERR_INVALID_STATE;
    if (boundedBackpressure && static_cast<std::uint64_t>(pendingOutput.unreadSize()) >= maxBufferedBytes) {
      return OFSN_ERR_BUSY;
    }
    if (chunkLen == 0U) return OFSN_OK;
    if (boundedBackpressure && chunkLen > kHardMaxStreamChunkBytes) return OFSN_ERR_INVALID_ARG;
    if (isCompress) {
      std::uint64_t nextInputTotal = 0ULL;
      if (!ofsl::runtime::l0::checked_add_u64(totalInputBytes, chunkLen, &nextInputTotal)) {
        phase = StreamPhase::Faulted;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      totalInputBytes = nextInputTotal;
      return pumpCompress(chunk, chunkLen, Z_NO_FLUSH);
    }
    if (decompressEnded) {
      phase = StreamPhase::Faulted;
      return OFSN_COMPRESSION_ERR_INVALID_DATA;
    }
    std::uint64_t nextInputTotal = 0ULL;
    if (!ofsl::runtime::l0::checked_add_u64(totalInputBytes, chunkLen, &nextInputTotal)) {
      phase = StreamPhase::Faulted;
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    totalInputBytes = nextInputTotal;
    return pumpDecompress(chunk, chunkLen, Z_NO_FLUSH);
  }

  [[nodiscard]] ofsn_status_t flush() {
    std::lock_guard<std::mutex> lock(mutex);
    if (checkAbortedLocked()) return OFSN_ERR_NOT_INITIALIZED;
    if (phase != StreamPhase::Active) return OFSN_COMPRESSION_ERR_INVALID_STATE;
    if (isCompress) return pumpCompress(nullptr, 0U, Z_SYNC_FLUSH);
    if (decompressEnded) return OFSN_OK;
    return pumpDecompress(nullptr, 0U, Z_SYNC_FLUSH);
  }

  [[nodiscard]] ofsn_status_t read(
      std::uint64_t requestedMaxOutputBytes,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen) {
    if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
    if (outBuf == nullptr && outCap != 0U) return OFSN_ERR_NULL_PTR;
    if (requestedMaxOutputBytes > kMaxOutputBytes) return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
    if (requestedMaxOutputBytes == 0U) return OFSN_ERR_INVALID_ARG;

    std::lock_guard<std::mutex> lock(mutex);
    if (checkAbortedLocked()) return OFSN_ERR_NOT_INITIALIZED;
    if (phase == StreamPhase::Faulted) return OFSN_COMPRESSION_ERR_INVALID_STATE;
    const std::uint64_t available = static_cast<std::uint64_t>(pendingOutput.unreadSize());
    const std::uint64_t toRead = std::min<std::uint64_t>(available, requestedMaxOutputBytes);
    const auto status = copyOutputTwoPhase(
        pendingOutput.unreadData(), static_cast<std::size_t>(toRead), outBuf, outCap, outLen);
    if (status == OFSN_OK && outBuf != nullptr && toRead > 0U) {
      pendingOutput.consume(static_cast<std::size_t>(toRead));
    }
    return status;
  }

  [[nodiscard]] ofsn_status_t complete() {
    std::lock_guard<std::mutex> lock(mutex);
    if (checkAbortedLocked()) return OFSN_ERR_NOT_INITIALIZED;
    if (phase != StreamPhase::Active) return OFSN_COMPRESSION_ERR_INVALID_STATE;
    if (isCompress) {
      const auto status = pumpCompress(nullptr, 0U, Z_FINISH);
      if (status == OFSN_OK) phase = StreamPhase::Completed;
      return status;
    }
    if (!decompressEnded) {
      const auto status = pumpDecompress(nullptr, 0U, Z_FINISH);
      if (status != OFSN_OK) return status;
      if (!decompressEnded) {
        phase = StreamPhase::Faulted;
        return OFSN_COMPRESSION_ERR_INVALID_DATA;
      }
    }
    phase = StreamPhase::Completed;
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t cancel(const std::uint64_t optCancelId) noexcept {
    std::lock_guard<std::mutex> lock(mutex);
    if (optCancelId != 0ULL && cancelId == 0ULL) cancelId = optCancelId;
    phase = StreamPhase::Aborted;
    pendingOutput.clear();
    clearStreamPointers();
    return OFSN_OK;
  }

  [[nodiscard]] ofsn_status_t reset() {
    std::lock_guard<std::mutex> lock(mutex);
    if (phase == StreamPhase::Aborted) return OFSN_ERR_NOT_INITIALIZED;
    pendingOutput.clear();
    totalInputBytes = 0U;
    totalOutputBytes = 0U;
    decompressEnded = false;
    clearStreamPointers();
    if (isCompress) {
      if (deflateReset(&zstream) != Z_OK) { phase = StreamPhase::Faulted; return OFSN_ERR_INTERNAL; }
      if (isGzip) {
        gzipHeader = {};
        gzipHeader.os = kCanonicalGzipOsCode;
        if (deflateSetHeader(&zstream, &gzipHeader) != Z_OK) { phase = StreamPhase::Faulted; return OFSN_ERR_INTERNAL; }
      }
    } else {
      if (inflateReset(&zstream) != Z_OK) { phase = StreamPhase::Faulted; return OFSN_ERR_INTERNAL; }
    }
    phase = StreamPhase::Active;
    return OFSN_OK;
  }
};

class ZlibStreamRegistry final {
public:
  struct Slot final {
    std::uintptr_t id = 0U;
    std::shared_ptr<ZlibStreamInstance> instance;
  };

  ZlibStreamRegistry() = default;
  ZlibStreamRegistry(const ZlibStreamRegistry&) = delete;
  ZlibStreamRegistry& operator=(const ZlibStreamRegistry&) = delete;

  [[nodiscard]] ofsn_status_t insert(
      std::shared_ptr<ZlibStreamInstance> instance,
      ofsn_zlib_stream_t** outHandle) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (nextId_ > (std::numeric_limits<std::uintptr_t>::max)() - 2U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (count_ == capacity_) {
      const std::size_t newCap = capacity_ == 0U ? 32U : capacity_ * 2U;
      std::unique_ptr<Slot[]> grown(new (std::nothrow) Slot[newCap]);
      if (!grown) return OFSN_ERR_RESOURCE_EXHAUSTED;
      for (std::size_t i = 0U; i < count_; ++i) grown[i] = std::move(slots_[i]);
      slots_ = std::move(grown);
      capacity_ = newCap;
    }
    const std::uintptr_t id = nextId_;
    nextId_ += 2U;
    slots_[count_++] = Slot{id, std::move(instance)};
    *outHandle = reinterpret_cast<ofsn_zlib_stream_t*>(id);
    return OFSN_OK;
  }

  [[nodiscard]] std::shared_ptr<ZlibStreamInstance> lookup(ofsn_zlib_stream_t* handle) {
    const auto id = reinterpret_cast<std::uintptr_t>(handle);
    if (id == 0U) return {};
    std::lock_guard<std::mutex> lock(mutex_);
    const std::size_t index = findIndexLocked(id);
    return index < count_ ? slots_[index].instance : std::shared_ptr<ZlibStreamInstance>{};
  }

  [[nodiscard]] bool remove(ofsn_zlib_stream_t* handle) {
    const auto id = reinterpret_cast<std::uintptr_t>(handle);
    if (id == 0U) return false;
    std::shared_ptr<ZlibStreamInstance> removed;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      const std::size_t index = findIndexLocked(id);
      if (index >= count_) return false;
      removed = std::move(slots_[index].instance);
      for (std::size_t i = index + 1U; i < count_; ++i) slots_[i - 1U] = std::move(slots_[i]);
      slots_[count_ - 1U] = Slot{};
      --count_;
    }
    return true;
  }

  [[nodiscard]] ofsn_status_t cleanupAll() noexcept {
    std::unique_ptr<Slot[]> drained;
    std::size_t drainedCount = 0U;
    const ofsn_status_t status = ofsl::runtime::invokeWithExceptionStatus([&]() {
      std::lock_guard<std::mutex> lock(mutex_);
      drained = std::move(slots_);
      drainedCount = count_;
      count_ = 0U;
      capacity_ = 0U;
    });
    for (std::size_t i = 0U; i < drainedCount; ++i) drained[i].instance.reset();
    return status;
  }

private:
  [[nodiscard]] std::size_t findIndexLocked(const std::uintptr_t id) const noexcept {
    std::size_t left = 0U;
    std::size_t right = count_;
    while (left < right) {
      const std::size_t mid = left + (right - left) / 2U;
      if (slots_[mid].id == id) return mid;
      if (slots_[mid].id < id) left = mid + 1U;
      else right = mid;
    }
    return count_;
  }

  std::mutex mutex_;
  std::unique_ptr<Slot[]> slots_;
  std::size_t count_ = 0U;
  std::size_t capacity_ = 0U;
  std::uintptr_t nextId_ = 1U;
};

ZlibStreamRegistry& streamRegistry() noexcept {
  static ZlibStreamRegistry registry;
  return registry;
}

ofsn_status_t createStreamImpl(
    const ofsn_compression_zlib_mode_t mode,
    const std::int32_t level,
    const std::uint64_t maxBufferedBytes,
    const bool boundedBackpressure,
    const std::uint64_t maxOutputBytes,
    const std::uint64_t cancelId,
    ofsn_zlib_stream_t** const outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if (!isValidMode(mode) || !isValidLevel(level)) return OFSN_ERR_INVALID_ARG;
  if (maxOutputBytes > kMaxOutputBytes) return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
  if (maxOutputBytes == 0U) return OFSN_ERR_INVALID_ARG;
  if (boundedBackpressure && maxBufferedBytes > kHardMaxStreamBufferedBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::shared_ptr<ZlibStreamInstance> instance(new (std::nothrow) ZlibStreamInstance());
    if (!instance) { status = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    status = instance->init(mode, level, maxOutputBytes, maxBufferedBytes, boundedBackpressure, cancelId);
    if (status != OFSN_OK) return;
    status = streamRegistry().insert(std::move(instance), outHandle);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

}  // namespace

ofsn_status_t zlibOwnerCleanupCore() noexcept {
  return streamRegistry().cleanupAll();
}

ofsn_status_t zlibStreamCreateCore(
    const ofsn_compression_zlib_mode_t mode,
    const std::int32_t level,
    const std::uint64_t maxOutputBytes,
    ofsn_zlib_stream_t** const outHandle) noexcept {
  return createStreamImpl(mode, level, maxOutputBytes, false, maxOutputBytes, 0ULL, outHandle);
}

ofsn_status_t zlibStreamCreateBoundedCore(
    const ofsn_compression_zlib_mode_t mode,
    const std::int32_t level,
    const std::uint64_t maxBufferedBytes,
    const std::uint64_t maxOutputBytes,
    const std::uint8_t* const cancelId,
    const std::uint64_t cancelIdLen,
    ofsn_zlib_stream_t** const outHandle) noexcept {
  if (cancelId == nullptr && cancelIdLen != 0ULL) return OFSN_ERR_NULL_PTR;
  std::uint64_t parsedCancelId = 0ULL;
  if (!parseOptionalCancelIdJson(cancelId, cancelIdLen, &parsedCancelId)) return OFSN_ERR_INVALID_ARG;
  const std::uint64_t effBuffered = (maxBufferedBytes == 0ULL) ? kDefaultStreamBufferedBytes : maxBufferedBytes;
  const std::uint64_t effMaxOut = (maxOutputBytes == 0ULL) ? kMaxOutputBytes : maxOutputBytes;
  return createStreamImpl(mode, level, effBuffered, true, effMaxOut, parsedCancelId, outHandle);
}

ofsn_status_t zlibStreamCancelCore(
    ofsn_zlib_stream_t* const stream,
    const std::uint8_t* const cancelId,
    const std::uint64_t cancelIdLen) noexcept {
  if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (cancelId == nullptr && cancelIdLen != 0ULL) return OFSN_ERR_NULL_PTR;
  std::uint64_t parsedCancelId = 0ULL;
  if (!parseOptionalCancelIdJson(cancelId, cancelIdLen, &parsedCancelId)) return OFSN_ERR_INVALID_ARG;
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto instance = streamRegistry().lookup(stream);
    if (!instance) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    status = instance->cancel(parsedCancelId);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zlibStreamWriteCore(
    ofsn_zlib_stream_t* const stream,
    const std::uint8_t* const chunk,
    const std::uint64_t chunkLen) noexcept {
  if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (chunk == nullptr && chunkLen != 0U) return OFSN_ERR_NULL_PTR;
  if (chunkLen > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto instance = streamRegistry().lookup(stream);
    if (!instance) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    status = instance->write(chunk, chunkLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zlibStreamFlushCore(ofsn_zlib_stream_t* const stream) noexcept {
  if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto instance = streamRegistry().lookup(stream);
    if (!instance) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    status = instance->flush();
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zlibStreamReadCore(
    ofsn_zlib_stream_t* const stream,
    const std::uint64_t maxOutputBytes,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto instance = streamRegistry().lookup(stream);
    if (!instance) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    status = instance->read(maxOutputBytes, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zlibStreamCompleteCore(ofsn_zlib_stream_t* const stream) noexcept {
  if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto instance = streamRegistry().lookup(stream);
    if (!instance) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    status = instance->complete();
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zlibStreamResetCore(ofsn_zlib_stream_t* const stream) noexcept {
  if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto instance = streamRegistry().lookup(stream);
    if (!instance) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    status = instance->reset();
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zlibStreamDestroyCore(ofsn_zlib_stream_t* const stream) noexcept {
  if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().remove(stream) ? OFSN_OK : OFSN_ERR_NOT_INITIALIZED;
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

}  // namespace ofsl::compression

// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1b-archive-package
// archive 落盘入口分发（WASM 返回 NOT_SUPPORTED）与 RFC-0054 背压流式归档句柄表实现。

#include "archive_internal.hpp"
#include "ofsn_exception_status.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <new>

namespace ofsl::archive {
namespace {

using detail::ArchiveByteBuf;
using detail::ArchiveExtractCallbacks;
using detail::RawArchiveEntry;
using detail::RawEntryList;
using detail::ResolvedLimits;
using detail::TarCompressedStreamDecoder;
using detail::copyOutTwoPhase;
using detail::decodeArchiveLimitsJson;
using detail::encodeExtractResultJson;
using detail::isSupportedArchiveFormat;
using detail::kArchiveMaxPathBytes;
using detail::minVal;
using detail::tarStreamDecoderCreate;
using detail::tarStreamDecoderDestroy;
using detail::tarStreamDecoderFeed;
using detail::tarStreamDecoderFinish;
using detail::zipListOrExtractMemory;

constexpr std::uint64_t kStreamDefaultMaxBufferedBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kStreamDefaultPullChunkBytes = 64ULL * 1024ULL;
constexpr std::uint64_t kStreamChunkHardMax = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
constexpr std::uint64_t kStreamBufferedHardMax = 16ULL * 1024ULL * 1024ULL;
#else
constexpr std::uint64_t kStreamBufferedHardMax = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#endif
constexpr std::size_t kStreamMaxHandles =
    static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT);

#if !defined(__EMSCRIPTEN__) && !defined(__wasm__)
bool hasEmbeddedNul(const char* const p, const std::size_t len) noexcept {
  if (p == nullptr) return true;
  for (std::size_t i = 0U; i < len; ++i) {
    if (p[i] == '\0') return true;
  }
  return false;
}
#endif

struct StreamOutQueue final {
  ArchiveByteBuf buf;
  std::size_t readHead = 0U;

  [[nodiscard]] std::size_t readable() const noexcept {
    return buf.size >= readHead ? (buf.size - readHead) : 0U;
  }

  [[nodiscard]] bool push(const std::uint8_t* const data, const std::size_t len) noexcept {
    if (len == 0U) return true;
    compactIfNeeded();
    return buf.append(data, len);
  }

  void consume(const std::size_t len) noexcept {
    readHead += len;
    if (readHead >= buf.size) {
      readHead = 0U;
      buf.clear();
    } else if (readHead >= 65536U && readHead * 2U >= buf.size) {
      compactIfNeeded();
    }
  }

  void clear() noexcept {
    readHead = 0U;
    buf.reset();
  }

private:
  void compactIfNeeded() noexcept {
    if (readHead == 0U) return;
    const std::size_t rem = readable();
    if (rem > 0U) {
      std::memmove(buf.data.get(), buf.data.get() + readHead, rem);
    }
    buf.size = rem;
    readHead = 0U;
  }
};

struct ArchiveStreamState final {
  std::mutex mutex;
  ofsn_archive_archive_format_t format = OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP;
  std::uint64_t maxBufferedBytes = kStreamDefaultMaxBufferedBytes;
  ResolvedLimits limits{};
  TarCompressedStreamDecoder* tarDecoder = nullptr;
  ArchiveByteBuf zipInputBuf;
  StreamOutQueue outQueue;
  RawEntryList summary;
  RawArchiveEntry* activeEntry = nullptr;
  std::uint64_t totalPushedBytes = 0ULL;
  std::uint64_t totalExtractedBytes = 0ULL;
  bool finished = false;
  bool finishResultReady = false;
  bool aborted = false;
  std::uint64_t cancelId = 0ULL;
  ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery = nullptr;
  ArchiveByteBuf cachedFinishJson;
  ofsn_status_t stickyError = OFSN_OK;

  ~ArchiveStreamState() noexcept {
    if (tarDecoder != nullptr) {
      tarStreamDecoderDestroy(tarDecoder);
      tarDecoder = nullptr;
    }
    zipInputBuf.reset();
    outQueue.clear();
    summary.clear();
    cachedFinishJson.reset();
  }
};

ofsn_status_t onStreamEntryBegin(
    void* const user,
    const char* const normPath,
    const std::size_t pathLen,
    const bool isDirectory,
    const std::uint64_t declaredSize,
    const std::uint64_t compressedSize,
    const std::int64_t modifiedUnixSec,
    const std::uint32_t expectedCrc32) noexcept {
  auto* const st = static_cast<ArchiveStreamState*>(user);
  RawArchiveEntry* const slot = st->summary.emplaceBack();
  if (slot == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!slot->path.appendChars(normPath, pathLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  slot->size = declaredSize;
  slot->compressedSize = compressedSize;
  slot->modifiedUnixSec = modifiedUnixSec;
  slot->isDirectory = isDirectory;
  slot->crc32 = expectedCrc32;
  st->activeEntry = slot;
  return OFSN_OK;
}

ofsn_status_t onStreamEntryData(
    void* const user,
    const std::uint8_t* const chunk,
    const std::size_t chunkLen) noexcept {
  auto* const st = static_cast<ArchiveStreamState*>(user);
  if (st->aborted || ofsl::runtime::isCancelIdTriggered(st->cancelId, st->externalCancelQuery)) {
    st->aborted = true;
    st->stickyError = OFSN_ERR_NOT_INITIALIZED;
    st->outQueue.clear();
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (chunkLen == 0U) return OFSN_OK;
  std::uint64_t nextBuffered = 0ULL;
  if (!ofsl::runtime::l0::checked_add_u64(
          static_cast<std::uint64_t>(st->outQueue.readable()),
          static_cast<std::uint64_t>(chunkLen),
          &nextBuffered)
      || nextBuffered > st->maxBufferedBytes
      || nextBuffered > kStreamBufferedHardMax) {
    return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
  }
  if (!st->outQueue.push(chunk, chunkLen)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return OFSN_OK;
}

ofsn_status_t onStreamEntryEnd(
    void* const user,
    const std::uint64_t actualSize,
    const std::uint32_t actualCrc32) noexcept {
  auto* const st = static_cast<ArchiveStreamState*>(user);
  if (st->activeEntry != nullptr) {
    st->activeEntry->size = actualSize;
    st->activeEntry->crc32 = actualCrc32;
    st->activeEntry = nullptr;
  }
  st->totalExtractedBytes += actualSize;
  return OFSN_OK;
}

class ArchiveStreamRegistry final {
public:
  using EntryPtr = std::shared_ptr<ArchiveStreamState>;

  ArchiveStreamRegistry() noexcept
      : table_(kStreamMaxHandles,
               ofsl::runtime::l0::GenerationalHandleTable<EntryPtr, 14U>::maxPlatformPointerGeneration()) {}

  ~ArchiveStreamRegistry() noexcept { cleanupAll(); }

  ofsn_status_t open(
      const ofsn_archive_archive_format_t format,
      const std::uint64_t maxBufferedBytes,
      const std::uint8_t* const limitsBytes,
      const std::uint64_t limitsLen,
      ofsn_archive_stream_t** const outHandle) noexcept {
    if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
    *outHandle = nullptr;
    if (!isSupportedArchiveFormat(format)) return OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;

    const std::uint64_t effBuffered =
        (maxBufferedBytes == 0ULL) ? kStreamDefaultMaxBufferedBytes : maxBufferedBytes;
    if (effBuffered > kStreamBufferedHardMax) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;

    ResolvedLimits limits{};
    const ofsn_status_t limSt = decodeArchiveLimitsJson(limitsBytes, limitsLen, false, &limits);
    if (limSt != OFSN_OK) return limSt;

    auto* const raw = new (std::nothrow) ArchiveStreamState();
    if (raw == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    EntryPtr state(raw);
    state->format = format;
    state->maxBufferedBytes = effBuffered;
    state->limits = limits;

    if (format != OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP) {
      ArchiveExtractCallbacks cb{};
      cb.user = state.get();
      cb.onEntryBegin = &onStreamEntryBegin;
      cb.onEntryData = &onStreamEntryData;
      cb.onEntryEnd = &onStreamEntryEnd;
      cb.needPayload = true;
      state->tarDecoder = tarStreamDecoderCreate(format, limits, cb);
      if (state->tarDecoder == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    std::lock_guard<std::mutex> lock(mutex_);
    if (activeCount_ >= kStreamMaxHandles) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const std::uint64_t handleId = table_.allocate(std::move(state));
    if (handleId == 0ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
    activeIds_[activeCount_++] = handleId;
    *outHandle = reinterpret_cast<ofsn_archive_stream_t*>(static_cast<std::uintptr_t>(handleId));
    return OFSN_OK;
  }

  ofsn_status_t push(
      ofsn_archive_stream_t* const stream,
      const std::uint8_t* const chunk,
      const std::uint64_t chunkLen,
      std::uint64_t* const outValue) noexcept {
    if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
    *outValue = 0ULL;
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (chunk == nullptr && chunkLen != 0ULL) return OFSN_ERR_NULL_PTR;
    if (chunkLen > kStreamChunkHardMax) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;

    const EntryPtr st = lookup(stream);
    if (!st) return OFSN_ERR_NOT_INITIALIZED;
    std::lock_guard<std::mutex> instLock(st->mutex);
    if (checkAbortedLocked(st.get())) return OFSN_ERR_NOT_INITIALIZED;
    if (st->stickyError != OFSN_OK) return st->stickyError;
    if (st->finished) return OFSN_ERR_INVALID_ARG;

    if (static_cast<std::uint64_t>(st->outQueue.readable()) >= st->maxBufferedBytes) {
      return OFSN_ERR_BUSY;
    }
    if (chunkLen == 0ULL) {
      *outValue = st->totalPushedBytes;
      return OFSN_OK;
    }

    if (st->format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP) {
      std::uint64_t nextZipIn = 0ULL;
      if (!ofsl::runtime::l0::checked_add_u64(
              static_cast<std::uint64_t>(st->zipInputBuf.size), chunkLen, &nextZipIn)) {
        st->stickyError = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        return st->stickyError;
      }
      // ZIP 在 finish() 前无法经 pull() 排空，超水位/超总限直接返 LIMIT_EXCEEDED 绝不诱发 BUSY 死循环。
      if (nextZipIn > st->maxBufferedBytes || nextZipIn > st->limits.maxTotalBytes) {
        st->stickyError = OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;
        return st->stickyError;
      }
      if (!st->zipInputBuf.append(chunk, static_cast<std::size_t>(chunkLen))) {
        st->stickyError = OFSN_ERR_RESOURCE_EXHAUSTED;
        return st->stickyError;
      }
      st->totalPushedBytes += chunkLen;
      *outValue = st->totalPushedBytes;
      return OFSN_OK;
    }

    const ofsn_status_t feedSt = tarStreamDecoderFeed(
        st->tarDecoder, chunk, static_cast<std::size_t>(chunkLen));
    if (feedSt != OFSN_OK) {
      st->stickyError = feedSt;
      return feedSt;
    }
    st->totalPushedBytes += chunkLen;
    *outValue = st->totalPushedBytes;
    return OFSN_OK;
  }

  ofsn_status_t pull(
      ofsn_archive_stream_t* const stream,
      const std::uint64_t maxChunkBytes,
      std::uint8_t* const outBuf,
      const std::uint64_t outCap,
      std::uint64_t* const outLen) noexcept {
    if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
    *outLen = 0ULL;
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (outBuf == nullptr && outCap != 0ULL) return OFSN_ERR_NULL_PTR;
    if (maxChunkBytes > kStreamChunkHardMax) return OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED;

    const EntryPtr st = lookup(stream);
    if (!st) return OFSN_ERR_NOT_INITIALIZED;
    std::lock_guard<std::mutex> instLock(st->mutex);
    if (checkAbortedLocked(st.get())) return OFSN_ERR_NOT_INITIALIZED;
    if (st->stickyError != OFSN_OK) return st->stickyError;

    const std::uint64_t effChunk =
        (maxChunkBytes == 0ULL) ? kStreamDefaultPullChunkBytes : maxChunkBytes;
    const std::size_t avail = st->outQueue.readable();
    const auto toEmit = static_cast<std::size_t>(
        minVal<std::uint64_t>(static_cast<std::uint64_t>(avail), effChunk));

    *outLen = static_cast<std::uint64_t>(toEmit);
    if (outBuf == nullptr && outCap == 0ULL) return OFSN_OK;
    if (outBuf == nullptr) return OFSN_ERR_NULL_PTR;
    if (outCap < static_cast<std::uint64_t>(toEmit)) return OFSN_ERR_BUFFER_TOO_SMALL;
    if (toEmit > 0U) {
      std::memcpy(outBuf, st->outQueue.buf.data.get() + st->outQueue.readHead, toEmit);
      st->outQueue.consume(toEmit);
    }
    return OFSN_OK;
  }

  ofsn_status_t finish(
      ofsn_archive_stream_t* const stream,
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
    if (checkAbortedLocked(st.get())) return OFSN_ERR_NOT_INITIALIZED;
    if (st->stickyError != OFSN_OK) return st->stickyError;

    if (!st->finishResultReady) {
      st->finished = true;
      if (st->format == OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP) {
        ArchiveExtractCallbacks cb{};
        cb.user = st.get();
        cb.onEntryBegin = &onStreamEntryBegin;
        cb.onEntryData = &onStreamEntryData;
        cb.onEntryEnd = &onStreamEntryEnd;
        cb.needPayload = true;
        const ofsn_status_t zSt = zipListOrExtractMemory(
            st->zipInputBuf.data.get(), st->zipInputBuf.size, st->limits, cb);
        st->zipInputBuf.reset();
        if (zSt != OFSN_OK) {
          st->stickyError = zSt;
          return zSt;
        }
      } else {
        const ofsn_status_t tSt = tarStreamDecoderFinish(st->tarDecoder);
        if (tSt != OFSN_OK) {
          st->stickyError = tSt;
          return tSt;
        }
      }

      if (!encodeExtractResultJson(
              static_cast<std::uint32_t>(st->summary.count),
              st->totalExtractedBytes,
              st->summary,
              &st->cachedFinishJson)) {
        st->stickyError = OFSN_ERR_RESOURCE_EXHAUSTED;
        return st->stickyError;
      }
      st->finishResultReady = true;
    }

    return copyOutTwoPhase(
        st->cachedFinishJson.data.get(), st->cachedFinishJson.size, outBuf, outCap, outLen);
  }

  ofsn_status_t bindCancel(
      ofsn_archive_stream_t* const stream,
      const std::uint64_t cancelId) noexcept {
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    const EntryPtr st = lookup(stream);
    if (!st) return OFSN_ERR_NOT_INITIALIZED;
    std::lock_guard<std::mutex> instLock(st->mutex);
    if (st->aborted || st->finished) return OFSN_ERR_NOT_INITIALIZED;
    st->cancelId = cancelId;
    st->externalCancelQuery =
        (cancelId != 0ULL && cancelId != ofsl::runtime::kCancelIdTriggeredSentinel)
            ? ofsl::runtime::resolveExternalCancelIdQueryFn()
            : nullptr;
    if (checkAbortedLocked(st.get())) return OFSN_ERR_NOT_INITIALIZED;
    return OFSN_OK;
  }

  ofsn_status_t cancel(
      ofsn_archive_stream_t* const stream,
      const std::uint8_t* const cancelIdBytes,
      const std::uint64_t cancelIdLen) noexcept {
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (cancelIdBytes == nullptr && cancelIdLen != 0ULL) return OFSN_ERR_NULL_PTR;
    std::uint64_t parsedCancelId = 0ULL;
    if (!parseOptionalCancelIdJson(cancelIdBytes, cancelIdLen, &parsedCancelId)) {
      return OFSN_ERR_INVALID_ARG;
    }
    const EntryPtr st = lookup(stream);
    if (!st) return OFSN_ERR_NOT_INITIALIZED;
    std::lock_guard<std::mutex> instLock(st->mutex);
    if (parsedCancelId != 0ULL && st->cancelId == 0ULL) {
      st->cancelId = parsedCancelId;
    }
    st->aborted = true;
    st->stickyError = OFSN_ERR_NOT_INITIALIZED;
    st->outQueue.clear();
    st->zipInputBuf.reset();
    return OFSN_OK;
  }

  ofsn_status_t close(ofsn_archive_stream_t* const stream) noexcept {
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

  void cleanupAll() noexcept {
    while (true) {
      EntryPtr batch[64]{};
      std::size_t deleteCount = 0U;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        while (activeCount_ > 0U && deleteCount < 64U) {
          const std::uint64_t id = activeIds_[--activeCount_];
          EntryPtr ptr;
          if (table_.release(id, &ptr) && ptr) {
            batch[deleteCount++] = std::move(ptr);
          }
        }
      }
      if (deleteCount == 0U) break;
    }
  }

private:
  static bool parseOptionalCancelIdJson(
      const std::uint8_t* const bytes,
      const std::uint64_t len,
      std::uint64_t* const outVal) noexcept {
    *outVal = 0ULL;
    if (len == 0ULL) return true;
    if (len > 32ULL) return false;
    std::size_t start = 0U;
    std::size_t end = static_cast<std::size_t>(len);
    while (start < end && (bytes[start] == ' ' || bytes[start] == '\t' || bytes[start] == '\r' || bytes[start] == '\n')) ++start;
    while (end > start && (bytes[end - 1U] == ' ' || bytes[end - 1U] == '\t' || bytes[end - 1U] == '\r' || bytes[end - 1U] == '\n')) --end;
    const std::size_t trimmedLen = end - start;
    if (trimmedLen == 4U && std::memcmp(bytes + start, "null", 4U) == 0) return true;
    if (trimmedLen >= 2U && bytes[start] == '"' && bytes[end - 1U] == '"') {
      ++start;
      --end;
    }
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

  static bool checkAbortedLocked(ArchiveStreamState* const st) noexcept {
    if (st->aborted) return true;
    if (ofsl::runtime::isCancelIdTriggered(st->cancelId, st->externalCancelQuery)) {
      st->aborted = true;
      st->stickyError = OFSN_ERR_NOT_INITIALIZED;
      st->outQueue.clear();
      st->zipInputBuf.reset();
      return true;
    }
    return false;
  }

  // 全局锁仅短暂查找并拷贝 shared_ptr，归档解包在各实例独立 mutex 下并发执行。
  EntryPtr lookup(ofsn_archive_stream_t* const stream) noexcept {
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
  std::uint64_t activeIds_[kStreamMaxHandles]{};
  std::size_t activeCount_ = 0U;
};

ArchiveStreamRegistry& streamRegistry() noexcept {
  static ArchiveStreamRegistry instance;
  return instance;
}

}  // namespace

ofsn_status_t extractToDirectory(
    const ofsn_context_t* const context,
    const char* const archive_path,
    const std::uint64_t archive_path_len,
    const char* const destination_dir,
    const std::uint64_t destination_dir_len,
    const ofsn_archive_archive_format_t format,
    const std::uint8_t* const limits,
    const std::uint64_t limits_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  (void)context;
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    if (out_len == nullptr) {
      status = OFSN_ERR_NULL_PTR;
      return;
    }
    *out_len = 0ULL;
    if ((archive_path == nullptr && archive_path_len != 0ULL)
        || (destination_dir == nullptr && destination_dir_len != 0ULL)
        || (limits == nullptr && limits_len != 0ULL)
        || (out_buf == nullptr && out_cap != 0ULL)) {
      status = OFSN_ERR_NULL_PTR;
      return;
    }
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
    (void)format;
    status = OFSN_ERR_NOT_SUPPORTED;
#else
    if (!isSupportedArchiveFormat(format)) {
      status = OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
      return;
    }
    if (archive_path_len == 0ULL || destination_dir_len == 0ULL
        || archive_path_len > kArchiveMaxPathBytes || destination_dir_len > kArchiveMaxPathBytes
        || hasEmbeddedNul(archive_path, static_cast<std::size_t>(archive_path_len))
        || hasEmbeddedNul(destination_dir, static_cast<std::size_t>(destination_dir_len))) {
      status = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
      return;
    }
    ResolvedLimits resolved{};
    status = decodeArchiveLimitsJson(limits, limits_len, true, &resolved);
    if (status != OFSN_OK) return;

    ArchiveByteBuf jsonOut;
    status = detail::extractToDirectoryNative(
        archive_path, static_cast<std::size_t>(archive_path_len),
        destination_dir, static_cast<std::size_t>(destination_dir_len),
        format, resolved, &jsonOut);
    if (status != OFSN_OK) return;
    status = copyOutTwoPhase(jsonOut.data.get(), jsonOut.size, out_buf, out_cap, out_len);
#endif
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t createFromDirectory(
    const ofsn_context_t* const context,
    const char* const source_dir,
    const std::uint64_t source_dir_len,
    const char* const archive_path,
    const std::uint64_t archive_path_len,
    const ofsn_archive_archive_format_t format,
    const std::int32_t level,
    const std::uint8_t* const limits,
    const std::uint64_t limits_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  (void)context;
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    if (out_len == nullptr) {
      status = OFSN_ERR_NULL_PTR;
      return;
    }
    *out_len = 0ULL;
    if ((source_dir == nullptr && source_dir_len != 0ULL)
        || (archive_path == nullptr && archive_path_len != 0ULL)
        || (limits == nullptr && limits_len != 0ULL)
        || (out_buf == nullptr && out_cap != 0ULL)) {
      status = OFSN_ERR_NULL_PTR;
      return;
    }
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
    (void)format;
    (void)level;
    status = OFSN_ERR_NOT_SUPPORTED;
#else
    if (!isSupportedArchiveFormat(format)) {
      status = OFSN_ARCHIVE_ERR_UNSUPPORTED_FORMAT;
      return;
    }
    if (source_dir_len == 0ULL || archive_path_len == 0ULL
        || source_dir_len > kArchiveMaxPathBytes || archive_path_len > kArchiveMaxPathBytes
        || hasEmbeddedNul(source_dir, static_cast<std::size_t>(source_dir_len))
        || hasEmbeddedNul(archive_path, static_cast<std::size_t>(archive_path_len))) {
      status = OFSN_ARCHIVE_ERR_UNSAFE_PATH;
      return;
    }
    ResolvedLimits resolved{};
    status = decodeArchiveLimitsJson(limits, limits_len, true, &resolved);
    if (status != OFSN_OK) return;

    ArchiveByteBuf jsonOut;
    status = detail::createFromDirectoryNative(
        source_dir, static_cast<std::size_t>(source_dir_len),
        archive_path, static_cast<std::size_t>(archive_path_len),
        format, level, resolved, &jsonOut);
    if (status != OFSN_OK) return;
    status = copyOutTwoPhase(jsonOut.data.get(), jsonOut.size, out_buf, out_cap, out_len);
#endif
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t streamOpen(
    const ofsn_archive_archive_format_t format,
    const std::uint64_t max_buffered_bytes,
    const std::uint8_t* const limits,
    const std::uint64_t limits_len,
    ofsn_archive_stream_t** const out_handle) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().open(format, max_buffered_bytes, limits, limits_len, out_handle);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t streamPush(
    ofsn_archive_stream_t* const stream,
    const std::uint8_t* const chunk,
    const std::uint64_t chunk_len,
    std::uint64_t* const out_value) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().push(stream, chunk, chunk_len, out_value);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t streamPull(
    ofsn_archive_stream_t* const stream,
    const std::uint64_t max_chunk_bytes,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().pull(stream, max_chunk_bytes, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t streamFinish(
    ofsn_archive_stream_t* const stream,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().finish(stream, out_buf, out_cap, out_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t streamClose(ofsn_archive_stream_t* const stream) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().close(stream);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t streamOwnerCleanup() noexcept {
  return ofsl::runtime::invokeWithExceptionStatus([]() {
    streamRegistry().cleanupAll();
  });
}

ofsn_status_t archiveStreamBindCancel(
    ofsn_archive_stream_t* const stream,
    const std::uint64_t cancel_id) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().bindCancel(stream, cancel_id);
  });
  return exSt == OFSN_OK ? status : exSt;
}

ofsn_status_t archiveStreamCancel(
    ofsn_archive_stream_t* const stream,
    const std::uint8_t* const cancel_id,
    const std::uint64_t cancel_id_len) noexcept {
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = streamRegistry().cancel(stream, cancel_id, cancel_id_len);
  });
  return exSt == OFSN_OK ? status : exSt;
}

}  // namespace ofsl::archive

// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1c-unified-stream-rollout
// filesystem_io 有界文件流（RFC-0054）核心实现：统一背压水位、协作取消令牌与 ownerCleanup 零泄漏回收。

#include "filesystem_io_core.h"

#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>

namespace ofsl::filesystem_io {
namespace {

constexpr std::uint64_t kDefaultStreamBufferedBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint32_t kDefaultStreamChunkBytes = 256U * 1024U;
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
constexpr std::uint64_t kHardMaxStreamBufferedBytes = 16ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kHardMaxStreamChunkBytes = 16ULL * 1024ULL * 1024ULL;
#else
constexpr std::uint64_t kHardMaxStreamBufferedBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
constexpr std::uint64_t kHardMaxStreamChunkBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#endif
constexpr std::size_t kMaxFileStreamHandles =
    static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT);

enum class FileStreamPhase : std::uint8_t {
  Open = 0,
  Backpressure = 1,
  Draining = 2,
  Closed = 3,
  Aborted = 4,
};

struct FileStreamState final {
  std::mutex mutex;
  ofsl::ofstd::TextStorage uri;
  bool canRead = false;
  bool canWrite = false;
  bool appendMode = false;
  bool truncateOnFirstWrite = false;
  std::uint64_t maxBufferedBytes = kDefaultStreamBufferedBytes;
  std::uint32_t chunkBytes = kDefaultStreamChunkBytes;
  std::uint64_t cancelId = 0ULL;
  ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery = nullptr;
  std::uint64_t readOffset = 0ULL;
  std::uint64_t writeOffset = 0ULL;
  FileStreamPhase phase = FileStreamPhase::Open;
  ofsl::ofstd::ByteStorage pendingWrite;
};

[[nodiscard]] bool parseUnsignedDecimal(
    const char* const ptr,
    const std::size_t len,
    std::uint64_t* const outVal) noexcept {
  if (ptr == nullptr || len == 0U || len > 20U) return false;
  if (len > 1U && ptr[0] == '0') return false;
  std::uint64_t acc = 0ULL;
  for (std::size_t i = 0U; i < len; ++i) {
    const char ch = ptr[i];
    if (ch < '0' || ch > '9') return false;
    const auto d = static_cast<std::uint64_t>(ch - '0');
    if (acc > ((std::numeric_limits<std::uint64_t>::max)() - d) / 10ULL) return false;
    acc = acc * 10ULL + d;
  }
  *outVal = acc;
  return true;
}

[[nodiscard]] bool readJsonU64(
    const ofsl::ofstd::CanonicalJsonValue& val,
    std::uint64_t* const outVal) noexcept {
  if (val.kind == ofsl::ofstd::CanonicalJsonValue::Kind::unsigned_integer) {
    *outVal = val.unsignedValue;
    return true;
  }
  if (val.kind == ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer && val.signedValue >= 0) {
    *outVal = static_cast<std::uint64_t>(val.signedValue);
    return true;
  }
  if (val.kind == ofsl::ofstd::CanonicalJsonValue::Kind::string) {
    return parseUnsignedDecimal(val.stringValue.data(), val.stringValue.size(), outVal);
  }
  return false;
}

[[nodiscard]] bool hasPrefix(const ofsl::ofstd::TextStorage& s, const char* const prefix) noexcept {
  const std::size_t n = std::strlen(prefix);
  return s.size() >= n && std::memcmp(s.data(), prefix, n) == 0;
}

[[nodiscard]] bool isCanonicalUriText(const ofsl::ofstd::TextStorage& uri) noexcept {
  std::size_t prefixLen = 0U;
  if (hasPrefix(uri, "datafile://")) prefixLen = 11U;
  else if (hasPrefix(uri, "appfile://")) prefixLen = 10U;
  else if (hasPrefix(uri, "osfile://")) prefixLen = 9U;
  else return false;

  if (uri.size() <= prefixLen) return false;
  const std::size_t pathLen = uri.size() - prefixLen;
  const char* const p = uri.data() + prefixLen;
  if (p[0] == '/' || p[pathLen - 1U] == '/') return false;
  for (std::size_t i = 0U; i < pathLen; ++i) {
    const char ch = p[i];
    if (ch == '\0' || ch == '\\' || ch == '?' || ch == '#' || ch == ':' || ch == '%') return false;
    if (ch == '/' && i + 1U < pathLen && p[i + 1U] == '/') return false;
  }
  std::size_t segStart = 0U;
  while (segStart <= pathLen) {
    std::size_t segEnd = segStart;
    while (segEnd < pathLen && p[segEnd] != '/') ++segEnd;
    const std::size_t segLen = segEnd - segStart;
    if (segLen == 0U) return false;
    if ((segLen == 1U && p[segStart] == '.')
        || (segLen == 2U && p[segStart] == '.' && p[segStart + 1U] == '.')) {
      return false;
    }
    if (segEnd == pathLen) break;
    segStart = segEnd + 1U;
  }
  return true;
}

ofsn_status_t requireContextScope(
    const ofsn_context_t* const ctx,
    const char* const scope,
    const std::size_t scopeLen) noexcept {
  if (ctx == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  std::int32_t allowed = 0;
  const ofsn_status_t st = ofsn_context_has_permission(ctx, scope, static_cast<std::uint64_t>(scopeLen), &allowed);
  if (st != OFSN_OK) return st;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t requireStreamUriPermission(
    const ofsn_context_t* const ctx,
    const ofsl::ofstd::TextStorage& uri,
    const char* const action) {
  if (!isCanonicalUriText(uri)) return OFSN_ERR_INVALID_ARG;
  ofsl::ofstd::TextStorage baseScope("filesystem.");
  baseScope.append(action);
  const ofsn_status_t baseSt = requireContextScope(ctx, baseScope.data(), baseScope.size());
  if (baseSt != OFSN_OK) return baseSt;

  const std::size_t sep = uri.find("://");
  if (sep == ofsl::ofstd::TextStorage::npos) return OFSN_ERR_INVALID_ARG;
  ofsl::ofstd::TextStorage schemeScope("filesystem.scheme.");
  schemeScope.append(uri.data(), sep);
  const ofsn_status_t schemeSt = requireContextScope(ctx, schemeScope.data(), schemeScope.size());
  if (schemeSt != OFSN_OK) return schemeSt;

  ofsl::ofstd::TextStorage prefix(uri);
  const std::size_t minLen = sep + 3U;
  while (prefix.size() > minLen) {
    ofsl::ofstd::TextStorage grant("filesystem.grant.");
    grant.append(uri.data(), sep);
    grant.push_back('.');
    grant.append(action);
    grant.push_back(':');
    grant.append(prefix);
    const ofsn_status_t gSt = requireContextScope(ctx, grant.data(), grant.size());
    if (gSt == OFSN_OK) return OFSN_OK;
    if (gSt != OFSN_ERR_PERMISSION_DENIED) return gSt;
    const std::size_t slash = prefix.rfind('/');
    if (slash == ofsl::ofstd::TextStorage::npos || slash < minLen) break;
    prefix.resize(slash);
  }
  return OFSN_ERR_PERMISSION_DENIED;
}

bool checkAndMarkAborted(FileStreamState& st) noexcept {
  if (st.phase == FileStreamPhase::Aborted) return true;
  if (ofsl::runtime::isCancelIdTriggered(st.cancelId, st.externalCancelQuery)) {
    st.phase = FileStreamPhase::Aborted;
    st.pendingWrite.clear();
    return true;
  }
  return false;
}

ofsn_status_t flushPendingToBackingLocked(FileStreamState& st) noexcept {
  if (st.pendingWrite.empty()) return OFSN_OK;
  std::uint64_t written = 0ULL;
  int rc = 0;
  {
    std::lock_guard<std::mutex> coreLock(sharedLegacyCoreMutex());
    rc = sharedLegacyCore().writeMemoryRange(
        st.uri.data(),
        st.uri.size(),
        st.writeOffset,
        st.truncateOnFirstWrite,
        st.pendingWrite.data(),
        static_cast<std::uint64_t>(st.pendingWrite.size()),
        &written);
  }
  if (rc != OFSN_OK) return static_cast<ofsn_status_t>(rc);
  st.truncateOnFirstWrite = false;
  st.writeOffset += written;
  st.pendingWrite.clear();
  if (st.phase == FileStreamPhase::Backpressure || st.phase == FileStreamPhase::Draining) {
    st.phase = FileStreamPhase::Open;
  }
  return OFSN_OK;
}

class FileStreamRegistry final {
public:
  using EntryPtr = std::shared_ptr<FileStreamState>;

  FileStreamRegistry() noexcept
      : table_(kMaxFileStreamHandles,
               ofsl::runtime::l0::GenerationalHandleTable<EntryPtr, 14U>::maxPlatformPointerGeneration()) {}

  ~FileStreamRegistry() noexcept { cleanupAll(); }

  ofsn_status_t open(
      const ofsn_context_t* const ctx,
      const std::uint8_t* const optionsBytes,
      const std::uint64_t optionsLen,
      ofsn_file_stream_t** const outHandle) noexcept {
    if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
    *outHandle = nullptr;
    if (optionsBytes == nullptr && optionsLen != 0ULL) return OFSN_ERR_NULL_PTR;
    if (optionsLen == 0ULL || optionsLen > 65536ULL) return OFSN_ERR_INVALID_ARG;

    ofsn_status_t status = OFSN_OK;
    const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
      ofsl::ofstd::ByteStorage raw;
      raw.assign(optionsBytes, optionsBytes + static_cast<std::size_t>(optionsLen));
      ofsl::ofstd::CanonicalJsonValue obj;
      if (!ofsl::ofstd::tryDecodeCanonicalJsonObject(
              raw, obj, ofsl::ofstd::JsonBudget{65536ULL, 65536ULL, 16U, 256ULL})) {
        status = OFSN_ERR_INVALID_ARG;
        return;
      }

      const auto* const uriMem = obj.findMember("uri");
      const auto* const modeMem = obj.findMember("mode");
      if (uriMem == nullptr || uriMem->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string
          || modeMem == nullptr || modeMem->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) {
        status = OFSN_ERR_INVALID_ARG;
        return;
      }

      const ofsl::ofstd::TextStorage& uri = uriMem->stringValue;
      const ofsl::ofstd::TextStorage& mode = modeMem->stringValue;
      bool canRead = false;
      bool canWrite = false;
      bool appendMode = false;
      bool truncateFirst = false;
      if (mode == "r" || mode == "read") {
        canRead = true;
      } else if (mode == "w" || mode == "write") {
        canWrite = true;
        truncateFirst = true;
      } else if (mode == "rw" || mode == "r+" || mode == "w+") {
        canRead = true;
        canWrite = true;
        truncateFirst = (mode == "w+");
      } else if (mode == "a" || mode == "append") {
        canWrite = true;
        appendMode = true;
      } else {
        status = OFSN_ERR_INVALID_ARG;
        return;
      }

      std::uint64_t maxBuffered = kDefaultStreamBufferedBytes;
      if (const auto* const m = obj.findMember("maxBufferedBytes");
          m != nullptr && m->kind != ofsl::ofstd::CanonicalJsonValue::Kind::null_value) {
        if (!readJsonU64(*m, &maxBuffered)) {
          status = OFSN_ERR_INVALID_ARG;
          return;
        }
        if (maxBuffered == 0ULL) maxBuffered = kDefaultStreamBufferedBytes;
      }
      if (maxBuffered > kHardMaxStreamBufferedBytes) {
        status = OFSN_ERR_INVALID_ARG;
        return;
      }

      std::uint64_t chunkSize = kDefaultStreamChunkBytes;
      if (const auto* const m = obj.findMember("chunkBytes");
          m != nullptr && m->kind != ofsl::ofstd::CanonicalJsonValue::Kind::null_value) {
        if (!readJsonU64(*m, &chunkSize)) {
          status = OFSN_ERR_INVALID_ARG;
          return;
        }
        if (chunkSize == 0ULL) chunkSize = kDefaultStreamChunkBytes;
      }
      if (chunkSize > kHardMaxStreamChunkBytes || chunkSize > 0xFFFFFFFFULL) {
        status = OFSN_ERR_INVALID_ARG;
        return;
      }

      std::uint64_t cancelId = 0ULL;
      if (const auto* const m = obj.findMember("cancelId");
          m != nullptr && m->kind != ofsl::ofstd::CanonicalJsonValue::Kind::null_value) {
        if (!readJsonU64(*m, &cancelId)) {
          status = OFSN_ERR_INVALID_ARG;
          return;
        }
      }

      if (canRead) {
        status = requireStreamUriPermission(ctx, uri, "read");
        if (status != OFSN_OK) return;
      }
      if (canWrite) {
        status = requireStreamUriPermission(ctx, uri, "write");
        if (status != OFSN_OK) return;
      }

      const ofsl::runtime::ExternalCancelIdQueryFn extQuery =
          (cancelId != 0ULL && cancelId != ofsl::runtime::kCancelIdTriggeredSentinel)
              ? ofsl::runtime::resolveExternalCancelIdQueryFn()
              : nullptr;
      if (ofsl::runtime::isCancelIdTriggered(cancelId, extQuery)) {
        status = OFSN_ERR_NOT_INITIALIZED;
        return;
      }

      if (canRead && !canWrite) {
        std::lock_guard<std::mutex> coreLock(sharedLegacyCoreMutex());
        if (!sharedLegacyCore().hasFileAt(uri.data(), uri.size())) {
          status = OFSN_FILESYSTEM_IO_ERR_NOT_FOUND;
          return;
        }
      }

      auto* const rawState = new (std::nothrow) FileStreamState();
      if (rawState == nullptr) {
        status = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
      EntryPtr st(rawState);
      st->uri = uri;
      st->canRead = canRead;
      st->canWrite = canWrite;
      st->appendMode = appendMode;
      st->truncateOnFirstWrite = truncateFirst;
      st->maxBufferedBytes = maxBuffered;
      st->chunkBytes = static_cast<std::uint32_t>(chunkSize);
      st->cancelId = cancelId;
      st->externalCancelQuery = extQuery;

      if (appendMode) {
        std::lock_guard<std::mutex> coreLock(sharedLegacyCoreMutex());
        std::uint64_t existingLen = 0ULL;
        const int rRc = sharedLegacyCore().readMemoryRange(
            uri.data(), uri.size(), 0ULL, false, 0ULL, nullptr, 0ULL, &existingLen);
        if (rRc == OFSN_OK) st->writeOffset = existingLen;
      }

      std::lock_guard<std::mutex> lock(mutex_);
      if (activeCount_ >= kMaxFileStreamHandles) {
        status = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
      const std::uint64_t handleId = table_.allocate(std::move(st));
      if (handleId == 0ULL) {
        status = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
      activeIds_[activeCount_++] = handleId;
      *outHandle = reinterpret_cast<ofsn_file_stream_t*>(static_cast<std::uintptr_t>(handleId));
      status = OFSN_OK;
    });
    return exSt == OFSN_OK ? status : exSt;
  }

  ofsn_status_t read(
      const ofsn_context_t* const ctx,
      ofsn_file_stream_t* const stream,
      const std::uint64_t maxBytes,
      std::uint8_t* const outBuf,
      const std::uint64_t outCap,
      std::uint64_t* const outLen) noexcept {
    if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
    *outLen = 0ULL;
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (outBuf == nullptr && outCap != 0ULL) return OFSN_ERR_NULL_PTR;
    if (maxBytes > kHardMaxStreamChunkBytes) return OFSN_ERR_INVALID_ARG;

    ofsn_status_t status = OFSN_OK;
    const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
      const EntryPtr st = lookup(stream);
      if (!st) {
        status = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      std::lock_guard<std::mutex> instLock(st->mutex);
      if (st->phase == FileStreamPhase::Closed) {
        status = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      if (checkAndMarkAborted(*st)) {
        status = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      if (!st->canRead) {
        status = OFSN_FILESYSTEM_IO_ERR_ACCESS_DENIED;
        return;
      }
      status = requireStreamUriPermission(ctx, st->uri, "read");
      if (status != OFSN_OK) return;

      if (!st->pendingWrite.empty()) {
        status = flushPendingToBackingLocked(*st);
        if (status != OFSN_OK) return;
      }
      if (maxBytes == 0ULL) {
        *outLen = 0ULL;
        status = OFSN_OK;
        return;
      }

      const std::uint64_t effMax = (maxBytes < static_cast<std::uint64_t>(st->chunkBytes))
          ? maxBytes
          : static_cast<std::uint64_t>(st->chunkBytes);
      std::uint64_t readCount = 0ULL;
      int rc = 0;
      {
        std::lock_guard<std::mutex> coreLock(sharedLegacyCoreMutex());
        rc = sharedLegacyCore().readMemoryRange(
            st->uri.data(),
            st->uri.size(),
            st->readOffset,
            true,
            effMax,
            outBuf,
            outCap,
            &readCount);
      }
      if (rc == OFSN_FILESYSTEM_IO_ERR_NOT_FOUND && st->canWrite) {
        *outLen = 0ULL;
        status = OFSN_OK;
        return;
      }
      if (rc != OFSN_OK) {
        status = static_cast<ofsn_status_t>(rc);
        return;
      }
      *outLen = readCount;
      if (outBuf != nullptr && readCount > 0ULL) {
        st->readOffset += readCount;
      }
      status = OFSN_OK;
    });
    return exSt == OFSN_OK ? status : exSt;
  }

  ofsn_status_t write(
      const ofsn_context_t* const ctx,
      ofsn_file_stream_t* const stream,
      const std::uint8_t* const data,
      const std::uint64_t dataLen,
      std::uint64_t* const outWritten) noexcept {
    if (outWritten == nullptr) return OFSN_ERR_NULL_PTR;
    *outWritten = 0ULL;
    if (stream == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    if (data == nullptr && dataLen != 0ULL) return OFSN_ERR_NULL_PTR;
    if (dataLen > kHardMaxStreamChunkBytes) return OFSN_ERR_INVALID_ARG;

    ofsn_status_t status = OFSN_OK;
    const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
      const EntryPtr st = lookup(stream);
      if (!st) {
        status = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      std::lock_guard<std::mutex> instLock(st->mutex);
      if (st->phase == FileStreamPhase::Closed) {
        status = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      if (checkAndMarkAborted(*st)) {
        status = OFSN_ERR_NOT_INITIALIZED;
        return;
      }
      if (!st->canWrite) {
        status = OFSN_FILESYSTEM_IO_ERR_ACCESS_DENIED;
        return;
      }
      status = requireStreamUriPermission(ctx, st->uri, "write");
      if (status != OFSN_OK) return;

      // 零长写入作为显式排空刷盘信号，将待写缓冲刷入存储并解除 BACKPRESSURE。
      if (dataLen == 0ULL) {
        st->phase = FileStreamPhase::Draining;
        status = flushPendingToBackingLocked(*st);
        *outWritten = 0ULL;
        return;
      }

      const std::uint64_t curBuffered = static_cast<std::uint64_t>(st->pendingWrite.size());
      if (curBuffered >= st->maxBufferedBytes
          || dataLen > st->maxBufferedBytes - curBuffered) {
        st->phase = FileStreamPhase::Backpressure;
        status = OFSN_ERR_BUSY;
        return;
      }

      st->pendingWrite.insert(
          st->pendingWrite.end(),
          data,
          data + static_cast<std::size_t>(dataLen));
      if (static_cast<std::uint64_t>(st->pendingWrite.size()) >= st->maxBufferedBytes) {
        st->phase = FileStreamPhase::Backpressure;
      }
      *outWritten = dataLen;
      status = OFSN_OK;
    });
    return exSt == OFSN_OK ? status : exSt;
  }

  ofsn_status_t close(ofsn_file_stream_t* const stream) noexcept {
    if (stream == nullptr) return OFSN_OK;
    EntryPtr removed;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(stream));
      if (!table_.release(id, &removed)) return OFSN_OK;
      removeActiveIdLocked(id);
    }
    if (removed) {
      std::lock_guard<std::mutex> instLock(removed->mutex);
      // 刷盘前先实时核验外部 cancelId，若已触发取消则丢弃缓冲绝不落盘。
      if (!checkAndMarkAborted(*removed) && !removed->pendingWrite.empty()) {
        (void)flushPendingToBackingLocked(*removed);
      }
      removed->phase = FileStreamPhase::Closed;
      removed->pendingWrite.clear();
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
      for (std::size_t i = 0U; i < count; ++i) {
        std::lock_guard<std::mutex> instLock(batch[i]->mutex);
        batch[i]->phase = FileStreamPhase::Closed;
        batch[i]->pendingWrite.clear();
      }
    }
    return OFSN_OK;
  }

private:
  // 全局表锁仅短暂用于查表拷贝 shared_ptr，读写与刷盘完全在每实例独立 mutex 下并发执行。
  EntryPtr lookup(ofsn_file_stream_t* const stream) noexcept {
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
  std::uint64_t activeIds_[kMaxFileStreamHandles]{};
  std::size_t activeCount_ = 0U;
};

FileStreamRegistry& fileStreamRegistry() noexcept {
  static FileStreamRegistry instance;
  return instance;
}

}  // namespace

ofsn_status_t cleanupFileStreams() noexcept {
  return fileStreamRegistry().cleanupAll();
}

ofsn_status_t fileStreamOpen(
    const ofsn_context_t* const context,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    ofsn_file_stream_t** const out_handle) noexcept {
  return fileStreamRegistry().open(context, options, options_len, out_handle);
}

ofsn_status_t fileStreamRead(
    const ofsn_context_t* const context,
    ofsn_file_stream_t* const stream,
    const std::uint64_t max_bytes,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  return fileStreamRegistry().read(context, stream, max_bytes, out_buf, out_cap, out_len);
}

ofsn_status_t fileStreamWrite(
    const ofsn_context_t* const context,
    ofsn_file_stream_t* const stream,
    const std::uint8_t* const data,
    const std::uint64_t data_len,
    std::uint64_t* const out_value) noexcept {
  return fileStreamRegistry().write(context, stream, data, data_len, out_value);
}

ofsn_status_t fileStreamClose(ofsn_file_stream_t* const stream) noexcept {
  return fileStreamRegistry().close(stream);
}

}  // namespace ofsl::filesystem_io

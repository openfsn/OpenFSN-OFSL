// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1c-unified-stream-rollout
// 基于 Layer 0 ofsl_lexbor_encoding 的 RFC-0054 流式 TextEncoderStream 核心实现（分块 UTF-8 边界、背压与协作取消）。

#include "text_codec_core.h"

#include "../../c_api/ofsn_text_codec.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <lexbor/encoding/encode.h>
#include <lexbor/encoding/encoding.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>

namespace ofsl::text_codec {
namespace {

constexpr std::uint64_t kDefaultEncoderBufferedBytes = 4ULL * 1024ULL * 1024ULL;
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
constexpr std::uint64_t kHardMaxEncoderBufferedBytes = 16ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kHardMaxEncoderChunkBytes = 16ULL * 1024ULL * 1024ULL;
constexpr std::size_t kMaxEncodedOutputBytes = 16U * 1024U * 1024U + 64U;
#else
constexpr std::uint64_t kHardMaxEncoderBufferedBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
constexpr std::uint64_t kHardMaxEncoderChunkBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
constexpr std::size_t kMaxEncodedOutputBytes = 64U * 1024U * 1024U + 64U;
#endif
constexpr std::size_t kMaxEncoderHandles =
    static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT);

template <typename T>
struct OwnedBuf final {
  T* data = nullptr;
  std::size_t size = 0U;
  std::size_t capacity = 0U;

  OwnedBuf() = default;
  OwnedBuf(const OwnedBuf&) = delete;
  OwnedBuf& operator=(const OwnedBuf&) = delete;

  ~OwnedBuf() noexcept {
    if (data != nullptr) {
      std::free(data);
      data = nullptr;
    }
  }

  [[nodiscard]] bool reserveExtra(const std::size_t extra) noexcept {
    if (extra > (std::numeric_limits<std::size_t>::max)() - size) return false;
    const std::size_t need = size + extra;
    if (need <= capacity) return true;
    std::size_t cap = capacity == 0U ? 128U : capacity;
    while (cap < need) {
      if (cap > (std::numeric_limits<std::size_t>::max)() / 2U) { cap = need; break; }
      cap *= 2U;
    }
    if (cap > (std::numeric_limits<std::size_t>::max)() / sizeof(T)) return false;
    void* const p = std::realloc(data, cap * sizeof(T));
    if (p == nullptr) return false;
    data = static_cast<T*>(p);
    capacity = cap;
    return true;
  }

  [[nodiscard]] bool push(const T v) noexcept {
    if (!reserveExtra(1U)) return false;
    data[size++] = v;
    return true;
  }
};

[[nodiscard]] bool parseOptionalCancelIdJson(
    const std::uint8_t* const bytes,
    const std::uint64_t len,
    std::uint64_t* const outVal) noexcept {
  *outVal = 0ULL;
  if (len == 0ULL) return true;
  if (bytes == nullptr || len > 32ULL) return false;
  std::size_t s = 0U;
  std::size_t e = static_cast<std::size_t>(len);
  while (s < e && (bytes[s] == ' ' || bytes[s] == '\t' || bytes[s] == '\r' || bytes[s] == '\n')) ++s;
  while (e > s && (bytes[e - 1U] == ' ' || bytes[e - 1U] == '\t' || bytes[e - 1U] == '\r' || bytes[e - 1U] == '\n')) --e;
  if (e - s == 4U && std::memcmp(bytes + s, "null", 4U) == 0) return true;
  if (e - s >= 2U && bytes[s] == '"' && bytes[e - 1U] == '"') { ++s; --e; }
  if (s >= e || (e - s) > 20U || ((e - s) > 1U && bytes[s] == '0')) return false;
  std::uint64_t acc = 0ULL;
  for (std::size_t i = s; i < e; ++i) {
    if (bytes[i] < '0' || bytes[i] > '9') return false;
    const auto d = static_cast<std::uint64_t>(bytes[i] - '0');
    if (acc > (UINT64_MAX - d) / 10ULL) return false;
    acc = acc * 10ULL + d;
  }
  *outVal = acc;
  return true;
}

[[nodiscard]] ofsn_status_t resolveEncoderEncoding(
    const char* const label,
    const std::uint64_t labelLen,
    const lxb_encoding_data_t** const outData) noexcept {
  *outData = nullptr;
  if (label == nullptr && labelLen != 0ULL) return OFSN_ERR_NULL_PTR;
  if (labelLen == 0ULL || labelLen > 256ULL) return OFSN_ERR_INVALID_ARG;
  const lxb_encoding_data_t* const data = lxb_encoding_data_by_pre_name(
      reinterpret_cast<const lxb_char_t*>(label), static_cast<std::size_t>(labelLen));
  if (data == nullptr || data->name == nullptr
      || data->encoding <= LXB_ENCODING_UNDEFINED
      || data->encoding >= LXB_ENCODING_LAST_ENTRY
      || data->encoding == LXB_ENCODING_REPLACEMENT) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outData = data;
  return OFSN_OK;
}

[[nodiscard]] std::size_t expectedUtf8Width(const std::uint8_t b0) noexcept {
  if (b0 <= 0x7FU) return 1U;
  if (b0 >= 0xC2U && b0 <= 0xDFU) return 2U;
  if (b0 >= 0xE0U && b0 <= 0xEFU) return 3U;
  if (b0 >= 0xF0U && b0 <= 0xF4U) return 4U;
  return 0U;
}

[[nodiscard]] bool isValidUtf8ContinuationAt(
    const std::uint8_t lead,
    const std::size_t index,
    const std::uint8_t byte) noexcept {
  if (index == 1U) {
    if (lead == 0xE0U) return byte >= 0xA0U && byte <= 0xBFU;
    if (lead == 0xEDU) return byte >= 0x80U && byte <= 0x9FU;
    if (lead == 0xF0U) return byte >= 0x90U && byte <= 0xBFU;
    if (lead == 0xF4U) return byte >= 0x80U && byte <= 0x8FU;
    return (byte & 0xC0U) == 0x80U;
  }
  return (byte & 0xC0U) == 0x80U;
}

[[nodiscard]] bool decodeCompleteUtf8(
    const std::uint8_t* const p,
    const std::size_t w,
    std::uint32_t* const outCp) noexcept {
  if (w == 1U) { *outCp = p[0]; return true; }
  if (w == 2U) {
    if ((p[1] & 0xC0U) != 0x80U) return false;
    *outCp = (static_cast<std::uint32_t>(p[0] & 0x1FU) << 6U) | static_cast<std::uint32_t>(p[1] & 0x3FU);
    return true;
  }
  if (w == 3U) {
    if ((p[1] & 0xC0U) != 0x80U || (p[2] & 0xC0U) != 0x80U) return false;
    if (p[0] == 0xE0U && p[1] < 0xA0U) return false;
    if (p[0] == 0xEDU && p[1] > 0x9FU) return false;
    *outCp = (static_cast<std::uint32_t>(p[0] & 0x0FU) << 12U)
        | (static_cast<std::uint32_t>(p[1] & 0x3FU) << 6U)
        | static_cast<std::uint32_t>(p[2] & 0x3FU);
    return true;
  }
  if (w == 4U) {
    if ((p[1] & 0xC0U) != 0x80U || (p[2] & 0xC0U) != 0x80U || (p[3] & 0xC0U) != 0x80U) return false;
    if (p[0] == 0xF0U && p[1] < 0x90U) return false;
    if (p[0] == 0xF4U && p[1] > 0x8FU) return false;
    *outCp = (static_cast<std::uint32_t>(p[0] & 0x07U) << 18U)
        | (static_cast<std::uint32_t>(p[1] & 0x3FU) << 12U)
        | (static_cast<std::uint32_t>(p[2] & 0x3FU) << 6U)
        | static_cast<std::uint32_t>(p[3] & 0x3FU);
    return true;
  }
  return false;
}

// POD-like 编码器快照（支持两阶段探测不推进状态）。
struct EncoderSnapshot final {
  const lxb_encoding_data_t* encData = nullptr;
  lxb_encoding_encode_t encode{};
  bool fatal = false;
  std::uint8_t utf8Pending[4]{};
  std::uint8_t utf8PendingLen = 0U;

  void reset(const lxb_encoding_data_t* const data, const bool isFatal) noexcept {
    encData = data;
    fatal = isFatal;
    utf8PendingLen = 0U;
    std::memset(utf8Pending, 0, sizeof(utf8Pending));
    lxb_encoding_encode_init(&encode, data, nullptr, 0U);
    if (!isFatal && data->encoding != LXB_ENCODING_ISO_2022_JP) {
      lxb_encoding_encode_replace_set(&encode, reinterpret_cast<const lxb_char_t*>("?"), 1U);
    }
  }

  ofsn_status_t encodeCodePoints(
      const lxb_codepoint_t* const cps,
      const std::size_t cpCount,
      OwnedBuf<std::uint8_t>& outBytes) noexcept {
    if (cpCount == 0U) return OFSN_OK;
    if (!outBytes.reserveExtra(std::max<std::size_t>(cpCount * 4U + 32U, 128U))) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (encData->encoding == LXB_ENCODING_ISO_2022_JP) {
      for (std::size_t i = 0U; i < cpCount; ++i) {
        if (outBytes.capacity - outBytes.size < 32U) {
          if (outBytes.size + 64U > kMaxEncodedOutputBytes || !outBytes.reserveExtra(64U)) {
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          }
        }
        const lxb_codepoint_t* single = &cps[i];
        const lxb_codepoint_t* const end = single + 1U;
        lxb_encoding_encode_buf_set(
            &encode,
            reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
            outBytes.capacity - outBytes.size);
        const lxb_status_t st = encData->encode(&encode, &single, end);
        outBytes.size += lxb_encoding_encode_buf_used(&encode);
        if (st == LXB_STATUS_ERROR) {
          if (fatal) return OFSN_ERR_INVALID_ARG;
          if (outBytes.capacity - outBytes.size < 32U && !outBytes.reserveExtra(64U)) {
            return OFSN_ERR_RESOURCE_EXHAUSTED;
          }
          lxb_encoding_encode_buf_set(
              &encode,
              reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
              outBytes.capacity - outBytes.size);
          if (lxb_encoding_encode_finish(&encode) != LXB_STATUS_OK) return OFSN_ERR_INTERNAL;
          outBytes.size += lxb_encoding_encode_buf_used(&encode);
          encode.state = LXB_ENCODING_ENCODE_2022_JP_ASCII;
          if (!outBytes.push('?')) return OFSN_ERR_RESOURCE_EXHAUSTED;
        } else if (st != LXB_STATUS_OK) {
          return OFSN_ERR_INTERNAL;
        }
      }
      return OFSN_OK;
    }

    const lxb_codepoint_t* ptr = cps;
    const lxb_codepoint_t* const end = cps + cpCount;
    while (ptr < end) {
      if (outBytes.capacity - outBytes.size < 32U) {
        if (outBytes.size + 64U > kMaxEncodedOutputBytes || !outBytes.reserveExtra(64U)) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
      lxb_encoding_encode_buf_set(
          &encode,
          reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
          outBytes.capacity - outBytes.size);
      const lxb_status_t st = encData->encode(&encode, &ptr, end);
      outBytes.size += lxb_encoding_encode_buf_used(&encode);
      if (st == LXB_STATUS_SMALL_BUFFER) {
        if (outBytes.capacity >= kMaxEncodedOutputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (!outBytes.reserveExtra(std::max<std::size_t>(outBytes.capacity, 256U))) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        continue;
      }
      if (st == LXB_STATUS_ERROR) return OFSN_ERR_INVALID_ARG;
      if (st == LXB_STATUS_OK) break;
      return OFSN_ERR_INTERNAL;
    }
    return OFSN_OK;
  }

  ofsn_status_t processChunk(
      const std::uint8_t* const chunk,
      const std::size_t chunkLen,
      OwnedBuf<std::uint8_t>& outBytes) noexcept {
    OwnedBuf<lxb_codepoint_t> cps;
    std::size_t pos = 0U;

    // 先按 WHATWG UTF-8 最大合法前缀规则续拼上块残留多字节前缀；
    // 遇到非法续字节（含合法 ASCII 或新多字节起始字节）时绝不吞并后续字节，仅把失效前缀替换为 U+FFFD。
    if (utf8PendingLen > 0U && chunkLen > 0U) {
      const std::size_t needWidth = expectedUtf8Width(utf8Pending[0]);
      if (needWidth == 0U || needWidth <= utf8PendingLen) {
        if (fatal) return OFSN_ERR_INVALID_ARG;
        utf8PendingLen = 0U;
        if (!cps.push(0xFFFDU)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      } else {
        bool broken = false;
        while (utf8PendingLen < needWidth && pos < chunkLen) {
          const std::uint8_t nextByte = chunk[pos];
          if (!isValidUtf8ContinuationAt(utf8Pending[0], utf8PendingLen, nextByte)) {
            if (fatal) return OFSN_ERR_INVALID_ARG;
            utf8PendingLen = 0U;
            if (!cps.push(0xFFFDU)) return OFSN_ERR_RESOURCE_EXHAUSTED;
            broken = true;
            break;
          }
          utf8Pending[utf8PendingLen++] = nextByte;
          ++pos;
        }
        if (!broken && utf8PendingLen == needWidth) {
          std::uint32_t cp = 0U;
          if (!decodeCompleteUtf8(utf8Pending, needWidth, &cp)) {
            if (fatal) return OFSN_ERR_INVALID_ARG;
            cp = 0xFFFDU;
          }
          utf8PendingLen = 0U;
          if (!cps.push(static_cast<lxb_codepoint_t>(cp))) return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
    }

    while (pos < chunkLen) {
      const std::size_t w = expectedUtf8Width(chunk[pos]);
      if (w == 0U) {
        if (fatal) return OFSN_ERR_INVALID_ARG;
        ++pos;
        if (!cps.push(0xFFFDU)) return OFSN_ERR_RESOURCE_EXHAUSTED;
        continue;
      }
      if (w == 1U) {
        if (!cps.push(static_cast<lxb_codepoint_t>(chunk[pos++]))) return OFSN_ERR_RESOURCE_EXHAUSTED;
        continue;
      }
      const std::size_t avail = std::min<std::size_t>(w, chunkLen - pos);
      std::size_t validLen = 1U;
      while (validLen < avail && isValidUtf8ContinuationAt(chunk[pos], validLen, chunk[pos + validLen])) {
        ++validLen;
      }
      if (validLen < avail) {
        // 发现非法续字节：仅消费失效最大前缀，保留 chunk[pos + validLen] 供下轮正常解码。
        if (fatal) return OFSN_ERR_INVALID_ARG;
        pos += validLen;
        if (!cps.push(0xFFFDU)) return OFSN_ERR_RESOURCE_EXHAUSTED;
        continue;
      }
      if (pos + w > chunkLen) {
        // 全部已到字节均为合法前缀，暂存跨块截断的多字节 UTF-8 尾部等待下一块补齐。
        const std::size_t rem = chunkLen - pos;
        std::memcpy(utf8Pending, chunk + pos, rem);
        utf8PendingLen = static_cast<std::uint8_t>(rem);
        pos = chunkLen;
        break;
      }
      std::uint32_t cp = 0U;
      if (!decodeCompleteUtf8(chunk + pos, w, &cp)) {
        if (fatal) return OFSN_ERR_INVALID_ARG;
        ++pos;
        if (!cps.push(0xFFFDU)) return OFSN_ERR_RESOURCE_EXHAUSTED;
        continue;
      }
      pos += w;
      if (!cps.push(static_cast<lxb_codepoint_t>(cp))) return OFSN_ERR_RESOURCE_EXHAUSTED;
    }

    return encodeCodePoints(cps.data, cps.size, outBytes);
  }

  ofsn_status_t flush(OwnedBuf<std::uint8_t>& outBytes) noexcept {
    if (utf8PendingLen > 0U) {
      if (fatal) return OFSN_ERR_INVALID_ARG;
      utf8PendingLen = 0U;
      const lxb_codepoint_t repl = 0xFFFDU;
      const ofsn_status_t st = encodeCodePoints(&repl, 1U, outBytes);
      if (st != OFSN_OK) return st;
    }
    if (encData->encoding == LXB_ENCODING_ISO_2022_JP) {
      if (!outBytes.reserveExtra(32U)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      lxb_encoding_encode_buf_set(
          &encode,
          reinterpret_cast<lxb_char_t*>(outBytes.data + outBytes.size),
          outBytes.capacity - outBytes.size);
      if (lxb_encoding_encode_finish(&encode) != LXB_STATUS_OK) return OFSN_ERR_INTERNAL;
      outBytes.size += lxb_encoding_encode_buf_used(&encode);
      encode.state = LXB_ENCODING_ENCODE_2022_JP_ASCII;
    }
    return OFSN_OK;
  }
};

struct TextEncoderInstance final {
  std::mutex mutex;
  EncoderSnapshot state;
  std::uint64_t maxBufferedBytes = kDefaultEncoderBufferedBytes;
  std::uint64_t cancelId = 0ULL;
  ofsl::runtime::ExternalCancelIdQueryFn externalCancelQuery = nullptr;
  bool aborted = false;
};

class TextEncoderRegistry final {
public:
  using EntryPtr = std::shared_ptr<TextEncoderInstance>;

  TextEncoderRegistry() noexcept
      : table_(kMaxEncoderHandles,
               ofsl::runtime::l0::GenerationalHandleTable<EntryPtr, 14U>::maxPlatformPointerGeneration()) {
    registerTextEncoderCleanupHook(&textEncoderCleanupAll);
  }

  ~TextEncoderRegistry() noexcept { cleanupAll(); }

  ofsn_status_t insert(
      EntryPtr inst,
      ofsn_memory_text_encoder_stream_t** const outHandle) noexcept {
    std::lock_guard<std::mutex> lock(mutex_);
    if (activeCount_ >= kMaxEncoderHandles) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const std::uint64_t id = table_.allocate(std::move(inst));
    if (id == 0ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
    activeIds_[activeCount_++] = id;
    *outHandle = reinterpret_cast<ofsn_memory_text_encoder_stream_t*>(static_cast<std::uintptr_t>(id));
    return OFSN_OK;
  }

  // 全局表锁仅短暂用于查表并拷贝 shared_ptr，编解码运算完全在每实例独立 mutex 下并发执行。
  EntryPtr lookup(ofsn_memory_text_encoder_stream_t* const handle) noexcept {
    if (handle == nullptr) return {};
    const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
    std::lock_guard<std::mutex> lock(mutex_);
    EntryPtr* const slot = table_.borrow(id);
    return slot != nullptr ? *slot : EntryPtr{};
  }

  ofsn_status_t remove(ofsn_memory_text_encoder_stream_t* const handle) noexcept {
    if (handle == nullptr) return OFSN_OK;
    EntryPtr removed;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
      if (!table_.release(id, &removed)) return OFSN_OK;
      for (std::size_t i = 0U; i < activeCount_; ++i) {
        if (activeIds_[i] == id) {
          activeIds_[i] = activeIds_[activeCount_ - 1U];
          --activeCount_;
          break;
        }
      }
    }
    return OFSN_OK;
  }

  void cleanupAll() noexcept {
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
  }

private:
  std::mutex mutex_{};
  ofsl::runtime::l0::GenerationalHandleTable<EntryPtr, 14U> table_;
  std::uint64_t activeIds_[kMaxEncoderHandles]{};
  std::size_t activeCount_ = 0U;
};

TextEncoderRegistry& encoderRegistry() noexcept {
  static TextEncoderRegistry instance;
  return instance;
}

}  // namespace

void textEncoderCleanupAll() noexcept {
  encoderRegistry().cleanupAll();
}

std::int32_t encoderStreamCreate(
    const char* const label,
    const std::uint64_t label_len,
    const std::int32_t fatal,
    const std::uint64_t max_buffered_bytes,
    const std::uint8_t* const cancel_id,
    const std::uint64_t cancel_id_len,
    ofsn_memory_text_encoder_stream** const out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  if ((label == nullptr && label_len != 0ULL) || (cancel_id == nullptr && cancel_id_len != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  const std::uint64_t effBuffered =
      (max_buffered_bytes == 0ULL) ? kDefaultEncoderBufferedBytes : max_buffered_bytes;
  if (effBuffered > kHardMaxEncoderBufferedBytes) return OFSN_ERR_INVALID_ARG;

  std::uint64_t parsedCancel = 0ULL;
  if (!parseOptionalCancelIdJson(cancel_id, cancel_id_len, &parsedCancel)) return OFSN_ERR_INVALID_ARG;
  const auto extQuery = (parsedCancel != 0ULL && parsedCancel != ofsl::runtime::kCancelIdTriggeredSentinel)
      ? ofsl::runtime::resolveExternalCancelIdQueryFn()
      : nullptr;
  if (ofsl::runtime::isCancelIdTriggered(parsedCancel, extQuery)) return OFSN_ERR_NOT_INITIALIZED;

  const lxb_encoding_data_t* encData = nullptr;
  const ofsn_status_t encSt = resolveEncoderEncoding(label, label_len, &encData);
  if (encSt != OFSN_OK) return encSt;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    auto* const raw = new (std::nothrow) TextEncoderInstance();
    if (raw == nullptr) { status = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    std::shared_ptr<TextEncoderInstance> inst(raw);
    inst->state.reset(encData, fatal != 0);
    inst->maxBufferedBytes = effBuffered;
    inst->cancelId = parsedCancel;
    inst->externalCancelQuery = extQuery;
    status = encoderRegistry().insert(std::move(inst), out_handle);
  });
  return exSt == OFSN_OK ? status : exSt;
}

std::int32_t encoderStreamEncodeChunk(
    ofsn_memory_text_encoder_stream* const encoder,
    const char* const text_chunk,
    const std::uint64_t text_chunk_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (encoder == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if ((text_chunk == nullptr && text_chunk_len != 0ULL) || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (text_chunk_len > kHardMaxEncoderChunkBytes) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto inst = encoderRegistry().lookup(encoder);
    if (!inst) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    std::lock_guard<std::mutex> instLock(inst->mutex);
    if (inst->aborted || ofsl::runtime::isCancelIdTriggered(inst->cancelId, inst->externalCancelQuery)) {
      inst->aborted = true;
      status = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    if (text_chunk_len > inst->maxBufferedBytes) {
      status = OFSN_ERR_BUSY;
      return;
    }
    EncoderSnapshot snapshot = inst->state;
    OwnedBuf<std::uint8_t> encoded;
    status = snapshot.processChunk(
        reinterpret_cast<const std::uint8_t*>(text_chunk),
        static_cast<std::size_t>(text_chunk_len),
        encoded);
    if (status != OFSN_OK) return;

    const auto required = static_cast<std::uint64_t>(encoded.size);
    *out_len = required;
    if (out_buf == nullptr && out_cap == 0ULL) { status = OFSN_OK; return; }
    if (out_buf == nullptr) { status = OFSN_ERR_NULL_PTR; return; }
    if (out_cap < required) { status = OFSN_ERR_BUFFER_TOO_SMALL; return; }
    if (required > 0ULL && encoded.data != nullptr) {
      std::memcpy(out_buf, encoded.data, static_cast<std::size_t>(required));
    }
    inst->state = snapshot;
    status = OFSN_OK;
  });
  return exSt == OFSN_OK ? status : exSt;
}

std::int32_t encoderStreamFlush(
    ofsn_memory_text_encoder_stream* const encoder,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0ULL;
  if (encoder == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (out_buf == nullptr && out_cap != 0ULL) return OFSN_ERR_NULL_PTR;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    const auto inst = encoderRegistry().lookup(encoder);
    if (!inst) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    std::lock_guard<std::mutex> instLock(inst->mutex);
    if (inst->aborted || ofsl::runtime::isCancelIdTriggered(inst->cancelId, inst->externalCancelQuery)) {
      inst->aborted = true;
      status = OFSN_ERR_NOT_INITIALIZED;
      return;
    }
    EncoderSnapshot snapshot = inst->state;
    OwnedBuf<std::uint8_t> encoded;
    status = snapshot.flush(encoded);
    if (status != OFSN_OK) return;

    const auto required = static_cast<std::uint64_t>(encoded.size);
    *out_len = required;
    if (out_buf == nullptr && out_cap == 0ULL) { status = OFSN_OK; return; }
    if (out_buf == nullptr) { status = OFSN_ERR_NULL_PTR; return; }
    if (out_cap < required) { status = OFSN_ERR_BUFFER_TOO_SMALL; return; }
    if (required > 0ULL && encoded.data != nullptr) {
      std::memcpy(out_buf, encoded.data, static_cast<std::size_t>(required));
    }
    inst->state = snapshot;
    status = OFSN_OK;
  });
  return exSt == OFSN_OK ? status : exSt;
}

std::int32_t encoderStreamDestroy(ofsn_memory_text_encoder_stream* const encoder) noexcept {
  return encoderRegistry().remove(encoder);
}

}  // namespace ofsl::text_codec

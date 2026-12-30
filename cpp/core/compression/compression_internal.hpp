// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1c-unified-stream-rollout
// compression 模块内部共享纯字节缓冲、校验与 RFC-0054 可选取消令牌解析辅助。
#ifndef OPENFSN_OFSL_CPP_CORE_COMPRESSION_COMPRESSION_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_COMPRESSION_COMPRESSION_INTERNAL_HPP_

#include "compression_core.h"
#include "ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <zlib.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>
#include <utility>

namespace ofsl::compression::detail {

inline constexpr std::size_t kChunkBytes = 16384U;
inline constexpr int kGzipWindowBits = MAX_WBITS + 16;
inline constexpr int kRawDeflateWindowBits = -MAX_WBITS;
inline constexpr int kZlibWindowBits = MAX_WBITS;
inline constexpr int kCanonicalGzipOsCode = 3;
inline constexpr std::uint64_t kDefaultStreamBufferedBytes = 4ULL * 1024ULL * 1024ULL;
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
inline constexpr std::uint64_t kHardMaxStreamBufferedBytes = 16ULL * 1024ULL * 1024ULL;
inline constexpr std::uint64_t kHardMaxStreamChunkBytes = 16ULL * 1024ULL * 1024ULL;
#else
inline constexpr std::uint64_t kHardMaxStreamBufferedBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
inline constexpr std::uint64_t kHardMaxStreamChunkBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#endif

// 无 STL 异常路径的纯字节缓冲区：支持流式前置读取偏移与按需压缩整理。
struct ByteBuffer final {
  std::unique_ptr<std::uint8_t[]> data;
  std::size_t size = 0U;
  std::size_t capacity = 0U;
  std::size_t readOffset = 0U;

  [[nodiscard]] std::size_t unreadSize() const noexcept {
    return size - readOffset;
  }

  [[nodiscard]] const std::uint8_t* unreadData() const noexcept {
    return data.get() + readOffset;
  }

  void clear() noexcept {
    size = 0U;
    readOffset = 0U;
  }

  void consume(const std::size_t count) noexcept {
    readOffset += count;
    if (readOffset >= size) {
      readOffset = 0U;
      size = 0U;
      return;
    }
    if (readOffset >= kChunkBytes && readOffset * 2U >= capacity) {
      const std::size_t remaining = size - readOffset;
      std::memmove(data.get(), data.get() + readOffset, remaining);
      size = remaining;
      readOffset = 0U;
    }
  }

  [[nodiscard]] bool reserve(const std::size_t target) noexcept {
    if (readOffset > 0U) {
      const std::size_t remaining = size - readOffset;
      if (remaining > 0U) {
        std::memmove(data.get(), data.get() + readOffset, remaining);
      }
      size = remaining;
      readOffset = 0U;
    }
    if (target <= capacity) {
      return true;
    }
    std::unique_ptr<std::uint8_t[]> next(new (std::nothrow) std::uint8_t[target]);
    if (!next) {
      return false;
    }
    if (size > 0U && data) {
      std::memcpy(next.get(), data.get(), size);
    }
    data = std::move(next);
    capacity = target;
    return true;
  }

  [[nodiscard]] bool append(const std::uint8_t* const src, const std::size_t len) noexcept {
    if (len == 0U) {
      return true;
    }
    const std::size_t remaining = unreadSize();
    if (len > (std::numeric_limits<std::size_t>::max)() - remaining) {
      return false;
    }
    if (readOffset > 0U && len > capacity - size) {
      if (remaining > 0U) {
        std::memmove(data.get(), data.get() + readOffset, remaining);
      }
      size = remaining;
      readOffset = 0U;
    }
    const std::size_t needed = size + len;
    if (needed > capacity) {
      std::size_t grown = capacity == 0U ? kChunkBytes : capacity;
      while (grown < needed) {
        if (grown > (std::numeric_limits<std::size_t>::max)() / 2U) {
          grown = needed;
          break;
        }
        grown *= 2U;
      }
      if (!reserve(grown)) {
        return false;
      }
    }
    std::memcpy(data.get() + size, src, len);
    size += len;
    return true;
  }
};

[[nodiscard]] inline bool isValidLevel(const std::int32_t level) noexcept {
  return level == Z_DEFAULT_COMPRESSION
      || (level >= Z_NO_COMPRESSION && level <= Z_BEST_COMPRESSION);
}

[[nodiscard]] inline bool isValidDecompressionRatio(const std::uint64_t maxRatio) noexcept {
  return maxRatio >= 1ULL && maxRatio <= OFSN_LIMIT_COMPRESS_MAX_RATIO_HARD_MAX;
}

[[nodiscard]] inline bool exceedsDecompressionRatio(
    const std::uint64_t totalOutputBytes,
    const std::uint64_t totalInputBytes,
    const std::uint64_t maxRatio) noexcept {
  if (totalOutputBytes <= OFSN_LIMIT_COMPRESS_MAX_RATIO_RATIO_THRESHOLD_BYTES) {
    return false;
  }
  std::uint64_t allowedMaxOutput = 0ULL;
  if (!ofsl::runtime::l0::checked_mul_u64(totalInputBytes, maxRatio, &allowedMaxOutput)) {
    return false;
  }
  return totalOutputBytes > allowedMaxOutput;
}

[[nodiscard]] inline bool isValidMode(const ofsn_compression_zlib_mode_t mode) noexcept {
  return mode == OFSN_COMPRESSION_ZLIB_MODE_GZIP_COMPRESS
      || mode == OFSN_COMPRESSION_ZLIB_MODE_GZIP_DECOMPRESS
      || mode == OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_COMPRESS
      || mode == OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_DECOMPRESS
      || mode == OFSN_COMPRESSION_ZLIB_MODE_ZLIB_COMPRESS
      || mode == OFSN_COMPRESSION_ZLIB_MODE_ZLIB_DECOMPRESS;
}

[[nodiscard]] inline ofsn_status_t copyOutputTwoPhase(
    const std::uint8_t* const src,
    const std::size_t srcLen,
    std::uint8_t* const outBuf,
    const std::uint64_t outCap,
    std::uint64_t* const outLen) noexcept {
  const auto required = static_cast<std::uint64_t>(srcLen);
  *outLen = required;
  if (outBuf == nullptr && outCap == 0U) {
    return OFSN_OK;
  }
  if (outBuf == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (outCap < required) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (required > 0U) {
    std::memcpy(outBuf, src, static_cast<std::size_t>(required));
  }
  return OFSN_OK;
}

[[nodiscard]] inline bool parseOptionalCancelIdJson(
    const std::uint8_t* const bytes,
    const std::uint64_t len,
    std::uint64_t* const outVal) noexcept {
  *outVal = 0ULL;
  if (len == 0ULL) return true;
  if (bytes == nullptr || len > 32ULL) return false;
  std::size_t start = 0U;
  std::size_t end = static_cast<std::size_t>(len);
  while (start < end && (bytes[start] == ' ' || bytes[start] == '\t' || bytes[start] == '\r' || bytes[start] == '\n')) {
    ++start;
  }
  while (end > start && (bytes[end - 1U] == ' ' || bytes[end - 1U] == '\t' || bytes[end - 1U] == '\r' || bytes[end - 1U] == '\n')) {
    --end;
  }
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

}  // namespace ofsl::compression::detail

#endif  // OPENFSN_OFSL_CPP_CORE_COMPRESSION_COMPRESSION_INTERNAL_HPP_

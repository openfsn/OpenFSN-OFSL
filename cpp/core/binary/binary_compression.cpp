// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// 封装仓内 vendored third_party/zlib 1.3.1，提供 Native/WASM 双轨确定性 gzip/deflate 压缩与防 zip-bomb 解压。

#include "binary_core.h"

#include "ofsn_status.h"

#include <zlib.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>

namespace ofsl::binary {
namespace {

constexpr std::uint64_t kMaxCompressionBytes = 16ULL * 1024ULL * 1024ULL;
constexpr std::size_t kChunkBytes = 16384U;
constexpr int kGzipWindowBits = MAX_WBITS + 16;
constexpr int kZlibWindowBits = MAX_WBITS;
constexpr int kCanonicalGzipOsCode = 3;

// 零异常堆缓冲区：避免 STL 异常路径膨胀，同时保证 Emscripten 64 KB 栈安全。
struct HeapBytes final {
  std::unique_ptr<std::uint8_t[]> data;
  std::size_t size = 0U;
  std::size_t capacity = 0U;

  [[nodiscard]] bool reserve(std::size_t target) noexcept {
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

  [[nodiscard]] bool append(const std::uint8_t* src, std::size_t len) noexcept {
    if (len == 0U) {
      return true;
    }
    if (len > std::numeric_limits<std::size_t>::max() - size) {
      return false;
    }
    const std::size_t needed = size + len;
    if (needed > capacity) {
      std::size_t grown = capacity == 0U ? kChunkBytes : capacity;
      while (grown < needed) {
        if (grown > std::numeric_limits<std::size_t>::max() / 2U) {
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
    size = needed;
    return true;
  }
};

struct DeflateStreamGuard final {
  z_stream stream{};
  bool active = false;

  DeflateStreamGuard() = default;
  DeflateStreamGuard(const DeflateStreamGuard&) = delete;
  DeflateStreamGuard& operator=(const DeflateStreamGuard&) = delete;

  ~DeflateStreamGuard() noexcept {
    if (active) {
      deflateEnd(&stream);
      active = false;
    }
  }
};

struct InflateStreamGuard final {
  z_stream stream{};
  bool active = false;

  InflateStreamGuard() = default;
  InflateStreamGuard(const InflateStreamGuard&) = delete;
  InflateStreamGuard& operator=(const InflateStreamGuard&) = delete;

  ~InflateStreamGuard() noexcept {
    if (active) {
      inflateEnd(&stream);
      active = false;
    }
  }
};

[[nodiscard]] std::int32_t validateOutputContract(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (requiredLength == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (input == nullptr && inputLength != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (output == nullptr && capacity != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (inputLength > kMaxCompressionBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

[[nodiscard]] std::int32_t copyOutputTwoPhase(
    const HeapBytes& buffer,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto required = static_cast<std::uint64_t>(buffer.size);
  *requiredLength = required;
  if (output == nullptr && capacity == 0U) {
    return OFSN_OK;
  }
  if (capacity < required) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  if (required > 0U) {
    std::memcpy(output, buffer.data.get(), static_cast<std::size_t>(required));
  }
  return OFSN_OK;
}

[[nodiscard]] std::int32_t compressWithZlib(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    int windowBits,
    bool deterministicGzipHeader,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateOutputContract(
      context, input, inputLength, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) {
    return contractStatus;
  }
  if (level != Z_DEFAULT_COMPRESSION && (level < Z_NO_COMPRESSION || level > Z_BEST_COMPRESSION)) {
    return OFSN_ERR_INVALID_ARG;
  }

  DeflateStreamGuard guard;
  const int initCode = deflateInit2(
      &guard.stream,
      static_cast<int>(level),
      Z_DEFLATED,
      windowBits,
      8,
      Z_DEFAULT_STRATEGY);
  if (initCode != Z_OK) {
    return initCode == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  gz_header gzipHeader{};
  if (deterministicGzipHeader) {
    // 固定 OS 字段与零时间戳，保证 Windows/Linux/WASM 双轨产出逐字节一致。
    gzipHeader.os = kCanonicalGzipOsCode;
    if (deflateSetHeader(&guard.stream, &gzipHeader) != Z_OK) {
      return OFSN_ERR_INTERNAL;
    }
  }

  const uLong bound = deflateBound(&guard.stream, static_cast<uLong>(inputLength));
  const std::size_t initialReserve = static_cast<std::size_t>(
      std::min<std::uint64_t>(bound, kMaxCompressionBytes + 64ULL * 1024ULL));
  HeapBytes encoded;
  if (initialReserve > 0U && !encoded.reserve(initialReserve)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t remaining = inputLength;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>(std::numeric_limits<uInt>::max());

  while (true) {
    if (guard.stream.avail_in == 0U && remaining > 0U) {
      const auto step = static_cast<uInt>(std::min<std::uint64_t>(remaining, maxChunkIn));
      guard.stream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(cursor));
      guard.stream.avail_in = step;
      cursor += step;
      remaining -= step;
    }
    const int flushMode = remaining == 0U ? Z_FINISH : Z_NO_FLUSH;
    guard.stream.next_out = reinterpret_cast<Bytef*>(chunk.get());
    guard.stream.avail_out = static_cast<uInt>(kChunkBytes);

    const int rc = deflate(&guard.stream, flushMode);
    if (rc != Z_OK && rc != Z_STREAM_END && rc != Z_BUF_ERROR) {
      return rc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
    }

    const std::size_t produced = kChunkBytes - static_cast<std::size_t>(guard.stream.avail_out);
    if (produced > 0U && !encoded.append(chunk.get(), produced)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc == Z_STREAM_END) {
      break;
    }
    if (rc == Z_BUF_ERROR && produced == 0U) {
      return OFSN_ERR_INTERNAL;
    }
  }

  return copyOutputTwoPhase(encoded, output, capacity, requiredLength);
}

[[nodiscard]] std::int32_t decompressWithZlib(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    int windowBits,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateOutputContract(
      context, input, inputLength, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) {
    return contractStatus;
  }
  if (inputLength == 0U || maxOutputBytes == 0U || maxOutputBytes > kMaxCompressionBytes) {
    return OFSN_ERR_INVALID_ARG;
  }

  InflateStreamGuard guard;
  const int initCode = inflateInit2(&guard.stream, windowBits);
  if (initCode != Z_OK) {
    return initCode == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  HeapBytes decoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t remaining = inputLength;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>(std::numeric_limits<uInt>::max());

  while (true) {
    if (guard.stream.avail_in == 0U && remaining > 0U) {
      const auto step = static_cast<uInt>(std::min<std::uint64_t>(remaining, maxChunkIn));
      guard.stream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(cursor));
      guard.stream.avail_in = step;
      cursor += step;
      remaining -= step;
    }

    guard.stream.next_out = reinterpret_cast<Bytef*>(chunk.get());
    guard.stream.avail_out = static_cast<uInt>(kChunkBytes);

    const int rc = inflate(&guard.stream, Z_NO_FLUSH);
    const std::size_t produced = kChunkBytes - static_cast<std::size_t>(guard.stream.avail_out);
    if (produced > 0U) {
      if (static_cast<std::uint64_t>(decoded.size) > maxOutputBytes
          || static_cast<std::uint64_t>(produced) > maxOutputBytes - static_cast<std::uint64_t>(decoded.size)) {
        // 流式拦截 zip-bomb：累计输出一旦超过上限立即终止，不先膨胀内存。
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (!decoded.append(chunk.get(), produced)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }

    if (rc == Z_STREAM_END) {
      // 严格拒绝流结束后的多余尾随字节，防止压缩流拼接走私。
      if (guard.stream.avail_in != 0U || remaining != 0U) {
        return OFSN_ERR_INVALID_ARG;
      }
      break;
    }
    if (rc == Z_MEM_ERROR) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc == Z_DATA_ERROR || rc == Z_NEED_DICT || rc == Z_STREAM_ERROR) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (rc == Z_BUF_ERROR) {
      if (produced == 0U && guard.stream.avail_in == 0U && remaining == 0U) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (produced == 0U) {
        return OFSN_ERR_INTERNAL;
      }
    } else if (rc != Z_OK) {
      return OFSN_ERR_INTERNAL;
    }
  }

  return copyOutputTwoPhase(decoded, output, capacity, requiredLength);
}

}  // namespace

std::int32_t gzipCompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return compressWithZlib(
      context, input, inputLength, level, kGzipWindowBits, true, output, capacity, requiredLength);
}

std::int32_t gzipDecompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decompressWithZlib(
      context, input, inputLength, maxOutputBytes, kGzipWindowBits, output, capacity, requiredLength);
}

std::int32_t deflateCompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t level,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return compressWithZlib(
      context, input, inputLength, level, kZlibWindowBits, false, output, capacity, requiredLength);
}

std::int32_t deflateDecompress(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t maxOutputBytes,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return decompressWithZlib(
      context, input, inputLength, maxOutputBytes, kZlibWindowBits, output, capacity, requiredLength);
}

}  // namespace ofsl::binary

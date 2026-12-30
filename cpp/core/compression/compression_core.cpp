// @aiep ofsl-compression-plan-0001-v2-12-zlib-module#feature/compression-core-and-vectors
// 封装 Layer 0 vendored ofsl_zlib（zlib 1.3.1），提供 Native/WASM 双轨同源纯内存 gzip/raw-deflate 一次性编解码。

#include "compression_internal.hpp"

namespace ofsl::compression {
namespace {

using detail::ByteBuffer;
using detail::copyOutputTwoPhase;
using detail::exceedsDecompressionRatio;
using detail::isValidDecompressionRatio;
using detail::isValidLevel;
using detail::kCanonicalGzipOsCode;
using detail::kChunkBytes;
using detail::kGzipWindowBits;
using detail::kRawDeflateWindowBits;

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

[[nodiscard]] ofsn_status_t validateOneShotPointers(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    const std::uint8_t* outBuf,
    std::uint64_t outCap,
    const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (input == nullptr && inputLen != 0U) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0U) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t encodeOneShot(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    int windowBits,
    bool useGzipHeader,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto ptrStatus = validateOneShotPointers(input, inputLen, outBuf, outCap, outLen);
  if (ptrStatus != OFSN_OK) return ptrStatus;
  if (!isValidLevel(level)) return OFSN_ERR_INVALID_ARG;
  if (inputLen > kMaxOutputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  DeflateStreamGuard guard;
  const int initCode = deflateInit2(
      &guard.stream, static_cast<int>(level), Z_DEFLATED, windowBits, 8, Z_DEFAULT_STRATEGY);
  if (initCode != Z_OK) {
    return initCode == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  gz_header gzipHeader{};
  if (useGzipHeader) {
    // 固定 OS=3（UNIX）与零时间戳，保障 Windows/Linux/WASM 双轨产出逐字节一致。
    gzipHeader.os = kCanonicalGzipOsCode;
    if (deflateSetHeader(&guard.stream, &gzipHeader) != Z_OK) return OFSN_ERR_INTERNAL;
  }

  const uLong bound = deflateBound(&guard.stream, static_cast<uLong>(inputLen));
  const std::size_t initialReserve = static_cast<std::size_t>(
      std::min<std::uint64_t>(bound, kMaxOutputBytes + 64ULL * 1024ULL));
  ByteBuffer encoded;
  if (initialReserve > 0U && !encoded.reserve(initialReserve)) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::uint64_t remaining = inputLen;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>((std::numeric_limits<uInt>::max)());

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
    if (produced > 0U && !encoded.append(chunk.get(), produced)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (rc == Z_STREAM_END) break;
    if (rc == Z_BUF_ERROR && produced == 0U) return OFSN_ERR_INTERNAL;
  }

  return copyOutputTwoPhase(encoded.data.get(), encoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] ofsn_status_t decodeOneShot(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    int windowBits,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto ptrStatus = validateOneShotPointers(input, inputLen, outBuf, outCap, outLen);
  if (ptrStatus != OFSN_OK) return ptrStatus;
  if (maxOutputBytes > kMaxOutputBytes) return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
  if (maxOutputBytes == 0U || !isValidDecompressionRatio(maxRatio)) return OFSN_ERR_INVALID_ARG;
  if (inputLen == 0U) return OFSN_COMPRESSION_ERR_INVALID_DATA;
  if (inputLen > kMaxOutputBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  InflateStreamGuard guard;
  const int initCode = inflateInit2(&guard.stream, windowBits);
  if (initCode != Z_OK) {
    return initCode == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  ByteBuffer decoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::uint64_t remaining = inputLen;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>((std::numeric_limits<uInt>::max)());

  while (true) {
    if (guard.stream.avail_in == 0U && remaining > 0U) {
      const auto step = static_cast<uInt>(std::min<std::uint64_t>(remaining, maxChunkIn));
      guard.stream.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(cursor));
      guard.stream.avail_in = step;
      cursor += step;
      remaining -= step;
    }

    const std::uint64_t decodedSoFar = static_cast<std::uint64_t>(decoded.size);
    const std::uint64_t allowance = maxOutputBytes - decodedSoFar;
    const auto outStep = static_cast<uInt>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
    guard.stream.next_out = reinterpret_cast<Bytef*>(chunk.get());
    guard.stream.avail_out = outStep;

    const int rc = inflate(&guard.stream, Z_NO_FLUSH);
    const std::size_t produced = static_cast<std::size_t>(outStep) - static_cast<std::size_t>(guard.stream.avail_out);
    if (produced > 0U) {
      if (static_cast<std::uint64_t>(produced) > allowance) {
        return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
      }
      if (!decoded.append(chunk.get(), produced)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (exceedsDecompressionRatio(static_cast<std::uint64_t>(decoded.size), inputLen, maxRatio)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }

    if (rc == Z_STREAM_END) {
      if (guard.stream.avail_in != 0U || remaining != 0U) return OFSN_COMPRESSION_ERR_INVALID_DATA;
      break;
    }
    if (rc == Z_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (rc == Z_DATA_ERROR || rc == Z_NEED_DICT || rc == Z_STREAM_ERROR) return OFSN_COMPRESSION_ERR_INVALID_DATA;
    if (rc == Z_BUF_ERROR) {
      if (produced == 0U && guard.stream.avail_in == 0U && remaining == 0U) return OFSN_COMPRESSION_ERR_INVALID_DATA;
      if (produced == 0U) return OFSN_ERR_INTERNAL;
    } else if (rc != Z_OK) {
      return OFSN_ERR_INTERNAL;
    }
  }

  return copyOutputTwoPhase(decoded.data.get(), decoded.size, outBuf, outCap, outLen);
}

}  // namespace

ofsn_status_t gzipEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = encodeOneShot(input, inputLen, level, kGzipWindowBits, true, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t gzipDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return gzipDecodeWithRatioCore(
      input, inputLen, maxOutputBytes, OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT, outBuf, outCap, outLen);
}

ofsn_status_t gzipDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = decodeOneShot(input, inputLen, maxOutputBytes, maxRatio, kGzipWindowBits, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t deflateEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = encodeOneShot(input, inputLen, level, kRawDeflateWindowBits, false, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t deflateDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return deflateDecodeWithRatioCore(
      input, inputLen, maxOutputBytes, OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT, outBuf, outCap, outLen);
}

ofsn_status_t deflateDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = decodeOneShot(input, inputLen, maxOutputBytes, maxRatio, kRawDeflateWindowBits, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

}  // namespace ofsl::compression

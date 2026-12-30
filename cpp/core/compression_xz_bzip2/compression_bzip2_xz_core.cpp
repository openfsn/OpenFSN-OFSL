// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// 封装 bzip2（BZ_NO_STDIO）与 xz（liblzma 0BSD）核心编解码。

#include "compression_xz_bzip2_common.hpp"

#include "ofsn_exception_status.h"

#include <bzlib.h>
#include <lzma.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <memory>
#include <new>

// bz_internal_error 已唯一收口至 Layer 0 ofsl_bzip2（cpp/runtime/ofsl_bzip2_error_bridge.c），本模块不再重复定义。

namespace ofsl::compression_xz_bzip2 {
namespace {

using detail::ByteBuffer;
using detail::copyOutputTwoPhase;
using detail::exceedsDecompressionRatio;
using detail::isValidDecompressionRatio;
using detail::kChunkBytes;
using detail::validateDecodeBounds;
using detail::validatePointers;

constexpr std::uint64_t kDefaultXzMemLimitBytes = 32ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kMaxXzMemLimitBytes = 64ULL * 1024ULL * 1024ULL;

struct Bzip2CompressGuard final {
  bz_stream stream{};
  bool active = false;
  ~Bzip2CompressGuard() noexcept {
    if (active) BZ2_bzCompressEnd(&stream);
  }
};

struct Bzip2DecompressGuard final {
  bz_stream stream{};
  bool active = false;
  ~Bzip2DecompressGuard() noexcept {
    if (active) BZ2_bzDecompressEnd(&stream);
  }
};

struct LzmaStreamGuard final {
  lzma_stream stream = LZMA_STREAM_INIT;
  ~LzmaStreamGuard() noexcept {
    lzma_end(&stream);
  }
};

[[nodiscard]] ofsn_status_t bzip2EncodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t blockSize100k,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto ptrStatus = validatePointers(input, inputLen, outBuf, outCap, outLen);
  if (ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  if (blockSize100k < 1 || blockSize100k > 9) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (inputLen > kMaxOutputBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  Bzip2CompressGuard guard;
  const int initRc = BZ2_bzCompressInit(&guard.stream, static_cast<int>(blockSize100k), 0, 0);
  if (initRc != BZ_OK) {
    return initRc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  ByteBuffer encoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t remaining = inputLen;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>(std::numeric_limits<unsigned int>::max());

  while (true) {
    if (guard.stream.avail_in == 0U && remaining > 0U) {
      const auto step = static_cast<unsigned int>(std::min<std::uint64_t>(remaining, maxChunkIn));
      guard.stream.next_in = const_cast<char*>(reinterpret_cast<const char*>(cursor));
      guard.stream.avail_in = step;
      cursor += step;
      remaining -= step;
    }
    const int action = (remaining == 0U) ? BZ_FINISH : BZ_RUN;
    guard.stream.next_out = reinterpret_cast<char*>(chunk.get());
    guard.stream.avail_out = static_cast<unsigned int>(kChunkBytes);

    const int rc = BZ2_bzCompress(&guard.stream, action);
    if (rc != BZ_RUN_OK && rc != BZ_FINISH_OK && rc != BZ_STREAM_END && rc != BZ_OK) {
      return rc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
    }
    const std::size_t produced = kChunkBytes - static_cast<std::size_t>(guard.stream.avail_out);
    if (produced > 0U && !encoded.append(chunk.get(), produced)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc == BZ_STREAM_END) {
      break;
    }
  }
  return copyOutputTwoPhase(encoded.data.get(), encoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] ofsn_status_t bzip2DecodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto boundStatus = validateDecodeBounds(input, inputLen, maxOutputBytes, outBuf, outCap, outLen);
  if (boundStatus != OFSN_OK) {
    return boundStatus;
  }
  if (!isValidDecompressionRatio(maxRatio)) {
    return OFSN_ERR_INVALID_ARG;
  }

  Bzip2DecompressGuard guard;
  const int initRc = BZ2_bzDecompressInit(&guard.stream, 0, 0);
  if (initRc != BZ_OK) {
    return initRc == BZ_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  ByteBuffer decoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t remaining = inputLen;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>(std::numeric_limits<unsigned int>::max());

  while (true) {
    if (guard.stream.avail_in == 0U && remaining > 0U) {
      const auto step = static_cast<unsigned int>(std::min<std::uint64_t>(remaining, maxChunkIn));
      guard.stream.next_in = const_cast<char*>(reinterpret_cast<const char*>(cursor));
      guard.stream.avail_in = step;
      cursor += step;
      remaining -= step;
    }

    const std::uint64_t allowance = maxOutputBytes - static_cast<std::uint64_t>(decoded.size);
    const auto outStep = static_cast<unsigned int>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
    guard.stream.next_out = reinterpret_cast<char*>(chunk.get());
    guard.stream.avail_out = outStep;

    const int rc = BZ2_bzDecompress(&guard.stream);
    const std::size_t produced = static_cast<std::size_t>(outStep) - static_cast<std::size_t>(guard.stream.avail_out);
    if (produced > 0U) {
      if (static_cast<std::uint64_t>(produced) > allowance) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
      }
      if (!decoded.append(chunk.get(), produced)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (exceedsDecompressionRatio(static_cast<std::uint64_t>(decoded.size), inputLen, maxRatio)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }

    if (rc == BZ_STREAM_END) {
      if (guard.stream.avail_in != 0U || remaining != 0U) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
      }
      break;
    }
    if (rc == BZ_MEM_ERROR) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc != BZ_OK) {
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
    if (guard.stream.avail_in == 0U && remaining == 0U && produced == 0U) {
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
  }
  return copyOutputTwoPhase(decoded.data.get(), decoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] ofsn_status_t xzEncodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint32_t preset,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto ptrStatus = validatePointers(input, inputLen, outBuf, outCap, outLen);
  if (ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  if ((preset & ~static_cast<std::uint32_t>(LZMA_PRESET_EXTREME)) > 9U) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (inputLen > kMaxOutputBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  LzmaStreamGuard guard;
  const lzma_ret initRc = lzma_easy_encoder(&guard.stream, preset, LZMA_CHECK_CRC64);
  if (initRc != LZMA_OK) {
    if (initRc == LZMA_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (initRc == LZMA_OPTIONS_ERROR) return OFSN_ERR_INVALID_ARG;
    return OFSN_ERR_INTERNAL;
  }

  ByteBuffer encoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t remaining = inputLen;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());

  while (true) {
    if (guard.stream.avail_in == 0U && remaining > 0U) {
      const auto step = static_cast<std::size_t>(std::min<std::uint64_t>(remaining, maxChunkIn));
      guard.stream.next_in = cursor;
      guard.stream.avail_in = step;
      cursor += step;
      remaining -= step;
    }
    const lzma_action action = (remaining == 0U) ? LZMA_FINISH : LZMA_RUN;
    guard.stream.next_out = chunk.get();
    guard.stream.avail_out = kChunkBytes;

    const lzma_ret rc = lzma_code(&guard.stream, action);
    const std::size_t produced = kChunkBytes - guard.stream.avail_out;
    if (produced > 0U && !encoded.append(chunk.get(), produced)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc == LZMA_STREAM_END) {
      break;
    }
    if (rc == LZMA_MEM_ERROR) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc != LZMA_OK && rc != LZMA_BUF_ERROR) {
      return OFSN_ERR_INTERNAL;
    }
    if (rc == LZMA_BUF_ERROR && produced == 0U && remaining == 0U && guard.stream.avail_in == 0U) {
      return OFSN_ERR_INTERNAL;
    }
  }
  return copyOutputTwoPhase(encoded.data.get(), encoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] ofsn_status_t xzDecodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t memLimitBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto boundStatus = validateDecodeBounds(input, inputLen, maxOutputBytes, outBuf, outCap, outLen);
  if (boundStatus != OFSN_OK) {
    return boundStatus;
  }
  if (!isValidDecompressionRatio(maxRatio)) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (memLimitBytes > kMaxXzMemLimitBytes) {
    return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  const std::uint64_t effectiveMemLimit = (memLimitBytes == 0U) ? kDefaultXzMemLimitBytes : memLimitBytes;

  LzmaStreamGuard guard;
  const lzma_ret initRc = lzma_stream_decoder(&guard.stream, effectiveMemLimit, 0U);
  if (initRc != LZMA_OK) {
    if (initRc == LZMA_MEM_ERROR) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (initRc == LZMA_MEMLIMIT_ERROR) return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
    return OFSN_ERR_INTERNAL;
  }

  ByteBuffer decoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t remaining = inputLen;
  const std::uint8_t* cursor = input;
  const auto maxChunkIn = static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());

  while (true) {
    if (guard.stream.avail_in == 0U && remaining > 0U) {
      const auto step = static_cast<std::size_t>(std::min<std::uint64_t>(remaining, maxChunkIn));
      guard.stream.next_in = cursor;
      guard.stream.avail_in = step;
      cursor += step;
      remaining -= step;
    }

    const std::uint64_t allowance = maxOutputBytes - static_cast<std::uint64_t>(decoded.size);
    const auto outStep = static_cast<std::size_t>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
    guard.stream.next_out = chunk.get();
    guard.stream.avail_out = outStep;

    const lzma_action action = (remaining == 0U) ? LZMA_FINISH : LZMA_RUN;
    const lzma_ret rc = lzma_code(&guard.stream, action);
    const std::size_t produced = outStep - guard.stream.avail_out;
    if (produced > 0U) {
      if (static_cast<std::uint64_t>(produced) > allowance) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
      }
      if (!decoded.append(chunk.get(), produced)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (exceedsDecompressionRatio(static_cast<std::uint64_t>(decoded.size), inputLen, maxRatio)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }

    if (rc == LZMA_STREAM_END) {
      if (guard.stream.avail_in != 0U || remaining != 0U) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
      }
      break;
    }
    if (rc == LZMA_MEMLIMIT_ERROR) {
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
    }
    if (rc == LZMA_MEM_ERROR) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc == LZMA_FORMAT_ERROR || rc == LZMA_DATA_ERROR
        || rc == LZMA_OPTIONS_ERROR || rc == LZMA_UNSUPPORTED_CHECK) {
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
    if (rc == LZMA_BUF_ERROR) {
      if (produced == 0U && guard.stream.avail_in == 0U && remaining == 0U) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
      }
      if (produced == 0U) {
        return OFSN_ERR_INTERNAL;
      }
    } else if (rc != LZMA_OK) {
      return OFSN_ERR_INTERNAL;
    } else if (guard.stream.avail_in == 0U && remaining == 0U && guard.stream.avail_out > 0U) {
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
  }
  return copyOutputTwoPhase(decoded.data.get(), decoded.size, outBuf, outCap, outLen);
}


}  // namespace

ofsn_status_t bzip2EncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t blockSize100k,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = bzip2EncodeImpl(input, inputLen, blockSize100k, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t bzip2DecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return bzip2DecodeWithRatioCore(
      input, inputLen, maxOutputBytes, OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT, outBuf, outCap, outLen);
}

ofsn_status_t bzip2DecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = bzip2DecodeImpl(input, inputLen, maxOutputBytes, maxRatio, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t xzEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint32_t preset,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = xzEncodeImpl(input, inputLen, preset, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t xzDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t memLimitBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return xzDecodeWithRatioCore(
      input, inputLen, maxOutputBytes, memLimitBytes,
      OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT, outBuf, outCap, outLen);
}

ofsn_status_t xzDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t memLimitBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = xzDecodeImpl(
        input, inputLen, maxOutputBytes, memLimitBytes, maxRatio, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}


}  // namespace ofsl::compression_xz_bzip2

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// 封装 Brotli（MIT）与 Zstandard（BSD-3-Clause）核心编解码。

#include "compression_xz_bzip2_common.hpp"

#include "../ofstd/ofstd_canonical_json.h"
#include "ofsn_exception_status.h"

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <zstd.h>
#include <zstd_errors.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <new>
#include <optional>
#include <vector>

namespace ofsl::compression_xz_bzip2 {

ofsn_status_t generatedCanonicalDecodeZstdEncodeDictionary(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::optional<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeZstdDecodeDictionary(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::optional<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace {

using detail::ByteBuffer;
using detail::copyOutputTwoPhase;
using detail::exceedsDecompressionRatio;
using detail::isValidDecompressionRatio;
using detail::kChunkBytes;
using detail::validateDecodeBounds;
using detail::validatePointers;

constexpr std::size_t kMaxZstdDictBytes = 1024U * 1024U;
constexpr int kZstdWindowLogMaxMin = 10;
constexpr int kZstdWindowLogMaxDefault = static_cast<int>(OFSN_LIMIT_ZSTD_WINDOW_LOG_MAX_DEFAULT);
constexpr int kZstdWindowLogMaxHardMax = static_cast<int>(OFSN_LIMIT_ZSTD_WINDOW_LOG_MAX_HARD_MAX);

struct BrotliEncoderGuard final {
  BrotliEncoderState* state = nullptr;
  ~BrotliEncoderGuard() noexcept {
    if (state != nullptr) BrotliEncoderDestroyInstance(state);
  }
};

struct BrotliDecoderGuard final {
  BrotliDecoderState* state = nullptr;
  ~BrotliDecoderGuard() noexcept {
    if (state != nullptr) BrotliDecoderDestroyInstance(state);
  }
};

struct ZstdCCtxGuard final {
  ZSTD_CCtx* ctx = nullptr;
  ~ZstdCCtxGuard() noexcept {
    if (ctx != nullptr) ZSTD_freeCCtx(ctx);
  }
};

struct ZstdDCtxGuard final {
  ZSTD_DCtx* ctx = nullptr;
  ~ZstdDCtxGuard() noexcept {
    if (ctx != nullptr) ZSTD_freeDCtx(ctx);
  }
};

[[nodiscard]] ofsn_status_t decodeOptionalDict(
    ofsn_status_t (*decoder)(
        const std::uint8_t*,
        std::uint64_t,
        std::optional<std::vector<std::uint8_t>>*,
        const ofsl::ofstd::JsonBudget&) noexcept,
    const std::uint8_t* jsonBytes,
    std::uint64_t jsonLen,
    std::size_t maxRawBytes,
    std::uint64_t jsonBudgetBytes,
    std::optional<std::vector<std::uint8_t>>* outDict) noexcept {
  if (jsonBytes == nullptr && jsonLen != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  const ofsl::ofstd::JsonBudget budget{jsonBudgetBytes, jsonBudgetBytes, 4U, 16ULL};
  const auto status = decoder(jsonBytes, jsonLen, outDict, budget);
  if (status != OFSN_OK) {
    return status;
  }
  if (outDict->has_value() && (*outDict)->size() > maxRawBytes) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}


[[nodiscard]] ofsn_status_t brotliEncodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t quality,
    std::int32_t lgwin,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto ptrStatus = validatePointers(input, inputLen, outBuf, outCap, outLen);
  if (ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  if (quality < BROTLI_MIN_QUALITY || quality > BROTLI_MAX_QUALITY
      || lgwin < BROTLI_MIN_WINDOW_BITS || lgwin > BROTLI_MAX_WINDOW_BITS) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (inputLen > kMaxOutputBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  BrotliEncoderGuard guard;
  guard.state = BrotliEncoderCreateInstance(nullptr, nullptr, nullptr);
  if (guard.state == nullptr) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (!BrotliEncoderSetParameter(guard.state, BROTLI_PARAM_QUALITY, static_cast<std::uint32_t>(quality))
      || !BrotliEncoderSetParameter(guard.state, BROTLI_PARAM_LGWIN, static_cast<std::uint32_t>(lgwin))
      || !BrotliEncoderSetParameter(guard.state, BROTLI_PARAM_SIZE_HINT, static_cast<std::uint32_t>(inputLen))) {
    return OFSN_ERR_INVALID_ARG;
  }

  ByteBuffer encoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::size_t availIn = static_cast<std::size_t>(inputLen);
  const std::uint8_t* nextIn = input;

  while (true) {
    std::size_t availOut = kChunkBytes;
    std::uint8_t* nextOut = chunk.get();
    const BrotliEncoderOperation op =
        (availIn == 0U) ? BROTLI_OPERATION_FINISH : BROTLI_OPERATION_PROCESS;
    if (!BrotliEncoderCompressStream(guard.state, op, &availIn, &nextIn, &availOut, &nextOut, nullptr)) {
      return OFSN_ERR_INTERNAL;
    }
    const std::size_t produced = kChunkBytes - availOut;
    if (produced > 0U && !encoded.append(chunk.get(), produced)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (BrotliEncoderIsFinished(guard.state)) {
      break;
    }
  }
  return copyOutputTwoPhase(encoded.data.get(), encoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] ofsn_status_t brotliDecodeImpl(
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

  BrotliDecoderGuard guard;
  guard.state = BrotliDecoderCreateInstance(nullptr, nullptr, nullptr);
  if (guard.state == nullptr) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  ByteBuffer decoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::size_t availIn = static_cast<std::size_t>(inputLen);
  const std::uint8_t* nextIn = input;

  while (true) {
    const std::uint64_t allowance = maxOutputBytes - static_cast<std::uint64_t>(decoded.size);
    const auto outStep = static_cast<std::size_t>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
    std::size_t availOut = outStep;
    std::uint8_t* nextOut = chunk.get();

    const BrotliDecoderResult res = BrotliDecoderDecompressStream(
        guard.state, &availIn, &nextIn, &availOut, &nextOut, nullptr);
    const std::size_t produced = outStep - availOut;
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

    if (res == BROTLI_DECODER_RESULT_SUCCESS) {
      if (availIn != 0U) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
      }
      break;
    }
    if (res == BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT) {
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
    if (res == BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT) {
      if (allowance == 0U) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
      }
      continue;
    }
    const BrotliDecoderErrorCode err = BrotliDecoderGetErrorCode(guard.state);
    if (err == BROTLI_DECODER_ERROR_ALLOC_CONTEXT_MODES
        || err == BROTLI_DECODER_ERROR_ALLOC_TREE_GROUPS
        || err == BROTLI_DECODER_ERROR_ALLOC_CONTEXT_MAP
        || err == BROTLI_DECODER_ERROR_ALLOC_RING_BUFFER_1
        || err == BROTLI_DECODER_ERROR_ALLOC_RING_BUFFER_2
        || err == BROTLI_DECODER_ERROR_ALLOC_BLOCK_TYPE_TREES) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
  }
  return copyOutputTwoPhase(decoded.data.get(), decoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] ofsn_status_t zstdEncodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto ptrStatus = validatePointers(input, inputLen, outBuf, outCap, outLen);
  if (ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  if (level < 1 || level > 19) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (inputLen > kMaxOutputBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::optional<std::vector<std::uint8_t>> dictOpt;
  const auto dictStatus = decodeOptionalDict(
      generatedCanonicalDecodeZstdEncodeDictionary,
      dictionary,
      dictionaryLen,
      kMaxZstdDictBytes,
      2ULL * 1024ULL * 1024ULL,
      &dictOpt);
  if (dictStatus != OFSN_OK) {
    return dictStatus;
  }

  ZstdCCtxGuard guard;
  guard.ctx = ZSTD_createCCtx();
  if (guard.ctx == nullptr) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (ZSTD_isError(ZSTD_CCtx_setParameter(guard.ctx, ZSTD_c_compressionLevel, static_cast<int>(level)))) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (dictOpt.has_value() && !dictOpt->empty()) {
    const std::size_t dictRc = ZSTD_CCtx_loadDictionary(guard.ctx, dictOpt->data(), dictOpt->size());
    if (ZSTD_isError(dictRc)) {
      return OFSN_ERR_INVALID_ARG;
    }
  }

  ByteBuffer encoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  ZSTD_inBuffer inBuf{input, static_cast<std::size_t>(inputLen), 0U};
  while (true) {
    ZSTD_outBuffer outSlice{chunk.get(), kChunkBytes, 0U};
    const ZSTD_EndDirective mode = (inBuf.pos < inBuf.size) ? ZSTD_e_continue : ZSTD_e_end;
    const std::size_t rc = ZSTD_compressStream2(guard.ctx, &outSlice, &inBuf, mode);
    if (ZSTD_isError(rc)) {
      return ZSTD_getErrorCode(rc) == ZSTD_error_memory_allocation
          ? OFSN_ERR_RESOURCE_EXHAUSTED
          : OFSN_ERR_INTERNAL;
    }
    if (outSlice.pos > 0U && !encoded.append(chunk.get(), outSlice.pos)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (mode == ZSTD_e_end && rc == 0U) {
      break;
    }
  }
  return copyOutputTwoPhase(encoded.data.get(), encoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] ofsn_status_t zstdDecodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint32_t windowLogMax,
    std::uint64_t maxRatio,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  const auto boundStatus = validateDecodeBounds(input, inputLen, maxOutputBytes, outBuf, outCap, outLen);
  if (boundStatus != OFSN_OK) {
    return boundStatus;
  }
  if (windowLogMax < static_cast<std::uint32_t>(kZstdWindowLogMaxMin)
      || windowLogMax > static_cast<std::uint32_t>(kZstdWindowLogMaxHardMax)
      || !isValidDecompressionRatio(maxRatio)) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::optional<std::vector<std::uint8_t>> dictOpt;
  const auto dictStatus = decodeOptionalDict(
      generatedCanonicalDecodeZstdDecodeDictionary,
      dictionary,
      dictionaryLen,
      kMaxZstdDictBytes,
      2ULL * 1024ULL * 1024ULL,
      &dictOpt);
  if (dictStatus != OFSN_OK) {
    return dictStatus;
  }

  ZstdDCtxGuard guard;
  guard.ctx = ZSTD_createDCtx();
  if (guard.ctx == nullptr) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (ZSTD_isError(ZSTD_DCtx_setParameter(guard.ctx, ZSTD_d_windowLogMax, static_cast<int>(windowLogMax)))) {
    return OFSN_ERR_INTERNAL;
  }
  if (dictOpt.has_value() && !dictOpt->empty()) {
    const std::size_t dictRc = ZSTD_DCtx_loadDictionary(guard.ctx, dictOpt->data(), dictOpt->size());
    if (ZSTD_isError(dictRc)) {
      return OFSN_ERR_INVALID_ARG;
    }
  }

  ByteBuffer decoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  ZSTD_inBuffer inBuf{input, static_cast<std::size_t>(inputLen), 0U};
  while (true) {
    const std::uint64_t allowance = maxOutputBytes - static_cast<std::uint64_t>(decoded.size);
    const auto outStep = static_cast<std::size_t>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
    ZSTD_outBuffer outSlice{chunk.get(), outStep, 0U};

    const std::size_t rc = ZSTD_decompressStream(guard.ctx, &outSlice, &inBuf);
    if (outSlice.pos > 0U) {
      if (static_cast<std::uint64_t>(outSlice.pos) > allowance) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
      }
      if (!decoded.append(chunk.get(), outSlice.pos)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (exceedsDecompressionRatio(static_cast<std::uint64_t>(decoded.size), inputLen, maxRatio)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }
    if (ZSTD_isError(rc)) {
      const ZSTD_ErrorCode err = ZSTD_getErrorCode(rc);
      if (err == ZSTD_error_frameParameter_windowTooLarge || err == ZSTD_error_dstSize_tooSmall) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
      }
      if (err == ZSTD_error_memory_allocation) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
    if (rc == 0U) {
      if (inBuf.pos != inBuf.size) {
        return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
      }
      break;
    }
    if (inBuf.pos == inBuf.size && outSlice.pos == 0U) {
      return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
    }
  }
  return copyOutputTwoPhase(decoded.data.get(), decoded.size, outBuf, outCap, outLen);
}


}  // namespace

ofsn_status_t brotliEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t quality,
    std::int32_t lgwin,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = brotliEncodeImpl(input, inputLen, quality, lgwin, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t brotliDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return brotliDecodeWithRatioCore(
      input, inputLen, maxOutputBytes, OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT, outBuf, outCap, outLen);
}

ofsn_status_t brotliDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = brotliDecodeImpl(input, inputLen, maxOutputBytes, maxRatio, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zstdEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = zstdEncodeImpl(input, inputLen, level, dictionary, dictionaryLen, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zstdDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return zstdDecodeWithOptionsCore(
      input, inputLen, maxOutputBytes,
      static_cast<std::uint32_t>(kZstdWindowLogMaxDefault),
      OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT,
      dictionary, dictionaryLen, outBuf, outCap, outLen);
}

ofsn_status_t zstdDecodeWithOptionsCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint32_t windowLogMax,
    std::uint64_t maxRatio,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = zstdDecodeImpl(
        input, inputLen, maxOutputBytes, windowLogMax, maxRatio,
        dictionary, dictionaryLen, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}


}  // namespace ofsl::compression_xz_bzip2

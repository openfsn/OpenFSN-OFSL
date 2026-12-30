// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-compression-expansion
// 封装 RFC 1950 zlib（含预置词典）核心编解码（bzip2/xz/brotli/zstd 已拆至 cpp/core/compression_xz_bzip2/）。

#include "compression_core.h"

#include "../ofstd/ofstd_canonical_json.h"
#include "ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <zlib.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <memory>
#include <new>
#include <optional>
#include <utility>
#include <vector>

namespace ofsl::compression {

ofsn_status_t generatedCanonicalDecodeZlibEncodeDictionary(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::optional<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

ofsn_status_t generatedCanonicalDecodeZlibDecodeDictionary(
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::optional<std::vector<std::uint8_t>>* output,
    const ofsl::ofstd::JsonBudget& budget) noexcept;

namespace {

constexpr std::size_t kChunkBytes = 16384U;
constexpr std::size_t kMaxZlibDictBytes = 32768U;
constexpr std::uint8_t kEmptyDictSentinel = 0U;

struct ByteBuffer final {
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
    size += len;
    return true;
  }
};

struct ZlibDeflateGuard final {
  z_stream stream{};
  bool active = false;
  ~ZlibDeflateGuard() noexcept {
    if (active) deflateEnd(&stream);
  }
};

struct ZlibInflateGuard final {
  z_stream stream{};
  bool active = false;
  ~ZlibInflateGuard() noexcept {
    if (active) inflateEnd(&stream);
  }
};

[[nodiscard]] ofsn_status_t validatePointers(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    const std::uint8_t* outBuf,
    std::uint64_t outCap,
    const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (input == nullptr && inputLen != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (outBuf == nullptr && outCap != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t validateDecodeBounds(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    const std::uint8_t* outBuf,
    std::uint64_t outCap,
    const std::uint64_t* outLen) noexcept {
  const auto ptrStatus = validatePointers(input, inputLen, outBuf, outCap, outLen);
  if (ptrStatus != OFSN_OK) {
    return ptrStatus;
  }
  if (maxOutputBytes > kMaxOutputBytes) {
    return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  if (maxOutputBytes == 0U) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (inputLen == 0U) {
    return OFSN_COMPRESSION_ERR_INVALID_DATA;
  }
  if (inputLen > kMaxOutputBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

[[nodiscard]] ofsn_status_t copyOutputTwoPhase(
    const std::uint8_t* src,
    std::size_t srcLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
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

[[nodiscard]] bool isValidZlibLevel(std::int32_t level) noexcept {
  return level == Z_DEFAULT_COMPRESSION
      || (level >= Z_NO_COMPRESSION && level <= Z_BEST_COMPRESSION);
}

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

[[nodiscard]] ofsn_status_t zlibEncodeImpl(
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
  if (!isValidZlibLevel(level)) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (inputLen > kMaxOutputBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::optional<std::vector<std::uint8_t>> dictOpt;
  const auto dictStatus = decodeOptionalDict(
      generatedCanonicalDecodeZlibEncodeDictionary,
      dictionary,
      dictionaryLen,
      kMaxZlibDictBytes,
      131072ULL,
      &dictOpt);
  if (dictStatus != OFSN_OK) {
    return dictStatus;
  }

  ZlibDeflateGuard guard;
  const int initRc = deflateInit2(
      &guard.stream, static_cast<int>(level), Z_DEFLATED, MAX_WBITS, 8, Z_DEFAULT_STRATEGY);
  if (initRc != Z_OK) {
    return initRc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  if (dictOpt.has_value()) {
    const std::uint8_t* dictPtr = dictOpt->empty() ? &kEmptyDictSentinel : dictOpt->data();
    const int dictRc = deflateSetDictionary(
        &guard.stream,
        reinterpret_cast<const Bytef*>(dictPtr),
        static_cast<uInt>(dictOpt->size()));
    if (dictRc != Z_OK) {
      return OFSN_ERR_INVALID_ARG;
    }
  }

  ByteBuffer encoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  std::uint64_t remaining = inputLen;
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
  return copyOutputTwoPhase(encoded.data.get(), encoded.size, outBuf, outCap, outLen);
}

[[nodiscard]] bool isValidDecompressionRatio(std::uint64_t maxRatio) noexcept {
  return maxRatio >= 1ULL && maxRatio <= OFSN_LIMIT_COMPRESS_MAX_RATIO_HARD_MAX;
}

[[nodiscard]] bool exceedsDecompressionRatio(
    std::uint64_t totalOutputBytes,
    std::uint64_t totalInputBytes,
    std::uint64_t maxRatio) noexcept {
  if (totalOutputBytes <= OFSN_LIMIT_COMPRESS_MAX_RATIO_RATIO_THRESHOLD_BYTES) {
    return false;
  }
  std::uint64_t allowedMaxOutput = 0ULL;
  if (!ofsl::runtime::l0::checked_mul_u64(totalInputBytes, maxRatio, &allowedMaxOutput)) {
    return false;
  }
  return totalOutputBytes > allowedMaxOutput;
}

[[nodiscard]] ofsn_status_t zlibDecodeImpl(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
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
  if (!isValidDecompressionRatio(maxRatio)) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::optional<std::vector<std::uint8_t>> dictOpt;
  const auto dictStatus = decodeOptionalDict(
      generatedCanonicalDecodeZlibDecodeDictionary,
      dictionary,
      dictionaryLen,
      kMaxZlibDictBytes,
      131072ULL,
      &dictOpt);
  if (dictStatus != OFSN_OK) {
    return dictStatus;
  }

  ZlibInflateGuard guard;
  const int initRc = inflateInit2(&guard.stream, MAX_WBITS);
  if (initRc != Z_OK) {
    return initRc == Z_MEM_ERROR ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_ERR_INTERNAL;
  }
  guard.active = true;

  ByteBuffer decoded;
  std::unique_ptr<std::uint8_t[]> chunk(new (std::nothrow) std::uint8_t[kChunkBytes]);
  if (!chunk) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  bool dictApplied = false;
  std::uint64_t remaining = inputLen;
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

    const std::uint64_t allowance = maxOutputBytes - static_cast<std::uint64_t>(decoded.size);
    const auto outStep = static_cast<uInt>(std::min<std::uint64_t>(kChunkBytes, allowance + 1ULL));
    guard.stream.next_out = reinterpret_cast<Bytef*>(chunk.get());
    guard.stream.avail_out = outStep;

    const int rc = inflate(&guard.stream, Z_NO_FLUSH);
    const std::size_t produced = static_cast<std::size_t>(outStep) - static_cast<std::size_t>(guard.stream.avail_out);
    if (produced > 0U) {
      if (static_cast<std::uint64_t>(produced) > allowance) {
        return OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED;
      }
      if (!decoded.append(chunk.get(), produced)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (exceedsDecompressionRatio(static_cast<std::uint64_t>(decoded.size), inputLen, maxRatio)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
    }

    if (rc == Z_NEED_DICT) {
      if (!dictOpt.has_value() || dictApplied) {
        return OFSN_COMPRESSION_ERR_INVALID_DATA;
      }
      const std::uint8_t* dictPtr = dictOpt->empty() ? &kEmptyDictSentinel : dictOpt->data();
      if (inflateSetDictionary(
              &guard.stream,
              reinterpret_cast<const Bytef*>(dictPtr),
              static_cast<uInt>(dictOpt->size())) != Z_OK) {
        return OFSN_COMPRESSION_ERR_INVALID_DATA;
      }
      dictApplied = true;
      continue;
    }
    if (rc == Z_STREAM_END) {
      if (guard.stream.avail_in != 0U || remaining != 0U) {
        return OFSN_COMPRESSION_ERR_INVALID_DATA;
      }
      break;
    }
    if (rc == Z_MEM_ERROR) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    if (rc == Z_DATA_ERROR || rc == Z_STREAM_ERROR) {
      return OFSN_COMPRESSION_ERR_INVALID_DATA;
    }
    if (rc == Z_BUF_ERROR) {
      if (produced == 0U && guard.stream.avail_in == 0U && remaining == 0U) {
        return OFSN_COMPRESSION_ERR_INVALID_DATA;
      }
      if (produced == 0U) {
        return OFSN_ERR_INTERNAL;
      }
    } else if (rc != Z_OK) {
      return OFSN_ERR_INTERNAL;
    }
  }
  return copyOutputTwoPhase(decoded.data.get(), decoded.size, outBuf, outCap, outLen);
}

}  // namespace

ofsn_status_t zlibEncodeCore(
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
    status = zlibEncodeImpl(input, inputLen, level, dictionary, dictionaryLen, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

ofsn_status_t zlibDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  return zlibDecodeWithRatioCore(
      input, inputLen, maxOutputBytes, OFSN_LIMIT_COMPRESS_MAX_RATIO_DEFAULT,
      dictionary, dictionaryLen, outBuf, outCap, outLen);
}

ofsn_status_t zlibDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept {
  ofsn_status_t status = OFSN_OK;
  const auto exStatus = ofsl::runtime::invokeWithExceptionStatus([&]() {
    status = zlibDecodeImpl(
        input, inputLen, maxOutputBytes, maxRatio, dictionary, dictionaryLen, outBuf, outCap, outLen);
  });
  return exStatus == OFSN_OK ? status : exStatus;
}

}  // namespace ofsl::compression

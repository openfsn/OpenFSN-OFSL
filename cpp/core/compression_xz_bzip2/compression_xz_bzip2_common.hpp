// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// compression_xz_bzip2 内部共享缓冲与入参边界校验辅助。
#ifndef OPENFSN_OFSL_CPP_CORE_COMPRESSION_XZ_BZIP2_COMMON_HPP_
#define OPENFSN_OFSL_CPP_CORE_COMPRESSION_XZ_BZIP2_COMMON_HPP_

#include "compression_xz_bzip2_core.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <new>
#include <utility>

namespace ofsl::compression_xz_bzip2::detail {

inline constexpr std::size_t kChunkBytes = 16384U;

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


[[nodiscard]] inline ofsn_status_t validatePointers(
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

[[nodiscard]] inline ofsn_status_t validateDecodeBounds(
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
    return OFSN_COMPRESSION_XZ_BZIP2_ERR_OUTPUT_LIMIT_EXCEEDED;
  }
  if (maxOutputBytes == 0U) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (inputLen == 0U) {
    return OFSN_COMPRESSION_XZ_BZIP2_ERR_INVALID_DATA;
  }
  if (inputLen > kMaxOutputBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

[[nodiscard]] inline bool isValidDecompressionRatio(std::uint64_t maxRatio) noexcept {
  return maxRatio >= 1ULL && maxRatio <= OFSN_LIMIT_COMPRESS_MAX_RATIO_HARD_MAX;
}

[[nodiscard]] inline bool exceedsDecompressionRatio(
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

[[nodiscard]] inline ofsn_status_t copyOutputTwoPhase(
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


}  // namespace ofsl::compression_xz_bzip2::detail

#endif

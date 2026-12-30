// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// collections 增量核心实现（BitSet）：纯值小端位图，严格受 67,108,864 bits 上限保护，零 STL 容器。

#include "collections_core.h"

#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::collections {
namespace {

constexpr std::uint64_t kMaxBitSetBits = OFSN_LIMIT_BIT_SET_MAX_BITS_HARD_MAX;
constexpr std::uint64_t kMaxBitSetBytes = kMaxBitSetBits / 8ULL;

std::uint32_t popcountByte(std::uint8_t value) noexcept {
  std::uint32_t v = static_cast<std::uint32_t>(value);
  v = v - ((v >> 1U) & 0x55U);
  v = (v & 0x33U) + ((v >> 2U) & 0x33U);
  return ((v + (v >> 4U)) & 0x0FU);
}

}  // namespace

ofsn_status_t bitSetCreateCore(
    std::uint32_t bitCapacity,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (static_cast<std::uint64_t>(bitCapacity) > kMaxBitSetBits) return OFSN_ERR_INVALID_ARG;

  const std::uint64_t byteCount = (static_cast<std::uint64_t>(bitCapacity) + 7ULL) / 8ULL;
  *requiredLength = byteCount;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < byteCount) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (byteCount != 0U) {
    std::memset(output, 0, static_cast<std::size_t>(byteCount));
  }
  return OFSN_OK;
}

ofsn_status_t bitSetSetCore(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t bitIndex, std::int32_t value,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (bits == nullptr && bitsLength != 0U) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (bitsLength > kMaxBitSetBytes) return OFSN_ERR_INVALID_ARG;
  if (static_cast<std::uint64_t>(bitIndex) >= bitsLength * 8ULL) return OFSN_ERR_INVALID_ARG;

  *requiredLength = bitsLength;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < bitsLength) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (bitsLength != 0U && output != bits) {
    std::memcpy(output, bits, static_cast<std::size_t>(bitsLength));
  }
  const std::size_t byteIdx = static_cast<std::size_t>(bitIndex >> 3U);
  const std::uint8_t mask = static_cast<std::uint8_t>(1U << (bitIndex & 7U));
  if (value != 0) {
    output[byteIdx] = static_cast<std::uint8_t>(output[byteIdx] | mask);
  } else {
    output[byteIdx] = static_cast<std::uint8_t>(output[byteIdx] & static_cast<std::uint8_t>(~mask));
  }
  return OFSN_OK;
}

ofsn_status_t bitSetGetCore(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t bitIndex, std::int32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if (bits == nullptr && bitsLength != 0U) return OFSN_ERR_NULL_PTR;
  if (bitsLength > kMaxBitSetBytes) return OFSN_ERR_INVALID_ARG;
  if (static_cast<std::uint64_t>(bitIndex) >= bitsLength * 8ULL) return OFSN_ERR_INVALID_ARG;

  const std::size_t byteIdx = static_cast<std::size_t>(bitIndex >> 3U);
  const std::uint32_t bitShift = bitIndex & 7U;
  *outValue = ((bits[byteIdx] >> bitShift) & 1U) != 0U ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t bitSetCountCore(
    const std::uint8_t* bits, std::uint64_t bitsLength,
    std::uint32_t* outValue) noexcept {
  if (outValue == nullptr) return OFSN_ERR_NULL_PTR;
  if (bits == nullptr && bitsLength != 0U) return OFSN_ERR_NULL_PTR;
  if (bitsLength > kMaxBitSetBytes) return OFSN_ERR_INVALID_ARG;

  std::uint32_t total = 0U;
  const std::size_t n = static_cast<std::size_t>(bitsLength);
  for (std::size_t i = 0U; i < n; ++i) {
    total += popcountByte(bits[i]);
  }
  *outValue = total;
  return OFSN_OK;
}

ofsn_status_t bitSetAndCore(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if ((left == nullptr && leftLength != 0U) || (right == nullptr && rightLength != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (leftLength != rightLength || leftLength > kMaxBitSetBytes) return OFSN_ERR_INVALID_ARG;

  *requiredLength = leftLength;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < leftLength) return OFSN_ERR_BUFFER_TOO_SMALL;
  const std::size_t n = static_cast<std::size_t>(leftLength);
  for (std::size_t i = 0U; i < n; ++i) {
    output[i] = static_cast<std::uint8_t>(left[i] & right[i]);
  }
  return OFSN_OK;
}

ofsn_status_t bitSetOrCore(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if ((left == nullptr && leftLength != 0U) || (right == nullptr && rightLength != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (leftLength != rightLength || leftLength > kMaxBitSetBytes) return OFSN_ERR_INVALID_ARG;

  *requiredLength = leftLength;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < leftLength) return OFSN_ERR_BUFFER_TOO_SMALL;
  const std::size_t n = static_cast<std::size_t>(leftLength);
  for (std::size_t i = 0U; i < n; ++i) {
    output[i] = static_cast<std::uint8_t>(left[i] | right[i]);
  }
  return OFSN_OK;
}

ofsn_status_t bitSetXorCore(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if ((left == nullptr && leftLength != 0U) || (right == nullptr && rightLength != 0U)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  if (leftLength != rightLength || leftLength > kMaxBitSetBytes) return OFSN_ERR_INVALID_ARG;

  *requiredLength = leftLength;
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < leftLength) return OFSN_ERR_BUFFER_TOO_SMALL;
  const std::size_t n = static_cast<std::size_t>(leftLength);
  for (std::size_t i = 0U; i < n; ++i) {
    output[i] = static_cast<std::uint8_t>(left[i] ^ right[i]);
  }
  return OFSN_OK;
}

}  // namespace ofsl::collections

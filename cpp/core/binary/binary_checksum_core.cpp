// @aiep ofsl-ofstd-plan-0038-v2-12-existing-oss-reuse-expansion#feature/plan0038-core-lane1-memory-binary
// 封装仓内 Layer 0 ofsl_zlib（third_party/zlib）的 ::crc32() 与 ::adler32()，提供 Native/WASM 双轨同源校验和。
// 独立于 binary_core.cpp 放置，避免使复用 binary_core.cpp 的 crypto/language/logger/storage 产生 zlib 传递依赖。

#include "binary_core.h"

#include "ofsn_status.h"
#include "zlib.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <limits>

namespace ofsl::binary {
namespace {

constexpr std::uint8_t kEmptyChecksumByte = 0U;

}  // namespace

std::int32_t crc32(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept {
  if (context == nullptr) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (value == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (input == nullptr && inputLength != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (inputLength == 0U) {
    // 传入非空哨兵指针配合长度 0，使 zlib 在空块续算时保持传入的 seed，而非重置为 0。
    const uLong result = ::crc32(
        static_cast<uLong>(seed),
        reinterpret_cast<const Bytef*>(&kEmptyChecksumByte),
        0U);
    *value = static_cast<std::uint32_t>(result);
    return OFSN_OK;
  }

  uLong accumulator = static_cast<uLong>(seed);
  std::uint64_t remaining = inputLength;
  const std::uint8_t* cursor = input;
  const auto maxStep = static_cast<std::uint64_t>(std::numeric_limits<uInt>::max());
  while (remaining > 0U) {
    const auto step = static_cast<uInt>(std::min<std::uint64_t>(remaining, maxStep));
    accumulator = ::crc32(accumulator, reinterpret_cast<const Bytef*>(cursor), step);
    cursor += step;
    remaining -= step;
  }
  *value = static_cast<std::uint32_t>(accumulator);
  return OFSN_OK;
}

std::int32_t adler32(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint32_t seed,
    std::uint32_t* value) noexcept {
  if (context == nullptr) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (value == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (input == nullptr && inputLength != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (inputLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (inputLength == 0U) {
    // 传入非空哨兵指针配合长度 0，使 zlib 在空块续算时保持传入的 seed。
    const uLong result = ::adler32(
        static_cast<uLong>(seed),
        reinterpret_cast<const Bytef*>(&kEmptyChecksumByte),
        0U);
    *value = static_cast<std::uint32_t>(result);
    return OFSN_OK;
  }

  uLong accumulator = static_cast<uLong>(seed);
  std::uint64_t remaining = inputLength;
  const std::uint8_t* cursor = input;
  const auto maxStep = static_cast<std::uint64_t>(std::numeric_limits<uInt>::max());
  while (remaining > 0U) {
    const auto step = static_cast<uInt>(std::min<std::uint64_t>(remaining, maxStep));
    accumulator = ::adler32(accumulator, reinterpret_cast<const Bytef*>(cursor), step);
    cursor += step;
    remaining -= step;
  }
  *value = static_cast<std::uint32_t>(accumulator);
  return OFSN_OK;
}

}  // namespace ofsl::binary

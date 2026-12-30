// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/direct-string-carrier
// OFSL 内部 UTF-8 校验：为 Runtime 与生成的 C ABI glue 提供同一严格语义真源。
#pragma once

#include "../core/ofstd/ofstd_utf8.h"

#include <cstddef>
#include <cstdint>
#include <limits>
#include <span>

namespace ofsl::runtime {

static inline bool strict_utf8_sequence_width(
    const std::uint8_t* data,
    std::uint64_t length,
    std::uint64_t index,
    std::uint64_t* out_width) noexcept {
  if (data == nullptr || out_width == nullptr || index >= length ||
      length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return false;
  }

  try {
    const std::span<const std::uint8_t> input(data, static_cast<std::size_t>(length));
    const auto decoded = ofsl::ofstd::decodeUtf8CodePoint(input, static_cast<std::size_t>(index));
    *out_width = decoded.width;
    return true;
  } catch (...) {
    return false;
  }
}

static inline bool is_valid_utf8(const std::uint8_t* data, std::uint64_t length) noexcept {
  if (data == nullptr) return length == 0;
  std::uint64_t index = 0;
  while (index < length) {
    std::uint64_t width = 0;
    if (!strict_utf8_sequence_width(data, length, index, &width)) return false;
    index += width;
  }
  return true;
}

}  // namespace ofsl::runtime

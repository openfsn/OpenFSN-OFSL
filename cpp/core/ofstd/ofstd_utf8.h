#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_UTF8_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_UTF8_H_

// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/value-contract

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <vector>

namespace ofsl::ofstd {

// Memory 与 Collections 共用同一严格 UTF-8 判定，防止跨模块语义漂移。
struct Utf8CodePoint final {
  std::uint32_t value;
  std::uint32_t width;
};

inline bool isUtf8Continuation(std::uint8_t value) {
  return (value & 0xc0U) == 0x80U;
}

template <typename ByteContainer>
inline Utf8CodePoint decodeUtf8CodePoint(const ByteContainer& input, std::size_t offset) {
  if (offset >= input.size()) throw std::invalid_argument("UTF-8 offset out of range");
  const auto first = input[offset];
  if (first <= 0x7fU) return {first, 1};
  if (first >= 0xc2U && first <= 0xdfU) {
    if (offset + 1 >= input.size() || !isUtf8Continuation(input[offset + 1])) {
      throw std::invalid_argument("invalid UTF-8");
    }
    return {static_cast<std::uint32_t>(((first & 0x1fU) << 6) | (input[offset + 1] & 0x3fU)), 2};
  }
  if (first >= 0xe0U && first <= 0xefU) {
    if (offset + 2 >= input.size()) throw std::invalid_argument("truncated UTF-8");
    const auto second = input[offset + 1];
    const auto third = input[offset + 2];
    const bool secondValid = isUtf8Continuation(second)
        && (first != 0xe0U || second >= 0xa0U)
        && (first != 0xedU || second <= 0x9fU);
    if (!secondValid || !isUtf8Continuation(third)) throw std::invalid_argument("invalid UTF-8");
    return {static_cast<std::uint32_t>(((first & 0x0fU) << 12) | ((second & 0x3fU) << 6)
        | (third & 0x3fU)), 3};
  }
  if (first >= 0xf0U && first <= 0xf4U) {
    if (offset + 3 >= input.size()) throw std::invalid_argument("truncated UTF-8");
    const auto second = input[offset + 1];
    const auto third = input[offset + 2];
    const auto fourth = input[offset + 3];
    const bool secondValid = isUtf8Continuation(second)
        && (first != 0xf0U || second >= 0x90U)
        && (first != 0xf4U || second <= 0x8fU);
    if (!secondValid || !isUtf8Continuation(third) || !isUtf8Continuation(fourth)) {
      throw std::invalid_argument("invalid UTF-8");
    }
    return {static_cast<std::uint32_t>(((first & 0x07U) << 18) | ((second & 0x3fU) << 12)
        | ((third & 0x3fU) << 6) | (fourth & 0x3fU)), 4};
  }
  throw std::invalid_argument("invalid UTF-8 lead byte");
}

template <typename ByteContainer>
inline void validateUtf8(const ByteContainer& input, bool rejectNul) {
  std::size_t offset = 0;
  while (offset < input.size()) {
    const auto decoded = decodeUtf8CodePoint(input, offset);
    if (rejectNul && decoded.value == 0) throw std::invalid_argument("NUL is not allowed");
    offset += decoded.width;
  }
}

}  // namespace ofsl::ofstd

#endif

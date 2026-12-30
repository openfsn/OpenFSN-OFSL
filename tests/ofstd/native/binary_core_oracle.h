#pragma once

#include <array>
#include <cstdint>

namespace oracle {

constexpr std::int32_t kOk = 0;
constexpr std::int32_t kNullPtr = -1;
constexpr std::int32_t kInvalidArg = -2;
constexpr std::int32_t kBufferTooSmall = -3;
constexpr std::int32_t kNotInitialized = -4;
constexpr std::int32_t kResourceExhausted = -6;
constexpr std::int32_t kInternal = -999;

constexpr std::int32_t kInt8 = 1;
constexpr std::int32_t kUInt8 = 2;
constexpr std::int32_t kInt16 = 3;
constexpr std::int32_t kUInt16 = 4;
constexpr std::int32_t kInt32 = 5;
constexpr std::int32_t kUInt32 = 6;
constexpr std::int32_t kInt64 = 7;
constexpr std::int32_t kUInt64 = 8;
constexpr std::int32_t kFloat32 = 9;
constexpr std::int32_t kFloat64 = 10;
constexpr std::int32_t kLittleEndian = 1;
constexpr std::int32_t kBigEndian = 2;

struct NumericCase {
  std::int32_t type;
  std::uint8_t width;
  std::uint64_t payload;
  std::array<std::uint8_t, 8> little;
};

constexpr std::array<NumericCase, 10> kNumericCases{{
    {kInt8, 1, UINT64_C(0xffffffffffffffff), {0xff, 0, 0, 0, 0, 0, 0, 0}},
    {kUInt8, 1, UINT64_C(0xa5), {0xa5, 0, 0, 0, 0, 0, 0, 0}},
    {kInt16, 2, UINT64_C(0xfffffffffffffffe), {0xfe, 0xff, 0, 0, 0, 0, 0, 0}},
    {kUInt16, 2, UINT64_C(0x1234), {0x34, 0x12, 0, 0, 0, 0, 0, 0}},
    {kInt32, 4, UINT64_C(0xfffffffffffffffe), {0xfe, 0xff, 0xff, 0xff, 0, 0, 0, 0}},
    {kUInt32, 4, UINT64_C(0x89abcdef), {0xef, 0xcd, 0xab, 0x89, 0, 0, 0, 0}},
    {kInt64, 8, UINT64_C(0xfffffffffffffffe), {0xfe, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff}},
    {kUInt64, 8, UINT64_C(0x0123456789abcdef), {0xef, 0xcd, 0xab, 0x89, 0x67, 0x45, 0x23, 0x01}},
    {kFloat32, 4, UINT64_C(0x80000000), {0x00, 0x00, 0x00, 0x80, 0, 0, 0, 0}},
    {kFloat64, 8, UINT64_C(0x3ff8000000000000), {0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf8, 0x3f}},
}};

struct IntegerBoundary {
  std::int32_t type;
  std::uint64_t zero;
  std::uint64_t minimum;
  std::uint64_t maximum;
  std::uint64_t dirty;
};

constexpr std::array<IntegerBoundary, 8> kIntegerBoundaries{{
    {kInt8, 0, UINT64_C(0xffffffffffffff80), UINT64_C(0x7f), UINT64_C(0xff)},
    {kUInt8, 0, 0, UINT64_C(0xff), UINT64_C(0x100)},
    {kInt16, 0, UINT64_C(0xffffffffffff8000), UINT64_C(0x7fff), UINT64_C(0xffff)},
    {kUInt16, 0, 0, UINT64_C(0xffff), UINT64_C(0x10000)},
    {kInt32, 0, UINT64_C(0xffffffff80000000), UINT64_C(0x7fffffff), UINT64_C(0xffffffff)},
    {kUInt32, 0, 0, UINT64_C(0xffffffff), UINT64_C(0x100000000)},
    {kInt64, 0, UINT64_C(0x8000000000000000), UINT64_C(0x7fffffffffffffff), 0},
    {kUInt64, 0, 0, UINT64_MAX, 0},
}};

constexpr std::array<std::int32_t, 4> kLengthTypes{{kUInt8, kUInt16, kUInt32, kUInt64}};
constexpr std::array<std::int32_t, 4> kSignedTypes{{kInt8, kInt16, kInt32, kInt64}};
constexpr std::array<std::int32_t, 2> kOrders{{kLittleEndian, kBigEndian}};
constexpr std::array<std::uint64_t, 3> kPayloadLengths{{0, 1, 3}};
constexpr std::array<std::uint64_t, 5> kFloat32Boundaries{{
    UINT64_C(0x00000000), UINT64_C(0x80000000), UINT64_C(0x00000001),
    UINT64_C(0x007fffff), UINT64_C(0x7f7fffff)}};
constexpr std::array<std::uint64_t, 5> kFloat64Boundaries{{
    UINT64_C(0x0000000000000000), UINT64_C(0x8000000000000000),
    UINT64_C(0x0000000000000001), UINT64_C(0x000fffffffffffff),
    UINT64_C(0x7fefffffffffffff)}};

constexpr std::uint8_t widthFor(std::int32_t type) {
  switch (type) {
    case kInt8:
    case kUInt8:
      return 1;
    case kInt16:
    case kUInt16:
      return 2;
    case kInt32:
    case kUInt32:
    case kFloat32:
      return 4;
    case kInt64:
    case kUInt64:
    case kFloat64:
      return 8;
    default:
      return 0;
  }
}

constexpr bool fixtureValid() {
  for (const auto& value : kNumericCases) {
    if (value.width != widthFor(value.type)) return false;
  }
  return true;
}

inline std::array<std::uint8_t, 8> wire(std::uint64_t payload, std::uint8_t width,
                                        std::int32_t order) {
  std::array<std::uint8_t, 8> result{};
  for (std::uint8_t index = 0; index < width; ++index) {
    const auto shift = static_cast<unsigned>(index) * 8U;
    const auto value = static_cast<std::uint8_t>((payload >> shift) & UINT64_C(0xff));
    const auto target = order == kLittleEndian
                            ? index
                            : static_cast<std::uint8_t>(width - 1U - index);
    result[target] = value;
  }
  return result;
}

}  // namespace oracle

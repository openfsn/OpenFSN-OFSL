// @aiep ofsl-ofstd-plan-0038-v2-12-existing-oss-reuse-expansion#feature/plan0038-core-lane2-numeric-random
// OFSTD numeric 模块有界 4096-bit BigInt 唯一核心实现（固定 64×uint64_t limb，无 STL 容器/异常依赖）。
// 遵循 JS BigInt 二补码位运算、向零截断除法、符号跟随被除数取模与 4096-bit 硬上限约束。

#include "numeric_core.h"

#include "ofsn_status.h"

#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>

namespace ofsl::numeric {
namespace {

constexpr std::size_t kMaxBits = 4096U;
constexpr std::size_t kLimbBits = 64U;
constexpr std::size_t kLimbCount = kMaxBits / kLimbBits;  // 64 个 uint64_t limb = 4096 bit
constexpr std::size_t kMaxFormattedBytes = kMaxBits + 2U;

struct BigIntValue final {
  bool negative = false;
  std::uint64_t limbs[kLimbCount]{};
};

[[nodiscard]] bool isZero(const BigIntValue& value) noexcept {
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    if (value.limbs[index] != 0ULL) {
      return false;
    }
  }
  return true;
}

void normalizeZero(BigIntValue& value) noexcept {
  if (isZero(value)) {
    value.negative = false;
  }
}

[[nodiscard]] std::uint32_t bitLengthOf(const BigIntValue& value) noexcept {
  for (std::size_t index = kLimbCount; index > 0U; --index) {
    const std::uint64_t limb = value.limbs[index - 1U];
    if (limb != 0ULL) {
      const auto leadingZeros = static_cast<std::uint32_t>(std::countl_zero(limb));
      return static_cast<std::uint32_t>((index - 1U) * kLimbBits + (kLimbBits - leadingZeros));
    }
  }
  return 0U;
}

[[nodiscard]] int compareMagnitude(const BigIntValue& left, const BigIntValue& right) noexcept {
  for (std::size_t index = kLimbCount; index > 0U; --index) {
    const std::uint64_t a = left.limbs[index - 1U];
    const std::uint64_t b = right.limbs[index - 1U];
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

[[nodiscard]] int compareSigned(const BigIntValue& left, const BigIntValue& right) noexcept {
  const bool leftZero = isZero(left);
  const bool rightZero = isZero(right);
  if (leftZero && rightZero) return 0;
  if (left.negative != right.negative) {
    return left.negative ? -1 : 1;
  }
  const int magCmp = compareMagnitude(left, right);
  return left.negative ? -magCmp : magCmp;
}

[[nodiscard]] bool getBit(const BigIntValue& value, std::size_t bitIndex) noexcept {
  const std::size_t limbIndex = bitIndex / kLimbBits;
  if (limbIndex >= kLimbCount) return false;
  return ((value.limbs[limbIndex] >> (bitIndex % kLimbBits)) & 1ULL) != 0ULL;
}

void setBit(BigIntValue& value, std::size_t bitIndex) noexcept {
  const std::size_t limbIndex = bitIndex / kLimbBits;
  if (limbIndex < kLimbCount) {
    value.limbs[limbIndex] |= (std::uint64_t{1} << (bitIndex % kLimbBits));
  }
}

void shiftLeftOne(BigIntValue& value) noexcept {
  std::uint64_t carry = 0ULL;
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    const std::uint64_t nextCarry = value.limbs[index] >> 63U;
    value.limbs[index] = (value.limbs[index] << 1U) | carry;
    carry = nextCarry;
  }
}

[[nodiscard]] bool shiftLeftBits(const BigIntValue& input, std::uint64_t shift, BigIntValue& output) noexcept {
  output = BigIntValue{};
  if (isZero(input)) {
    return true;
  }
  const std::uint32_t bits = bitLengthOf(input);
  if (shift > static_cast<std::uint64_t>(kMaxBits - bits)) {
    return false;
  }
  const std::size_t limbShift = static_cast<std::size_t>(shift / kLimbBits);
  const std::size_t bitShift = static_cast<std::size_t>(shift % kLimbBits);
  if (bitShift == 0U) {
    for (std::size_t index = 0U; index + limbShift < kLimbCount; ++index) {
      output.limbs[index + limbShift] = input.limbs[index];
    }
  } else {
    std::uint64_t carry = 0ULL;
    for (std::size_t index = 0U; index + limbShift < kLimbCount; ++index) {
      const std::uint64_t cur = input.limbs[index];
      output.limbs[index + limbShift] = (cur << bitShift) | carry;
      carry = cur >> (kLimbBits - bitShift);
    }
  }
  output.negative = input.negative;
  normalizeZero(output);
  return true;
}

void shiftRightMagnitude(const BigIntValue& input, std::uint64_t shift, BigIntValue& output) noexcept {
  output = BigIntValue{};
  if (shift >= kMaxBits) {
    return;
  }
  const std::size_t limbShift = static_cast<std::size_t>(shift / kLimbBits);
  const std::size_t bitShift = static_cast<std::size_t>(shift % kLimbBits);
  if (bitShift == 0U) {
    for (std::size_t index = limbShift; index < kLimbCount; ++index) {
      output.limbs[index - limbShift] = input.limbs[index];
    }
  } else {
    for (std::size_t index = limbShift; index < kLimbCount; ++index) {
      const std::uint64_t lo = input.limbs[index] >> bitShift;
      const std::uint64_t hi =
          (index + 1U < kLimbCount) ? (input.limbs[index + 1U] << (kLimbBits - bitShift)) : 0ULL;
      output.limbs[index - limbShift] = lo | hi;
    }
  }
}

[[nodiscard]] bool hasAnyLowBitSet(const BigIntValue& input, std::uint64_t bitCount) noexcept {
  if (bitCount == 0ULL) return false;
  if (bitCount >= kMaxBits) return !isZero(input);
  const std::size_t fullLimbs = static_cast<std::size_t>(bitCount / kLimbBits);
  const std::size_t remBits = static_cast<std::size_t>(bitCount % kLimbBits);
  for (std::size_t index = 0U; index < fullLimbs; ++index) {
    if (input.limbs[index] != 0ULL) return true;
  }
  if (remBits > 0U) {
    const std::uint64_t mask = (std::uint64_t{1} << remBits) - 1ULL;
    if ((input.limbs[fullLimbs] & mask) != 0ULL) return true;
  }
  return false;
}

[[nodiscard]] bool addMagnitude(
    const BigIntValue& left,
    const BigIntValue& right,
    BigIntValue& output) noexcept {
  std::uint64_t carry = 0ULL;
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    const std::uint64_t a = left.limbs[index];
    const std::uint64_t b = right.limbs[index];
    const std::uint64_t sum1 = a + b;
    const std::uint64_t c1 = sum1 < a ? 1ULL : 0ULL;
    const std::uint64_t sum2 = sum1 + carry;
    const std::uint64_t c2 = sum2 < sum1 ? 1ULL : 0ULL;
    output.limbs[index] = sum2;
    carry = c1 + c2;
  }
  return carry == 0ULL;
}

// 前置条件：|left| >= |right|。
void subMagnitude(
    const BigIntValue& left,
    const BigIntValue& right,
    BigIntValue& output) noexcept {
  std::uint64_t borrow = 0ULL;
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    const std::uint64_t a = left.limbs[index];
    const std::uint64_t b = right.limbs[index];
    const std::uint64_t diff1 = a - b;
    const std::uint64_t b1 = a < b ? 1ULL : 0ULL;
    const std::uint64_t diff2 = diff1 - borrow;
    const std::uint64_t b2 = diff1 < borrow ? 1ULL : 0ULL;
    output.limbs[index] = diff2;
    borrow = b1 + b2;
  }
}

[[nodiscard]] bool addSigned(
    const BigIntValue& left,
    const BigIntValue& right,
    BigIntValue& output) noexcept {
  output = BigIntValue{};
  if (left.negative == right.negative) {
    if (!addMagnitude(left, right, output)) return false;
    output.negative = left.negative;
    normalizeZero(output);
    return true;
  }
  const int cmp = compareMagnitude(left, right);
  if (cmp == 0) {
    return true;
  }
  if (cmp > 0) {
    subMagnitude(left, right, output);
    output.negative = left.negative;
  } else {
    subMagnitude(right, left, output);
    output.negative = right.negative;
  }
  normalizeZero(output);
  return true;
}

// 可移植 64×64 -> 128 位乘法（避免依赖 MSVC 缺失的 __uint128_t）。
void mul64(std::uint64_t a, std::uint64_t b, std::uint64_t& lo, std::uint64_t& hi) noexcept {
  const std::uint64_t a0 = a & 0xFFFFFFFFULL;
  const std::uint64_t a1 = a >> 32U;
  const std::uint64_t b0 = b & 0xFFFFFFFFULL;
  const std::uint64_t b1 = b >> 32U;
  const std::uint64_t p00 = a0 * b0;
  const std::uint64_t p01 = a0 * b1;
  const std::uint64_t p10 = a1 * b0;
  const std::uint64_t p11 = a1 * b1;
  const std::uint64_t mid = (p00 >> 32U) + (p01 & 0xFFFFFFFFULL) + (p10 & 0xFFFFFFFFULL);
  lo = (p00 & 0xFFFFFFFFULL) | (mid << 32U);
  hi = p11 + (p01 >> 32U) + (p10 >> 32U) + (mid >> 32U);
}

[[nodiscard]] bool mulSigned(
    const BigIntValue& left,
    const BigIntValue& right,
    BigIntValue& output) noexcept {
  output = BigIntValue{};
  if (isZero(left) || isZero(right)) {
    return true;
  }
  std::uint64_t acc[kLimbCount * 2U]{};
  for (std::size_t i = 0U; i < kLimbCount; ++i) {
    if (left.limbs[i] == 0ULL) continue;
    std::uint64_t carry = 0ULL;
    for (std::size_t j = 0U; j < kLimbCount; ++j) {
      std::uint64_t lo = 0ULL;
      std::uint64_t hi = 0ULL;
      mul64(left.limbs[i], right.limbs[j], lo, hi);

      const std::uint64_t s1 = acc[i + j] + lo;
      const std::uint64_t c1 = s1 < acc[i + j] ? 1ULL : 0ULL;
      const std::uint64_t s2 = s1 + carry;
      const std::uint64_t c2 = s2 < s1 ? 1ULL : 0ULL;
      acc[i + j] = s2;
      carry = hi + c1 + c2;
    }
    std::size_t k = i + kLimbCount;
    while (carry != 0ULL && k < kLimbCount * 2U) {
      const std::uint64_t s = acc[k] + carry;
      carry = s < acc[k] ? 1ULL : 0ULL;
      acc[k] = s;
      ++k;
    }
  }
  for (std::size_t index = kLimbCount; index < kLimbCount * 2U; ++index) {
    if (acc[index] != 0ULL) {
      return false;
    }
  }
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    output.limbs[index] = acc[index];
  }
  output.negative = (left.negative != right.negative);
  normalizeZero(output);
  return true;
}

[[nodiscard]] bool mulAddSmall(
    BigIntValue& value,
    std::uint32_t radix,
    std::uint32_t digit) noexcept {
  std::uint64_t carry = static_cast<std::uint64_t>(digit);
  const std::uint64_t base = static_cast<std::uint64_t>(radix);
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    const std::uint64_t lo = value.limbs[index] & 0xFFFFFFFFULL;
    const std::uint64_t hi = value.limbs[index] >> 32U;
    const std::uint64_t r0 = lo * base + carry;
    const std::uint64_t r1 = hi * base + (r0 >> 32U);
    value.limbs[index] = (r0 & 0xFFFFFFFFULL) | ((r1 & 0xFFFFFFFFULL) << 32U);
    carry = r1 >> 32U;
  }
  return carry == 0ULL;
}

void divModSmall(
    const BigIntValue& input,
    std::uint32_t divisor,
    BigIntValue& quotient,
    std::uint32_t& remainder) noexcept {
  quotient = BigIntValue{};
  std::uint64_t rem = 0ULL;
  const std::uint64_t d = static_cast<std::uint64_t>(divisor);
  for (std::size_t index = kLimbCount; index > 0U; --index) {
    const std::uint64_t limb = input.limbs[index - 1U];
    const std::uint64_t hi = limb >> 32U;
    const std::uint64_t lo = limb & 0xFFFFFFFFULL;
    const std::uint64_t curHi = (rem << 32U) | hi;
    const std::uint64_t qHi = curHi / d;
    rem = curHi % d;
    const std::uint64_t curLo = (rem << 32U) | lo;
    const std::uint64_t qLo = curLo / d;
    rem = curLo % d;
    quotient.limbs[index - 1U] = (qHi << 32U) | qLo;
  }
  remainder = static_cast<std::uint32_t>(rem);
}

// 前置条件：!isZero(divisor)。
void divModMagnitude(
    const BigIntValue& dividend,
    const BigIntValue& divisor,
    BigIntValue& quotient,
    BigIntValue& remainder) noexcept {
  quotient = BigIntValue{};
  remainder = BigIntValue{};
  const int cmp = compareMagnitude(dividend, divisor);
  if (cmp < 0) {
    remainder = dividend;
    return;
  }
  if (cmp == 0) {
    quotient.limbs[0] = 1ULL;
    return;
  }
  if (bitLengthOf(divisor) <= 32U) {
    std::uint32_t rem32 = 0U;
    divModSmall(dividend, static_cast<std::uint32_t>(divisor.limbs[0]), quotient, rem32);
    remainder.limbs[0] = static_cast<std::uint64_t>(rem32);
    return;
  }

  const std::uint32_t totalBits = bitLengthOf(dividend);
  for (std::uint32_t step = totalBits; step > 0U; --step) {
    const std::size_t bitIndex = static_cast<std::size_t>(step - 1U);
    // 保留第 4096 溢出位，保证 divisor >= 2^4095 时余数瞬时左移不丢失最高位。
    const std::uint64_t remOverflow = remainder.limbs[kLimbCount - 1U] >> 63U;
    shiftLeftOne(remainder);
    if (getBit(dividend, bitIndex)) {
      remainder.limbs[0] |= 1ULL;
    }
    if (remOverflow != 0ULL || compareMagnitude(remainder, divisor) >= 0) {
      subMagnitude(remainder, divisor, remainder);
      setBit(quotient, bitIndex);
    }
  }
}

void toTwosComplement4096(
    const BigIntValue& input,
    std::uint64_t outLimbs[kLimbCount],
    std::uint64_t& outSignBit) noexcept {
  if (!input.negative) {
    for (std::size_t index = 0U; index < kLimbCount; ++index) {
      outLimbs[index] = input.limbs[index];
    }
    outSignBit = 0ULL;
    return;
  }
  outSignBit = 1ULL;
  std::uint64_t carry = 1ULL;
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    const std::uint64_t inverted = ~input.limbs[index];
    const std::uint64_t sum = inverted + carry;
    carry = sum < inverted ? 1ULL : 0ULL;
    outLimbs[index] = sum;
  }
}

[[nodiscard]] bool fromTwosComplement4096(
    const std::uint64_t limbs[kLimbCount],
    std::uint64_t signBit,
    BigIntValue& output) noexcept {
  output = BigIntValue{};
  if (signBit == 0ULL) {
    for (std::size_t index = 0U; index < kLimbCount; ++index) {
      output.limbs[index] = limbs[index];
    }
    output.negative = false;
    return true;
  }
  std::uint64_t carry = 1ULL;
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    const std::uint64_t inverted = ~limbs[index];
    const std::uint64_t sum = inverted + carry;
    carry = sum < inverted ? 1ULL : 0ULL;
    output.limbs[index] = sum;
  }
  // 若全 0 取补加 1 仍向第 4096 位进位，则结果为 -2^4096，超出 4096-bit 硬上限。
  if (carry != 0ULL) {
    return false;
  }
  output.negative = true;
  normalizeZero(output);
  return true;
}

[[nodiscard]] int decodeDigit(char ch) noexcept {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'a' && ch <= 'z') return (ch - 'a') + 10;
  if (ch >= 'A' && ch <= 'Z') return (ch - 'A') + 10;
  return -1;
}

[[nodiscard]] std::int32_t parseBigIntText(
    const char* text,
    std::uint64_t textLength,
    std::uint32_t radix,
    bool allowAutoPrefix,
    BigIntValue& output) noexcept {
  output = BigIntValue{};
  if (text == nullptr && textLength != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (textLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (allowAutoPrefix) {
    if (radix != 0U && (radix < 2U || radix > 36U)) {
      return OFSN_ERR_INVALID_ARG;
    }
  } else if (radix != 10U) {
    return OFSN_ERR_INVALID_ARG;
  }

  const auto len = static_cast<std::size_t>(textLength);
  if (len == 0U) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::size_t pos = 0U;
  bool negative = false;
  if (text[pos] == '-') {
    negative = true;
    ++pos;
  } else if (text[pos] == '+') {
    ++pos;
  }
  if (pos >= len) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::uint32_t effectiveRadix = radix;
  if (allowAutoPrefix && radix == 0U) {
    effectiveRadix = 10U;
    if (pos + 1U < len && text[pos] == '0') {
      const char prefix = text[pos + 1U];
      if (prefix == 'x' || prefix == 'X') {
        effectiveRadix = 16U;
        pos += 2U;
      } else if (prefix == 'o' || prefix == 'O') {
        effectiveRadix = 8U;
        pos += 2U;
      } else if (prefix == 'b' || prefix == 'B') {
        effectiveRadix = 2U;
        pos += 2U;
      }
    }
    if (pos >= len) {
      return OFSN_ERR_INVALID_ARG;
    }
  }

  // 先完成全部字符文法校验，确保非法字符优先返回 INVALID_ARG 而非误报 OVERFLOW。
  for (std::size_t scan = pos; scan < len; ++scan) {
    const int d = decodeDigit(text[scan]);
    if (d < 0 || static_cast<std::uint32_t>(d) >= effectiveRadix) {
      return OFSN_ERR_INVALID_ARG;
    }
  }

  for (std::size_t scan = pos; scan < len; ++scan) {
    const auto d = static_cast<std::uint32_t>(decodeDigit(text[scan]));
    if (!mulAddSmall(output, effectiveRadix, d)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  }
  output.negative = negative;
  normalizeZero(output);
  return OFSN_OK;
}

[[nodiscard]] std::int32_t writeFormattedBigInt(
    const BigIntValue& value,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  if (output == nullptr && capacity != 0U) {
    return OFSN_ERR_NULL_PTR;
  }
  if (radix < 2U || radix > 36U) {
    return OFSN_ERR_INVALID_ARG;
  }

  char buffer[kMaxFormattedBytes]{};
  std::size_t writePos = kMaxFormattedBytes;

  if (isZero(value)) {
    buffer[--writePos] = '0';
  } else {
    static constexpr char kDigits[] = "0123456789abcdefghijklmnopqrstuvwxyz";
    BigIntValue current = value;
    current.negative = false;
    while (!isZero(current)) {
      BigIntValue next{};
      std::uint32_t rem = 0U;
      divModSmall(current, radix, next, rem);
      buffer[--writePos] = kDigits[rem];
      current = next;
    }
    if (value.negative) {
      buffer[--writePos] = '-';
    }
  }

  const auto required = static_cast<std::uint64_t>(kMaxFormattedBytes - writePos);
  *requiredLength = required;
  if (output == nullptr && capacity == 0U) {
    return OFSN_OK;
  }
  if (capacity < required) {
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  std::memcpy(output, buffer + writePos, static_cast<std::size_t>(required));
  return OFSN_OK;
}

[[nodiscard]] std::int32_t validateWriteContract(
    NumericCore* context,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

enum class BinaryBigIntOp : std::uint8_t {
  kAdd,
  kSubtract,
  kMultiply,
  kDivide,
  kModulo,
  kBitwiseAnd,
  kBitwiseOr,
  kBitwiseXor,
};

[[nodiscard]] std::int32_t executeBinaryBigInt(
    NumericCore* context,
    BinaryBigIntOp op,
    const char* leftText,
    std::uint64_t leftLength,
    const char* rightText,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;

  BigIntValue left{};
  const auto leftStatus = parseBigIntText(leftText, leftLength, 10U, false, left);
  if (leftStatus != OFSN_OK) return leftStatus;

  BigIntValue right{};
  const auto rightStatus = parseBigIntText(rightText, rightLength, 10U, false, right);
  if (rightStatus != OFSN_OK) return rightStatus;

  BigIntValue result{};
  switch (op) {
    case BinaryBigIntOp::kAdd:
      if (!addSigned(left, right, result)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      break;
    case BinaryBigIntOp::kSubtract: {
      BigIntValue negatedRight = right;
      if (!isZero(negatedRight)) negatedRight.negative = !negatedRight.negative;
      if (!addSigned(left, negatedRight, result)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      break;
    }
    case BinaryBigIntOp::kMultiply:
      if (!mulSigned(left, right, result)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      break;
    case BinaryBigIntOp::kDivide: {
      if (isZero(right)) return OFSN_ERR_INVALID_ARG;
      BigIntValue rem{};
      divModMagnitude(left, right, result, rem);
      result.negative = (left.negative != right.negative);
      normalizeZero(result);
      break;
    }
    case BinaryBigIntOp::kModulo: {
      if (isZero(right)) return OFSN_ERR_INVALID_ARG;
      BigIntValue quot{};
      divModMagnitude(left, right, quot, result);
      result.negative = left.negative;
      normalizeZero(result);
      break;
    }
    case BinaryBigIntOp::kBitwiseAnd:
    case BinaryBigIntOp::kBitwiseOr:
    case BinaryBigIntOp::kBitwiseXor: {
      std::uint64_t aLimbs[kLimbCount]{};
      std::uint64_t bLimbs[kLimbCount]{};
      std::uint64_t outLimbs[kLimbCount]{};
      std::uint64_t aSign = 0ULL;
      std::uint64_t bSign = 0ULL;
      std::uint64_t outSign = 0ULL;
      toTwosComplement4096(left, aLimbs, aSign);
      toTwosComplement4096(right, bLimbs, bSign);
      if (op == BinaryBigIntOp::kBitwiseAnd) {
        for (std::size_t i = 0U; i < kLimbCount; ++i) outLimbs[i] = aLimbs[i] & bLimbs[i];
        outSign = aSign & bSign;
      } else if (op == BinaryBigIntOp::kBitwiseOr) {
        for (std::size_t i = 0U; i < kLimbCount; ++i) outLimbs[i] = aLimbs[i] | bLimbs[i];
        outSign = aSign | bSign;
      } else {
        for (std::size_t i = 0U; i < kLimbCount; ++i) outLimbs[i] = aLimbs[i] ^ bLimbs[i];
        outSign = aSign ^ bSign;
      }
      if (!fromTwosComplement4096(outLimbs, outSign, result)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      break;
    }
  }
  return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
}

[[nodiscard]] std::int32_t executeShift(
    NumericCore* context,
    const char* valueText,
    std::uint64_t valueLength,
    std::uint64_t magnitude,
    bool shiftLeftDirection,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;

  BigIntValue value{};
  const auto status = parseBigIntText(valueText, valueLength, 10U, false, value);
  if (status != OFSN_OK) return status;

  BigIntValue result{};
  if (shiftLeftDirection) {
    if (!shiftLeftBits(value, magnitude, result)) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  } else {
    if (magnitude == 0ULL || isZero(value)) {
      result = value;
    } else if (!value.negative) {
      shiftRightMagnitude(value, magnitude, result);
      result.negative = false;
      normalizeZero(result);
    } else {
      // 算术右移对齐 floor(-M / 2^k)：若被移出的低 k 位存在非零位，则商幅值加 1。
      BigIntValue shifted{};
      shiftRightMagnitude(value, magnitude, shifted);
      if (hasAnyLowBitSet(value, magnitude)) {
        BigIntValue one{};
        one.limbs[0] = 1ULL;
        BigIntValue incremented{};
        if (!addMagnitude(shifted, one, incremented)) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        result = incremented;
      } else {
        result = shifted;
      }
      result.negative = true;
      normalizeZero(result);
    }
  }
  return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
}

[[nodiscard]] std::int32_t executeMaskN(
    NumericCore* context,
    std::uint32_t bits,
    bool signedResult,
    const char* valueText,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;
  if (bits > kMaxBits) return OFSN_ERR_INVALID_ARG;

  BigIntValue value{};
  const auto status = parseBigIntText(valueText, valueLength, 10U, false, value);
  if (status != OFSN_OK) return status;

  BigIntValue result{};
  if (bits > 0U) {
    std::uint64_t tc[kLimbCount]{};
    std::uint64_t signBit = 0ULL;
    toTwosComplement4096(value, tc, signBit);

    const std::size_t keepLimbs = static_cast<std::size_t>(bits / kLimbBits);
    const std::size_t remBits = static_cast<std::size_t>(bits % kLimbBits);
    if (remBits > 0U) {
      const std::uint64_t mask = (std::uint64_t{1} << remBits) - 1ULL;
      tc[keepLimbs] &= mask;
      for (std::size_t index = keepLimbs + 1U; index < kLimbCount; ++index) {
        tc[index] = 0ULL;
      }
    } else {
      for (std::size_t index = keepLimbs; index < kLimbCount; ++index) {
        tc[index] = 0ULL;
      }
    }

    if (!signedResult) {
      for (std::size_t index = 0U; index < kLimbCount; ++index) {
        result.limbs[index] = tc[index];
      }
      result.negative = false;
    } else {
      const std::size_t signBitPos = static_cast<std::size_t>(bits - 1U);
      const std::size_t signLimb = signBitPos / kLimbBits;
      const std::size_t signOffset = signBitPos % kLimbBits;
      const bool negativeSign = ((tc[signLimb] >> signOffset) & 1ULL) != 0ULL;
      if (!negativeSign) {
        for (std::size_t index = 0U; index < kLimbCount; ++index) {
          result.limbs[index] = tc[index];
        }
        result.negative = false;
      } else {
        // 对齐 JS BigInt.asIntN(bits, x)：自最高有效位向高位符号扩展并转回符号+幅值。
        if (remBits > 0U) {
          const std::uint64_t highMask = ~((std::uint64_t{1} << remBits) - 1ULL);
          tc[keepLimbs] |= highMask;
          for (std::size_t index = keepLimbs + 1U; index < kLimbCount; ++index) {
            tc[index] = UINT64_MAX;
          }
        } else {
          for (std::size_t index = keepLimbs; index < kLimbCount; ++index) {
            tc[index] = UINT64_MAX;
          }
        }
        if (!fromTwosComplement4096(tc, 1ULL, result)) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
      }
    }
  }
  return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
}

}  // namespace

std::int32_t bigIntParse(
    NumericCore* context,
    const char* text,
    std::uint64_t textLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;

  BigIntValue parsed{};
  const auto status = parseBigIntText(text, textLength, radix, true, parsed);
  if (status != OFSN_OK) return status;
  return writeFormattedBigInt(parsed, 10U, output, capacity, requiredLength);
}

std::int32_t bigIntFormat(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t radix,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;
  if (radix < 2U || radix > 36U) return OFSN_ERR_INVALID_ARG;

  BigIntValue parsed{};
  const auto status = parseBigIntText(value, valueLength, 10U, false, parsed);
  if (status != OFSN_OK) return status;
  return writeFormattedBigInt(parsed, radix, output, capacity, requiredLength);
}

std::int32_t bigIntCompare(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::int32_t* order) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (order == nullptr) return OFSN_ERR_NULL_PTR;

  BigIntValue leftVal{};
  const auto leftStatus = parseBigIntText(left, leftLength, 10U, false, leftVal);
  if (leftStatus != OFSN_OK) return leftStatus;

  BigIntValue rightVal{};
  const auto rightStatus = parseBigIntText(right, rightLength, 10U, false, rightVal);
  if (rightStatus != OFSN_OK) return rightStatus;

  *order = static_cast<std::int32_t>(compareSigned(leftVal, rightVal));
  return OFSN_OK;
}

std::int32_t bigIntAdd(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kAdd, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntSubtract(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kSubtract, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntMultiply(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kMultiply, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntDivide(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kDivide, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntModulo(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kModulo, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntPower(
    NumericCore* context,
    const char* base,
    std::uint64_t baseLength,
    const char* exponent,
    std::uint64_t exponentLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;

  BigIntValue baseVal{};
  const auto baseStatus = parseBigIntText(base, baseLength, 10U, false, baseVal);
  if (baseStatus != OFSN_OK) return baseStatus;

  BigIntValue expVal{};
  const auto expStatus = parseBigIntText(exponent, exponentLength, 10U, false, expVal);
  if (expStatus != OFSN_OK) return expStatus;

  if (expVal.negative) {
    return OFSN_ERR_INVALID_ARG;
  }

  BigIntValue result{};
  if (isZero(expVal)) {
    result.limbs[0] = 1ULL;
    return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
  }
  if (isZero(baseVal)) {
    return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
  }
  BigIntValue one{};
  one.limbs[0] = 1ULL;
  if (compareMagnitude(baseVal, one) == 0) {
    result.limbs[0] = 1ULL;
    result.negative = baseVal.negative && ((expVal.limbs[0] & 1ULL) != 0ULL);
    return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
  }

  // |base| >= 2 时，指数 >= 4096 必然超出 4096-bit 上限，提前 fail-closed 避免无效幂循环。
  if (bitLengthOf(expVal) > 12U || expVal.limbs[0] >= kMaxBits) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }

  result = one;
  BigIntValue cur = baseVal;
  std::uint64_t e = expVal.limbs[0];
  while (e > 0ULL) {
    if ((e & 1ULL) != 0ULL) {
      BigIntValue next{};
      if (!mulSigned(result, cur, next)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      result = next;
    }
    e >>= 1U;
    if (e > 0ULL) {
      BigIntValue squared{};
      if (!mulSigned(cur, cur, squared)) return OFSN_ERR_RESOURCE_EXHAUSTED;
      cur = squared;
    }
  }
  return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
}

std::int32_t bigIntNegate(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;

  BigIntValue parsed{};
  const auto status = parseBigIntText(value, valueLength, 10U, false, parsed);
  if (status != OFSN_OK) return status;

  if (!isZero(parsed)) {
    parsed.negative = !parsed.negative;
  }
  return writeFormattedBigInt(parsed, 10U, output, capacity, requiredLength);
}

std::int32_t bigIntAbs(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;

  BigIntValue parsed{};
  const auto status = parseBigIntText(value, valueLength, 10U, false, parsed);
  if (status != OFSN_OK) return status;

  parsed.negative = false;
  return writeFormattedBigInt(parsed, 10U, output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseAnd(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kBitwiseAnd, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseOr(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kBitwiseOr, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseXor(
    NumericCore* context,
    const char* left,
    std::uint64_t leftLength,
    const char* right,
    std::uint64_t rightLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeBinaryBigInt(
      context, BinaryBigIntOp::kBitwiseXor, left, leftLength, right, rightLength,
      output, capacity, requiredLength);
}

std::int32_t bigIntBitwiseNot(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const auto contractStatus = validateWriteContract(context, output, capacity, requiredLength);
  if (contractStatus != OFSN_OK) return contractStatus;

  BigIntValue parsed{};
  const auto status = parseBigIntText(value, valueLength, 10U, false, parsed);
  if (status != OFSN_OK) return status;

  std::uint64_t limbs[kLimbCount]{};
  std::uint64_t signBit = 0ULL;
  toTwosComplement4096(parsed, limbs, signBit);
  for (std::size_t index = 0U; index < kLimbCount; ++index) {
    limbs[index] = ~limbs[index];
  }
  signBit = (signBit == 0ULL) ? 1ULL : 0ULL;

  BigIntValue result{};
  if (!fromTwosComplement4096(limbs, signBit, result)) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return writeFormattedBigInt(result, 10U, output, capacity, requiredLength);
}

std::int32_t bigIntShiftLeft(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const bool isNegativeShift = shift < 0;
  const std::uint64_t magnitude = isNegativeShift
      ? (0ULL - static_cast<std::uint64_t>(shift))
      : static_cast<std::uint64_t>(shift);
  return executeShift(
      context, value, valueLength, magnitude, !isNegativeShift,
      output, capacity, requiredLength);
}

std::int32_t bigIntShiftRight(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::int64_t shift,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  const bool isNegativeShift = shift < 0;
  const std::uint64_t magnitude = isNegativeShift
      ? (0ULL - static_cast<std::uint64_t>(shift))
      : static_cast<std::uint64_t>(shift);
  return executeShift(
      context, value, valueLength, magnitude, isNegativeShift,
      output, capacity, requiredLength);
}

std::int32_t bigIntAsIntN(
    NumericCore* context,
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeMaskN(context, bits, true, value, valueLength, output, capacity, requiredLength);
}

std::int32_t bigIntAsUintN(
    NumericCore* context,
    std::uint32_t bits,
    const char* value,
    std::uint64_t valueLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  return executeMaskN(context, bits, false, value, valueLength, output, capacity, requiredLength);
}

std::int32_t bigIntBitLength(
    NumericCore* context,
    const char* value,
    std::uint64_t valueLength,
    std::uint32_t* bitLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (bitLength == nullptr) return OFSN_ERR_NULL_PTR;

  BigIntValue parsed{};
  const auto status = parseBigIntText(value, valueLength, 10U, false, parsed);
  if (status != OFSN_OK) return status;

  *bitLength = bitLengthOf(parsed);
  return OFSN_OK;
}

}  // namespace ofsl::numeric

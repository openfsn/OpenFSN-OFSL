#include "numeric_core.h"
#include "ofsn_exception_status.h"

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/numeric-core

#include <algorithm>
#include <bit>
#include <cfenv>
#include <charconv>
#include <cmath>
#include <cstring>
#include <limits>
#include <string>
#include <string_view>
#include <system_error>

#if defined(__clang__)
#pragma STDC FENV_ACCESS ON
#pragma clang fp contract(off)
#elif defined(_MSC_VER)
#pragma fenv_access(on)
#pragma fp_contract(off)
#elif defined(__GNUC__)
#pragma STDC FENV_ACCESS ON
#endif

// 位载荷只通过显式转换解释，避免宿主数值转换破坏跨语言一致性。

namespace ofsl::numeric {
namespace {

constexpr std::int32_t kOk = 0;
constexpr std::int32_t kNullPtr = -1;
constexpr std::int32_t kInvalidArg = -2;
constexpr std::int32_t kBufferTooSmall = -3;
constexpr std::int32_t kNotInitialized = -4;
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

constexpr std::int32_t kAdd = 1;
constexpr std::int32_t kSubtract = 2;
constexpr std::int32_t kMultiply = 3;
constexpr std::int32_t kDivide = 4;
constexpr std::int32_t kModulo = 5;
constexpr std::int32_t kNegate = 6;
constexpr std::int32_t kAbsolute = 7;
constexpr std::int32_t kMinimum = 8;
constexpr std::int32_t kMaximum = 9;

constexpr std::int32_t kShortest = 1;
constexpr std::int32_t kFixed = 2;
constexpr std::int32_t kScientific = 3;

static_assert(sizeof(float) == 4 && sizeof(double) == 8);
static_assert(std::numeric_limits<float>::radix == 2);
static_assert(std::numeric_limits<double>::radix == 2);
static_assert(std::numeric_limits<float>::digits == 24);
static_assert(std::numeric_limits<double>::digits == 53);
static_assert(std::numeric_limits<float>::min_exponent == -125);
static_assert(std::numeric_limits<float>::max_exponent == 128);
static_assert(std::numeric_limits<double>::min_exponent == -1021);
static_assert(std::numeric_limits<double>::max_exponent == 1024);
static_assert(std::numeric_limits<float>::is_iec559);
static_assert(std::numeric_limits<double>::is_iec559);

struct TypeInfo {
  bool valid;
  bool floating;
  bool signedInteger;
  int bits;
};

constexpr TypeInfo typeInfo(std::int32_t type) noexcept {
  switch (type) {
    case kInt8: return {true, false, true, 8};
    case kUInt8: return {true, false, false, 8};
    case kInt16: return {true, false, true, 16};
    case kUInt16: return {true, false, false, 16};
    case kInt32: return {true, false, true, 32};
    case kUInt32: return {true, false, false, 32};
    case kInt64: return {true, false, true, 64};
    case kUInt64: return {true, false, false, 64};
    case kFloat32: return {true, true, true, 32};
    case kFloat64: return {true, true, true, 64};
    default: return {false, false, false, 0};
  }
}

constexpr std::uint64_t widthMask(int bits) noexcept {
  return bits == 64 ? UINT64_MAX : ((std::uint64_t{1} << bits) - 1);
}

bool payloadCanonical(std::int32_t type, std::uint64_t payload) noexcept {
  const auto info = typeInfo(type);
  if (!info.valid) return false;
  if (info.floating) {
    if (type == kFloat32) {
      if ((payload >> 32U) != 0) return false;
      return std::isfinite(std::bit_cast<float>(static_cast<std::uint32_t>(payload)));
    }
    return std::isfinite(std::bit_cast<double>(payload));
  }
  if (info.bits == 64) return true;
  const auto mask = widthMask(info.bits);
  const auto low = payload & mask;
  if (!info.signedInteger) return payload == low;
  const auto sign = std::uint64_t{1} << (info.bits - 1);
  const auto canonical = (low & sign) == 0 ? low : (low | ~mask);
  return payload == canonical;
}

struct IntegerValue {
  bool negative;
  std::uint64_t magnitude;
};

IntegerValue decodeInteger(std::int32_t type, std::uint64_t payload) noexcept {
  const auto info = typeInfo(type);
  const auto mask = widthMask(info.bits);
  const auto low = payload & mask;
  if (!info.signedInteger) return {false, low};
  const auto sign = std::uint64_t{1} << (info.bits - 1);
  if ((low & sign) == 0) return {false, low};
  const auto magnitude = ((~low) + 1U) & mask;
  return {magnitude != 0, magnitude};
}

std::uint64_t allowedMagnitude(const TypeInfo& info, bool negative) noexcept {
  if (!info.signedInteger) return negative ? 0 : widthMask(info.bits);
  if (negative) return std::uint64_t{1} << (info.bits - 1);
  return (std::uint64_t{1} << (info.bits - 1)) - 1;
}

bool encodeInteger(std::int32_t type, IntegerValue value, std::uint64_t& payload) noexcept {
  const auto info = typeInfo(type);
  if (!info.valid || info.floating) return false;
  if (value.magnitude == 0) value.negative = false;
  if (value.negative && !info.signedInteger) return false;
  if (value.magnitude > allowedMagnitude(info, value.negative)) return false;
  const auto mask = widthMask(info.bits);
  auto low = value.negative ? ((~value.magnitude) + 1U) & mask : value.magnitude;
  if (info.signedInteger && info.bits < 64 && value.negative) low |= ~mask;
  payload = low;
  return true;
}

int compareInteger(IntegerValue left, IntegerValue right) noexcept {
  if (left.magnitude == 0) left.negative = false;
  if (right.magnitude == 0) right.negative = false;
  if (left.negative != right.negative) return left.negative ? -1 : 1;
  if (left.magnitude == right.magnitude) return 0;
  const auto magnitudeOrder = left.magnitude < right.magnitude ? -1 : 1;
  return left.negative ? -magnitudeOrder : magnitudeOrder;
}

struct FloatParts {
  bool negative;
  std::uint64_t significand;
  int exponent2;
};

FloatParts decodeFloat(std::int32_t type, std::uint64_t payload) noexcept {
  if (type == kFloat32) {
    const auto bits = static_cast<std::uint32_t>(payload);
    const auto exponent = static_cast<int>((bits >> 23U) & 0xffU);
    const auto fraction = static_cast<std::uint64_t>(bits & 0x7fffffU);
    if (exponent == 0) return {(bits >> 31U) != 0, fraction, 1 - 127 - 23};
    return {(bits >> 31U) != 0, (std::uint64_t{1} << 23U) | fraction, exponent - 127 - 23};
  }
  const auto exponent = static_cast<int>((payload >> 52U) & 0x7ffU);
  const auto fraction = payload & 0x000fffffffffffffULL;
  if (exponent == 0) return {(payload >> 63U) != 0, fraction, 1 - 1023 - 52};
  return {(payload >> 63U) != 0, (std::uint64_t{1} << 52U) | fraction, exponent - 1023 - 52};
}

int bitLength(std::uint64_t value) noexcept {
  return value == 0 ? 0 : 64 - static_cast<int>(std::countl_zero(value));
}

bool floatToInteger(std::int32_t type, std::uint64_t payload, IntegerValue& output) noexcept {
  const auto parts = decodeFloat(type, payload);
  if (parts.significand == 0) {
    output = {false, 0};
    return true;
  }
  std::uint64_t magnitude = 0;
  if (parts.exponent2 >= 0) {
    if (bitLength(parts.significand) + parts.exponent2 > 64) return false;
    magnitude = parts.significand << parts.exponent2;
  } else {
    const auto shift = -parts.exponent2;
    if (shift >= 64) return false;
    const auto discardedMask = shift == 0 ? 0 : ((std::uint64_t{1} << shift) - 1);
    if ((parts.significand & discardedMask) != 0) return false;
    magnitude = parts.significand >> shift;
  }
  output = {parts.negative, magnitude};
  return true;
}

int comparePositiveFloatToInteger(const FloatParts& value, std::uint64_t integer) noexcept {
  if (value.significand == 0) return integer == 0 ? 0 : -1;
  if (integer == 0) return 1;
  if (value.exponent2 >= 0) {
    const auto floatBits = bitLength(value.significand) + value.exponent2;
    const auto integerBits = bitLength(integer);
    if (floatBits != integerBits) return floatBits < integerBits ? -1 : 1;
    const auto shifted = value.significand << value.exponent2;
    return shifted == integer ? 0 : (shifted < integer ? -1 : 1);
  }
  const auto shift = -value.exponent2;
  const auto leftBits = bitLength(value.significand);
  const auto rightBits = bitLength(integer) + shift;
  if (leftBits != rightBits) return leftBits < rightBits ? -1 : 1;
  const auto shiftedInteger = integer << shift;
  return value.significand == shiftedInteger ? 0 : (value.significand < shiftedInteger ? -1 : 1);
}

int compareIntegerFloat(IntegerValue integer, const FloatParts& floating) noexcept {
  const auto floatNegative = floating.negative && floating.significand != 0;
  const auto intNegative = integer.negative && integer.magnitude != 0;
  if (intNegative != floatNegative) return intNegative ? -1 : 1;
  const auto floatVsInteger = comparePositiveFloatToInteger(floating, integer.magnitude);
  return intNegative ? floatVsInteger : -floatVsInteger;
}

class RoundToNearest final {
public:
  RoundToNearest() noexcept : previous_(std::fegetround()) {
    ready_ = previous_ != -1
        && (previous_ == FE_TONEAREST || std::fesetround(FE_TONEAREST) == 0);
  }
  ~RoundToNearest() {
    if (!restored_ && ready_ && previous_ != FE_TONEAREST) std::fesetround(previous_);
  }
  bool ready() const noexcept { return ready_; }
  bool restore() noexcept {
    if (!ready_ || restored_) return false;
    restored_ = true;
    return previous_ == FE_TONEAREST || std::fesetround(previous_) == 0;
  }
private:
  int previous_;
  bool ready_ = false;
  bool restored_ = false;
};

std::uint64_t floatPayload(float value) noexcept {
  return std::bit_cast<std::uint32_t>(value);
}

std::uint64_t floatPayload(double value) noexcept {
  return std::bit_cast<std::uint64_t>(value);
}

bool integerToFloat(std::int32_t targetType, IntegerValue integer, std::uint64_t& payload) noexcept {
  RoundToNearest rounding;
  if (!rounding.ready()) return false;
  bool finite = false;
  if (targetType == kFloat32) {
    const auto magnitude = static_cast<float>(integer.magnitude);
    const auto value = integer.negative ? -magnitude : magnitude;
    finite = std::isfinite(value);
    payload = floatPayload(value);
  } else {
    const auto magnitude = static_cast<double>(integer.magnitude);
    const auto value = integer.negative ? -magnitude : magnitude;
    finite = std::isfinite(value);
    payload = floatPayload(value);
  }
  IntegerValue roundTrip{};
  const auto exact = finite
      && floatToInteger(targetType, payload, roundTrip)
      && compareInteger(integer, roundTrip) == 0;
  return rounding.restore() && exact;
}

bool convertValue(
    std::int32_t sourceType,
    std::uint64_t sourcePayload,
    std::int32_t targetType,
    std::uint64_t& targetPayload) noexcept {
  if (!payloadCanonical(sourceType, sourcePayload) || !typeInfo(targetType).valid) return false;
  if (sourceType == targetType) {
    targetPayload = sourcePayload;
    return true;
  }
  const auto sourceInfo = typeInfo(sourceType);
  const auto targetInfo = typeInfo(targetType);
  if (!sourceInfo.floating && !targetInfo.floating) {
    return encodeInteger(targetType, decodeInteger(sourceType, sourcePayload), targetPayload);
  }
  if (!sourceInfo.floating) {
    return integerToFloat(targetType, decodeInteger(sourceType, sourcePayload), targetPayload);
  }
  if (!targetInfo.floating) {
    IntegerValue integer{};
    return floatToInteger(sourceType, sourcePayload, integer)
        && encodeInteger(targetType, integer, targetPayload);
  }
  RoundToNearest rounding;
  if (!rounding.ready()) return false;
  if (sourceType == kFloat32) {
    const auto source = std::bit_cast<float>(static_cast<std::uint32_t>(sourcePayload));
    const auto target = static_cast<double>(source);
    targetPayload = floatPayload(target);
    return rounding.restore();
  }
  const auto source = std::bit_cast<double>(sourcePayload);
  const auto target = static_cast<float>(source);
  const auto finite = std::isfinite(target);
  const auto expanded = static_cast<double>(target);
  const auto exact = finite && expanded == source
      && (source != 0 || std::signbit(expanded) == std::signbit(source));
  targetPayload = floatPayload(target);
  return rounding.restore() && exact;
}

std::int32_t signedTypeForBits(int bits) noexcept {
  if (bits <= 8) return kInt8;
  if (bits <= 16) return kInt16;
  if (bits <= 32) return kInt32;
  if (bits <= 64) return kInt64;
  return 0;
}

std::int32_t integerType(bool signedInteger, int bits) noexcept {
  if (signedInteger) return signedTypeForBits(bits);
  if (bits == 8) return kUInt8;
  if (bits == 16) return kUInt16;
  if (bits == 32) return kUInt32;
  if (bits == 64) return kUInt64;
  return 0;
}

std::int32_t promotedType(std::int32_t leftType, std::int32_t rightType) noexcept {
  const auto left = typeInfo(leftType);
  const auto right = typeInfo(rightType);
  if (!left.valid || !right.valid) return 0;
  if (left.floating || right.floating) {
    if (left.floating && right.floating) return left.bits >= right.bits ? leftType : rightType;
    const auto floatInfo = left.floating ? left : right;
    const auto integerInfo = left.floating ? right : left;
    if (floatInfo.bits == 32) return integerInfo.bits <= 16 ? kFloat32 : 0;
    return integerInfo.bits <= 32 ? kFloat64 : 0;
  }
  if (left.signedInteger == right.signedInteger) {
    return integerType(left.signedInteger, std::max(left.bits, right.bits));
  }
  const auto signedBits = left.signedInteger ? left.bits : right.bits;
  const auto unsignedBits = left.signedInteger ? right.bits : left.bits;
  for (const int candidate : {8, 16, 32, 64}) {
    if (candidate >= signedBits && candidate > unsignedBits) return signedTypeForBits(candidate);
  }
  return 0;
}

bool addInteger(IntegerValue left, IntegerValue right, IntegerValue& result) noexcept {
  if (left.negative == right.negative) {
    if (right.magnitude > UINT64_MAX - left.magnitude) return false;
    result = {left.negative, left.magnitude + right.magnitude};
    return true;
  }
  if (left.magnitude >= right.magnitude) {
    result = {left.negative, left.magnitude - right.magnitude};
  } else {
    result = {right.negative, right.magnitude - left.magnitude};
  }
  if (result.magnitude == 0) result.negative = false;
  return true;
}

bool multiplyInteger(IntegerValue left, IntegerValue right, IntegerValue& result) noexcept {
  if (left.magnitude != 0 && right.magnitude > UINT64_MAX / left.magnitude) return false;
  result = {left.negative != right.negative, left.magnitude * right.magnitude};
  if (result.magnitude == 0) result.negative = false;
  return true;
}

bool calculateInteger(
    std::int32_t operation,
    std::int32_t resultType,
    IntegerValue left,
    IntegerValue right,
    std::uint64_t& payload) noexcept {
  const auto info = typeInfo(resultType);
  const auto signedOverflowDivision = info.signedInteger
      && left.negative
      && left.magnitude == allowedMagnitude(info, true)
      && right.negative
      && right.magnitude == 1;
  if ((operation == kDivide || operation == kModulo) && signedOverflowDivision) return false;
  IntegerValue value{};
  switch (operation) {
    case kAdd:
      if (!addInteger(left, right, value)) return false;
      break;
    case kSubtract:
      if (right.magnitude != 0) right.negative = !right.negative;
      if (!addInteger(left, right, value)) return false;
      break;
    case kMultiply:
      if (!multiplyInteger(left, right, value)) return false;
      break;
    case kDivide:
      if (right.magnitude == 0) return false;
      value = {left.negative != right.negative, left.magnitude / right.magnitude};
      break;
    case kModulo:
      if (right.magnitude == 0) return false;
      value = {left.negative, left.magnitude % right.magnitude};
      break;
    case kMinimum:
      value = compareInteger(left, right) <= 0 ? left : right;
      break;
    case kMaximum:
      value = compareInteger(left, right) >= 0 ? left : right;
      break;
    default:
      return false;
  }
  return encodeInteger(resultType, value, payload);
}

template <typename Float>
bool calculateFloat(std::int32_t operation, Float left, Float right, Float& result) noexcept {
  RoundToNearest rounding;
  if (!rounding.ready()) return false;
  bool valid = true;
  switch (operation) {
    case kAdd: result = left + right; break;
    case kSubtract: result = left - right; break;
    case kMultiply: result = left * right; break;
    case kDivide:
      if (right == static_cast<Float>(0)) valid = false;
      else result = left / right;
      break;
    case kMinimum:
      result = left <= right ? left : right;
      break;
    case kMaximum:
      result = left >= right ? left : right;
      break;
    default: valid = false; break;
  }
  const auto finite = valid && std::isfinite(result);
  return rounding.restore() && finite;
}

int compareValues(
    std::int32_t leftType,
    std::uint64_t leftPayload,
    std::int32_t rightType,
    std::uint64_t rightPayload) noexcept {
  const auto leftInfo = typeInfo(leftType);
  const auto rightInfo = typeInfo(rightType);
  if (!leftInfo.floating && !rightInfo.floating) {
    return compareInteger(decodeInteger(leftType, leftPayload), decodeInteger(rightType, rightPayload));
  }
  if (leftInfo.floating && rightInfo.floating) {
    const auto left = leftType == kFloat32
        ? static_cast<double>(std::bit_cast<float>(static_cast<std::uint32_t>(leftPayload)))
        : std::bit_cast<double>(leftPayload);
    const auto right = rightType == kFloat32
        ? static_cast<double>(std::bit_cast<float>(static_cast<std::uint32_t>(rightPayload)))
        : std::bit_cast<double>(rightPayload);
    return left == right ? 0 : (left < right ? -1 : 1);
  }
  if (!leftInfo.floating) {
    return compareIntegerFloat(decodeInteger(leftType, leftPayload), decodeFloat(rightType, rightPayload));
  }
  return -compareIntegerFloat(decodeInteger(rightType, rightPayload), decodeFloat(leftType, leftPayload));
}

int digitValue(char value) noexcept {
  if (value >= '0' && value <= '9') return value - '0';
  if (value >= 'a' && value <= 'z') return value - 'a' + 10;
  if (value >= 'A' && value <= 'Z') return value - 'A' + 10;
  return -1;
}

bool parseIntegerText(
    std::string_view text,
    std::int32_t type,
    std::uint32_t radix,
    std::uint64_t& payload) noexcept {
  const auto info = typeInfo(type);
  if (info.floating || radix < 2 || radix > 36 || text.empty() || text.size() > 66) return false;
  bool negative = false;
  std::size_t position = 0;
  if (text.front() == '-') {
    if (!info.signedInteger || text.size() == 1) return false;
    negative = true;
    position = 1;
  }
  const auto limit = allowedMagnitude(info, negative);
  std::uint64_t magnitude = 0;
  for (; position < text.size(); ++position) {
    const auto digit = digitValue(text[position]);
    if (digit < 0 || static_cast<std::uint32_t>(digit) >= radix) return false;
    if (magnitude > (limit - static_cast<std::uint64_t>(digit)) / radix) return false;
    magnitude = magnitude * radix + static_cast<std::uint64_t>(digit);
  }
  return encodeInteger(type, {negative, magnitude}, payload);
}

struct DecimalGrammar {
  bool negative;
  bool nonzero;
  int effectiveExponent;
};

bool validateDecimalGrammar(std::string_view text, DecimalGrammar& grammar) noexcept {
  if (text.empty() || text.size() > 128) return false;
  std::size_t position = 0;
  grammar = {false, false, 0};
  if (text[position] == '-') {
    grammar.negative = true;
    if (++position == text.size()) return false;
  }
  const auto integerStart = position;
  if (text[position] == '0') {
    ++position;
    if (position < text.size() && text[position] >= '0' && text[position] <= '9') return false;
  } else if (text[position] >= '1' && text[position] <= '9') {
    grammar.nonzero = true;
    while (position < text.size() && text[position] >= '0' && text[position] <= '9') ++position;
  } else {
    return false;
  }
  const auto integerDigits = static_cast<int>(position - integerStart);
  int firstNonzeroFraction = -1;
  if (position < text.size() && text[position] == '.') {
    const auto fractionStart = ++position;
    while (position < text.size() && text[position] >= '0' && text[position] <= '9') {
      if (text[position] != '0' && firstNonzeroFraction < 0) {
        firstNonzeroFraction = static_cast<int>(position - fractionStart);
        grammar.nonzero = true;
      }
      ++position;
    }
    if (position == fractionStart) return false;
  }
  int explicitExponent = 0;
  if (position < text.size() && (text[position] == 'e' || text[position] == 'E')) {
    ++position;
    bool exponentNegative = false;
    if (position < text.size() && (text[position] == '+' || text[position] == '-')) {
      exponentNegative = text[position] == '-';
      ++position;
    }
    const auto exponentStart = position;
    while (position < text.size() && text[position] >= '0' && text[position] <= '9') {
      if (position - exponentStart >= 6) return false;
      explicitExponent = explicitExponent * 10 + (text[position] - '0');
      ++position;
    }
    if (position == exponentStart || explicitExponent > 100000) return false;
    if (exponentNegative) explicitExponent = -explicitExponent;
  }
  if (position != text.size()) return false;
  grammar.effectiveExponent = explicitExponent;
  if (text[integerStart] != '0') grammar.effectiveExponent += integerDigits - 1;
  else if (firstNonzeroFraction >= 0) grammar.effectiveExponent -= firstNonzeroFraction + 1;
  return true;
}

template <typename Float>
bool parseFloatingText(std::string_view text, const DecimalGrammar& grammar, std::uint64_t& payload) noexcept {
  RoundToNearest rounding;
  if (!rounding.ready()) return false;
  Float value = 0;
  const auto result = std::from_chars(text.data(), text.data() + text.size(), value, std::chars_format::general);
  if (result.ec == std::errc::result_out_of_range) {
    const auto underflowLimit = std::is_same_v<Float, float> ? -46 : -324;
    if (grammar.nonzero && grammar.effectiveExponent <= underflowLimit) {
      value = grammar.negative ? -static_cast<Float>(0) : static_cast<Float>(0);
    } else {
      rounding.restore();
      return false;
    }
  } else if (result.ec != std::errc{} || result.ptr != text.data() + text.size()) {
    rounding.restore();
    return false;
  }
  if (!std::isfinite(value)) {
    rounding.restore();
    return false;
  }
  if (value == static_cast<Float>(0) && grammar.negative) value = -static_cast<Float>(0);
  payload = floatPayload(value);
  return rounding.restore();
}

std::string formatIntegerValue(IntegerValue value, std::uint32_t radix) {
  constexpr char digits[] = "0123456789abcdefghijklmnopqrstuvwxyz";
  char reversed[66]{};
  std::size_t count = 0;
  do {
    reversed[count++] = digits[value.magnitude % radix];
    value.magnitude /= radix;
  } while (value.magnitude != 0);
  std::string output;
  output.reserve(count + (value.negative ? 1 : 0));
  if (value.negative) output.push_back('-');
  while (count != 0) output.push_back(reversed[--count]);
  return output;
}

bool parseExponent(std::string_view text, int& exponent) noexcept {
  bool negative = false;
  if (!text.empty() && (text.front() == '+' || text.front() == '-')) {
    negative = text.front() == '-';
    text.remove_prefix(1);
  }
  if (text.empty()) return false;
  unsigned magnitude = 0;
  const auto parsed = std::from_chars(text.data(), text.data() + text.size(), magnitude);
  if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size()) return false;
  exponent = negative ? -static_cast<int>(magnitude) : static_cast<int>(magnitude);
  return true;
}

std::string normalizeExponent(std::string value) {
  const auto exponentAt = value.find_first_of("eE");
  if (exponentAt == std::string::npos) return value;
  const auto exponentText = std::string_view(value).substr(exponentAt + 1);
  int exponent = 0;
  if (!parseExponent(exponentText, exponent)) return value;
  auto mantissa = value.substr(0, exponentAt);
  const auto sign = exponent < 0 ? '-' : '+';
  const auto magnitude = static_cast<unsigned>(exponent < 0 ? -exponent : exponent);
  auto normalized = mantissa + "e" + sign;
  if (magnitude < 10) normalized.push_back('0');
  normalized += std::to_string(magnitude);
  return normalized;
}

std::string expandScientific(std::string scientific, int exponent) {
  const auto exponentAt = scientific.find_first_of("eE");
  auto mantissa = scientific.substr(0, exponentAt);
  bool negative = !mantissa.empty() && mantissa.front() == '-';
  if (negative) mantissa.erase(mantissa.begin());
  mantissa.erase(std::remove(mantissa.begin(), mantissa.end(), '.'), mantissa.end());
  const auto decimalPosition = 1 + exponent;
  std::string output = negative ? "-" : "";
  if (decimalPosition <= 0) {
    output += "0.";
    output.append(static_cast<std::size_t>(-decimalPosition), '0');
    output += mantissa;
  } else if (decimalPosition >= static_cast<int>(mantissa.size())) {
    output += mantissa;
    output.append(static_cast<std::size_t>(decimalPosition - static_cast<int>(mantissa.size())), '0');
  } else {
    output += mantissa.substr(0, static_cast<std::size_t>(decimalPosition));
    output.push_back('.');
    output += mantissa.substr(static_cast<std::size_t>(decimalPosition));
  }
  return output;
}

template <typename Float>
bool formatFloatingValue(Float value, std::int32_t notation, std::uint32_t precision, std::string& output) {
  char buffer[512]{};
  std::to_chars_result result{};
  if (notation == kShortest) {
    if (value == static_cast<Float>(0)) {
      output = std::signbit(value) ? "-0" : "0";
      return true;
    }
    result = std::to_chars(buffer, buffer + sizeof(buffer), value, std::chars_format::scientific);
    if (result.ec != std::errc{}) return false;
    std::string scientific(buffer, result.ptr);
    const auto exponentAt = scientific.find_first_of("eE");
    int exponent = 0;
    const auto exponentText = std::string_view(scientific).substr(exponentAt + 1);
    if (!parseExponent(exponentText, exponent)) return false;
    output = exponent >= -3 && exponent < 7
        ? expandScientific(scientific, exponent)
        : normalizeExponent(scientific);
    return true;
  }
  const auto style = notation == kFixed ? std::chars_format::fixed : std::chars_format::scientific;
  result = std::to_chars(buffer, buffer + sizeof(buffer), value, style, static_cast<int>(precision));
  if (result.ec != std::errc{}) return false;
  output.assign(buffer, result.ptr);
  if (notation == kScientific) output = normalizeExponent(output);
  return true;
}

bool makeFormatted(
    std::int32_t type,
    std::uint64_t payload,
    std::uint32_t radix,
    std::int32_t notation,
    std::uint32_t precision,
    std::string& output) {
  if (!payloadCanonical(type, payload)) return false;
  const auto info = typeInfo(type);
  if (!info.floating) {
    if (notation != kShortest || radix < 2 || radix > 36 || precision != 0) return false;
    output = formatIntegerValue(decodeInteger(type, payload), radix);
    return true;
  }
  if (radix != 10 || notation < kShortest || notation > kScientific) return false;
  if (notation == kShortest && precision != 0) return false;
  if (type == kFloat32 && precision > 9) return false;
  if (type == kFloat64 && precision > 17) return false;
  RoundToNearest rounding;
  if (!rounding.ready()) return false;
  bool formatted = false;
  if (type == kFloat32) {
    formatted = formatFloatingValue(
        std::bit_cast<float>(static_cast<std::uint32_t>(payload)), notation, precision, output);
  } else {
    formatted = formatFloatingValue(std::bit_cast<double>(payload), notation, precision, output);
  }
  return rounding.restore() && formatted;
}

} // namespace

std::int32_t validatePayload(
    NumericCore* context, std::int32_t type, std::uint64_t payload) noexcept {
  if (context == nullptr) return kNotInitialized;
  return payloadCanonical(type, payload) ? kOk : kInvalidArg;
}

std::int32_t convert(
    NumericCore* context,
    std::int32_t sourceType,
    std::uint64_t sourcePayload,
    std::int32_t targetType,
    std::uint64_t* output) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (output == nullptr) return kNullPtr;
  std::uint64_t converted = 0;
  if (!convertValue(sourceType, sourcePayload, targetType, converted)) return kInvalidArg;
  *output = converted;
  return kOk;
}

std::int32_t unary(
    NumericCore* context,
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (output == nullptr) return kNullPtr;
  if (!payloadCanonical(type, input)) return kInvalidArg;
  const auto info = typeInfo(type);
  std::uint64_t result = 0;
  if (info.floating) {
    if (operation == kNegate) {
      result = input ^ (std::uint64_t{1} << (info.bits - 1));
    } else if (operation == kAbsolute) {
      result = input & ~(std::uint64_t{1} << (info.bits - 1));
    } else {
      return kInvalidArg;
    }
  } else {
    if (!info.signedInteger || (operation != kNegate && operation != kAbsolute)) return kInvalidArg;
    auto value = decodeInteger(type, input);
    if (operation == kNegate && value.magnitude != 0) value.negative = !value.negative;
    if (operation == kAbsolute) value.negative = false;
    if (!encodeInteger(type, value, result)) return kInvalidArg;
  }
  *output = result;
  return kOk;
}

std::int32_t binary(
    NumericCore* context,
    std::int32_t operation,
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* outputType,
    std::uint64_t* output) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (outputType == nullptr || output == nullptr) return kNullPtr;
  if (!payloadCanonical(leftType, left) || !payloadCanonical(rightType, right)) return kInvalidArg;
  if (operation < kAdd || operation > kMaximum || operation == kNegate || operation == kAbsolute) {
    return kInvalidArg;
  }
  const auto resultType = promotedType(leftType, rightType);
  if (resultType == 0 || (operation == kModulo && typeInfo(resultType).floating)) return kInvalidArg;
  std::uint64_t convertedLeft = 0;
  std::uint64_t convertedRight = 0;
  if (!convertValue(leftType, left, resultType, convertedLeft)
      || !convertValue(rightType, right, resultType, convertedRight)) return kInvalidArg;
  std::uint64_t resultPayload = 0;
  const auto resultInfo = typeInfo(resultType);
  bool successful = false;
  if (!resultInfo.floating) {
    successful = calculateInteger(
        operation,
        resultType,
        decodeInteger(resultType, convertedLeft),
        decodeInteger(resultType, convertedRight),
        resultPayload);
  } else if (resultType == kFloat32) {
    const auto leftValue = std::bit_cast<float>(static_cast<std::uint32_t>(convertedLeft));
    const auto rightValue = std::bit_cast<float>(static_cast<std::uint32_t>(convertedRight));
    float result = 0;
    successful = calculateFloat(operation, leftValue, rightValue, result);
    if (successful) resultPayload = floatPayload(result);
  } else {
    const auto leftValue = std::bit_cast<double>(convertedLeft);
    const auto rightValue = std::bit_cast<double>(convertedRight);
    double result = 0;
    successful = calculateFloat(operation, leftValue, rightValue, result);
    if (successful) resultPayload = floatPayload(result);
  }
  if (!successful || !payloadCanonical(resultType, resultPayload)) return kInvalidArg;
  *outputType = resultType;
  *output = resultPayload;
  return kOk;
}

std::int32_t compare(
    NumericCore* context,
    std::int32_t leftType,
    std::uint64_t left,
    std::int32_t rightType,
    std::uint64_t right,
    std::int32_t* order) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (order == nullptr) return kNullPtr;
  if (!payloadCanonical(leftType, left) || !payloadCanonical(rightType, right)) return kInvalidArg;
  const auto result = compareValues(leftType, left, rightType, right);
  *order = result < 0 ? -1 : (result > 0 ? 1 : 0);
  return kOk;
}

std::int32_t clamp(
    NumericCore* context,
    std::int32_t type,
    std::uint64_t value,
    std::uint64_t minimum,
    std::uint64_t maximum,
    std::uint64_t* output) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (output == nullptr) return kNullPtr;
  if (!payloadCanonical(type, value)
      || !payloadCanonical(type, minimum)
      || !payloadCanonical(type, maximum)) return kInvalidArg;
  if (compareValues(type, minimum, type, maximum) > 0) return kInvalidArg;
  auto result = value;
  if (compareValues(type, result, type, minimum) < 0) result = minimum;
  if (compareValues(type, result, type, maximum) > 0) result = maximum;
  *output = result;
  return kOk;
}

std::int32_t parse(
    NumericCore* context,
    const char* text,
    std::uint64_t length,
    std::int32_t type,
    std::uint32_t radix,
    std::uint64_t* output) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (output == nullptr || (text == nullptr && length != 0)) return kNullPtr;
  const auto info = typeInfo(type);
  if (!info.valid) return kInvalidArg;
  const auto maximumLength = info.floating ? std::uint64_t{128} : std::uint64_t{66};
  if (length > maximumLength || length > std::numeric_limits<std::size_t>::max()) return kInvalidArg;
  const std::string_view input(text == nullptr ? "" : text, static_cast<std::size_t>(length));
  std::uint64_t parsed = 0;
  if (!info.floating) {
    if (!parseIntegerText(input, type, radix, parsed)) return kInvalidArg;
  } else {
    if (radix != 10) return kInvalidArg;
    DecimalGrammar grammar{};
    if (!validateDecimalGrammar(input, grammar)) return kInvalidArg;
    const auto successful = type == kFloat32
        ? parseFloatingText<float>(input, grammar, parsed)
        : parseFloatingText<double>(input, grammar, parsed);
    if (!successful) return kInvalidArg;
  }
  *output = parsed;
  return kOk;
}

std::int32_t format(
    NumericCore* context,
    std::int32_t type,
    std::uint64_t payload,
    std::uint32_t radix,
    std::int32_t notation,
    std::uint32_t precision,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (requiredLength == nullptr) return kNullPtr;
  try {
    std::string formatted;
    if (!makeFormatted(type, payload, radix, notation, precision, formatted)) return kInvalidArg;
    const auto required = static_cast<std::uint64_t>(formatted.size());
    if (output == nullptr && capacity == 0) {
      *requiredLength = required;
      return kOk;
    }
    if (capacity < required) {
      *requiredLength = required;
      return kBufferTooSmall;
    }
    if (output == nullptr) {
      return kNullPtr;
    }
    if (required != 0) std::memcpy(output, formatted.data(), formatted.size());
    *requiredLength = required;
    return kOk;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

} // namespace ofsl::numeric

#include <array>
#include <cfenv>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <string>
#include <string_view>

static_assert(std::numeric_limits<float>::radix == 2);
static_assert(std::numeric_limits<double>::radix == 2);
static_assert(std::numeric_limits<float>::min_exponent == -125);
static_assert(std::numeric_limits<float>::max_exponent == 128);
static_assert(std::numeric_limits<double>::min_exponent == -1021);
static_assert(std::numeric_limits<double>::max_exponent == 1024);
static_assert(std::numeric_limits<float>::is_iec559);
static_assert(std::numeric_limits<double>::is_iec559);

namespace oracle {

constexpr std::string_view kReferenceProfile = "Ryu finite profile + Numeric signed-zero override";
constexpr std::string_view kReferenceRevision = "SPEC-OFSTD-Numeric@1.3 / oracle-v1";

constexpr std::int32_t kOk = 0;
constexpr std::int32_t kNullPtr = -1;
constexpr std::int32_t kInvalidArg = -2;
constexpr std::int32_t kBufferTooSmall = -3;
constexpr std::int32_t kNotInitialized = -4;

enum Type : std::int32_t {
  kInt8 = 1, kUInt8 = 2, kInt16 = 3, kUInt16 = 4, kInt32 = 5,
  kUInt32 = 6, kInt64 = 7, kUInt64 = 8, kFloat32 = 9, kFloat64 = 10,
};

enum Operation : std::int32_t {
  kAdd = 1, kSubtract = 2, kMultiply = 3, kDivide = 4, kModulo = 5,
  kNegate = 6, kAbsolute = 7, kMinimum = 8, kMaximum = 9,
};

enum Notation : std::int32_t {
  kShortest = 1, kFixed = 2, kScientific = 3,
};

struct PayloadCase {
  const char* label;
  std::int32_t type;
  std::uint64_t payload;
  std::int32_t status;
};

constexpr auto kPayloadCases = std::to_array<PayloadCase>({
  {"int8-positive-canonical", kInt8, 0x7fULL, kOk},
  {"int8-negative-sign-extended", kInt8, 0xffffffffffffffffULL, kOk},
  {"int8-dirty-high", kInt8, 0xffULL, kInvalidArg},
  {"uint8-canonical", kUInt8, 0xffULL, kOk},
  {"uint8-dirty-high", kUInt8, 0x100ULL, kInvalidArg},
  {"int16-negative-sign-extended", kInt16, 0xfffffffffffffffeULL, kOk},
  {"int16-dirty-high", kInt16, 0xffffULL, kInvalidArg},
  {"uint16-dirty-high", kUInt16, 0x10000ULL, kInvalidArg},
  {"int32-negative-sign-extended", kInt32, 0xffffffffffffffffULL, kOk},
  {"int32-dirty-high", kInt32, 0x00000000ffffffffULL, kInvalidArg},
  {"uint32-maximum", kUInt32, 0xffffffffULL, kOk},
  {"uint32-dirty-high", kUInt32, 0x0000000100000000ULL, kInvalidArg},
  {"int64-minimum", kInt64, 0x8000000000000000ULL, kOk},
  {"int64-maximum", kInt64, 0x7fffffffffffffffULL, kOk},
  {"uint64-minimum", kUInt64, 0, kOk},
  {"uint64-maximum", kUInt64, 0xffffffffffffffffULL, kOk},
  {"float32-finite", kFloat32, 0x000000003f800000ULL, kOk},
  {"float32-negative-zero", kFloat32, 0x0000000080000000ULL, kOk},
  {"float32-dirty-high", kFloat32, 0x000000013f800000ULL, kInvalidArg},
  {"float32-infinity", kFloat32, 0x000000007f800000ULL, kInvalidArg},
  {"float32-nan", kFloat32, 0x000000007fc00000ULL, kInvalidArg},
  {"float64-finite", kFloat64, 0x3ff0000000000000ULL, kOk},
  {"float64-infinity", kFloat64, 0x7ff0000000000000ULL, kInvalidArg},
  {"float64-nan", kFloat64, 0x7ff8000000000000ULL, kInvalidArg},
  {"unknown-type", 11, 0, kInvalidArg},
});

struct ConversionCase {
  const char* label;
  std::int32_t sourceType;
  std::uint64_t sourcePayload;
  std::int32_t targetType;
  std::int32_t status;
  std::uint64_t expectedPayload;
};

constexpr auto kConversionCases = std::to_array<ConversionCase>({
  {"same-type-preserves-negative-zero", kFloat64, 0x8000000000000000ULL, kFloat64, kOk, 0x8000000000000000ULL},
  {"signed-widen", kInt8, 0xffffffffffffffffULL, kInt16, kOk, 0xffffffffffffffffULL},
  {"unsigned-widen", kUInt8, 0xffULL, kInt16, kOk, 0xffULL},
  {"integer-range-reject", kUInt16, 0xffffULL, kInt16, kInvalidArg, 0},
  {"int-to-float32-exact", kInt32, 0x01000000ULL, kFloat32, kOk, 0x000000004b800000ULL},
  {"int-to-float32-inexact", kInt32, 0x01000001ULL, kFloat32, kInvalidArg, 0},
  {"int-to-float64-exact", kInt64, 0x0020000000000000ULL, kFloat64, kOk, 0x4340000000000000ULL},
  {"int-to-float64-inexact", kInt64, 0x0020000000000001ULL, kFloat64, kInvalidArg, 0},
  {"float32-to-int-exact", kFloat32, 0x000000003f800000ULL, kInt32, kOk, 1},
  {"float32-fraction-reject", kFloat32, 0x000000003fc00000ULL, kInt32, kInvalidArg, 0},
  {"float32-to-float64-negative-zero", kFloat32, 0x0000000080000000ULL, kFloat64, kOk, 0x8000000000000000ULL},
  {"float64-to-float32-exact", kFloat64, 0x3ff8000000000000ULL, kFloat32, kOk, 0x000000003fc00000ULL},
  {"float64-to-float32-inexact", kFloat64, 0x3ff0000000000001ULL, kFloat32, kInvalidArg, 0},
  {"nonfinite-source-reject", kFloat64, 0x7ff0000000000000ULL, kFloat32, kInvalidArg, 0},
});

struct UnaryCase {
  const char* label;
  std::int32_t operation;
  std::int32_t type;
  std::uint64_t input;
  std::int32_t status;
  std::uint64_t expected;
};

constexpr auto kUnaryCases = std::to_array<UnaryCase>({
  {"negate-int", kNegate, kInt32, 1, kOk, 0xffffffffffffffffULL},
  {"absolute-int", kAbsolute, kInt32, 0xffffffffffffffffULL, kOk, 1},
  {"negate-unsigned-reject", kNegate, kUInt32, 1, kInvalidArg, 0},
  {"absolute-unsigned-reject", kAbsolute, kUInt8, 1, kInvalidArg, 0},
  {"negate-min-overflow", kNegate, kInt8, 0xffffffffffffff80ULL, kInvalidArg, 0},
  {"absolute-min-overflow", kAbsolute, kInt64, 0x8000000000000000ULL, kInvalidArg, 0},
  {"negate-positive-zero", kNegate, kFloat64, 0, kOk, 0x8000000000000000ULL},
  {"absolute-negative-zero", kAbsolute, kFloat64, 0x8000000000000000ULL, kOk, 0},
  {"wrong-unary-op", kAdd, kInt32, 1, kInvalidArg, 0},
});

constexpr std::array<std::array<std::int32_t, 10>, 10> kPromotion = {{
  {{kInt8, kInt16, kInt16, kInt32, kInt32, kInt64, kInt64, 0, kFloat32, kFloat64}},
  {{kInt16, kUInt8, kInt16, kUInt16, kInt32, kUInt32, kInt64, kUInt64, kFloat32, kFloat64}},
  {{kInt16, kInt16, kInt16, kInt32, kInt32, kInt64, kInt64, 0, kFloat32, kFloat64}},
  {{kInt32, kUInt16, kInt32, kUInt16, kInt32, kUInt32, kInt64, kUInt64, kFloat32, kFloat64}},
  {{kInt32, kInt32, kInt32, kInt32, kInt32, kInt64, kInt64, 0, 0, kFloat64}},
  {{kInt64, kUInt32, kInt64, kUInt32, kInt64, kUInt32, kInt64, kUInt64, 0, kFloat64}},
  {{kInt64, kInt64, kInt64, kInt64, kInt64, kInt64, kInt64, 0, 0, 0}},
  {{0, kUInt64, 0, kUInt64, 0, kUInt64, 0, kUInt64, 0, 0}},
  {{kFloat32, kFloat32, kFloat32, kFloat32, 0, 0, 0, 0, kFloat32, kFloat64}},
  {{kFloat64, kFloat64, kFloat64, kFloat64, kFloat64, kFloat64, 0, 0, kFloat64, kFloat64}},
}};

constexpr auto kPromotionOperations = std::to_array<std::int32_t>({
  kAdd, kSubtract, kMultiply, kDivide, kMinimum, kMaximum,
});

constexpr std::uint64_t smallPayload(std::int32_t type, std::uint32_t value) {
  if (type == kFloat32) {
    return value == 0 ? 0 : (value == 1 ? 0x000000003f800000ULL : 0x0000000040000000ULL);
  }
  if (type == kFloat64) {
    return value == 0 ? 0 : (value == 1 ? 0x3ff0000000000000ULL : 0x4000000000000000ULL);
  }
  return value;
}

constexpr std::uint64_t expectedPromotionPayload(std::int32_t operation, std::int32_t type) {
  return smallPayload(type, operation == kAdd ? 2U : (operation == kSubtract ? 0U : 1U));
}

struct BinaryCase {
  const char* label;
  std::int32_t operation;
  std::int32_t leftType;
  std::uint64_t left;
  std::int32_t rightType;
  std::uint64_t right;
  std::int32_t status;
  std::int32_t expectedType;
  std::uint64_t expectedPayload;
};

constexpr auto kBinaryCases = std::to_array<BinaryCase>({
  {"add", kAdd, kInt32, 2, kInt32, 3, kOk, kInt32, 5},
  {"subtract", kSubtract, kInt32, 2, kInt32, 3, kOk, kInt32, 0xffffffffffffffffULL},
  {"multiply", kMultiply, kUInt16, 7, kUInt16, 6, kOk, kUInt16, 42},
  {"divide-truncates-zero", kDivide, kInt32, 0xfffffffffffffffbULL, kInt32, 2, kOk, kInt32, 0xfffffffffffffffeULL},
  {"modulo-dividend-sign", kModulo, kInt32, 0xfffffffffffffffbULL, kInt32, 2, kOk, kInt32, 0xffffffffffffffffULL},
  {"minimum", kMinimum, kInt16, 3, kUInt16, 4, kOk, kInt32, 3},
  {"maximum", kMaximum, kInt16, 3, kUInt16, 4, kOk, kInt32, 4},
  {"integer-overflow", kAdd, kInt8, 0x7fULL, kInt8, 1, kInvalidArg, 0, 0},
  {"divide-zero", kDivide, kInt32, 1, kInt32, 0, kInvalidArg, 0, 0},
  {"min-div-minus-one", kDivide, kInt32, 0xffffffff80000000ULL, kInt32, 0xffffffffffffffffULL, kInvalidArg, 0, 0},
  {"float-overflow", kMultiply, kFloat32, 0x000000007f7fffffULL, kFloat32, 0x0000000040000000ULL, kInvalidArg, 0, 0},
  {"modulo-float-reject", kModulo, kFloat64, 0x3ff0000000000000ULL, kFloat64, 0x3ff0000000000000ULL, kInvalidArg, 0, 0},
  {"add-negative-zero", kAdd, kFloat64, 0x8000000000000000ULL, kFloat64, 0x8000000000000000ULL, kOk, kFloat64, 0x8000000000000000ULL},
  {"add-mixed-zero", kAdd, kFloat64, 0x8000000000000000ULL, kFloat64, 0, kOk, kFloat64, 0},
  {"subtract-zero", kSubtract, kFloat64, 0x8000000000000000ULL, kFloat64, 0, kOk, kFloat64, 0x8000000000000000ULL},
  {"multiply-zero-sign-xor", kMultiply, kFloat64, 0x8000000000000000ULL, kFloat64, 0xbff0000000000000ULL, kOk, kFloat64, 0},
  {"divide-zero-sign-xor", kDivide, kFloat64, 0, kFloat64, 0xbff0000000000000ULL, kOk, kFloat64, 0x8000000000000000ULL},
  {"minimum-equal-keeps-left", kMinimum, kFloat64, 0x8000000000000000ULL, kFloat64, 0, kOk, kFloat64, 0x8000000000000000ULL},
  {"maximum-equal-keeps-left", kMaximum, kFloat64, 0x8000000000000000ULL, kFloat64, 0, kOk, kFloat64, 0x8000000000000000ULL},
});

struct SignedMinimumCase {
  const char* label;
  std::int32_t type;
  std::uint64_t minimum;
};

constexpr auto kSignedMinimumCases = std::to_array<SignedMinimumCase>({
  {"int8-min-modulo-minus-one", kInt8, 0xffffffffffffff80ULL},
  {"int16-min-modulo-minus-one", kInt16, 0xffffffffffff8000ULL},
  {"int32-min-modulo-minus-one", kInt32, 0xffffffff80000000ULL},
  {"int64-min-modulo-minus-one", kInt64, 0x8000000000000000ULL},
});

struct CompareCase {
  const char* label;
  std::int32_t leftType;
  std::uint64_t left;
  std::int32_t rightType;
  std::uint64_t right;
  std::int32_t status;
  std::int32_t order;
};

constexpr auto kCompareCases = std::to_array<CompareCase>({
  {"int-vs-uint", kInt8, 0xffffffffffffffffULL, kUInt64, 0, kOk, -1},
  {"precision-boundary", kInt64, 0x0020000000000001ULL, kFloat64, 0x4340000000000000ULL, kOk, 1},
  {"float-fraction-vs-int", kFloat64, 0x3ff8000000000000ULL, kInt32, 1, kOk, 1},
  {"exact-cross-type", kInt32, 1, kFloat32, 0x000000003f800000ULL, kOk, 0},
  {"signed-zero-equal", kFloat64, 0x8000000000000000ULL, kFloat32, 0, kOk, 0},
  {"uint64-vs-large-float", kUInt64, 0xffffffffffffffffULL, kFloat64, 0x7fefffffffffffffULL, kOk, -1},
  {"invalid-payload-atomic", kUInt8, 0x100ULL, kInt32, 0, kInvalidArg, 0},
});

struct ClampCase {
  const char* label;
  std::int32_t type;
  std::uint64_t value;
  std::uint64_t minimum;
  std::uint64_t maximum;
  std::int32_t status;
  std::uint64_t expected;
};

constexpr auto kClampCases = std::to_array<ClampCase>({
  {"inside", kInt32, 5, 0, 10, kOk, 5},
  {"below", kInt32, 0xffffffffffffffffULL, 0, 10, kOk, 0},
  {"above", kInt32, 11, 0, 10, kOk, 10},
  {"minimum-greater-maximum", kInt32, 5, 10, 0, kInvalidArg, 0},
  {"dirty-input", kUInt8, 0x100ULL, 0, 0xffULL, kInvalidArg, 0},
  {"negative-zero-kept", kFloat64, 0x8000000000000000ULL, 0, 0, kOk, 0x8000000000000000ULL},
  {"positive-zero-kept", kFloat64, 0, 0x8000000000000000ULL, 0, kOk, 0},
});

struct ParseCase {
  const char* label;
  std::string_view text;
  std::int32_t type;
  std::uint32_t radix;
  std::int32_t status;
  std::uint64_t expected;
};

constexpr auto kParseCases = std::to_array<ParseCase>({
  {"binary-integer", "101010", kUInt8, 2, kOk, 42},
  {"radix36-case-insensitive", "z", kUInt8, 36, kOk, 35},
  {"negative-signed", "-128", kInt8, 10, kOk, 0xffffffffffffff80ULL},
  {"negative-zero-integer-normalized", "-0", kInt32, 10, kOk, 0},
  {"negative-unsigned-reject", "-1", kUInt8, 10, kInvalidArg, 0},
  {"radix-low", "1", kInt32, 1, kInvalidArg, 0},
  {"radix-high", "1", kInt32, 37, kInvalidArg, 0},
  {"digit-out-of-radix", "2", kInt32, 2, kInvalidArg, 0},
  {"plus-reject", "+1", kInt32, 10, kInvalidArg, 0},
  {"whitespace-reject", " 1", kInt32, 10, kInvalidArg, 0},
  {"prefix-reject", "0x10", kInt32, 16, kInvalidArg, 0},
  {"separator-reject", "1_0", kInt32, 10, kInvalidArg, 0},
  {"empty-reject", "", kInt32, 10, kInvalidArg, 0},
  {"integer-overflow", "128", kInt8, 10, kInvalidArg, 0},
  {"float-basic", "1.5", kFloat64, 10, kOk, 0x3ff8000000000000ULL},
  {"float-negative-zero", "-0.0", kFloat64, 10, kOk, 0x8000000000000000ULL},
  {"float-negative-zero-exponent", "-0e10", kFloat32, 10, kOk, 0x0000000080000000ULL},
  {"float-exponent", "1e+2", kFloat64, 10, kOk, 0x4059000000000000ULL},
  {"float-round-ties-even", "1.000000059604644775390625", kFloat32, 10, kOk, 0x000000003f800000ULL},
  {"float64-positive-one-e-324", "1e-324", kFloat64, 10, kOk, 0},
  {"float64-negative-one-e-324", "-1e-324", kFloat64, 10, kOk, 0x8000000000000000ULL},
  {"float64-positive-five-e-324", "5e-324", kFloat64, 10, kOk, 0x0000000000000001ULL},
  {"float64-negative-five-e-324", "-5e-324", kFloat64, 10, kOk, 0x8000000000000001ULL},
  {"float64-positive-two-e-324", "2e-324", kFloat64, 10, kOk, 0},
  {"float64-negative-two-e-324", "-2e-324", kFloat64, 10, kOk, 0x8000000000000000ULL},
  {"float64-positive-three-e-324", "3e-324", kFloat64, 10, kOk, 0x0000000000000001ULL},
  {"float64-negative-three-e-324", "-3e-324", kFloat64, 10, kOk, 0x8000000000000001ULL},
  {"float32-positive-one-e-46", "1e-46", kFloat32, 10, kOk, 0},
  {"float32-negative-one-e-46", "-1e-46", kFloat32, 10, kOk, 0x0000000080000000ULL},
  {"float32-positive-one-e-45", "1e-45", kFloat32, 10, kOk, 0x0000000000000001ULL},
  {"float32-negative-one-e-45", "-1e-45", kFloat32, 10, kOk, 0x0000000080000001ULL},
  {"float-negative-underflow-keeps-sign", "-1e-100000", kFloat32, 10, kOk, 0x0000000080000000ULL},
  {"float-wrong-radix", "1.5", kFloat64, 16, kInvalidArg, 0},
  {"float-leading-zero", "01", kFloat64, 10, kInvalidArg, 0},
  {"float-leading-dot", ".5", kFloat64, 10, kInvalidArg, 0},
  {"float-trailing-dot", "1.", kFloat64, 10, kInvalidArg, 0},
  {"float-nan", "NaN", kFloat64, 10, kInvalidArg, 0},
  {"float-infinity", "Infinity", kFloat64, 10, kInvalidArg, 0},
  {"float-locale-comma", "1,5", kFloat64, 10, kInvalidArg, 0},
  {"exponent-seven-digits", "0e1000000", kFloat64, 10, kInvalidArg, 0},
  {"exponent-out-of-bound", "0e100001", kFloat64, 10, kInvalidArg, 0},
});

struct FormatCase {
  const char* label;
  std::int32_t type;
  std::uint64_t payload;
  std::uint32_t radix;
  std::int32_t notation;
  std::uint32_t precision;
  std::int32_t status;
  std::string_view expected;
  std::string_view profile;
  std::string_view revision;
};

constexpr auto kFormatCases = std::to_array<FormatCase>({
  {"integer-radix16", kUInt16, 255, 16, kShortest, 0, kOk, "ff", kReferenceProfile, kReferenceRevision},
  {"integer-negative", kInt32, 0xfffffffffffffff6ULL, 10, kShortest, 0, kOk, "-10", kReferenceProfile, kReferenceRevision},
  {"integer-leading-zero-forbidden", kUInt8, 0, 10, kShortest, 0, kOk, "0", kReferenceProfile, kReferenceRevision},
  {"integer-notation-reject", kInt32, 1, 10, kFixed, 0, kInvalidArg, "", kReferenceProfile, kReferenceRevision},
  {"integer-precision-reject", kInt32, 1, 10, kShortest, 1, kInvalidArg, "", kReferenceProfile, kReferenceRevision},
  {"float32-shortest", kFloat32, 0x000000003dcccccdULL, 10, kShortest, 0, kOk, "0.1", kReferenceProfile, kReferenceRevision},
  {"float64-shortest", kFloat64, 0x3ff8000000000000ULL, 10, kShortest, 0, kOk, "1.5", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-min-subnormal", kFloat32, 0x0000000000000001ULL, 10, kShortest, 0, kOk, "1e-45", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-max-subnormal", kFloat32, 0x00000000007fffffULL, 10, kShortest, 0, kOk, "1.1754942e-38", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-min-normal", kFloat32, 0x0000000000800000ULL, 10, kShortest, 0, kOk, "1.1754944e-38", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-max-finite", kFloat32, 0x000000007f7fffffULL, 10, kShortest, 0, kOk, "3.4028235e+38", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-one-plus-ulp", kFloat32, 0x000000003f800001ULL, 10, kShortest, 0, kOk, "1.0000001", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-min-subnormal", kFloat64, 0x0000000000000001ULL, 10, kShortest, 0, kOk, "5e-324", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-max-subnormal", kFloat64, 0x000fffffffffffffULL, 10, kShortest, 0, kOk, "2.225073858507201e-308", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-min-normal", kFloat64, 0x0010000000000000ULL, 10, kShortest, 0, kOk, "2.2250738585072014e-308", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-max-finite", kFloat64, 0x7fefffffffffffffULL, 10, kShortest, 0, kOk, "1.7976931348623157e+308", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-one-plus-ulp", kFloat64, 0x3ff0000000000001ULL, 10, kShortest, 0, kOk, "1.0000000000000002", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-fixed-lower-threshold", kFloat32, 0x000000003a83126fULL, 10, kShortest, 0, kOk, "0.001", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-scientific-lower-threshold", kFloat32, 0x0000000038d1b717ULL, 10, kShortest, 0, kOk, "1e-04", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-fixed-upper-threshold", kFloat32, 0x0000000049742400ULL, 10, kShortest, 0, kOk, "1000000", kReferenceProfile, kReferenceRevision},
  {"float32-shortest-scientific-upper-threshold", kFloat32, 0x000000004b189680ULL, 10, kShortest, 0, kOk, "1e+07", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-fixed-lower-threshold", kFloat64, 0x3f50624dd2f1a9fcULL, 10, kShortest, 0, kOk, "0.001", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-scientific-lower-threshold", kFloat64, 0x3f1a36e2eb1c432dULL, 10, kShortest, 0, kOk, "1e-04", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-fixed-upper-threshold", kFloat64, 0x412e848000000000ULL, 10, kShortest, 0, kOk, "1000000", kReferenceProfile, kReferenceRevision},
  {"float64-shortest-scientific-upper-threshold", kFloat64, 0x416312d000000000ULL, 10, kShortest, 0, kOk, "1e+07", kReferenceProfile, kReferenceRevision},
  {"float-negative-zero-shortest", kFloat64, 0x8000000000000000ULL, 10, kShortest, 0, kOk, "-0", kReferenceProfile, kReferenceRevision},
  {"float-negative-zero-fixed", kFloat64, 0x8000000000000000ULL, 10, kFixed, 0, kOk, "-0", kReferenceProfile, kReferenceRevision},
  {"float-negative-zero-scientific", kFloat64, 0x8000000000000000ULL, 10, kScientific, 0, kOk, "-0e+00", kReferenceProfile, kReferenceRevision},
  {"float-fixed", kFloat64, 0x3ff8000000000000ULL, 10, kFixed, 2, kOk, "1.50", kReferenceProfile, kReferenceRevision},
  {"float-fixed-carry", kFloat64, 0x4023eb851eb851ecULL, 10, kFixed, 1, kOk, "10.0", kReferenceProfile, kReferenceRevision},
  {"float-scientific", kFloat64, 0x3ff8000000000000ULL, 10, kScientific, 2, kOk, "1.50e+00", kReferenceProfile, kReferenceRevision},
  {"float-scientific-carry", kFloat64, 0x4058fd70a3d70a3dULL, 10, kScientific, 1, kOk, "1.0e+02", kReferenceProfile, kReferenceRevision},
  {"float-scientific-negative-exponent", kFloat64, 0x3f1a36e2eb1c432dULL, 10, kScientific, 1, kOk, "1.0e-04", kReferenceProfile, kReferenceRevision},
  {"float-wrong-radix", kFloat64, 0x3ff0000000000000ULL, 16, kShortest, 0, kInvalidArg, "", kReferenceProfile, kReferenceRevision},
  {"float32-precision-high", kFloat32, 0x3f800000ULL, 10, kFixed, 10, kInvalidArg, "", kReferenceProfile, kReferenceRevision},
  {"float64-precision-high", kFloat64, 0x3ff0000000000000ULL, 10, kScientific, 18, kInvalidArg, "", kReferenceProfile, kReferenceRevision},
});

constexpr bool fixtureValid() {
  if (kReferenceProfile.empty() || kReferenceRevision.empty()) return false;
  for (const auto& item : kPayloadCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kConversionCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kUnaryCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kBinaryCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kSignedMinimumCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kCompareCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kClampCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kParseCases) if (item.label[0] == '\0') return false;
  for (const auto& item : kFormatCases) {
    if (item.label[0] == '\0' || item.profile != kReferenceProfile || item.revision != kReferenceRevision) return false;
  }
  return true;
}

static_assert(fixtureValid());
static_assert(kPromotion.size() == 10 && kPromotion[0].size() == 10);

} // namespace oracle

#ifdef OFSL_NUMERIC_HARNESS_PROBE

int main() {
  const auto caseCount = oracle::kPayloadCases.size() + oracle::kConversionCases.size()
      + oracle::kUnaryCases.size() + oracle::kBinaryCases.size() + oracle::kCompareCases.size()
      + oracle::kClampCases.size() + oracle::kParseCases.size() + oracle::kFormatCases.size();
  return caseCount >= 100 ? 0 : 90;
}

#else

#include "cpp/core/numeric/numeric_core.h"

namespace {

using ofsl::numeric::NumericCore;

int gChecks = 0;
int gFailures = 0;

void expect(bool condition, const char* label) {
  gChecks += 1;
  if (!condition) {
    std::printf("FAIL: %s\n", label);
    gFailures += 1;
  }
}

void expectStatus(std::int32_t actual, std::int32_t expected, const char* label) {
  expect(actual == expected, label);
}

void runPayloadCases(NumericCore& core) {
  for (const auto& item : oracle::kPayloadCases) {
    expectStatus(ofsl::numeric::validatePayload(&core, item.type, item.payload), item.status, item.label);
  }
}

void runConversionCases(NumericCore& core) {
  for (const auto& item : oracle::kConversionCases) {
    std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
    const auto status = ofsl::numeric::convert(
        &core, item.sourceType, item.sourcePayload, item.targetType, &output);
    expectStatus(status, item.status, item.label);
    expect(output == (item.status == oracle::kOk ? item.expectedPayload : 0xa5a5a5a5a5a5a5a5ULL), item.label);
  }
}

void runUnaryCases(NumericCore& core) {
  for (const auto& item : oracle::kUnaryCases) {
    std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
    const auto status = ofsl::numeric::unary(&core, item.operation, item.type, item.input, &output);
    expectStatus(status, item.status, item.label);
    expect(output == (item.status == oracle::kOk ? item.expected : 0xa5a5a5a5a5a5a5a5ULL), item.label);
  }
}

void runBinaryCases(NumericCore& core) {
  for (const auto operation : oracle::kPromotionOperations) {
    for (std::size_t left = 0; left < oracle::kPromotion.size(); ++left) {
      for (std::size_t right = 0; right < oracle::kPromotion[left].size(); ++right) {
        std::int32_t outputType = 77;
        std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
        const auto leftType = static_cast<std::int32_t>(left + 1);
        const auto rightType = static_cast<std::int32_t>(right + 1);
        const auto expectedType = oracle::kPromotion[left][right];
        const auto status = ofsl::numeric::binary(
            &core, operation, leftType, oracle::smallPayload(leftType, 1),
            rightType, oracle::smallPayload(rightType, 1), &outputType, &output);
        expectStatus(status, expectedType == 0 ? oracle::kInvalidArg : oracle::kOk, "promotion-status");
        expect(outputType == (expectedType == 0 ? 77 : expectedType), "promotion-type-atomic");
        expect(output == (expectedType == 0
            ? 0xa5a5a5a5a5a5a5a5ULL
            : oracle::expectedPromotionPayload(operation, expectedType)), "promotion-payload-atomic");
      }
    }
  }
  for (std::size_t left = 0; left < oracle::kPromotion.size(); ++left) {
    for (std::size_t right = 0; right < oracle::kPromotion[left].size(); ++right) {
      std::int32_t outputType = 77;
      std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
      const auto leftType = static_cast<std::int32_t>(left + 1);
      const auto rightType = static_cast<std::int32_t>(right + 1);
      const auto expectedType = oracle::kPromotion[left][right];
      const auto moduloSupported = left < 8 && right < 8 && expectedType != 0;
      const auto status = ofsl::numeric::binary(
          &core, oracle::kModulo, leftType, oracle::smallPayload(leftType, 1),
          rightType, oracle::smallPayload(rightType, 1), &outputType, &output);
      expectStatus(status, moduloSupported ? oracle::kOk : oracle::kInvalidArg, "modulo-promotion-status");
      expect(outputType == (moduloSupported ? expectedType : 77), "modulo-promotion-type-atomic");
      expect(output == (moduloSupported ? 0 : 0xa5a5a5a5a5a5a5a5ULL), "modulo-promotion-payload-atomic");
    }
  }
  for (const auto& item : oracle::kBinaryCases) {
    std::int32_t outputType = 77;
    std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
    const auto status = ofsl::numeric::binary(
        &core, item.operation, item.leftType, item.left, item.rightType, item.right,
        &outputType, &output);
    expectStatus(status, item.status, item.label);
    expect(outputType == (item.status == oracle::kOk ? item.expectedType : 77), item.label);
    expect(output == (item.status == oracle::kOk ? item.expectedPayload : 0xa5a5a5a5a5a5a5a5ULL), item.label);
  }
}

void runIntegerModuloOverflowCases(NumericCore& core) {
  for (const auto& item : oracle::kSignedMinimumCases) {
    std::int32_t outputType = 77;
    std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
    const auto status = ofsl::numeric::binary(
        &core, oracle::kModulo, item.type, item.minimum,
        item.type, 0xffffffffffffffffULL, &outputType, &output);
    expectStatus(status, oracle::kInvalidArg, item.label);
    expect(outputType == 77, item.label);
    expect(output == 0xa5a5a5a5a5a5a5a5ULL, item.label);
  }
}

void runFenvIsolationCase(NumericCore& core) {
  const auto originalMode = std::fegetround();
  expect(originalMode != -1, "fenv-read-original-mode");
  if (originalMode == -1) return;

  const auto setStatus = std::fesetround(FE_UPWARD);
  expect(setStatus == 0, "fenv-set-upward-required");
  if (setStatus == 0) {
    std::int32_t outputType = 77;
    std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
    const auto status = ofsl::numeric::binary(
        &core, oracle::kAdd,
        oracle::kFloat64, 0x3ff0000000000000ULL,
        oracle::kFloat64, 0x3ca0000000000000ULL,
        &outputType, &output);
    expectStatus(status, oracle::kOk, "fenv-rne-add-status");
    expect(outputType == oracle::kFloat64, "fenv-rne-add-type");
    expect(output == 0x3ff0000000000000ULL, "fenv-rne-add-half-ulp-ties-even");
    expect(std::fegetround() == FE_UPWARD, "fenv-caller-mode-restored");
  }
  expect(std::fesetround(originalMode) == 0, "fenv-restore-original-mode");
}

void runCompareCases(NumericCore& core) {
  for (const auto& item : oracle::kCompareCases) {
    std::int32_t order = 77;
    const auto status = ofsl::numeric::compare(
        &core, item.leftType, item.left, item.rightType, item.right, &order);
    expectStatus(status, item.status, item.label);
    expect(order == (item.status == oracle::kOk ? item.order : 77), item.label);
  }
}

void runClampCases(NumericCore& core) {
  for (const auto& item : oracle::kClampCases) {
    std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
    const auto status = ofsl::numeric::clamp(
        &core, item.type, item.value, item.minimum, item.maximum, &output);
    expectStatus(status, item.status, item.label);
    expect(output == (item.status == oracle::kOk ? item.expected : 0xa5a5a5a5a5a5a5a5ULL), item.label);
  }
}

void runParseCases(NumericCore& core) {
  for (const auto& item : oracle::kParseCases) {
    std::uint64_t output = 0xa5a5a5a5a5a5a5a5ULL;
    const auto status = ofsl::numeric::parse(
        &core, item.text.data(), static_cast<std::uint64_t>(item.text.size()),
        item.type, item.radix, &output);
    expectStatus(status, item.status, item.label);
    expect(output == (item.status == oracle::kOk ? item.expected : 0xa5a5a5a5a5a5a5a5ULL), item.label);
  }
  const std::string float128 = std::string("0.") + std::string(126, '0');
  const std::string float129 = std::string("0.") + std::string(127, '0');
  std::uint64_t output = 99;
  expectStatus(ofsl::numeric::parse(&core, float128.data(), float128.size(), oracle::kFloat64, 10, &output), oracle::kOk, "float-length-128");
  expect(output == 0, "float-length-128-output");
  output = 99;
  expectStatus(ofsl::numeric::parse(&core, float129.data(), float129.size(), oracle::kFloat64, 10, &output), oracle::kInvalidArg, "float-length-129");
  expect(output == 99, "float-length-129-atomic");
  const std::string integer67(67, '1');
  expectStatus(ofsl::numeric::parse(&core, integer67.data(), integer67.size(), oracle::kInt64, 10, &output), oracle::kInvalidArg, "integer-length-67");
}

void runFormatCases(NumericCore& core) {
  for (const auto& item : oracle::kFormatCases) {
    std::uint64_t required = 0;
    const auto probe = ofsl::numeric::format(
        &core, item.type, item.payload, item.radix, item.notation, item.precision,
        nullptr, 0, &required);
    if (item.status != oracle::kOk) {
      expectStatus(probe, item.status, item.label);
      continue;
    }
    expectStatus(probe, oracle::kOk, item.label);
    expect(required == item.expected.size(), item.label);
    std::array<std::uint8_t, 128> output{};
    const auto status = ofsl::numeric::format(
        &core, item.type, item.payload, item.radix, item.notation, item.precision,
        output.data(), output.size(), &required);
    expectStatus(status, oracle::kOk, item.label);
    const std::string_view actual(reinterpret_cast<const char*>(output.data()), required);
    expect(actual == item.expected, item.label);
  }
}

void runBoundaryAndAtomicityCases(NumericCore& core) {
  std::uint64_t payload = 0xa5a5a5a5a5a5a5a5ULL;
  std::int32_t type = 77;
  std::int32_t order = 77;
  expectStatus(ofsl::numeric::validatePayload(nullptr, oracle::kInt32, 0), oracle::kNotInitialized, "null-context");

  expectStatus(ofsl::numeric::convert(nullptr, oracle::kInt32, 1, oracle::kInt32, &payload), oracle::kNotInitialized, "convert-null-context");
  expect(payload == 0xa5a5a5a5a5a5a5a5ULL, "convert-null-context-atomic");
  expectStatus(ofsl::numeric::unary(nullptr, oracle::kNegate, oracle::kInt32, 1, &payload), oracle::kNotInitialized, "unary-null-context");
  expect(payload == 0xa5a5a5a5a5a5a5a5ULL, "unary-null-context-atomic");
  expectStatus(ofsl::numeric::binary(nullptr, oracle::kAdd, oracle::kInt32, 1, oracle::kInt32, 1, &type, &payload), oracle::kNotInitialized, "binary-null-context");
  expect(type == 77 && payload == 0xa5a5a5a5a5a5a5a5ULL, "binary-null-context-atomic");
  expectStatus(ofsl::numeric::compare(nullptr, oracle::kInt32, 1, oracle::kInt32, 1, &order), oracle::kNotInitialized, "compare-null-context");
  expect(order == 77, "compare-null-context-atomic");
  expectStatus(ofsl::numeric::clamp(nullptr, oracle::kInt32, 1, 0, 2, &payload), oracle::kNotInitialized, "clamp-null-context");
  expect(payload == 0xa5a5a5a5a5a5a5a5ULL, "clamp-null-context-atomic");
  expectStatus(ofsl::numeric::parse(nullptr, "1", 1, oracle::kInt32, 10, &payload), oracle::kNotInitialized, "parse-null-context");
  expect(payload == 0xa5a5a5a5a5a5a5a5ULL, "parse-null-context-atomic");
  std::array<std::uint8_t, 4> nullContextBuffer{{0xa5, 0xa5, 0xa5, 0xa5}};
  std::uint64_t nullContextRequired = 99;
  expectStatus(ofsl::numeric::format(nullptr, oracle::kInt32, 1, 10, oracle::kShortest, 0,
      nullContextBuffer.data(), nullContextBuffer.size(), &nullContextRequired), oracle::kNotInitialized, "format-null-context");
  expect(nullContextRequired == 99, "format-null-context-length-atomic");
  expect(nullContextBuffer == std::array<std::uint8_t, 4>{{0xa5, 0xa5, 0xa5, 0xa5}}, "format-null-context-buffer-atomic");

  expectStatus(ofsl::numeric::convert(&core, oracle::kInt32, 1, oracle::kInt32, nullptr), oracle::kNullPtr, "convert-null-out");
  expectStatus(ofsl::numeric::unary(&core, oracle::kNegate, oracle::kInt32, 1, nullptr), oracle::kNullPtr, "unary-null-out");
  expectStatus(ofsl::numeric::binary(&core, oracle::kAdd, oracle::kInt32, 1, oracle::kInt32, 1, nullptr, &payload), oracle::kNullPtr, "binary-null-type-out");
  expectStatus(ofsl::numeric::binary(&core, oracle::kAdd, oracle::kInt32, 1, oracle::kInt32, 1, &type, nullptr), oracle::kNullPtr, "binary-null-payload-out");
  expectStatus(ofsl::numeric::compare(&core, oracle::kInt32, 1, oracle::kInt32, 1, nullptr), oracle::kNullPtr, "compare-null-out");
  expectStatus(ofsl::numeric::clamp(&core, oracle::kInt32, 1, 0, 2, nullptr), oracle::kNullPtr, "clamp-null-out");
  expectStatus(ofsl::numeric::parse(&core, "1", 1, oracle::kInt32, 10, nullptr), oracle::kNullPtr, "parse-null-out");
  expectStatus(ofsl::numeric::format(&core, oracle::kInt32, 1, 10, oracle::kShortest, 0, nullptr, 0, nullptr), oracle::kNullPtr, "format-null-length");

  payload = 0xa5a5a5a5a5a5a5a5ULL;
  expectStatus(ofsl::numeric::parse(&core, "1", std::numeric_limits<std::uint64_t>::max(),
      oracle::kInt32, 10, &payload), oracle::kInvalidArg, "parse-uint64-max-length");
  expect(payload == 0xa5a5a5a5a5a5a5a5ULL, "parse-uint64-max-length-atomic");
  if constexpr (sizeof(std::size_t) == 4) {
    payload = 0xa5a5a5a5a5a5a5a5ULL;
    const auto lengthBeyondSizeT = static_cast<std::uint64_t>(0xffffffffULL) + 2ULL;
    expectStatus(ofsl::numeric::parse(&core, "1", lengthBeyondSizeT,
        oracle::kInt32, 10, &payload), oracle::kInvalidArg, "parse-size-t-overflow-length");
    expect(payload == 0xa5a5a5a5a5a5a5a5ULL, "parse-size-t-overflow-length-atomic");
  }

  std::array<std::uint8_t, 4> small{{0xa5, 0xa5, 0xa5, 0xa5}};
  std::uint64_t required = 0;
  expectStatus(ofsl::numeric::format(&core, oracle::kUInt16, 0xffff, 10, oracle::kShortest, 0, small.data(), small.size(), &required), oracle::kBufferTooSmall, "format-small-buffer");
  expect(required == 5, "format-small-required-length");
  expect(small == std::array<std::uint8_t, 4>{{0xa5, 0xa5, 0xa5, 0xa5}}, "format-small-buffer-atomic");

  payload = 0xa5a5a5a5a5a5a5a5ULL;
  expectStatus(ofsl::numeric::convert(&core, oracle::kUInt16, 0xffff, oracle::kInt8, &payload), oracle::kInvalidArg, "convert-error-atomic");
  expect(payload == 0xa5a5a5a5a5a5a5a5ULL, "convert-error-atomic-value");
  type = 77;
  payload = 0xa5a5a5a5a5a5a5a5ULL;
  expectStatus(ofsl::numeric::binary(&core, oracle::kAdd, oracle::kUInt64, 1, oracle::kInt8, 1, &type, &payload), oracle::kInvalidArg, "binary-error-atomic");
  expect(type == 77 && payload == 0xa5a5a5a5a5a5a5a5ULL, "binary-error-atomic-values");
  order = 77;
  expectStatus(ofsl::numeric::compare(&core, oracle::kUInt8, 0x100, oracle::kInt32, 0, &order), oracle::kInvalidArg, "compare-error-atomic");
  expect(order == 77, "compare-error-atomic-value");
}

} // namespace

int main() {
  NumericCore core;
  runPayloadCases(core);
  runConversionCases(core);
  runUnaryCases(core);
  runBinaryCases(core);
  runIntegerModuloOverflowCases(core);
  runFenvIsolationCase(core);
  runCompareCases(core);
  runClampCases(core);
  runParseCases(core);
  runFormatCases(core);
  runBoundaryAndAtomicityCases(core);
  std::printf("NUMERIC_CORE_NATIVE checks=%d failures=%d\n", gChecks, gFailures);
  return gFailures == 0 ? 0 : 1;
}

#endif

#include "binary_core.h"

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/binary-contract-core

#include <bit>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <type_traits>

namespace ofsl::binary {
namespace {

// 所有边界检查先于读写，确保失败时调用方输出缓冲保持不变。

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

static_assert(std::numeric_limits<unsigned char>::digits == 8);
static_assert(sizeof(std::int8_t) == 1 && sizeof(std::uint8_t) == 1);
static_assert(sizeof(std::int16_t) == 2 && sizeof(std::uint16_t) == 2);
static_assert(sizeof(std::int32_t) == 4 && sizeof(std::uint32_t) == 4);
static_assert(sizeof(std::int64_t) == 8 && sizeof(std::uint64_t) == 8);
static_assert(sizeof(float) == 4 && sizeof(double) == 8);
static_assert(std::numeric_limits<float>::radix == 2);
static_assert(std::numeric_limits<double>::radix == 2);
static_assert(std::numeric_limits<float>::digits == 24);
static_assert(std::numeric_limits<double>::digits == 53);
static_assert(std::numeric_limits<float>::is_iec559);
static_assert(std::numeric_limits<double>::is_iec559);

#if defined(OFSL_BINARY_CORE_TEST_HOOKS)
thread_local std::int32_t g_failureMode = 0;
thread_local std::uint64_t g_outputCommitCount = 0;

bool shouldFailInternal() noexcept {
  return g_failureMode == 1;
}

bool shouldFailPostcondition() noexcept {
  return g_failureMode == 2;
}

void noteOutputCommit() noexcept {
  ++g_outputCommitCount;
}
#else
bool shouldFailInternal() noexcept {
  return false;
}

bool shouldFailPostcondition() noexcept {
  return false;
}

void noteOutputCommit() noexcept {}
#endif

template <typename T>
struct PrimitiveTraits final {
  static constexpr std::uint8_t width = static_cast<std::uint8_t>(sizeof(T));
  static constexpr bool floating = std::is_floating_point_v<T>;
  static constexpr bool signedInteger = std::is_integral_v<T> && std::is_signed_v<T>;
};

template <typename Visitor>
bool visitPrimitive(std::int32_t type, Visitor& visitor) noexcept {
  switch (type) {
    case kInt8: visitor.template operator()<std::int8_t>(); return true;
    case kUInt8: visitor.template operator()<std::uint8_t>(); return true;
    case kInt16: visitor.template operator()<std::int16_t>(); return true;
    case kUInt16: visitor.template operator()<std::uint16_t>(); return true;
    case kInt32: visitor.template operator()<std::int32_t>(); return true;
    case kUInt32: visitor.template operator()<std::uint32_t>(); return true;
    case kInt64: visitor.template operator()<std::int64_t>(); return true;
    case kUInt64: visitor.template operator()<std::uint64_t>(); return true;
    case kFloat32: visitor.template operator()<float>(); return true;
    case kFloat64: visitor.template operator()<double>(); return true;
    default: return false;
  }
}

struct PrimitiveDescriptor final {
  std::uint8_t width = 0;
  bool floating = false;
  bool signedInteger = false;
};

bool primitiveDescriptor(std::int32_t type, PrimitiveDescriptor& descriptor) noexcept {
  auto derive = [&descriptor]<typename T>() noexcept {
    descriptor = {
        PrimitiveTraits<T>::width,
        PrimitiveTraits<T>::floating,
        PrimitiveTraits<T>::signedInteger,
    };
  };
  return visitPrimitive(type, derive);
}

bool lengthDescriptor(
    std::int32_t type,
    PrimitiveDescriptor& descriptor,
    std::uint64_t& maximum) noexcept {
  bool valid = false;
  auto derive = [&descriptor, &maximum, &valid]<typename T>() noexcept {
    if constexpr (std::is_integral_v<T> && std::is_unsigned_v<T>) {
      descriptor = {
          PrimitiveTraits<T>::width,
          false,
          false,
      };
      maximum = static_cast<std::uint64_t>(std::numeric_limits<T>::max());
      valid = true;
    }
  };
  return visitPrimitive(type, derive) && valid;
}

constexpr std::uint64_t widthMask(std::uint8_t width) noexcept {
  return width == 8 ? UINT64_MAX
                    : ((std::uint64_t{1} << (static_cast<unsigned>(width) * 8U)) - 1U);
}

template <typename T>
bool canonicalPayloadFor(std::uint64_t payload) noexcept {
  if constexpr (std::is_same_v<T, float>) {
    if ((payload >> 32U) != 0) return false;
    return std::isfinite(std::bit_cast<float>(static_cast<std::uint32_t>(payload)));
  } else if constexpr (std::is_same_v<T, double>) {
    return std::isfinite(std::bit_cast<double>(payload));
  } else if constexpr (sizeof(T) == sizeof(std::uint64_t)) {
    return true;
  } else {
    constexpr auto width = PrimitiveTraits<T>::width;
    constexpr auto mask = widthMask(width);
    const auto low = payload & mask;
    if constexpr (std::is_unsigned_v<T>) {
      return payload == low;
    } else {
      constexpr auto sign = std::uint64_t{1}
          << (static_cast<unsigned>(width) * 8U - 1U);
      const auto canonical = (low & sign) == 0 ? low : (low | ~mask);
      return payload == canonical;
    }
  }
}

bool canonicalPayload(std::int32_t type, std::uint64_t payload) noexcept {
  bool canonical = false;
  auto validate = [&canonical, payload]<typename T>() noexcept {
    canonical = canonicalPayloadFor<T>(payload);
  };
  return visitPrimitive(type, validate) && canonical;
}

constexpr bool validByteOrder(std::int32_t byteOrder) noexcept {
  return byteOrder == kLittleEndian || byteOrder == kBigEndian;
}

std::uint64_t readWire(
    std::uintptr_t begin,
    std::uint8_t width,
    std::int32_t byteOrder) noexcept {
  const auto* input = reinterpret_cast<const std::uint8_t*>(begin);
  std::uint64_t value = 0;
  if (byteOrder == kLittleEndian) {
    for (std::uint8_t index = 0; index < width; ++index) {
      value |= static_cast<std::uint64_t>(input[index])
          << (static_cast<unsigned>(index) * 8U);
    }
  } else {
    for (std::uint8_t index = 0; index < width; ++index) {
      value = (value << 8U) | input[index];
    }
  }
  return value;
}

void writeWire(
    std::uint8_t* output,
    std::uint64_t payload,
    std::uint8_t width,
    std::int32_t byteOrder) noexcept {
  for (std::uint8_t index = 0; index < width; ++index) {
    const auto shift = static_cast<unsigned>(index) * 8U;
    const auto value = static_cast<std::uint8_t>((payload >> shift) & UINT64_C(0xff));
    const auto target = byteOrder == kLittleEndian
        ? index
        : static_cast<std::uint8_t>(width - 1U - index);
    output[target] = value;
  }
}

std::uint64_t canonicalizeRead(
    std::uint64_t raw,
    const PrimitiveDescriptor& descriptor) noexcept {
  if (descriptor.floating || !descriptor.signedInteger || descriptor.width == 8) {
    return raw;
  }
  const auto mask = widthMask(descriptor.width);
  const auto sign = std::uint64_t{1}
      << (static_cast<unsigned>(descriptor.width) * 8U - 1U);
  return (raw & sign) == 0 ? raw : (raw | ~mask);
}

struct AddressRange final {
  std::uintptr_t begin = 0;
  std::uintptr_t end = 0;
};

bool addressRange(
    const void* pointer,
    std::uint64_t length,
    AddressRange& range) noexcept {
  if constexpr (sizeof(std::size_t) < sizeof(std::uint64_t)) {
    if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
      return false;
    }
  }
  const auto begin = reinterpret_cast<std::uintptr_t>(pointer);
  const auto available = std::numeric_limits<std::uintptr_t>::max() - begin;
  if (length > static_cast<std::uint64_t>(available)) return false;
  range = {begin, begin + static_cast<std::uintptr_t>(length)};
  return true;
}

constexpr bool rangesOverlap(
    const AddressRange& left,
    const AddressRange& right) noexcept {
  return left.begin < right.end && right.begin < left.end;
}

struct FrameInfo final {
  std::uint64_t payloadOffset = 0;
  std::uint64_t payloadLength = 0;
  std::uint64_t nextOffset = 0;
  std::uint8_t prefixWidth = 0;
};

std::int32_t inspectFrame(
    const AddressRange& inputRange,
    std::uint64_t inputLength,
    std::uint64_t offset,
    const PrimitiveDescriptor& descriptor,
    std::int32_t byteOrder,
    FrameInfo& frame) noexcept {
  if (offset > inputLength || descriptor.width > inputLength - offset) {
    return kInvalidArg;
  }
  const auto payloadOffset = offset + descriptor.width;
  const auto payloadLength = readWire(
      inputRange.begin + static_cast<std::uintptr_t>(offset),
      descriptor.width,
      byteOrder);
  if (payloadLength > UINT32_MAX - descriptor.width) return kResourceExhausted;
  if (payloadLength > inputLength - payloadOffset) return kInvalidArg;
  const auto nextOffset = payloadOffset + payloadLength;
  frame = {payloadOffset, payloadLength, nextOffset, descriptor.width};
  return kOk;
}

struct OutputPreparation final {
  bool ready = false;
  std::int32_t status = kOk;
  AddressRange range{};
};

OutputPreparation prepareOutput(
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t required,
    std::uint64_t* requiredLength) noexcept {
  if (output == nullptr) {
    *requiredLength = required;
    noteOutputCommit();
    return {false, kOk, {}};
  }
  if (capacity < required) {
    *requiredLength = required;
    return {false, kBufferTooSmall, {}};
  }
  AddressRange range{};
  if (!addressRange(output, required, range)) {
    return {false, kResourceExhausted, {}};
  }
  return {true, kOk, range};
}

bool postconditionReady(bool condition) noexcept {
  return condition && !shouldFailPostcondition();
}

}  // namespace

std::int32_t readNumeric(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t type,
    std::int32_t byteOrder,
    std::uint64_t* payload,
    std::uint64_t* nextOffset) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (payload == nullptr || nextOffset == nullptr) return kNullPtr;
  if (input == nullptr && inputLength != 0) return kNullPtr;

  PrimitiveDescriptor descriptor{};
  if (!primitiveDescriptor(type, descriptor) || !validByteOrder(byteOrder)) {
    return kInvalidArg;
  }
  AddressRange inputRange{};
  if (!addressRange(input, inputLength, inputRange)) return kResourceExhausted;
  if (offset > inputLength || descriptor.width > inputLength - offset) return kInvalidArg;

  const auto raw = readWire(
      inputRange.begin + static_cast<std::uintptr_t>(offset), descriptor.width, byteOrder);
  const auto candidate = canonicalizeRead(raw, descriptor);
  if (!canonicalPayload(type, candidate)) return kInvalidArg;
  const auto candidateNext = offset + descriptor.width;
  if (shouldFailInternal()) return kInternal;
  if (!postconditionReady(candidateNext <= inputLength && canonicalPayload(type, candidate))) {
    return kInternal;
  }

  *payload = candidate;
  *nextOffset = candidateNext;
  noteOutputCommit();
  return kOk;
}

std::int32_t writeNumeric(
    BinaryCore* context,
    std::int32_t type,
    std::uint64_t payload,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (requiredLength == nullptr) return kNullPtr;
  if (output == nullptr && capacity != 0) return kNullPtr;

  PrimitiveDescriptor descriptor{};
  if (!primitiveDescriptor(type, descriptor)
      || !validByteOrder(byteOrder)
      || !canonicalPayload(type, payload)) {
    return kInvalidArg;
  }
  const auto prepared = prepareOutput(
      output, capacity, descriptor.width, requiredLength);
  if (!prepared.ready) return prepared.status;
  if (shouldFailInternal()) return kInternal;
  if (!postconditionReady(canonicalPayload(type, payload))) return kInternal;

  writeWire(output, payload, descriptor.width, byteOrder);
  *requiredLength = descriptor.width;
  noteOutputCommit();
  return kOk;
}

std::int32_t inspectLengthPrefixedBytes(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint64_t* payloadOffset,
    std::uint64_t* payloadLength,
    std::uint64_t* nextOffset) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (payloadOffset == nullptr || payloadLength == nullptr || nextOffset == nullptr) {
    return kNullPtr;
  }
  if (input == nullptr && inputLength != 0) return kNullPtr;

  PrimitiveDescriptor descriptor{};
  std::uint64_t maximum = 0;
  if (!lengthDescriptor(lengthType, descriptor, maximum) || !validByteOrder(byteOrder)) {
    return kInvalidArg;
  }
  AddressRange inputRange{};
  if (!addressRange(input, inputLength, inputRange)) return kResourceExhausted;
  FrameInfo frame{};
  const auto status = inspectFrame(
      inputRange, inputLength, offset, descriptor, byteOrder, frame);
  if (status != kOk) return status;
  if (shouldFailInternal()) return kInternal;
  if (!postconditionReady(
          frame.payloadLength <= maximum
          && frame.nextOffset <= inputLength
          && frame.payloadOffset <= frame.nextOffset)) {
    return kInternal;
  }

  *payloadOffset = frame.payloadOffset;
  *payloadLength = frame.payloadLength;
  *nextOffset = frame.nextOffset;
  noteOutputCommit();
  return kOk;
}

std::int32_t readLengthPrefixedBytes(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::uint64_t offset,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (requiredLength == nullptr) return kNullPtr;
  if (input == nullptr && inputLength != 0) return kNullPtr;
  if (output == nullptr && capacity != 0) return kNullPtr;

  PrimitiveDescriptor descriptor{};
  std::uint64_t maximum = 0;
  if (!lengthDescriptor(lengthType, descriptor, maximum) || !validByteOrder(byteOrder)) {
    return kInvalidArg;
  }
  AddressRange inputRange{};
  if (!addressRange(input, inputLength, inputRange)) return kResourceExhausted;
  FrameInfo frame{};
  const auto status = inspectFrame(
      inputRange, inputLength, offset, descriptor, byteOrder, frame);
  if (status != kOk) return status;

  const auto prepared = prepareOutput(
      output, capacity, frame.payloadLength, requiredLength);
  if (!prepared.ready) return prepared.status;
  if (rangesOverlap(inputRange, prepared.range)) return kInvalidArg;
  if (shouldFailInternal()) return kInternal;
  if (!postconditionReady(
          frame.payloadLength <= maximum
          && frame.nextOffset <= inputLength)) {
    return kInternal;
  }

  if (frame.payloadLength != 0) {
    const auto* source = reinterpret_cast<const std::uint8_t*>(
        inputRange.begin + static_cast<std::uintptr_t>(frame.payloadOffset));
    std::memcpy(output, source, static_cast<std::size_t>(frame.payloadLength));
  }
  *requiredLength = frame.payloadLength;
  noteOutputCommit();
  return kOk;
}

std::int32_t writeLengthPrefixedBytes(
    BinaryCore* context,
    const std::uint8_t* input,
    std::uint64_t inputLength,
    std::int32_t lengthType,
    std::int32_t byteOrder,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return kNotInitialized;
  if (requiredLength == nullptr) return kNullPtr;
  if (input == nullptr && inputLength != 0) return kNullPtr;
  if (output == nullptr && capacity != 0) return kNullPtr;

  PrimitiveDescriptor descriptor{};
  std::uint64_t maximum = 0;
  if (!lengthDescriptor(lengthType, descriptor, maximum) || !validByteOrder(byteOrder)) {
    return kInvalidArg;
  }
  AddressRange inputRange{};
  if (!addressRange(input, inputLength, inputRange)) return kResourceExhausted;
  if (inputLength > UINT32_MAX - descriptor.width) return kResourceExhausted;
  if (inputLength > maximum) return kInvalidArg;
  const auto required = inputLength + descriptor.width;

  const auto prepared = prepareOutput(output, capacity, required, requiredLength);
  if (!prepared.ready) return prepared.status;
  if (rangesOverlap(inputRange, prepared.range)) return kInvalidArg;
  if (shouldFailInternal()) return kInternal;
  if (!postconditionReady(required <= UINT32_MAX && inputLength <= maximum)) {
    return kInternal;
  }

  writeWire(output, inputLength, descriptor.width, byteOrder);
  if (inputLength != 0) {
    std::memcpy(
        output + descriptor.width, input, static_cast<std::size_t>(inputLength));
  }
  *requiredLength = required;
  noteOutputCommit();
  return kOk;
}

#if defined(OFSL_BINARY_CORE_TEST_HOOKS)
namespace test {

void setFailureMode(std::int32_t mode) noexcept {
  g_failureMode = mode >= 0 && mode <= 2 ? mode : 0;
}

void resetOutputCommitCount() noexcept {
  g_outputCommitCount = 0;
}

std::uint64_t outputCommitCount() noexcept {
  return g_outputCommitCount;
}

}  // namespace test
#endif

}  // namespace ofsl::binary

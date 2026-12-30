// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/deterministic-prng

#include "deterministic_random_core.h"

// two-phase probe 只报告长度，只有成功写出时才推进 Engine 状态。

#include "ofsn_runtime.h"
#include "ofsn_exception_status.h"

#include <cstddef>
#include <cstring>
#include <limits>
#include <new>
#include <stdexcept>
#include <utility>

namespace ofsl::deterministic_random {
namespace {

constexpr std::int32_t kMt19937_64V1 = 1;

}  // namespace

std::uint64_t DeterministicRandomCore::engineCreate(std::int32_t algorithm, std::uint64_t seed) {
  if (algorithm != kMt19937_64V1) throw std::invalid_argument("unknown deterministic random algorithm");
  const auto handle = nextHandle();
  engines_.emplace(std::piecewise_construct, std::forward_as_tuple(handle),
                   std::forward_as_tuple(algorithm, seed));
  return handle;
}

void DeterministicRandomCore::engineDestroy(std::uint64_t engine) {
  if (engines_.erase(engine) != 1) throw std::invalid_argument("unknown deterministic random engine");
}

std::vector<std::uint8_t> DeterministicRandomCore::engineFillBytes(
    std::uint64_t engine, std::uint64_t length) {
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) throw std::bad_alloc();
  auto& state = requireEngine(engine);
  std::vector<std::uint8_t> output(static_cast<std::size_t>(length));
  std::size_t offset = 0;
  while (offset < output.size()) {
    const auto word = state.generator();
    for (std::uint32_t byteIndex = 0; byteIndex < 8 && offset < output.size(); ++byteIndex, ++offset) {
      output[offset] = static_cast<std::uint8_t>(word >> (byteIndex * 8U));
    }
  }
  return output;
}

std::uint64_t DeterministicRandomCore::engineNextUint64(std::uint64_t engine) {
  return requireEngine(engine).generator();
}

std::int32_t DeterministicRandomCore::engineGetAlgorithm(std::uint64_t engine) const {
  return requireEngine(engine).algorithm;
}

std::uint64_t DeterministicRandomCore::randomGet(std::uint64_t seed) const {
  EngineState oneShot(kMt19937_64V1, seed);
  return oneShot.generator();
}

DeterministicRandomCore::EngineState& DeterministicRandomCore::requireEngine(std::uint64_t engine) {
  const auto found = engines_.find(engine);
  if (found == engines_.end()) throw std::invalid_argument("unknown deterministic random engine");
  return found->second;
}

const DeterministicRandomCore::EngineState& DeterministicRandomCore::requireEngine(std::uint64_t engine) const {
  const auto found = engines_.find(engine);
  if (found == engines_.end()) throw std::invalid_argument("unknown deterministic random engine");
  return found->second;
}

std::uint64_t DeterministicRandomCore::nextHandle() {
  for (std::uint64_t attempts = 0; attempts < std::numeric_limits<std::uint64_t>::max(); ++attempts) {
    const auto candidate = nextHandle_++;
    if (nextHandle_ == 0) nextHandle_ = 1;
    if (candidate != 0 && !engines_.contains(candidate)) return candidate;
  }
  throw std::bad_alloc();
}

std::int32_t engineFillBytes(
    DeterministicRandomCore* context, std::uint64_t engine, std::uint64_t length,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (outputLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (output == nullptr && capacity == 0) {
    *outputLength = length;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < length) {
    *outputLength = length;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }
  try {
    const auto bytes = context->engineFillBytes(engine, length);
    if (!bytes.empty()) std::memcpy(output, bytes.data(), bytes.size());
    *outputLength = length;
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

std::int32_t engineNextUint64(
    DeterministicRandomCore* context, std::uint64_t engine, std::uint64_t* value) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    const auto candidate = context->engineNextUint64(engine);
    *value = candidate;
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

std::int32_t engineGetAlgorithm(
    DeterministicRandomCore* context, std::uint64_t engine, std::int32_t* value) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    const auto candidate = context->engineGetAlgorithm(engine);
    *value = candidate;
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

std::int32_t randomGet(std::uint64_t seed, std::uint64_t* value) noexcept {
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    // WHY：one-shot 使用局部 Core，确保线程安全且不引入跨调用全局随机状态。
    const DeterministicRandomCore core;
    const auto candidate = core.randomGet(seed);
    *value = candidate;
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

}  // namespace ofsl::deterministic_random

#include <cmath>

namespace ofsl::deterministic_random {

std::int32_t engineUniformInt(
    DeterministicRandomCore* context, std::uint64_t engine,
    std::int64_t minInclusive, std::int64_t maxInclusive, std::int64_t* value) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  if (minInclusive > maxInclusive) return OFSN_ERR_INVALID_ARG;

  std::int32_t algorithm = 0;
  const auto validStatus = engineGetAlgorithm(context, engine, &algorithm);
  if (validStatus != OFSN_OK) return validStatus;

  const std::uint64_t span =
      static_cast<std::uint64_t>(maxInclusive) - static_cast<std::uint64_t>(minInclusive);
  if (span == 0U) {
    *value = minInclusive;
    return OFSN_OK;
  }
  if (span == std::numeric_limits<std::uint64_t>::max()) {
    std::uint64_t word = 0U;
    const auto status = engineNextUint64(context, engine, &word);
    if (status != OFSN_OK) return status;
    *value = static_cast<std::int64_t>(word);
    return OFSN_OK;
  }

  // 无偏拒绝采样：remainder = (2^64) % range，拒绝落入 [0, remainder) 的样本以消除取模偏差。
  const std::uint64_t range = span + 1U;
  const std::uint64_t remainder = (std::numeric_limits<std::uint64_t>::max() - range + 1U) % range;
  std::uint64_t word = 0U;
  while (true) {
    const auto status = engineNextUint64(context, engine, &word);
    if (status != OFSN_OK) return status;
    if (word >= remainder) break;
  }
  const std::uint64_t resultBits = static_cast<std::uint64_t>(minInclusive) + (word % range);
  *value = static_cast<std::int64_t>(resultBits);
  return OFSN_OK;
}

std::int32_t engineUniformFloat(
    DeterministicRandomCore* context, std::uint64_t engine,
    double minInclusive, double maxExclusive, double* value) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (value == nullptr) return OFSN_ERR_NULL_PTR;
  if (!std::isfinite(minInclusive) || !std::isfinite(maxExclusive) || minInclusive >= maxExclusive) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::uint64_t word = 0U;
  const auto status = engineNextUint64(context, engine, &word);
  if (status != OFSN_OK) return status;

  // 取高 53 bit 构造 [0, 1) 均匀分布 IEEE-754 double，确保 Native/WASM 确定性同源。
  constexpr double kInv2Pow53 = 0x1.0p-53;
  const double unit = static_cast<double>(word >> 11U) * kInv2Pow53;
  const double span = maxExclusive - minInclusive;
  double candidate = 0.0;
  if (std::isfinite(span)) {
    candidate = minInclusive + unit * span;
  } else {
    // 跨度溢出 double 时折半缩放，避免正负大数区间产生 inf * 0 = NaN。
    const double halfMin = minInclusive * 0.5;
    const double halfMax = maxExclusive * 0.5;
    candidate = (halfMin + unit * (halfMax - halfMin)) * 2.0;
  }
  if (!(candidate < maxExclusive)) {
    candidate = std::nextafter(maxExclusive, minInclusive);
  }
  *value = candidate;
  return OFSN_OK;
}

std::int32_t engineUuidFromEngine(
    DeterministicRandomCore* context, std::uint64_t engine,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outputLength) noexcept {
  constexpr std::uint64_t kUuidLength = 36U;
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (outputLength == nullptr) return OFSN_ERR_NULL_PTR;

  std::int32_t algorithm = 0;
  const auto validStatus = engineGetAlgorithm(context, engine, &algorithm);
  if (validStatus != OFSN_OK) return validStatus;

  if (output == nullptr && capacity == 0U) {
    *outputLength = kUuidLength;
    return OFSN_OK;
  }
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (capacity < kUuidLength) {
    *outputLength = kUuidLength;
    return OFSN_ERR_BUFFER_TOO_SMALL;
  }

  std::uint8_t raw[16]{};
  for (std::size_t chunk = 0; chunk < 2U; ++chunk) {
    std::uint64_t word = 0U;
    const auto status = engineNextUint64(context, engine, &word);
    if (status != OFSN_OK) return status;
    for (std::uint32_t byteIndex = 0; byteIndex < 8U; ++byteIndex) {
      raw[chunk * 8U + byteIndex] = static_cast<std::uint8_t>(word >> (byteIndex * 8U));
    }
  }
  // 按 RFC 4122 / 9562 v4 设置版本位 (0x40) 与变体位 (0x80)。
  raw[6] = static_cast<std::uint8_t>((raw[6] & 0x0FU) | 0x40U);
  raw[8] = static_cast<std::uint8_t>((raw[8] & 0x3FU) | 0x80U);

  static constexpr char kHexLower[] = "0123456789abcdef";
  std::size_t outPos = 0U;
  for (std::size_t byteIndex = 0; byteIndex < 16U; ++byteIndex) {
    if (byteIndex == 4U || byteIndex == 6U || byteIndex == 8U || byteIndex == 10U) {
      output[outPos++] = static_cast<std::uint8_t>('-');
    }
    output[outPos++] = static_cast<std::uint8_t>(kHexLower[(raw[byteIndex] >> 4U) & 0x0FU]);
    output[outPos++] = static_cast<std::uint8_t>(kHexLower[raw[byteIndex] & 0x0FU]);
  }
  *outputLength = kUuidLength;
  return OFSN_OK;
}

}  // namespace ofsl::deterministic_random

#ifndef OPENFSN_OFSL_CPP_CORE_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_CORE_H_

// 确定性随机唯一 Core：显式 seed、固定算法版本且不得用于加密。

// @aiep ofsl-ofstd-v0-5-0-time-random-plan#feature/deterministic-prng

#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <map>
#include <random>
#include <vector>

namespace ofsl::deterministic_random {

class DeterministicRandomCore final {
public:
  std::uint64_t engineCreate(std::int32_t algorithm, std::uint64_t seed);
  void engineDestroy(std::uint64_t engine);
  std::vector<std::uint8_t> engineFillBytes(std::uint64_t engine, std::uint64_t length);
  std::uint64_t engineNextUint64(std::uint64_t engine);
  std::int32_t engineGetAlgorithm(std::uint64_t engine) const;
  std::uint64_t randomGet(std::uint64_t seed) const;

private:
  struct EngineState final {
    EngineState(std::int32_t algorithmValue, std::uint64_t seed)
        : algorithm(algorithmValue), generator(seed) {}

    std::int32_t algorithm;
    std::mt19937_64 generator;
  };

  EngineState& requireEngine(std::uint64_t engine);
  const EngineState& requireEngine(std::uint64_t engine) const;
  std::uint64_t nextHandle();

  std::uint64_t nextHandle_ = 1;
  std::map<std::uint64_t, EngineState> engines_;
};

std::int32_t engineFillBytes(
    DeterministicRandomCore* context, std::uint64_t engine, std::uint64_t length,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outputLength) noexcept;
std::int32_t engineNextUint64(
    DeterministicRandomCore* context, std::uint64_t engine, std::uint64_t* value) noexcept;
std::int32_t engineGetAlgorithm(
    DeterministicRandomCore* context, std::uint64_t engine, std::int32_t* value) noexcept;
std::int32_t randomGet(std::uint64_t seed, std::uint64_t* value) noexcept;
std::int32_t engineUniformInt(
    DeterministicRandomCore* context, std::uint64_t engine,
    std::int64_t minInclusive, std::int64_t maxInclusive, std::int64_t* value) noexcept;
std::int32_t engineUniformFloat(
    DeterministicRandomCore* context, std::uint64_t engine,
    double minInclusive, double maxExclusive, double* value) noexcept;
std::int32_t engineUuidFromEngine(
    DeterministicRandomCore* context, std::uint64_t engine,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outputLength) noexcept;

ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::deterministic_random

#endif

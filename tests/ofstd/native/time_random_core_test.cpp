#include "cpp/core/deterministic_random/deterministic_random_core.h"
#include "cpp/core/time/time_core.h"
#include "cpp/runtime/ofsn_clock_provider.h"
#include "cpp/runtime/ofsn_random.h"

#include <array>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <stdexcept>
#include <string_view>
#include <vector>

namespace {

constexpr std::int32_t kOk = 0;
constexpr std::int32_t kInvalidArg = -2;
constexpr std::int32_t kNotSupported = -5;
constexpr std::int32_t kResourceExhausted = -6;
constexpr std::int32_t kInternal = -999;
constexpr std::int32_t kWall = 1;
constexpr std::int32_t kMonotonic = 2;
constexpr std::int32_t kNanosecond = 4;
constexpr std::int32_t kTowardZero = 1;
constexpr std::int32_t kFloor = 2;
constexpr std::int32_t kCeiling = 3;
constexpr std::int32_t kExact = 4;
constexpr std::int32_t kMt19937_64V1 = 1;

struct FakeClockState final {
  std::int32_t infoStatus = kOk;
  std::int32_t supported = 1;
  std::int64_t resolutionSeconds = 0;
  std::int32_t resolutionNanoseconds = 1;
  std::int32_t timeStatus = kOk;
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
};

FakeClockState gWallClock;
FakeClockState gMonotonicClock;
std::int32_t gRandomStatus = kOk;
std::uint8_t gDomainGeneration = 0;

FakeClockState* fakeClock(std::int32_t kind) {
  if (kind == kWall) return &gWallClock;
  if (kind == kMonotonic) return &gMonotonicClock;
  return nullptr;
}

struct TestState final {
  int checks = 0;
  int failures = 0;

  void check(bool condition, std::string_view label) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "FAIL: %.*s\n", static_cast<int>(label.size()), label.data());
    }
  }
};

void durationCases(TestState& state) {
  ofsl::time::TimeCore core;
  std::int64_t seconds = 77;
  std::int32_t nanoseconds = 77;
  state.check(ofsl::time::durationNormalize(&core, 1, 1'500'000'000, &seconds, &nanoseconds) == kOk,
              "normalize positive status");
  state.check(seconds == 2 && nanoseconds == 500'000'000, "normalize positive canonical");
  state.check(ofsl::time::durationNormalize(&core, 0, -1, &seconds, &nanoseconds) == kOk,
              "normalize negative status");
  state.check(seconds == -1 && nanoseconds == 999'999'999, "normalize negative canonical");

  seconds = 71;
  nanoseconds = 72;
  state.check(ofsl::time::durationNormalize(
                  &core, std::numeric_limits<std::int64_t>::max(), 1'000'000'000, &seconds, &nanoseconds)
                  == kInvalidArg,
              "normalize overflow invalid");
  state.check(seconds == 71 && nanoseconds == 72, "normalize failure leaves output unchanged");

  std::int32_t order = 9;
  state.check(ofsl::time::durationCompare(&core, -1, 999'999'999, 0, 0, &order) == kOk && order == -1,
              "duration compare negative one nanosecond");
  state.check(ofsl::time::durationAdd(&core, 1, 900'000'000, 2, 200'000'000, &seconds, &nanoseconds) == kOk,
              "duration add status");
  state.check(seconds == 4 && nanoseconds == 100'000'000, "duration add canonical");
  state.check(ofsl::time::durationSubtract(&core, 0, 0, 0, 1, &seconds, &nanoseconds) == kOk,
              "duration subtract status");
  state.check(seconds == -1 && nanoseconds == 999'999'999, "duration subtract canonical");

  std::int64_t converted = 0;
  state.check(ofsl::time::durationConvert(&core, -1, 500'000'000, kNanosecond, kTowardZero, &converted) == kOk
                  && converted == -500'000'000,
              "nanosecond conversion preserves signed value");
  state.check(ofsl::time::durationConvert(&core, -1, 500'000'001, 1, kFloor, &converted) == kOk
                  && converted == -1,
              "second floor conversion");
  state.check(ofsl::time::durationConvert(&core, -1, 500'000'001, 1, kCeiling, &converted) == kOk
                  && converted == 0,
              "second ceiling conversion");
  converted = 88;
  state.check(ofsl::time::durationConvert(&core, 0, 1, 1, kExact, &converted) == kInvalidArg,
              "exact conversion rejects remainder");
  state.check(converted == 88, "exact failure leaves output unchanged");
  state.check(ofsl::time::durationConvert(&core, 0, 7, kNanosecond, kExact, &converted) == kOk
                  && converted == 7,
              "exact nanosecond conversion");
}

void instantCases(TestState& state) {
  ofsl::time::TimeCore core;
  std::int32_t order = 7;
  state.check(ofsl::time::instantCompare(
                  &core, kWall, 1, 0, 0, 0, kWall, 2, 0, 0, 0, &order) == kOk
                  && order == -1,
              "wall instant compare");
  order = 7;
  state.check(ofsl::time::instantCompare(
                  &core, kWall, 1, 0, 1, 0, kWall, 2, 0, 0, 0, &order) == kInvalidArg,
              "wall rejects nonzero domain");
  state.check(order == 7, "instant compare failure leaves output unchanged");

  std::int32_t kind = 0;
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  std::uint64_t domainHi = 0;
  std::uint64_t domainLo = 0;
  state.check(ofsl::time::instantAddDuration(
                  &core, kWall, 2, 900'000'000, 0, 0, 0, 200'000'000,
                  &kind, &seconds, &nanoseconds, &domainHi, &domainLo) == kOk,
              "instant add duration status");
  state.check(kind == kWall && seconds == 3 && nanoseconds == 100'000'000
                  && domainHi == 0 && domainLo == 0,
              "instant add duration output");

  state.check(ofsl::time::instantDifference(
                  &core, kWall, 3, 0, 0, 0, kWall, 1, 500'000'000, 0, 0,
                  &seconds, &nanoseconds) == kOk,
              "instant difference status");
  state.check(seconds == 1 && nanoseconds == 500'000'000, "instant difference canonical");
}

void clockCases(TestState& state) {
  gDomainGeneration = 0;
  gRandomStatus = kOk;
  gWallClock = {};
  gMonotonicClock = {};
  ofsl::time::TimeCore first;

  std::int32_t supported = -1;
  std::int64_t resolutionSeconds = -1;
  std::int32_t resolutionNanoseconds = -1;
  std::uint64_t version = 0;
  gWallClock.infoStatus = kInternal;
  state.check(ofsl::time::clockGetInfo(
                  &first, kWall, &supported, &resolutionSeconds, &resolutionNanoseconds, &version) == kOk,
              "clock info failure is fail-closed success");
  state.check(supported == 0 && resolutionSeconds == 0 && resolutionNanoseconds == 0,
              "clock info failure reports unsupported");
  state.check(version == OFSN_OFSTD_VERSION, "clock info returns OFSTD version");

  gWallClock = {};
  gWallClock.supported = 0;
  std::int64_t seconds = 91;
  std::int32_t nanoseconds = 92;
  std::uint64_t domainHi = 93;
  std::uint64_t domainLo = 94;
  state.check(ofsl::time::clockGetTime(
                  &first, kWall, &seconds, &nanoseconds, &domainHi, &domainLo) == kNotSupported,
              "unsupported wall is not supported");
  state.check(seconds == 91 && nanoseconds == 92 && domainHi == 93 && domainLo == 94,
              "unsupported wall leaves outputs unchanged");

  gWallClock.supported = 1;
  gWallClock.seconds = 100;
  gWallClock.nanoseconds = 1'500'000'000;
  state.check(ofsl::time::clockGetTime(
                  &first, kWall, &seconds, &nanoseconds, &domainHi, &domainLo) == kOk,
              "wall read status");
  state.check(seconds == 101 && nanoseconds == 500'000'000 && domainHi == 0 && domainLo == 0,
              "wall read canonical and zero domain");

  gMonotonicClock.seconds = 50;
  gMonotonicClock.nanoseconds = 10;
  state.check(ofsl::time::clockGetTime(
                  &first, kMonotonic, &seconds, &nanoseconds, &domainHi, &domainLo) == kOk,
              "monotonic first read status");
  state.check((domainHi | domainLo) != 0, "monotonic domain nonzero");
  const auto firstDomainHi = domainHi;
  const auto firstDomainLo = domainLo;

  gMonotonicClock.seconds = 49;
  seconds = 11;
  nanoseconds = 12;
  domainHi = 13;
  domainLo = 14;
  state.check(ofsl::time::clockGetTime(
                  &first, kMonotonic, &seconds, &nanoseconds, &domainHi, &domainLo) == kInternal,
              "monotonic regression fails closed");
  state.check(seconds == 11 && nanoseconds == 12 && domainHi == 13 && domainLo == 14,
              "monotonic regression leaves outputs unchanged");

  gMonotonicClock.seconds = 60;
  ofsl::time::TimeCore second;
  std::uint64_t secondDomainHi = 0;
  std::uint64_t secondDomainLo = 0;
  state.check(ofsl::time::clockGetTime(
                  &second, kMonotonic, &seconds, &nanoseconds, &secondDomainHi, &secondDomainLo) == kOk,
              "second context monotonic read");
  state.check(firstDomainHi != secondDomainHi || firstDomainLo != secondDomainLo,
              "contexts receive distinct domains");
  std::int32_t order = 55;
  state.check(ofsl::time::instantCompare(
                  &first, kMonotonic, 50, 10, firstDomainHi, firstDomainLo,
                  kMonotonic, 60, 0, secondDomainHi, secondDomainLo, &order) == kInvalidArg,
              "cross context monotonic compare rejected");

  gRandomStatus = kResourceExhausted;
  ofsl::time::TimeCore randomFailure;
  seconds = 21;
  nanoseconds = 22;
  domainHi = 23;
  domainLo = 24;
  state.check(ofsl::time::clockGetTime(
                  &randomFailure, kMonotonic, &seconds, &nanoseconds, &domainHi, &domainLo)
                  == kResourceExhausted,
              "domain CSPRNG resource failure preserved");
  state.check(seconds == 21 && nanoseconds == 22 && domainHi == 23 && domainLo == 24,
              "domain failure leaves outputs unchanged");
  gRandomStatus = kOk;
}

void randomCases(TestState& state) {
  constexpr std::uint64_t firstWord = UINT64_C(14514284786278117030);
  constexpr std::uint64_t secondWord = UINT64_C(4620546740167642908);
  constexpr std::uint64_t thirdWord = UINT64_C(13109570281517897720);

  ofsl::deterministic_random::DeterministicRandomCore core;
  const auto engine = core.engineCreate(kMt19937_64V1, 5489);
  state.check(core.engineGetAlgorithm(engine) == kMt19937_64V1, "engine algorithm");
  state.check(core.engineNextUint64(engine) == firstWord, "MT19937-64 first KAT word");
  core.engineDestroy(engine);

  const auto bytesEngine = core.engineCreate(kMt19937_64V1, 5489);
  const auto bytes = core.engineFillBytes(bytesEngine, 10);
  state.check(bytes.size() == 10, "fill byte length");
  bool bytesMatch = true;
  for (std::size_t index = 0; index < 8; ++index) {
    bytesMatch = bytesMatch && bytes[index] == static_cast<std::uint8_t>(firstWord >> (index * 8U));
  }
  bytesMatch = bytesMatch && bytes[8] == static_cast<std::uint8_t>(secondWord)
      && bytes[9] == static_cast<std::uint8_t>(secondWord >> 8U);
  state.check(bytesMatch, "fill uses little-endian words");
  state.check(core.engineNextUint64(bytesEngine) == thirdWord, "partial fill consumes whole word");

  const auto zeroEngine = core.engineCreate(kMt19937_64V1, 5489);
  state.check(core.engineFillBytes(zeroEngine, 0).empty(), "zero fill empty");
  state.check(core.engineNextUint64(zeroEngine) == firstWord, "zero fill does not advance state");

  std::array<std::uint8_t, 1> unchangedOutput{0x5a};
  std::uint64_t unchangedLength = 73;
  state.check(ofsl::deterministic_random::engineFillBytes(
                  &core, UINT64_C(0xffffffffffffffff), 1, unchangedOutput.data(),
                  unchangedOutput.size(), &unchangedLength) == OFSN_ERR_INVALID_ARG,
              "failed fill reports invalid engine");
  state.check(unchangedOutput[0] == 0x5a && unchangedLength == 73,
              "failed fill leaves output and length unchanged");

  bool invalidAlgorithm = false;
  try {
    static_cast<void>(core.engineCreate(99, 0));
  } catch (const std::invalid_argument&) {
    invalidAlgorithm = true;
  }
  state.check(invalidAlgorithm, "unknown algorithm rejected");

  core.engineDestroy(bytesEngine);
  bool staleRejected = false;
  try {
    static_cast<void>(core.engineNextUint64(bytesEngine));
  } catch (const std::invalid_argument&) {
    staleRejected = true;
  }
  state.check(staleRejected, "destroyed engine rejected");
  core.engineDestroy(zeroEngine);
}

}  // namespace

extern "C" ofsn_status_t ofsn_pal_clock_get_info(
    std::int32_t kind,
    std::int32_t* supported,
    std::int64_t* resolution_seconds,
    std::int32_t* resolution_nanoseconds) {
  auto* clock = fakeClock(kind);
  if (clock == nullptr) return kInvalidArg;
  if (clock->infoStatus != kOk) return clock->infoStatus;
  *supported = clock->supported;
  *resolution_seconds = clock->supported == 0 ? 0 : clock->resolutionSeconds;
  *resolution_nanoseconds = clock->supported == 0 ? 0 : clock->resolutionNanoseconds;
  return kOk;
}

extern "C" ofsn_status_t ofsn_pal_clock_get_time(
    std::int32_t kind, std::int64_t* seconds, std::int32_t* nanoseconds) {
  auto* clock = fakeClock(kind);
  if (clock == nullptr) return kInvalidArg;
  if (clock->supported == 0) return kNotSupported;
  if (clock->timeStatus != kOk) return clock->timeStatus;
  *seconds = clock->seconds;
  *nanoseconds = clock->nanoseconds;
  return kOk;
}

// Time Core 的失败原子性依赖可控熵源；该夹具替代 Runtime 链接，但必须匹配唯一 v2 C ABI。
extern "C" ofsn_status_t ofsn_random_fill(std::uint8_t* out, std::uint64_t out_len) {
  if (gRandomStatus != kOk) return gRandomStatus;
  ++gDomainGeneration;
  for (std::uint64_t index = 0; index < out_len; ++index) {
    out[index] = static_cast<std::uint8_t>(gDomainGeneration + index);
  }
  return kOk;
}

int main() {
  TestState state;
  durationCases(state);
  instantCases(state);
  clockCases(state);
  randomCases(state);
  std::printf("TIME_RANDOM_CORE checks=%d failures=%d\n", state.checks, state.failures);
  return state.failures == 0 ? 0 : 1;
}

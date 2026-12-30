#pragma once

#include <algorithm>
#include <barrier>
#include <cstdint>
#include <limits>
#include <thread>
#include <utility>
#include <vector>

namespace ofsl::tests::ofstd::wave2 {

inline constexpr std::uint8_t kSentinelByte = 0xa5;
inline constexpr std::uint64_t kOutputLengthSentinel =
    std::numeric_limits<std::uint64_t>::max();
inline constexpr std::int32_t kPresentSentinel =
    std::numeric_limits<std::int32_t>::min();

template <typename First, typename Second>
void runConcurrently(First&& first, Second&& second) {
  std::barrier start(3);
  std::thread firstThread([&] {
    start.arrive_and_wait();
    std::forward<First>(first)();
  });
  std::thread secondThread([&] {
    start.arrive_and_wait();
    std::forward<Second>(second)();
  });
  start.arrive_and_wait();
  firstThread.join();
  secondThread.join();
}

inline bool remainsSentinel(const std::vector<std::uint8_t>& output) {
  return std::all_of(output.begin(), output.end(), [](std::uint8_t byte) {
    return byte == kSentinelByte;
  });
}

}  // namespace ofsl::tests::ofstd::wave2

#include "../../../cpp/core/memory_buffer/memory_buffer_core.h"
#include "../../../cpp/runtime/ofsn_exception_status.h"
#include "../../../cpp/runtime/ofsn_status.h"

#include <array>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <utility>
#include <vector>

namespace {

template <typename Function>
ofsn_status_t statusOf(Function&& function) noexcept {
  return ofsl::runtime::invokeWithExceptionStatus(std::forward<Function>(function));
}

}  // namespace

int main() {
  int failures = 0;
  int checks = 0;
  bool errorTuplesVerified = true;
  const auto expectErrorTuple = [&](ofsn_status_t actual, ofsn_status_t expected) {
    ++checks;
    const bool matches = actual == expected
        && std::strcmp(ofsn_status_name_get(actual), ofsn_status_name_get(expected)) == 0
        && std::strcmp(ofsn_status_message_get(actual), ofsn_status_message_get(expected)) == 0;
    if (!matches) {
      ++failures;
      errorTuplesVerified = false;
    }
  };
  const std::array<std::uint8_t, 3> initial{1, 2, 3};
  const std::array<std::uint8_t, 1> appended{4};
  const std::vector<std::uint8_t> initialBytes(initial.begin(), initial.end());
  const std::vector<std::uint8_t> appendedBytes(appended.begin(), appended.end());
  ofsl::memory_buffer::MemoryBufferCore owner;
  ofsl::memory_buffer::MemoryBufferCore foreignOwner;

  const auto empty = owner.bufferCreate(0);
  const auto one = owner.bufferCreateCopy(initialBytes, 3);
  const auto many = owner.bufferCreateCopy(initialBytes, 4);
  std::uint64_t rawSize = 0;
  expectErrorTuple(statusOf([&] { rawSize = foreignOwner.bufferGetSize(many); }), OFSN_ERR_INVALID_ARG);
  if (owner.bufferRead(many, 0, 3) != initialBytes) ++failures;
  owner.bufferDestroy(empty);
  expectErrorTuple(statusOf([&] { owner.bufferDestroy(empty); }), OFSN_ERR_INVALID_ARG);
  owner.bufferDestroy(one);

  if (owner.bufferGetSize(many) != 3 || owner.bufferRead(many, 0, 3) != initialBytes) ++failures;
  owner.bufferAppend(many, appendedBytes);
  if (owner.bufferRead(many, 0, 4) != std::vector<std::uint8_t>({1, 2, 3, 4})) ++failures;
  expectErrorTuple(statusOf([&] { owner.bufferAppend(many, appendedBytes); }), OFSN_ERR_RESOURCE_EXHAUSTED);
  if (owner.bufferRead(many, 0, 4) != std::vector<std::uint8_t>({1, 2, 3, 4})) ++failures;
  owner.bufferDestroy(many);
  expectErrorTuple(statusOf([&] { rawSize = owner.bufferGetSize(many); }), OFSN_ERR_INVALID_ARG);

  std::cout << "MEMORY_CPP_RESOURCE_SMOKE checks=" << checks
            << " failures=" << failures
            << " errorTuples=" << (errorTuplesVerified ? "verified" : "failed")
            << " module=memory_buffer\n";
  return failures == 0 ? 0 : 1;
}

#include "math_core.h"

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/math-contract-core
// WHY：该适配器只桥接唯一 Core 实现，不承载第二套语义。
namespace ofsl::math {

std::int32_t unary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept {
  static MathCore core;
  return unary(&core, operation, type, input, output);
}

}  // namespace ofsl::math

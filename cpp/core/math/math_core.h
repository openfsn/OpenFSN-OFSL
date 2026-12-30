#ifndef OPENFSN_OFSL_CPP_CORE_MATH_MATH_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_MATH_MATH_CORE_H_

// @aiep ofsl-ofstd-v0-2-0-numeric-math-binary-plan#feature/math-contract-core

#include <cstdint>

namespace ofsl::math {

// Core 保持无状态，避免 Native 与 WASM 形成不同的数学状态模型。
class MathCore final {};

std::int32_t unary(
    MathCore* context,
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept;

// generatedCoreAnchor 复用无状态 MathCore，避免 Native 与 WASM 出现并列运算实现。
std::int32_t unary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t input,
    std::uint64_t* output) noexcept;

// v2.14.0 确定性初等超越数学函数入口（由 math_elementary_core.cpp 绑定 Plan0039 锚点）。
std::int32_t elementaryUnary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t value_payload,
    std::uint64_t* out_payload) noexcept;

std::int32_t elementaryBinary(
    std::int32_t operation,
    std::int32_t type,
    std::uint64_t left_payload,
    std::uint64_t right_payload,
    std::uint64_t* out_payload) noexcept;

}  // namespace ofsl::math

#endif

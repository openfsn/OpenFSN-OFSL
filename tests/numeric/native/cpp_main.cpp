#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/numeric/numeric_core.h"

#include <cstdint>
#include <iostream>
#include <string>

namespace jl = ofsl::test::jsonline;

namespace {

// WHY：v2 已删除 Numeric 临时 handle；矩阵直接绑定唯一 Core，避免 pending C ABI 遮蔽语义向量。
std::string dispatch(ofsl::numeric::NumericCore& core, const jl::Request& request) {
  if (request.method == "convert") {
    std::uint64_t payload = jl::kU64Sentinel;
    const auto status = ofsl::numeric::convert(&core,
        jl::asI32(request.arg("sourceType")), jl::asU64(request.arg("sourcePayload")),
        jl::asI32(request.arg("targetType")), &payload);
    if (status != OFSN_OK) return jl::errorResponse("numeric", payload == jl::kU64Sentinel ? status : OFSN_ERR_INTERNAL);
    return jl::successJson(jl::object({{"payload", jl::JsonValue::u64(payload)}}));
  }
  if (request.method == "parse") {
    const auto text = jl::asString(request.arg("text"));
    std::uint64_t payload = jl::kU64Sentinel;
    const auto status = ofsl::numeric::parse(&core, text.data(), static_cast<std::uint64_t>(text.size()),
        jl::asI32(request.arg("targetType")), jl::asU32(request.arg("radix")), &payload);
    if (status != OFSN_OK) return jl::errorResponse("numeric", payload == jl::kU64Sentinel ? status : OFSN_ERR_INTERNAL);
    return jl::successJson(jl::object({{"payload", jl::JsonValue::u64(payload)}}));
  }
  if (request.method == "format") {
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::numeric::format(&core, jl::asI32(request.arg("type")), jl::asU64(request.arg("payload")),
          jl::asU32(request.arg("radix")), jl::asI32(request.arg("notation")),
          jl::asU32(request.arg("precision")), out, cap, length);
    });
    if (result.status != OFSN_OK) return jl::errorResponse("numeric", result.status,
        result.contractFailure ? "numeric format two-phase contract failure" : std::string_view{});
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  if (request.method == "unary") {
    std::uint64_t payload = jl::kU64Sentinel;
    const auto status = ofsl::numeric::unary(&core, jl::asI32(request.arg("operation")),
        jl::asI32(request.arg("type")), jl::asU64(request.arg("valuePayload")), &payload);
    if (status != OFSN_OK) return jl::errorResponse("numeric", payload == jl::kU64Sentinel ? status : OFSN_ERR_INTERNAL);
    return jl::successJson(jl::object({{"payload", jl::JsonValue::u64(payload)}}));
  }
  if (request.method == "binary") {
    std::int32_t type = jl::kI32Sentinel;
    std::uint64_t payload = jl::kU64Sentinel;
    const auto status = ofsl::numeric::binary(&core, jl::asI32(request.arg("operation")),
        jl::asI32(request.arg("leftType")), jl::asU64(request.arg("leftPayload")),
        jl::asI32(request.arg("rightType")), jl::asU64(request.arg("rightPayload")), &type, &payload);
    if (status != OFSN_OK) {
      const auto preserved = type == jl::kI32Sentinel && payload == jl::kU64Sentinel;
      return jl::errorResponse("numeric", preserved ? status : OFSN_ERR_INTERNAL);
    }
    return jl::successJson(jl::object({
        {"type", jl::JsonValue::number(std::to_string(type))},
        {"payload", jl::JsonValue::u64(payload)},
    }));
  }
  if (request.method == "compare") {
    std::int32_t order = jl::kI32Sentinel;
    const auto status = ofsl::numeric::compare(&core, jl::asI32(request.arg("leftType")),
        jl::asU64(request.arg("leftPayload")), jl::asI32(request.arg("rightType")),
        jl::asU64(request.arg("rightPayload")), &order);
    if (status != OFSN_OK) return jl::errorResponse("numeric", order == jl::kI32Sentinel ? status : OFSN_ERR_INTERNAL);
    return jl::successJson(jl::object({{"order", jl::JsonValue::number(std::to_string(order))}}));
  }
  if (request.method == "clamp") {
    std::uint64_t payload = jl::kU64Sentinel;
    const auto status = ofsl::numeric::clamp(&core, jl::asI32(request.arg("type")),
        jl::asU64(request.arg("valuePayload")), jl::asU64(request.arg("minimumPayload")),
        jl::asU64(request.arg("maximumPayload")), &payload);
    if (status != OFSN_OK) return jl::errorResponse("numeric", payload == jl::kU64Sentinel ? status : OFSN_ERR_INTERNAL);
    return jl::successJson(jl::object({{"payload", jl::JsonValue::u64(payload)}}));
  }
  const auto twoPhaseString = [&](auto&& invoke) -> std::string {
    const auto result = jl::invokeTwoPhase(invoke);
    if (result.status != OFSN_OK) {
      return jl::errorResponse("numeric", result.status,
          result.contractFailure ? "numeric bigint two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  };
  if (request.method == "bigIntParse") {
    const auto text = jl::asString(request.arg("text"));
    const auto radix = jl::asU32(request.arg("radix"));
    return twoPhaseString([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::numeric::bigIntParse(&core, text.data(), static_cast<std::uint64_t>(text.size()), radix, out, cap, length);
    });
  }
  if (request.method == "bigIntFormat") {
    const auto value = jl::asString(request.arg("value"));
    const auto radix = jl::asU32(request.arg("radix"));
    return twoPhaseString([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::numeric::bigIntFormat(&core, value.data(), static_cast<std::uint64_t>(value.size()), radix, out, cap, length);
    });
  }
  if (request.method == "bigIntCompare") {
    const auto left = jl::asString(request.arg("left"));
    const auto right = jl::asString(request.arg("right"));
    std::int32_t order = jl::kI32Sentinel;
    const auto status = ofsl::numeric::bigIntCompare(&core,
        left.data(), static_cast<std::uint64_t>(left.size()),
        right.data(), static_cast<std::uint64_t>(right.size()), &order);
    if (status != OFSN_OK) return jl::errorResponse("numeric", order == jl::kI32Sentinel ? status : OFSN_ERR_INTERNAL);
    return jl::successJson(jl::JsonValue::number(std::to_string(order)));
  }
  if (request.method == "bigIntAdd" || request.method == "bigIntSubtract"
      || request.method == "bigIntMultiply" || request.method == "bigIntDivide"
      || request.method == "bigIntModulo" || request.method == "bigIntBitwiseAnd"
      || request.method == "bigIntBitwiseOr" || request.method == "bigIntBitwiseXor") {
    const auto left = jl::asString(request.arg("left"));
    const auto right = jl::asString(request.arg("right"));
    return twoPhaseString([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      if (request.method == "bigIntAdd") return ofsl::numeric::bigIntAdd(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
      if (request.method == "bigIntSubtract") return ofsl::numeric::bigIntSubtract(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
      if (request.method == "bigIntMultiply") return ofsl::numeric::bigIntMultiply(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
      if (request.method == "bigIntDivide") return ofsl::numeric::bigIntDivide(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
      if (request.method == "bigIntModulo") return ofsl::numeric::bigIntModulo(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
      if (request.method == "bigIntBitwiseAnd") return ofsl::numeric::bigIntBitwiseAnd(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
      if (request.method == "bigIntBitwiseOr") return ofsl::numeric::bigIntBitwiseOr(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
      return ofsl::numeric::bigIntBitwiseXor(&core, left.data(), left.size(), right.data(), right.size(), out, cap, length);
    });
  }
  if (request.method == "bigIntPower") {
    const auto base = jl::asString(request.arg("base"));
    const auto exponent = jl::asString(request.arg("exponent"));
    return twoPhaseString([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::numeric::bigIntPower(&core, base.data(), base.size(), exponent.data(), exponent.size(), out, cap, length);
    });
  }
  if (request.method == "bigIntNegate" || request.method == "bigIntAbs" || request.method == "bigIntBitwiseNot") {
    const auto value = jl::asString(request.arg("value"));
    return twoPhaseString([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      if (request.method == "bigIntNegate") return ofsl::numeric::bigIntNegate(&core, value.data(), value.size(), out, cap, length);
      if (request.method == "bigIntAbs") return ofsl::numeric::bigIntAbs(&core, value.data(), value.size(), out, cap, length);
      return ofsl::numeric::bigIntBitwiseNot(&core, value.data(), value.size(), out, cap, length);
    });
  }
  if (request.method == "bigIntShiftLeft" || request.method == "bigIntShiftRight") {
    const auto value = jl::asString(request.arg("value"));
    const auto shift = jl::asI64(request.arg("shift"));
    return twoPhaseString([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return request.method == "bigIntShiftLeft"
          ? ofsl::numeric::bigIntShiftLeft(&core, value.data(), value.size(), shift, out, cap, length)
          : ofsl::numeric::bigIntShiftRight(&core, value.data(), value.size(), shift, out, cap, length);
    });
  }
  if (request.method == "bigIntAsIntN" || request.method == "bigIntAsUintN") {
    const auto bits = jl::asU32(request.arg("bits"));
    const auto value = jl::asString(request.arg("value"));
    return twoPhaseString([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return request.method == "bigIntAsIntN"
          ? ofsl::numeric::bigIntAsIntN(&core, bits, value.data(), value.size(), out, cap, length)
          : ofsl::numeric::bigIntAsUintN(&core, bits, value.data(), value.size(), out, cap, length);
    });
  }
  if (request.method == "bigIntBitLength") {
    const auto value = jl::asString(request.arg("value"));
    std::uint32_t bitLength = 0U;
    const auto status = ofsl::numeric::bigIntBitLength(&core, value.data(), value.size(), &bitLength);
    if (status != OFSN_OK) return jl::errorResponse("numeric", status);
    return jl::successJson(jl::JsonValue::number(std::to_string(bitLength)));
  }
  return jl::errorResponse("numeric", OFSN_ERR_INVALID_ARG, "unknown method");
}

int runMatrix() {
  ofsl::numeric::NumericCore core;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      jl::emitLine(dispatch(core, jl::parseRequest(line)));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("numeric"));
    }
  }
  return 0;
}

}

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}

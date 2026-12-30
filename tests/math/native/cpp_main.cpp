#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/math/math_core.h"

#include <cfenv>
#include <cstdint>
#include <iostream>
#include <string>

#pragma STDC FENV_ACCESS ON

namespace jl = ofsl::test::jsonline;

namespace {

std::string dispatch(ofsl::math::MathCore& core, const jl::Request& request) {
  const auto roundingBefore = std::fegetround();
  const auto exceptionsBefore = std::fetestexcept(FE_ALL_EXCEPT);
  std::uint64_t payload = jl::kU64Sentinel;
  std::int32_t status = OFSN_ERR_INVALID_ARG;
  if (request.method == "unary") {
    status = ofsl::math::unary(&core, jl::asI32(request.arg("operation")),
        jl::asI32(request.arg("type")), jl::asU64(request.arg("valuePayload")), &payload);
  } else if (request.method == "elementaryUnary") {
    status = ofsl::math::elementaryUnary(jl::asI32(request.arg("operation")),
        jl::asI32(request.arg("type")), jl::asU64(request.arg("valuePayload")), &payload);
  } else if (request.method == "elementaryBinary") {
    status = ofsl::math::elementaryBinary(jl::asI32(request.arg("operation")),
        jl::asI32(request.arg("type")), jl::asU64(request.arg("leftPayload")),
        jl::asU64(request.arg("rightPayload")), &payload);
  } else {
    return jl::errorResponse("math", OFSN_ERR_INVALID_ARG, "unknown method");
  }
  const auto roundingAfter = std::fegetround();
  const auto exceptionsAfter = std::fetestexcept(FE_ALL_EXCEPT);
  if (roundingBefore != roundingAfter || exceptionsBefore != exceptionsAfter) {
    return jl::errorResponse("math", OFSN_ERR_INTERNAL, "floating-point environment changed");
  }
  if (status != OFSN_OK) return jl::errorResponse("math", payload == jl::kU64Sentinel ? status : OFSN_ERR_INTERNAL);
  return jl::successJson(jl::object({{"payload", jl::JsonValue::u64(payload)}}));
}

int runMatrix() {
  ofsl::math::MathCore core;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      jl::emitLine(dispatch(core, jl::parseRequest(line)));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("math"));
    }
  }
  return 0;
}

}

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}

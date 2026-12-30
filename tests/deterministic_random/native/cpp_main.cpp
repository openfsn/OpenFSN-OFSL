#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/deterministic_random/deterministic_random_core.h"

#include <charconv>
#include <cstdint>
#include <iostream>
#include <string>

namespace jl = ofsl::test::jsonline;

namespace {

std::string runKat(ofsl::deterministic_random::DeterministicRandomCore& core) {
  const auto engine = core.engineCreate(1, UINT64_C(5489));
  const auto bytes = core.engineFillBytes(engine, UINT64_C(10));
  const auto next = core.engineNextUint64(engine);
  core.engineDestroy(engine);
  return jl::successJson(jl::object({
      {"bytes", jl::JsonValue::bytes(bytes)},
      {"next", jl::JsonValue::u64(next)},
  }));
}

std::string formatDoubleExact(double value) {
  char buffer[64]{};
  const auto res = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (res.ec != std::errc{}) return std::to_string(value);
  return std::string(buffer, res.ptr);
}

std::string dispatch(
    ofsl::deterministic_random::DeterministicRandomCore& core,
    const jl::Request& request,
    jl::ResourceStore& resources) {
  if (request.method == "__ofslDeterministicRandomKat") return runKat(core);
  if (request.method == "engineCreate") {
    const auto engine = core.engineCreate(jl::asI32(request.arg("algorithm")), jl::asU64(request.arg("seed")));
    auto* boxed = new std::uint64_t(engine);
    const auto token = resources.insert(boxed, "Engine", [&core](std::uint64_t* raw) {
      if (raw == nullptr) return;
      try {
        core.engineDestroy(*raw);
      } catch (...) {
      }
      delete raw;
    });
    return jl::successJson(jl::resourceEnvelope(token));
  }
  if (request.method == "engineDestroy") {
    auto* boxed = resources.lookup<std::uint64_t>(request.arg("sequence"), "Engine");
    core.engineDestroy(*boxed);
    resources.consume(request.arg("sequence"), "Engine");
    delete boxed;
    return jl::successJson(jl::JsonValue::null());
  }
  if (request.method == "engineUniformInt") {
    auto* boxed = resources.lookup<std::uint64_t>(request.arg("sequence"), "Engine");
    std::int64_t value = 0;
    const auto status = ofsl::deterministic_random::engineUniformInt(
        &core, *boxed, jl::asI64(request.arg("minInclusive")), jl::asI64(request.arg("maxInclusive")), &value);
    if (status != OFSN_OK) return jl::errorResponse("deterministic_random", status);
    return jl::successJson(jl::JsonValue::i64(value));
  }
  if (request.method == "engineUniformFloat") {
    auto* boxed = resources.lookup<std::uint64_t>(request.arg("sequence"), "Engine");
    double value = 0.0;
    const auto status = ofsl::deterministic_random::engineUniformFloat(
        &core, *boxed, jl::asDouble(request.arg("minInclusive")), jl::asDouble(request.arg("maxExclusive")), &value);
    if (status != OFSN_OK) return jl::errorResponse("deterministic_random", status);
    return jl::successJson(jl::JsonValue::number(formatDoubleExact(value)));
  }
  if (request.method == "engineUuidFromEngine") {
    auto* boxed = resources.lookup<std::uint64_t>(request.arg("sequence"), "Engine");
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* length) {
      return ofsl::deterministic_random::engineUuidFromEngine(&core, *boxed, out, cap, length);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse("deterministic_random", result.status,
          result.contractFailure ? "deterministic_random uuid two-phase contract failure" : std::string_view{});
    }
    return jl::successJson(jl::JsonValue::string(std::string(result.bytes.begin(), result.bytes.end())));
  }
  return jl::errorResponse("deterministic_random", OFSN_ERR_INVALID_ARG, "unknown method");
}

int runMatrix() {
  ofsl::deterministic_random::DeterministicRandomCore core;
  jl::ResourceStore resources;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      jl::emitLine(dispatch(core, jl::parseRequest(line), resources));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("deterministic_random"));
    }
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}

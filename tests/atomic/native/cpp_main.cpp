#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/atomic/atomic_core.h"

#include <cstdint>
#include <iostream>
#include <string>

namespace jl = ofsl::test::jsonline;

namespace {

std::string runKat(ofsl::atomic::AtomicCore& core) {
  const auto value = core.valueCreate(5, UINT64_C(1));
  std::uint64_t previous = 0;
  std::uint64_t observed = 0;
  std::uint64_t loaded = 0;
  std::int32_t exchanged = 0;
  const auto fetchStatus = ofsl::atomic::valueFetchCalculate(&core, value, 1, UINT64_C(2), 5, &previous);
  const auto exchangeStatus = ofsl::atomic::valueCompareExchange(
      &core, value, UINT64_C(3), UINT64_C(5), 5, 5, &observed, &exchanged);
  const auto loadStatus = ofsl::atomic::valueLoad(&core, value, 5, &loaded);
  core.valueDestroy(value);
  if (fetchStatus != OFSN_OK) return jl::errorResponse("atomic", fetchStatus);
  if (exchangeStatus != OFSN_OK) return jl::errorResponse("atomic", exchangeStatus);
  if (loadStatus != OFSN_OK) return jl::errorResponse("atomic", loadStatus);
  return jl::successJson(jl::object({
      {"previous", jl::JsonValue::u64(previous)},
      {"observed", jl::JsonValue::u64(observed)},
      {"exchanged", jl::JsonValue::booleanValue(exchanged != 0)},
      {"value", jl::JsonValue::u64(loaded)},
  }));
}

int runMatrix() {
  ofsl::atomic::AtomicCore core;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      const auto request = jl::parseRequest(line);
      jl::emitLine(request.method == "__ofslAtomicKat"
          ? runKat(core)
          : jl::errorResponse("atomic", OFSN_ERR_INVALID_ARG, "unknown method"));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("atomic"));
    }
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}

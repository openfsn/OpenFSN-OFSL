#include "../../framework/native/json_line_driver.h"
#include "../../../cpp/core/synchronization/synchronization_core.h"

#include <array>
#include <iostream>
#include <string>
#include <vector>

namespace jl = ofsl::test::jsonline;

namespace {

std::string runKat(ofsl::synchronization::SynchronizationCore& core) {
  const auto queue = core.boundedQueueCreate(15, UINT64_C(2), UINT64_C(32));
  constexpr std::array<std::uint8_t, 3> payload{1, 2, 3};
  const auto putStatus = ofsl::synchronization::boundedQueuePut(
      &core, queue, UINT64_C(42), payload.data(), payload.size(), 0, 0);
  ofsl::synchronization::QueueTakeResult prepared{};
  std::uint64_t token = 0;
  const auto probeStatus = ofsl::synchronization::boundedQueueTake(&core, queue, 0, 0, &prepared, &token);
  const auto takeStatus = probeStatus == OFSN_OK
      ? ofsl::synchronization::boundedQueueTakeCommit(&core, queue, token)
      : probeStatus;
  const auto closeStatus = ofsl::synchronization::boundedQueueClose(&core, queue);
  core.boundedQueueDestroy(queue);
  if (putStatus != OFSN_OK) return jl::errorResponse("synchronization", putStatus);
  if (probeStatus != OFSN_OK) return jl::errorResponse("synchronization", probeStatus);
  if (takeStatus != OFSN_OK) return jl::errorResponse("synchronization", takeStatus);
  if (closeStatus != OFSN_OK) return jl::errorResponse("synchronization", closeStatus);
  if (!prepared.present || prepared.scalarPayload != UINT64_C(42)
      || prepared.bytesPayload != std::vector<std::uint8_t>{1, 2, 3}) {
    return jl::errorResponse("synchronization", OFSN_ERR_INVALID_ARG, "queue canonical result mismatch");
  }
  return jl::successJson(jl::object({
      {"scalar", jl::JsonValue::u64(UINT64_C(42))},
      {"bytes", jl::JsonValue::bytes({1, 2, 3})},
      {"present", jl::JsonValue::booleanValue(true)},
  }));
}

int runMatrix() {
  ofsl::synchronization::SynchronizationCore core;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      const auto request = jl::parseRequest(line);
      jl::emitLine(request.method == "__ofslSynchronizationKat"
          ? runKat(core)
          : jl::errorResponse("synchronization", OFSN_ERR_INVALID_ARG, "unknown method"));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException("synchronization"));
    }
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc >= 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
  return 2;
}

#pragma once

#include "ofsn_status.h"

#include <atomic>
#include <cstdint>
#include <vector>

namespace ofstd_stress {

void runExecutionStress(
    std::atomic<std::uint64_t>& checks,
    std::atomic<std::uint64_t>& failures,
    std::atomic<std::uint64_t>& completed,
    std::atomic<std::uint64_t>& liveResources,
    std::atomic<std::uint64_t>& peakResources,
    std::vector<std::uint64_t>& workerCompleted,
    std::vector<ofsn_status_t>& errorCodes,
    std::atomic<bool>& errorTuples,
    std::uint64_t seed,
    std::uint64_t iterations,
    std::uint32_t workers);

}  // namespace ofstd_stress
